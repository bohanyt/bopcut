// The worker's side of preview's sound (preview-sound.ts asks): opens files, decodes the parts asked
// for and sends them in blocks. It runs apart from the page, so the sound is ready also while the
// page is busy drawing the picture.

import { ALL_FORMATS, AudioSampleSink, Input } from "mediabunny";
import { chosenAudioTrack } from "@/media/audio-track";
import { mediaSource, type MediaFileHandle } from "@/media/media-file";
import { type SoundBlock, SoundJoiner } from "@/media/sound-blocks";

export type SoundAsk =
	/** Opens a file; answered with "opened", "silent" (no sound in it) or "failed". */
	| { type: "open"; source: number; file: MediaFileHandle; track: number }
	| { type: "close"; source: number }
	/** Reads `start` to `end` (seconds in the file) of an open file: a few blocks, then one for each "more". */
	| { type: "read"; read: number; source: number; start: number; end: number }
	| { type: "more"; read: number }
	| { type: "stop"; read: number };

export type SoundReply =
	| { type: "opened" | "silent"; source: number }
	| { type: "failed"; source: number; message: string }
	| ({ type: "block"; read: number } & SoundBlock)
	| { type: "end"; read: number }
	| { type: "error"; read: number; message: string };

/** Blocks a read sends before it waits for the page to take one. */
export const BLOCKS_AHEAD = 3;

/** An open file's sound: its packets from `start` to `end`, in order. */
export interface OpenSound {
	packets: (start: number, end: number) => AsyncIterable<SoundBlock>;
	close: () => void;
}

/** Opens the file's track with mediabunny; null when it has no sound. Fails when it cannot be decoded here. */
export async function openSound(file: MediaFileHandle, index: number): Promise<OpenSound | null> {
	const input = new Input({ source: mediaSource(file), formats: ALL_FORMATS });
	try {
		const track = await chosenAudioTrack(input, index);
		if (!track) {
			input.dispose();
			return null;
		}
		if (!(await track.canDecode())) throw new Error("This sound cannot be decoded in a worker");
		const sink = new AudioSampleSink(track);
		return {
			async *packets(start, end) {
				for await (const sample of sink.samples(start, end)) {
					try {
						const channels = Array.from({ length: sample.numberOfChannels }, (_, planeIndex) => {
							const plane = new Float32Array(sample.numberOfFrames);
							sample.copyTo(plane, { planeIndex, format: "f32-planar" });
							return plane;
						});
						yield { timestamp: sample.timestamp, sampleRate: sample.sampleRate, channels };
					} finally {
						sample.close();
					}
				}
			},
			close: () => input.dispose(),
		};
	} catch (error) {
		input.dispose();
		throw error;
	}
}

const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error);

/** Answers the page's asks; returns the handler for them. */
export function serveSound(reply: (message: SoundReply, transfer?: Transferable[]) => void, open: typeof openSound = openSound): (ask: SoundAsk) => void {
	const sources = new Map<number, Promise<OpenSound | null>>();
	const reads = new Map<number, { room: number; stopped: boolean; wake: () => void }>();

	const read = async ({ read: id, source, start, end }: SoundAsk & { type: "read" }) => {
		const state = { room: BLOCKS_AHEAD, stopped: false, wake: () => {} };
		reads.set(id, state);
		const send = async (blocks: SoundBlock[]) => {
			for (const block of blocks) {
				while (state.room === 0 && !state.stopped) await new Promise<void>((resolve) => { state.wake = resolve; });
				if (state.stopped) return;
				state.room--;
				reply({ type: "block", read: id, ...block }, block.channels.map(({ buffer }) => buffer));
			}
		};
		try {
			const sound = await sources.get(source);
			if (!sound) throw new Error("The sound is not open");
			const joiner = new SoundJoiner();
			if (!state.stopped) {
				for await (const packet of sound.packets(start, end)) {
					await send(joiner.add(packet));
					if (state.stopped) break;
				}
			}
			await send(joiner.flush());
			if (!state.stopped) reply({ type: "end", read: id });
		} catch (error) {
			if (!state.stopped) reply({ type: "error", read: id, message: messageOf(error) });
		} finally {
			reads.delete(id);
		}
	};

	return (ask) => {
		if (ask.type === "open") {
			const { source } = ask;
			const opening = open(ask.file, ask.track);
			sources.set(source, opening);
			opening.then(
				(sound) => reply({ type: sound ? "opened" : "silent", source }),
				(error) => reply({ type: "failed", source, message: messageOf(error) }),
			);
		} else if (ask.type === "close") {
			const opening = sources.get(ask.source);
			sources.delete(ask.source);
			opening?.then((sound) => sound?.close(), () => {});
		} else if (ask.type === "read") {
			void read(ask);
		} else {
			const state = reads.get(ask.read);
			if (!state) return;
			if (ask.type === "more") state.room++;
			else state.stopped = true;
			state.wake();
		}
	};
}
