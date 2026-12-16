import { createStereoSampler, resamplePadding } from "@/media/audio-resample";
import { createAudioCheckpoint, STEREO_CHANNELS } from "@/media/audio-window";
import { createPitchReader, type ReadWindow } from "./audio-stretch";
import { hasSpeedRamp, speedCurve, type SpeedCurve } from "./curve";
import { clampRetimeRate, shouldMaintainPitch } from "./rate";
import type { RetimeConfig } from "@/timeline/types";
import { TICKS_PER_SECOND } from "@/wasm/ticks";

/** Output samples resampled at one speed: a ramp changes too little over them to hear. */
const STEP_FRAMES = 256;
/** Speeds share an anti-alias filter up to the next of this many per octave. */
const FILTERS_PER_OCTAVE = 12;
/** The output seconds read from the source at once. */
const READ_SECONDS = 1;

/** Plays the source along the curve as a tape would: the pitch follows the speed. */
function createVarispeedReader({ readWindow, sourceEnd, boundSourceEnd = true, readStart, speed, sampleRate, outputFrames, signal }: {
	readWindow: ReadWindow;
	sourceEnd: number;
	boundSourceEnd?: boolean;
	readStart: number;
	speed: SpeedCurve;
	sampleRate: number;
	outputFrames: number;
	signal?: AbortSignal;
}): (length: number) => Promise<AudioBuffer> {
	let frame = 0;
	const stereo = new Float64Array(STEREO_CHANNELS);
	const padding = resamplePadding(sampleRate, speed.maxRate);
	return async (length) => {
		const output = new AudioBuffer({ numberOfChannels: STEREO_CHANNELS, length, sampleRate });
		const left = output.getChannelData(0);
		const right = output.getChannelData(1);
		const checkpoint = createAudioCheckpoint(signal);
		const start = frame;
		const end = Math.min(outputFrames, frame + length);
		const sourceAt = (at: number) => readStart + speed.sourceAt(at / sampleRate);
		while (frame < end) {
			const until = Math.min(end, frame + Math.round(READ_SECONDS * sampleRate));
			const window = await readWindow(sourceAt(frame) - padding, sourceAt(until) + padding);
			if (!window) break;
			const { buffer } = window;
			const bounds = { end: boundSourceEnd ? Math.ceil(sourceEnd * buffer.sampleRate - 1e-7) - Math.round(window.start * buffer.sampleRate) : undefined };
			for (; frame < until;) {
				const pause = checkpoint();
				if (pause) await pause;
				const stop = Math.min(until, frame + STEP_FRAMES);
				const step = Math.max(speed.rateAt(frame / sampleRate), speed.rateAt(stop / sampleRate)) * buffer.sampleRate / sampleRate;
				const sample = createStereoSampler(buffer, step <= 1 ? 1 : 2 ** (Math.ceil(Math.log2(step) * FILTERS_PER_OCTAVE - 1e-9) / FILTERS_PER_OCTAVE), bounds);
				for (; frame < stop; frame++) {
					sample((sourceAt(frame) - window.start) * buffer.sampleRate, stereo);
					left[frame - start] = stereo[0];
					right[frame - start] = stereo[1];
				}
			}
		}
		frame = end;
		return output;
	};
}

/** Whether a clip's sound is made by createSpeedReader: along a ramp, or at another speed with its pitch kept. */
export function needsSpeedReader(retime: RetimeConfig | undefined): boolean {
	if (hasSpeedRamp(retime)) return true;
	const rate = clampRetimeRate({ rate: retime?.rate ?? 1 });
	return rate !== 1 && shouldMaintainPitch({ rate, maintainPitch: retime?.maintainPitch });
}

/**
 * The sound of a clip at its speed, in blocks of output samples from `firstFrame` after its start up to
 * `endFrame`. The preview and the export read the same one.
 */
export function createSpeedReader({ clip, readWindow, sourceEnd, boundSourceEnd, firstFrame, endFrame, sampleRate, signal }: {
	/** In ticks. */
	clip: { trimStart: number; retime?: RetimeConfig };
	readWindow: ReadWindow;
	/** Where the clip's source ends, in seconds (see resolvePitchSourceEnd). */
	sourceEnd: number;
	boundSourceEnd?: boolean;
	firstFrame: number;
	endFrame: number;
	sampleRate: number;
	signal?: AbortSignal;
}): (length: number) => Promise<AudioBuffer> {
	const sourceStart = clip.trimStart / TICKS_PER_SECOND;
	const whole = speedCurve({ retime: clip.retime, trimStart: sourceStart, unit: TICKS_PER_SECOND });
	const readStart = sourceStart + whole.sourceAt(firstFrame / sampleRate);
	const shared = {
		readWindow, sourceEnd, boundSourceEnd, readStart, sampleRate, signal, outputFrames: endFrame - firstFrame,
		speed: speedCurve({ retime: clip.retime, trimStart: readStart, unit: TICKS_PER_SECOND }),
	};
	return shouldMaintainPitch({ rate: 1, maintainPitch: clip.retime?.maintainPitch })
		? createPitchReader({ ...shared, sourceStart })
		: createVarispeedReader(shared);
}
