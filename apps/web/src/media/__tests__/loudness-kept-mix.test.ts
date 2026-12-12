import { afterEach, expect, spyOn, test } from "bun:test";
import { AudioBufferSink, Input, InputAudioTrack, type WrappedAudioBuffer } from "mediabunny";
import { TestAudioBuffer } from "./audio-buffer";
import { mixTimelineAudio } from "@/media/audio-mixdown";
import { measureLoudnessGain } from "@/media/loudness-meter";
import { t } from "@/timeline/__tests__/compound-fixtures";
import type { SceneTracks, UploadAudioElement } from "@/timeline";
import type { MediaAsset } from "@/media/types";

// The kept mix against the real mixdown (#1445): replaying it at a gain gives what mixing again gives,
// across a block with no clips (the limiter's silence path), a silent clip and a slowed clip that keeps
// its pitch.
const sampleRate = 8_000;
const asset: MediaAsset = { id: "source", name: "Recording", type: "audio", file: new File(["audio"], "audio.wav") };
const cleanup: Array<() => void> = [];

afterEach(() => {
	for (const restore of cleanup.splice(0).reverse()) restore();
});

function install() {
	const previous = Object.getOwnPropertyDescriptor(globalThis, "AudioBuffer");
	Object.defineProperty(globalThis, "AudioBuffer", { configurable: true, value: TestAudioBuffer });
	cleanup.push(() => {
		if (previous) Object.defineProperty(globalThis, "AudioBuffer", previous);
		else Reflect.deleteProperty(globalThis, "AudioBuffer");
	});
	const track = Object.create(InputAudioTrack.prototype) as InputAudioTrack;
	Object.defineProperty(track, "sampleRate", { value: sampleRate });
	const getTrack = spyOn(Input.prototype, "getPrimaryAudioTrack").mockResolvedValue(track);
	// A 20 s recording: a tone with loud bursts, the same samples wherever a window starts.
	const buffers = spyOn(AudioBufferSink.prototype, "buffers").mockImplementation(async function* (): AsyncGenerator<WrappedAudioBuffer, void, unknown> {
		const buffer = new AudioBuffer({ numberOfChannels: 1, length: 20 * sampleRate, sampleRate });
		buffer.getChannelData(0).forEach((_, i, data) => {
			data[i] = (i % (sampleRate / 2) < sampleRate / 20 ? 0.5 : 0.05) * Math.sin((2 * Math.PI * 440 * i) / sampleRate);
		});
		yield { buffer, timestamp: 0, duration: buffer.duration };
	});
	cleanup.push(() => getTrack.mockRestore(), () => buffers.mockRestore());
}

const clip = (id: string, start: number, trim: number, duration: number, extra: Partial<UploadAudioElement> = {}): UploadAudioElement => ({
	id, name: id, type: "audio", sourceType: "upload", mediaId: asset.id,
	startTime: t(start), trimStart: t(trim), duration: t(duration), trimEnd: t(0), params: { volume: 0 }, ...extra,
});

test("a kept mix replayed at a gain is what the real mixdown gives at that gain", async () => {
	install();
	const tracks: SceneTracks = {
		main: { id: "main", name: "Main", type: "video", muted: false, hidden: false, elements: [] },
		overlay: [],
		audio: [{
			id: "audio", type: "audio", name: "Audio", muted: false, elements: [
				clip("a", 0, 0, 4),
				// Silent: active, but every sample is zero.
				clip("quiet", 4, 0, 1, { params: { volume: -60 } }),
				// 5 to 10 s has no clip at all: a block the mixdown fills with silence.
				clip("slow", 10, 2, 6, { retime: { rate: 0.5, maintainPitch: true } } as Partial<UploadAudioElement>),
			],
		}],
	};
	const ceiling = 10 ** (-1.5 / 20);
	const duration = t(16);
	let mixes = 0;
	const mix = (options: { gain?: number; onMixed?: (block: AudioBuffer) => void }) => {
		mixes++;
		return mixTimelineAudio({ tracks, mediaAssets: [asset], duration, sampleRate, ceiling, ...options });
	};
	const kept = await measureLoudnessGain({ target: -9, sampleRate, mix, keep: { bytes: 64 * 1024 * 1024, ceiling } });
	expect(mixes).toBe(1);
	expect(kept.replay).toBeDefined();
	const gain = 4;
	const read = async (blocks: AsyncGenerator<AudioBuffer, void, unknown>) => {
		const out: number[][] = [[], []];
		for await (const block of blocks) for (const channel of [0, 1]) out[channel].push(...block.getChannelData(channel));
		return out;
	};
	const replayed = await read(kept.replay!(gain));
	const mixed = await read(mixTimelineAudio({ tracks, mediaAssets: [asset], duration, sampleRate, ceiling, gain }));
	for (const channel of [0, 1]) {
		expect(replayed[channel].length).toBe(mixed[channel].length);
		let worst = 0;
		for (let i = 0; i < mixed[channel].length; i++) worst = Math.max(worst, Math.abs(replayed[channel][i] - mixed[channel][i]));
		expect(worst).toBeLessThan(1e-6);
	}
	// The limiter acted (the gain pushes the bursts past the ceiling), and the empty block is silent.
	expect(Math.max(...mixed[0].map(Math.abs))).toBeLessThanOrEqual(ceiling + 1e-6);
	expect(mixed[0].slice(6 * sampleRate, 9 * sampleRate).every((sample) => sample === 0)).toBe(true);
});
