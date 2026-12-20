// The words of takes without a speech-to-text service: the script has what was read, and the levels of the
// recording where it was said. A line starts and ends where its sound does; the times inside it are guesses.
import { type ScriptLine, scriptLines } from "@/agent/script-lines";
import { audioTrackOf } from "@/media/audio-track";
import type { MediaAsset } from "@/media/types";
import { buildWaveformSourceKey } from "@/media/waveform-summary";
import type { SourceWord } from "@/media/words";
import { linesOfTake } from "@/recording/script-store";
import { waveformCache } from "@/services/waveform-cache/service";
import { soundSpans } from "@/timeline/sound-edges";

/** A sound shorter than this before or after all others is the key that started or stopped the take (seconds). */
const KEY_PRESS = 0.15;

type Span = { start: number; end: number };

/** What a take says by its name and the script; null when the name has no lines, or the script does not have them (any more). */
export function textOfTake(name: string, lines: readonly ScriptLine[]): string | null {
	const at = linesOfTake(name)?.map((code) => lines.findIndex((line) => line.code === code));
	if (!at || at.includes(-1)) return null;
	return lines.slice(Math.min(...at), Math.max(...at) + 1).map(({ text }) => text).join(" ");
}

/** The words of `text` over the parts of a recording with sound, each as long as it is written. */
export function guessWords({ text, sounds, duration }: { text: string; sounds: readonly Span[]; duration: number }): SourceWord[] {
	const words = text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).map((word) => ({ text: word, size: word.replace(/[^\p{L}\p{N}]/gu, "").length + 1 }));
	const spans = sounds.length ? [...sounds] : [{ start: 0, end: duration }];
	const short = (span: Span) => span.end - span.start < KEY_PRESS;
	while (spans.length > 1 && short(spans[0])) spans.shift();
	while (spans.length > 1 && short(spans[spans.length - 1])) spans.pop();
	const perSize = spans.reduce((sum, { start, end }) => sum + end - start, 0) / words.reduce((sum, { size }) => sum + size, 0);
	const result: SourceWord[] = [];
	let next = 0, said = 0, heard = 0;
	for (const [index, { start, end }] of spans.entries()) {
		heard += end - start;
		// The words mostly said before this part ends; they fill it.
		const here: typeof words = [];
		for (; next < words.length && (index === spans.length - 1 || (said + words[next].size / 2) * perSize < heard); next++) {
			here.push(words[next]);
			said += words[next].size;
		}
		const step = (end - start) / here.reduce((sum, { size }) => sum + size, 0);
		let at = start;
		for (const { text: word, size } of here) result.push({ text: word, start: at, end: at += size * step });
	}
	return result;
}

const soundsOf = async (asset: MediaAsset): Promise<Span[]> => {
	const track = audioTrackOf(asset);
	return soundSpans(await waveformCache.getSourceSummary({ sourceKey: buildWaveformSourceKey({ kind: "media", id: asset.id, track }), sourceFile: asset.file, audioUrl: asset.url, audioTrack: track }));
};
const scriptOf = async (projectId: string): Promise<ScriptLine[]> => {
	const response = await fetch(`/api/agent/script?projectId=${encodeURIComponent(projectId)}`, { cache: "no-store" });
	if (!response.ok) throw new Error(`The script could not be read (${response.status})`);
	const { text } = (await response.json()) as { text: string | null };
	return text ? scriptLines(text) : [];
};

/**
 * The words the script gives the recordings that have none, by media id. Only those named after its lines are in it. A
 * script that cannot be read gives none, or with `mustRead` is an error.
 */
export async function wordsFromScript({ projectId, assets, mustRead = false }: { projectId: string; assets: readonly MediaAsset[]; mustRead?: boolean }): Promise<Map<string, SourceWord[]>> {
	const found = new Map<string, SourceWord[]>();
	const named = assets.filter(({ name, words }) => !words?.length && linesOfTake(name));
	if (!named.length) return found;
	const lines = await scriptOf(projectId).catch((error: unknown) => {
		if (mustRead) throw error;
		return [];
	});
	await Promise.all(named.map(async (asset) => {
		const text = textOfTake(asset.name, lines);
		if (!text || !asset.duration) return;
		// A recording whose sound cannot be read is taken as spoken from its start to its end.
		const words = guessWords({ text, duration: asset.duration, sounds: await soundsOf(asset).catch(() => []) });
		if (words.length) found.set(asset.id, words);
	}));
	return found;
}
