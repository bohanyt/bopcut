// What the microphone's level says before and during a take (pure): whether it hears the person at all,
// too softly, or so loud that the sound breaks.

/** `listening`: nothing to say yet. */
export type MicVerdict = "listening" | "silent" | "quiet" | "good" | "loud";

/** A microphone that is on never sends exact silence: it has noise of its own. */
export const NO_SOUND = 1e-4;
/** The peak of a voice at a usual distance (about -28 dBFS). */
export const VOICE = 0.04;
/** The top of what the recording can hold. */
const FULL = 0.985;

/** How long the check listens before it says that something is wrong (ms). */
const LISTEN = 2500;
/** A pause between sentences is no reason to ask whether the microphone was muted (ms). */
const LISTEN_ONCE_HEARD = 6000;
/** How long a sound that was too loud is told (ms). */
const LOUD_FOR = 3000;
/** Readings (20 a second) before a sound counts as a voice, so that a click or a knock does not. */
const VOICE_READINGS = 3;

export class MicCheck {
	private lastSound: number | null = null;
	private startedAt: number | null = null;
	private voiceReadings = 0;
	private loud: number[] = [];

	/** One reading: the loudest sample since the last one (0 to 1), and when it came (ms). */
	read(peak: number, now: number): MicVerdict {
		this.startedAt ??= now;
		if (peak > NO_SOUND) this.lastSound = now;
		if (peak >= VOICE) this.voiceReadings++;
		if (peak >= FULL) this.loud.push(now);
		this.loud = this.loud.filter((at) => now - at < LOUD_FOR);
		const heard = this.voiceReadings >= VOICE_READINGS;
		if (now - (this.lastSound ?? this.startedAt) >= (heard ? LISTEN_ONCE_HEARD : LISTEN)) return "silent";
		if (this.loud.length > 1) return "loud";
		if (heard) return "good";
		return this.lastSound !== null && now - this.startedAt >= LISTEN ? "quiet" : "listening";
	}
}

/** Samples in a row at the very top are the flat tops of a sound that was cut off there. */
const FLAT = 3;
/** One knock on the desk does not spoil a take. */
const FLAT_TOPS = 3;
const BUCKET = 128;

export type TakeSound = {
	/** The loudest sample of each stretch of 128, as the waveforms of media have them. */
	levels: { amplitudes: Float32Array; bucketSize: number; sampleRate: number };
	/** What is wrong with how loud the take is, if anything. */
	problem: "loud" | "quiet" | null;
};

/** What a finished take sounds like, read from its samples. */
export function takeSound(chunks: readonly Int16Array[], sampleRate: number): TakeSound {
	const frames = chunks.reduce((total, chunk) => total + chunk.length, 0);
	const amplitudes = new Float32Array(Math.ceil(frames / BUCKET));
	let at = 0, flat = 0, flatTops = 0, loudest = 0;
	for (const chunk of chunks) {
		for (let i = 0; i < chunk.length; i++, at++) {
			const size = Math.abs(chunk[i]) / 32768;
			const bucket = Math.floor(at / BUCKET);
			if (size > amplitudes[bucket]) amplitudes[bucket] = size;
			if (size > loudest) loudest = size;
			flat = size > 0.9995 ? flat + 1 : 0;
			if (flat === FLAT) flatTops++;
		}
	}
	return {
		levels: { amplitudes, bucketSize: BUCKET, sampleRate },
		problem: flatTops >= FLAT_TOPS ? "loud" : loudest < VOICE ? "quiet" : null,
	};
}
