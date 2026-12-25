// Runs pause-separate on a WAV of 16-bit samples (server only): reads and writes it in parts, so a recording
// of hours needs no more memory than a short one.
import { closeSync, openSync, readSync, writeSync } from "node:fs";
import type { SourceWord } from "@/media/words";
import { withJobSlot } from "@/services/jobs/job-gate";
import { pauseSeparator } from "./pause-separate";
import type { SoundSpan } from "./sound-map";
import { listenTo, type ListenTo } from "./sound-map-server";

/** The editor says both in its own language (error-details). */
export const NEEDS_WORDS = "Without a voice separation command, the voice is told from the music by when words are said, and this recording has no words yet: get its words first (get_words, or Captions in the editor).";
/** The same for a file that is in no project: only a project's media keep their words. */
export const NEEDS_PROJECT = "Without a voice separation command, the voice is told from the music by when words are said, and only recordings in a project have words: add this file to a project, get_words {projectId, media}, then separate_voice {projectId, media}.";
export const NEEDS_PAUSE = "Without a voice separation command, the music is learned where nobody speaks, and there is hardly such a moment here: take a longer range.";

/** Speech goes on this long around a word's stored times. */
const AROUND = 0.12;

/** Where the samples of a 16-bit WAV with one or two channels are. */
function samplesOf(handle: number) {
	const head = Buffer.alloc(64 * 1024), size = readSync(handle, head, 0, head.length, 0);
	for (let at = 12, channels = 0, rate = 0, bits = 0; at + 8 <= size;) {
		const id = head.toString("latin1", at, at + 4), length = head.readUInt32LE(at + 4);
		if (id === "fmt ") [channels, rate, bits] = [head.readUInt16LE(at + 10), head.readUInt32LE(at + 12), head.readUInt16LE(at + 22)];
		if (id === "data") {
			if ((channels !== 1 && channels !== 2) || bits !== 16 || !rate) break;
			return { at: at + 8, channels: channels as 1 | 2, rate, length: Math.floor(length / (channels * 2)) };
		}
		at += 8 + length + (length % 2);
	}
	throw new Error("The sound could not be read.");
}

function wavHead(channels: number, rate: number, length: number) {
	const head = Buffer.alloc(44), bytes = length * channels * 2;
	head.write("RIFF", 0); head.writeUInt32LE(36 + bytes, 4); head.write("WAVEfmt ", 8); head.writeUInt32LE(16, 16);
	head.writeUInt16LE(1, 20); head.writeUInt16LE(channels, 22); head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * channels * 2, 28);
	head.writeUInt16LE(channels * 2, 32); head.writeUInt16LE(16, 34); head.write("data", 36); head.writeUInt32LE(bytes, 40);
	return head;
}

/** Seconds in which somebody may be heard, merged and in order. */
export function speechSpans(words: readonly SourceWord[], sounds: { spans: readonly SoundSpan[]; music: boolean }): [number, number][] {
	// A laugh or a shout has no word and belongs to the voice. Under music that all counts as a voice, it says nothing.
	const all = [...words, ...(sounds.music ? [] : sounds.spans.filter(({ kind }) => kind !== "silent"))]
		.map(({ start, end }): [number, number] => [start - AROUND, end + AROUND]).sort((a, b) => a[0] - b[0]);
	const merged: [number, number][] = [];
	for (const [start, end] of all) {
		const last = merged.at(-1);
		if (last && start <= last[1]) last[1] = Math.max(last[1], end);
		else merged.push([start, end]);
	}
	return merged;
}

/** Writes the voice of `file` and the rest of its sound; `words` are in the file's own seconds. The two add up to the file. */
export async function separateByPauses({ file, words, voice, background, signal, listen = listenTo }: {
	file: string; words: readonly SourceWord[]; voice: string; background: string; signal: AbortSignal; listen?: ListenTo;
}): Promise<void> {
	const sounds = await listen(file, words, { from: 0, to: Number.POSITIVE_INFINITY, track: 0, signal })
		.catch(() => { signal.throwIfAborted(); return { spans: [], music: false }; });
	await withJobSlot(signal, async () => {
		const open: number[] = [];
		try {
			const source = openSync(file, "r");
			open.push(source);
			const { at, channels, rate, length } = samplesOf(source), frame = channels * 2;
			const read = (from: number, count: number) => {
				const out = new Float32Array(count * channels), first = Math.max(0, from), last = Math.min(length, from + count);
				if (last <= first) return out;
				const bytes = Buffer.allocUnsafe((last - first) * frame), got = readSync(source, bytes, 0, bytes.length, at + first * frame);
				for (let i = 0, to = (first - from) * channels; i + 1 < got; i += 2) out[to++] = bytes.readInt16LE(i) / 32768;
				return out;
			};
			const spans = speechSpans(words, sounds);
			const parts = pauseSeparator({ rate, channels, length, read, busy: (second) => {
				let low = 0, high = spans.length;
				while (low < high) {
					const middle = (low + high) >> 1;
					if (spans[middle][1] < second) low = middle + 1;
					else high = middle;
				}
				return low < spans.length && spans[low][0] <= second;
			} });
			if (!parts) throw new Error(NEEDS_PAUSE);
			const out = [voice, background].map((path) => {
				const handle = openSync(path, "w");
				open.push(handle);
				writeSync(handle, wavHead(channels, rate, length));
				return handle;
			});
			let done = 0;
			for (const heard of parts.voice()) {
				// The server answers the editor in between.
				await new Promise((resolve) => setImmediate(resolve));
				signal.throwIfAborted();
				if (!heard) continue;
				const whole = read(done, heard.length / channels), bytes = [Buffer.allocUnsafe(heard.length * 2), Buffer.allocUnsafe(heard.length * 2)];
				for (let i = 0; i < heard.length; i++) {
					const all = Math.round(whole[i] * 32768), said = Math.max(-32768, Math.min(32767, Math.round(heard[i] * 32768)));
					bytes[0].writeInt16LE(said, i * 2);
					bytes[1].writeInt16LE(Math.max(-32768, Math.min(32767, all - said)), i * 2);
				}
				out.forEach((handle, i) => { writeSync(handle, bytes[i]); });
				done += heard.length / channels;
			}
		} finally {
			for (const handle of open) closeSync(handle);
		}
	});
}
