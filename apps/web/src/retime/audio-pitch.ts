// A clip's own pitch, up or down by semitones, on top of its speed: the sound is stretched by the shift with its
// pitch kept (audio-stretch.ts), then played as much faster or slower, as a tape would. So it lasts as long as
// before, and it is not late, as an effect that has to listen ahead would be. A voice moves as a whole, so up sounds
// smaller and down bigger. The setting itself is in pitch.ts.

import { STEREO_CHANNELS } from "@/media/audio-window";
import type { ReadWindow } from "./audio-stretch";
import type { SpeedCurve } from "./curve";

/**
 * The two steps that shift a clip by `ratio`: how the stretched sound plays its media, and how the clip plays the
 * stretched sound. With its pitch kept the speed goes into the first one; as a tape it goes into the second, where
 * it also moves the pitch.
 */
export function shiftedCurves({ speed, ratio, keepsPitch }: { speed: SpeedCurve; ratio: number; keepsPitch: boolean }): { stretch: SpeedCurve; play: SpeedCurve } {
	const steady = (rate: number): SpeedCurve => ({ sourceAt: (time) => time * rate, clipAt: (time) => time / rate, rateAt: () => rate, maxRate: rate, minRate: rate, constant: rate });
	if (speed.constant !== undefined) return keepsPitch ? { stretch: steady(speed.constant / ratio), play: steady(ratio) } : { stretch: steady(1 / ratio), play: steady(speed.constant * ratio) };
	if (keepsPitch) {
		const stretch = {
			sourceAt: (time: number) => speed.sourceAt(time / ratio), clipAt: (time: number) => speed.clipAt(time) * ratio,
			rateAt: (time: number) => speed.rateAt(time / ratio) / ratio, maxRate: speed.maxRate / ratio, minRate: speed.minRate / ratio,
		};
		return { stretch, play: steady(ratio) };
	}
	const play = {
		sourceAt: (time: number) => speed.sourceAt(time) * ratio, clipAt: (time: number) => speed.clipAt(time / ratio),
		rateAt: (time: number) => speed.rateAt(time) * ratio, maxRate: speed.maxRate * ratio, minRate: speed.minRate * ratio,
	};
	return { stretch: steady(1 / ratio), play };
}

/** Windows over a sound that can only be read once, from its start on: each window may go back as far as the one before began. */
export function windowsOver({ read, frames, sampleRate }: { read: (length: number) => Promise<AudioBuffer>; frames: number; sampleRate: number }): ReadWindow {
	let held: AudioBuffer | null = null;
	let first = 0, last = 0;
	return async (start, end) => {
		const from = Math.min(last, Math.max(first, Math.floor(start * sampleRate)));
		const to = Math.max(from + 1, last, Math.min(frames, Math.ceil(end * sampleRate) + 1));
		const fresh = to > last ? await read(to - last) : null;
		const buffer = new AudioBuffer({ numberOfChannels: STEREO_CHANNELS, length: to - from, sampleRate });
		for (let channel = 0; channel < STEREO_CHANNELS; channel++) {
			const data = buffer.getChannelData(channel);
			if (held) data.set(held.getChannelData(channel).subarray(from - first));
			if (fresh) data.set(fresh.getChannelData(channel), last - from);
		}
		[held, first, last] = [buffer, from, to];
		return { buffer, start: from / sampleRate };
	};
}
