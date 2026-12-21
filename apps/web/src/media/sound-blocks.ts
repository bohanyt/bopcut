// Preview's sound in blocks: the packets of a file (20 to 30 ms each) joined into stretches long enough
// that a busy page has only a few to take each second.

import { mixToStereo, STEREO_CHANNELS } from "@/media/audio-window";

/** Decoded sound from `timestamp` (seconds in the file): mono or stereo, one array for each channel. */
export interface SoundBlock {
	timestamp: number;
	sampleRate: number;
	channels: Float32Array<ArrayBuffer>[];
}

/** How long the blocks of a read are: short at first, so the sound starts at once, then longer. */
export const BLOCK_SECONDS = [0.1, 0.25, 0.5] as const;
/** Packets this much apart from where the last one ended are not joined to it. */
const SEAM_SECONDS = 0.002;

export class SoundJoiner {
	private parts: Float32Array<ArrayBuffer>[][] = [];
	private timestamp = 0;
	private sampleRate = 0;
	private frames = 0;
	private made = 0;

	/** Adds a packet; returns the blocks that are complete with it. */
	add(packet: SoundBlock): SoundBlock[] {
		const blocks: SoundBlock[] = [];
		const channels = packet.channels.length > STEREO_CHANNELS ? stereo(packet.channels) : packet.channels;
		const first = this.parts[0];
		if (first && (first.length !== channels.length || this.sampleRate !== packet.sampleRate
			|| Math.abs(packet.timestamp - (this.timestamp + this.frames / this.sampleRate)) > SEAM_SECONDS)) blocks.push(...this.flush());
		if (this.parts.length === 0) {
			this.timestamp = packet.timestamp;
			this.sampleRate = packet.sampleRate;
		}
		this.parts.push(channels);
		this.frames += channels[0].length;
		if (this.frames / this.sampleRate >= BLOCK_SECONDS[Math.min(this.made, BLOCK_SECONDS.length - 1)]) blocks.push(...this.flush());
		return blocks;
	}

	/** What is left, at the end of the read. */
	flush(): SoundBlock[] {
		const { parts, frames, timestamp, sampleRate } = this;
		this.parts = [];
		this.frames = 0;
		if (frames === 0) return [];
		this.made++;
		const channels = parts[0].map((_, channel) => {
			const joined = new Float32Array(frames);
			let offset = 0;
			for (const part of parts) {
				joined.set(part[channel], offset);
				offset += part[channel].length;
			}
			return joined;
		});
		return [{ timestamp, sampleRate, channels }];
	}
}

function stereo(channels: Float32Array<ArrayBuffer>[]): Float32Array<ArrayBuffer>[] {
	const frames = channels[0].length;
	const left = new Float32Array(frames), right = new Float32Array(frames);
	mixToStereo({ channels, left, right, from: 0, to: frames, offset: 0 });
	return [left, right];
}
