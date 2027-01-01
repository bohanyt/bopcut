// The microphone's samples, taken from its track. An AudioContext reads a microphone at the pace of the
// speakers, which have a clock of their own and come late when the computer is busy: then 10 ms of the voice
// is dropped here and there. The track hands over every sample.

/** In Chrome and Edge; the types of the DOM leave it out. */
type TrackProcessor = { readable: ReadableStream<AudioData> };
declare const MediaStreamTrackProcessor: (new (init: { track: MediaStreamTrack; maxBufferSize: number }) => TrackProcessor) | undefined;

/** Kept while the page is too busy to take them: at 10 ms each, half a minute. */
const MAX_WAITING = 3000;
/** Samples to see before the first moment is worked out. */
const CHUNKS_TO_START = 5;
/** Samples looked at for how fast they get here. */
const DELAY_CHUNKS = 200;
/** Samples missing for longer than this, in ms, were lost on the way; less is the device's stamps being rough. */
const LOST_MS = 100;

export type Taken = { chunks: Int16Array<ArrayBuffer>[]; complete: boolean };

export class TrackSamples {
	/** Of the samples as the microphone gives them; known once the first are here. */
	sampleRate = 0;
	private chunks: Int16Array<ArrayBuffer>[] | null = null;
	private reader: ReadableStreamDefaultReader<AudioData>;
	/** From a sample's stamp to when it got here, in ms: the shortest of the last few seconds, as the page is late for some. */
	private delay = { before: Infinity, now: Infinity, chunks: 0 };
	private first = 0;
	private end: number | null = null;
	private arrived = 0;
	private lost = false;
	private over = false;
	private onStart?: (frame: number) => void;
	private stopping: { at: number; resolve: (complete: boolean) => void } | null = null;

	static isSupported(): boolean {
		return typeof MediaStreamTrackProcessor !== "undefined";
	}

	constructor(track: MediaStreamTrack, private onLost: () => void) {
		this.reader = new MediaStreamTrackProcessor!({ track, maxBufferSize: MAX_WAITING }).readable.getReader();
		void this.read().catch((error) => {
			// Nothing is taken any more: a take must not go on as if it was.
			console.error("The microphone could not be read:", error);
			return this.lost = true;
		}).then((broken) => {
			this.over = true;
			this.stopping?.resolve(!this.lost);
			if (broken) this.onLost();
		});
	}

	/** Now, in seconds, on the clock the first frame of `start` is counted on. */
	getTime(): number {
		return performance.now() / 1000;
	}

	/** Keeps what arrives from now on. `onStart` gets the frame the first sample arrived at. */
	start(onStart: (frame: number) => void): void {
		this.onStart = onStart;
		this.chunks = [];
		this.end = null;
		this.lost = false;
	}

	/** What was kept so far, without its first `from` pieces. */
	taken(from: number): Int16Array<ArrayBuffer>[] {
		return this.chunks?.slice(from) ?? [];
	}

	/** The samples up to now, and whether none of them are missing. */
	async stop(quietMs = 2000): Promise<Taken> {
		this.onStart = undefined;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const complete = this.over ? !this.lost : await new Promise<boolean>((resolve) => {
			this.stopping = { at: performance.now(), resolve };
			// The samples of this moment are still on their way. After a stall a timer can run before them.
			let seen = this.arrived;
			let quiet = 0;
			let checks = 0;
			const check = () => {
				quiet = this.arrived === seen ? quiet + 1 : 0;
				seen = this.arrived;
				if (quiet >= 8 || ++checks >= 80) resolve(false);
				else timer = setTimeout(check, quietMs / 8);
			};
			timer = setTimeout(check, quietMs / 8);
		});
		clearTimeout(timer);
		this.stopping = null;
		const chunks = this.chunks ?? [];
		this.chunks = null;
		return { chunks, complete };
	}

	close(): void {
		void this.reader.cancel().catch(() => {});
	}

	/** Until the track ends. True when another device took over in the middle of a take: its samples do not fit in the same file. */
	private async read(): Promise<boolean> {
		for (;;) {
			const { value, done } = await this.reader.read();
			if (done) return false;
			try {
				if (!this.chunks?.length) this.sampleRate = value.sampleRate;
				else if (value.sampleRate !== this.sampleRate) return true;
				this.take(value);
			} finally {
				value.close();
			}
		}
	}

	private take(data: AudioData): void {
		this.arrived++;
		const begin = data.timestamp / 1000;
		const end = begin + (data.numberOfFrames / data.sampleRate) * 1000;
		if (++this.delay.chunks % DELAY_CHUNKS === 0) Object.assign(this.delay, { before: this.delay.now, now: Infinity });
		this.delay.now = Math.min(this.delay.now, performance.now() - end);
		if (!this.chunks) return;
		const missing = this.end === null ? 0 : begin - this.end;
		if (missing > LOST_MS) {
			// Silence in their place, so what follows stays where it was said.
			this.lost = true;
			this.chunks.push(new Int16Array(Math.round((missing / 1000) * this.sampleRate)));
		}
		if (this.end === null) this.first = begin;
		this.end = end;
		this.chunks.push(mono(data));
		const delay = Math.min(this.delay.before, this.delay.now);
		if (this.onStart && this.arrived >= CHUNKS_TO_START) {
			const started = this.onStart;
			this.onStart = undefined;
			started(Math.round(((this.first + delay) / 1000) * this.sampleRate));
		}
		if (this.stopping && end + delay >= this.stopping.at) this.stopping.resolve(!this.lost);
	}
}

/** One channel: the middle of those there are. */
function mono(data: AudioData): Int16Array<ArrayBuffer> {
	const frames = data.numberOfFrames;
	const sum = new Float32Array(frames);
	const channel = new Float32Array(frames);
	for (let planeIndex = 0; planeIndex < data.numberOfChannels; planeIndex++) {
		data.copyTo(channel, { planeIndex, format: "f32-planar" });
		for (let i = 0; i < frames; i++) sum[i] += channel[i];
	}
	return Int16Array.from(sum, (value) => {
		const sample = Math.max(-1, Math.min(1, value / data.numberOfChannels));
		return Math.round(sample * (sample < 0 ? 32768 : 32767));
	});
}
