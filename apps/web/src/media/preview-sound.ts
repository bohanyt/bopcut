// Preview's sound, decoded in a worker. The page used to decode it, 40 small packets a second between
// the frames it draws: on a slow computer the packets came too late to be heard, and the sound went
// away while the picture played on.

import type { WrappedAudioBuffer } from "mediabunny";
import { mediaFileHandle, type MediaFile } from "@/media/media-file";
import type { SoundAsk, SoundReply } from "@/media/preview-sound-server";

/** Where a clip's decoded sound comes from: the parts of `start` to `end` (seconds in the file), in order. */
export interface PreviewSink {
	buffers: (start: number, end: number, signal?: AbortSignal) => AsyncGenerator<WrappedAudioBuffer, void, unknown>;
}

/** A file open in the worker. */
export interface WorkerSound extends PreviewSink {
	/** "failed" when the worker cannot read or decode it: the page may still. */
	opened: Promise<"opened" | "silent" | "failed">;
	dispose: () => void;
}

/** The part of a Worker used here. */
export type SoundPort = Pick<Worker, "postMessage" | "terminate"> & {
	onmessage: ((event: MessageEvent<SoundReply>) => void) | null;
	onerror: ((event: ErrorEvent) => void) | null;
};

const soundWorker = (): SoundPort => new Worker(new URL("./preview-sound.worker.ts", import.meta.url), { type: "module" });

/** Whether this browser can decode sound in a worker. */
export const canReadSoundInWorker = () => typeof Worker !== "undefined" && typeof AudioDecoder !== "undefined";

interface Read {
	source: number;
	replies: Exclude<SoundReply, { source: number }>[];
	wake: () => void;
}

/** One worker for all of preview's sound, started with the first file opened. */
export class PreviewSoundReader {
	private port: SoundPort | null = null;
	/** The worker could not start or stopped with an error: the page decodes from then on. */
	private failed = false;
	private count = 0;
	private opening = new Map<number, (result: "opened" | "silent" | "failed") => void>();
	private reads = new Map<number, Read>();

	constructor(private createPort: () => SoundPort = soundWorker) {}

	/** Opens a file's audio track in the worker; null when there is no worker to open it in. */
	open(file: MediaFile, track = 0): WorkerSound | null {
		if (!this.start()) return null;
		const source = ++this.count;
		const opened = new Promise<"opened" | "silent" | "failed">((resolve) => this.opening.set(source, resolve));
		this.ask({ type: "open", source, file: mediaFileHandle(file), track });
		return {
			opened,
			buffers: (start, end, signal) => this.read(source, start, end, signal),
			dispose: () => {
				this.settle(source, "failed");
				for (const [id, read] of this.reads) if (read.source === source) this.endRead(id);
				this.ask({ type: "close", source });
			},
		};
	}

	dispose(): void {
		for (const source of [...this.opening.keys()]) this.settle(source, "failed");
		for (const id of [...this.reads.keys()]) this.endRead(id);
		this.port?.terminate();
		this.port = null;
	}

	private start(): boolean {
		if (this.port) return true;
		if (this.failed) return false;
		try {
			const port = this.createPort();
			port.onmessage = ({ data }) => this.take(data);
			port.onerror = (event) => {
				event.preventDefault?.();
				this.fail(event.message || "The sound worker failed");
			};
			this.port = port;
			return true;
		} catch (error) {
			this.fail(error instanceof Error ? error.message : String(error));
			return false;
		}
	}

	private fail(message: string): void {
		console.warn("Preview sound is decoded on the page:", message);
		this.failed = true;
		this.port?.terminate();
		this.port = null;
		for (const source of [...this.opening.keys()]) this.settle(source, "failed");
		for (const [read, { replies, wake }] of this.reads) {
			replies.push({ type: "error", read, message });
			wake();
		}
	}

	private ask(message: SoundAsk): void {
		this.port?.postMessage(message);
	}

	private settle(source: number, result: "opened" | "silent" | "failed"): void {
		this.opening.get(source)?.(result);
		this.opening.delete(source);
	}

	private take(reply: SoundReply): void {
		if ("source" in reply) {
			if (reply.type === "failed") console.warn("The sound worker could not open a file:", reply.message);
			this.settle(reply.source, reply.type);
			return;
		}
		const read = this.reads.get(reply.read);
		read?.replies.push(reply);
		read?.wake();
	}

	/** Ends a read at once: the worker stops, and the page's loop finishes without another part. */
	private endRead(id: number): void {
		const read = this.reads.get(id);
		if (!read) return;
		this.reads.delete(id);
		this.ask({ type: "stop", read: id });
		read.replies = [{ type: "end", read: id }];
		read.wake();
	}

	private async *read(source: number, start: number, end: number, signal?: AbortSignal): AsyncGenerator<WrappedAudioBuffer, void, unknown> {
		if (signal?.aborted) return;
		const id = ++this.count;
		const read: Read = { source, replies: [], wake: () => {} };
		this.reads.set(id, read);
		const stop = () => this.endRead(id);
		signal?.addEventListener("abort", stop, { once: true });
		this.ask({ type: "read", read: id, source, start, end });
		try {
			for (;;) {
				while (read.replies.length === 0) await new Promise<void>((resolve) => { read.wake = resolve; });
				const reply = read.replies.shift()!;
				if (reply.type === "end") return;
				if (reply.type === "error") throw new Error(reply.message);
				// The next one can be on its way while this one waits for its time.
				this.ask({ type: "more", read: id });
				const { timestamp, sampleRate, channels } = reply;
				const buffer = new AudioBuffer({ numberOfChannels: channels.length, length: channels[0].length, sampleRate });
				for (const [channel, samples] of channels.entries()) buffer.copyToChannel(samples, channel);
				yield { buffer, timestamp, duration: buffer.duration };
			}
		} finally {
			signal?.removeEventListener("abort", stop);
			stop();
		}
	}
}
