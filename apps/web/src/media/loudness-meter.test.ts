import { describe, expect, test } from "bun:test";
import { createLoudnessMeter, loudnessGainDb } from "./loudness-meter";

const RATE = 48_000;
/** A 1 kHz sine of `peakDb` dBFS peak, `seconds` long. */
const sine = (peakDb: number, seconds: number, rate = RATE, phase = 0) => {
	const amplitude = 10 ** (peakDb / 20);
	const out = new Float32Array(Math.round(seconds * rate));
	for (let i = 0; i < out.length; i++) out[i] = amplitude * Math.sin((2 * Math.PI * 1000 * (i + phase)) / rate);
	return out;
};
const measure = (parts: Float32Array[], rate = RATE, chunk = 4410) => {
	const meter = createLoudnessMeter(rate);
	for (const part of parts) {
		// In uneven chunks, as an export's blocks come.
		for (let i = 0; i < part.length; i += chunk) {
			const piece = part.subarray(i, i + chunk);
			meter.add([piece, piece]);
		}
	}
	return meter.integrated();
};

describe("loudness meter (ITU BS.1770, EBU Tech 3341 cases)", () => {
	test("a stereo 1 kHz sine at -23 dBFS reads -23 LUFS, at 48 and 44.1 kHz", () => {
		expect(measure([sine(-23, 20)])).toBeCloseTo(-23, 1);
		expect(measure([sine(-23, 20, 44_100)], 44_100)).toBeCloseTo(-23, 1);
		expect(measure([sine(-33, 20)])).toBeCloseTo(-33, 1);
	});

	test("the relative gate: quiet parts 13 dB down do not pull the reading (-36 / -23 / -36 dBFS reads -23)", () => {
		expect(measure([sine(-36, 10), sine(-23, 60), sine(-36, 10)])).toBeCloseTo(-23, 1);
	});

	test("the absolute gate: silence around a tone is left out, and silence alone reads -Infinity", () => {
		const silence = new Float32Array(RATE * 5);
		// Blocks that straddle an edge are partly tone and pass both gates, as BS.1770 counts them: a little under -20.
		const framed = measure([silence, sine(-20, 10), silence]);
		expect(framed).toBeLessThan(-20);
		expect(framed).toBeGreaterThan(-20.2);
		expect(measure([silence])).toBe(-Infinity);
	});

	test("a sound shorter than a block (a click, a pop) reads as loud as it is, and a short silence as silence", () => {
		for (const seconds of [0.05, 0.1, 0.25, 0.39]) expect(measure([sine(-20, seconds)])).toBeCloseTo(-20, 0);
		expect(measure([new Float32Array(RATE / 5)])).toBe(-Infinity);
		expect(createLoudnessMeter(RATE).integrated()).toBe(-Infinity);
	});

	test("a mono part counts in both channels", () => {
		const meter = createLoudnessMeter(RATE);
		meter.add([sine(-23, 20)]);
		expect(meter.integrated()).toBeCloseTo(-23, 1);
	});

	test("the gain to a target, held within ±30 dB, and none for silence", () => {
		expect(loudnessGainDb(-20, -14)).toBe(6);
		expect(loudnessGainDb(-60, -14)).toBe(30);
		expect(loudnessGainDb(-Infinity, -14)).toBe(0);
	});
});

test("at 48 kHz the K-weighting is the ITU table's", async () => {
	const { kWeighting } = await import("./loudness-meter");
	const [shelf, highPass] = kWeighting(48_000);
	expect(shelf.b0).toBeCloseTo(1.53512485958697, 8);
	expect(shelf.b1).toBeCloseTo(-2.69169618940638, 8);
	expect(shelf.b2).toBeCloseTo(1.19839281085285, 8);
	expect(shelf.a1).toBeCloseTo(-1.69065929318241, 8);
	expect(shelf.a2).toBeCloseTo(0.73248077421585, 8);
	expect([highPass.b0, highPass.b1, highPass.b2]).toEqual([1, -2, 1]);
	expect(highPass.a1).toBeCloseTo(-1.99004745483398, 8);
	expect(highPass.a2).toBeCloseTo(0.99007225036621, 8);
});

describe("the gain to a loudness target, through a peak limiter", async () => {
	const { createLoudnessMeter, measureLoudnessGain } = await import("./loudness-meter");
	// A quiet tone with loud bursts; the "limiter" clips at 0.25, so the bursts lose energy after a gain.
	const raw = (() => {
		const out = new Float32Array(RATE * 20);
		for (let i = 0; i < out.length; i++) {
			const burst = i % (RATE / 2) < RATE / 20;
			out[i] = (burst ? 0.5 : 0.04) * Math.sin((2 * Math.PI * 1000 * i) / RATE);
		}
		return out;
	})();
	const block = (data: Float32Array) => ({ length: data.length, numberOfChannels: 2, getChannelData: () => data }) as unknown as AudioBuffer;
	const mix = ({ gain = 1, onMixed }: { gain?: number; onMixed?: (b: AudioBuffer) => void }) => (async function* () {
		for (let i = 0; i < raw.length; i += 4800) {
			const part = raw.slice(i, i + 4800);
			onMixed?.(block(part));
			yield block(part.map((sample) => Math.max(-0.25, Math.min(0.25, sample * gain))));
		}
	})();
	const limitedLoudness = async (gainDb: number) => {
		const meter = createLoudnessMeter(RATE);
		for await (const b of mix({ gain: 10 ** (gainDb / 20) })) meter.add([b.getChannelData(0)]);
		return meter.integrated();
	};

	test("a louder target: the limited mix is measured again and the gain corrected toward the target", async () => {
		const { before, gainDb } = await measureLoudnessGain({ target: -14, sampleRate: RATE, mix });
		const first = -14 - before;
		expect(gainDb).toBeGreaterThan(first);
		const missedFirst = Math.abs(-14 - (await limitedLoudness(first)));
		const missedNow = Math.abs(-14 - (await limitedLoudness(gainDb)));
		expect(missedFirst).toBeGreaterThan(0.5);
		expect(missedNow).toBeLessThan(missedFirst);
	});

	test("a quieter target only lowers the mix: one pass", async () => {
		let passes = 0;
		const counted = (options: Parameters<typeof mix>[0]) => { passes++; return mix(options); };
		const reports: { pass: number; done: number }[] = [];
		const { before, gainDb } = await measureLoudnessGain({ target: -40, sampleRate: RATE, mix: counted, frames: raw.length, onProgress: (p) => reports.push(p) });
		expect(gainDb).toBeCloseTo(-40 - before, 6);
		expect(passes).toBe(1);
		expect(new Set(reports.map((report) => report.pass))).toEqual(new Set([1]));
		expect(reports.at(-1)?.done).toBe(1);
	});

	test("each pass reports how much of the mix it has read, from the start again (#1445)", async () => {
		const reports: { pass: number; done: number }[] = [];
		await measureLoudnessGain({ target: -14, sampleRate: RATE, mix, frames: raw.length, onProgress: (p) => reports.push(p) });
		const passes = [...new Set(reports.map((report) => report.pass))];
		expect(passes.slice(0, 2)).toEqual([1, 2]);
		for (const pass of passes) {
			const done = reports.filter((report) => report.pass === pass).map((report) => report.done);
			// One report per 0.1 s block of the 20 s mix, rising to the whole mix.
			expect(done).toHaveLength(raw.length / 4800);
			expect(done[0]).toBeCloseTo(4800 / raw.length, 9);
			expect(done.at(-1)).toBe(1);
			expect(done.every((value, index) => index === 0 || value > done[index - 1])).toBe(true);
		}
		// The length the export tells it: the frames the mixdown gives for the timeline, at the export's rate.
		const { EXPORT_SAMPLE_RATE, mixFrames } = await import("./audio-mixdown");
		const { TICKS_PER_SECOND } = await import("@/wasm");
		expect(mixFrames({ duration: 2.5 * TICKS_PER_SECOND })).toBe(2.5 * EXPORT_SAMPLE_RATE);
		expect(mixFrames({ duration: 2.5 * TICKS_PER_SECOND, sampleRate: 48_000 })).toBe(120_000);
		// A mix longer than told (a last block past the end) stops at the whole.
		const over: number[] = [];
		await measureLoudnessGain({ target: -40, sampleRate: RATE, mix, frames: raw.length / 2, onProgress: (p) => over.push(p.done) });
		expect(Math.max(...over)).toBe(1);
		// Without the mix's length nothing is reported.
		const none: unknown[] = [];
		await measureLoudnessGain({ target: -14, sampleRate: RATE, mix, onProgress: (p) => none.push(p) });
		expect(none).toEqual([]);
	});
});

describe("a kept mix: decoded once for every loudness pass (#1445)", async () => {
	const { measureLoudnessGain } = await import("./loudness-meter");
	const { createBlockMastering } = await import("./audio-mastering");
	const { TestAudioBuffer } = await import("./__tests__/audio-buffer");
	const CEILING = 10 ** (-1.5 / 20);
	// Quiet speech-like tone with loud bursts, and a silent stretch in the middle, as 0.1 s stereo blocks.
	const tone = Float32Array.from({ length: RATE * 16 }, (_, i) => {
		if (i >= RATE * 8 && i < RATE * 10) return 0;
		const burst = i % (RATE / 2) < RATE / 20;
		return (burst ? 0.5 : 0.04) * Math.sin((2 * Math.PI * 1000 * i) / RATE);
	});
	const signal = (i: number) => tone[i];
	const BLOCK = RATE / 10;
	/** Mixes like mixTimelineAudio: the raw block to onMixed, then the gain and the real peak limiter. */
	const counting = () => {
		let calls = 0;
		const mix = ({ gain = 1, onMixed }: { gain?: number; onMixed?: (block: AudioBuffer) => void }) => (async function* () {
			calls++;
			const master = createBlockMastering(RATE, CEILING);
			for (let start = 0; start < RATE * 16; start += BLOCK) {
				const block = new TestAudioBuffer({ numberOfChannels: 2, length: BLOCK, sampleRate: RATE });
				for (let i = 0; i < BLOCK; i++) block.getChannelData(0)[i] = block.getChannelData(1)[i] = signal(start + i);
				onMixed?.(block);
				for (const channel of [0, 1]) block.getChannelData(channel).forEach((sample, i, data) => { data[i] = sample * gain; });
				await master.process(block);
				yield block as AudioBuffer;
			}
		})();
		return { mix, calls: () => calls };
	};
	const samples = async (blocks: AsyncGenerator<AudioBuffer, void, unknown>) => {
		const out: number[] = [];
		for await (const block of blocks) out.push(...block.getChannelData(0));
		return out;
	};
	const withAudioBuffer = async (run: () => Promise<void>) => {
		const previous = Object.getOwnPropertyDescriptor(globalThis, "AudioBuffer");
		Object.defineProperty(globalThis, "AudioBuffer", { value: TestAudioBuffer, configurable: true, writable: true });
		try {
			await run();
		} finally {
			if (previous) Object.defineProperty(globalThis, "AudioBuffer", previous);
			else Reflect.deleteProperty(globalThis, "AudioBuffer");
		}
	};

	test("a mix that fits is mixed once; the passes and the encoded blocks come from memory, the same as mixing again", () => withAudioBuffer(async () => {
		const again = counting();
		const plain = await measureLoudnessGain({ target: -9, sampleRate: RATE, mix: again.mix });
		// Loud enough that the limiter takes some back: both corrective passes run.
		expect(again.calls()).toBe(3);
		expect(plain.replay).toBeUndefined();

		const once = counting();
		const reports: { pass: number; done: number }[] = [];
		const kept = await measureLoudnessGain({
			target: -9, sampleRate: RATE, mix: once.mix, keep: { bytes: 64 * 1024 * 1024, ceiling: CEILING },
			frames: RATE * 16, onProgress: (p) => reports.push(p),
		});
		expect(once.calls()).toBe(1);
		expect(kept.before).toBe(plain.before);
		// The passes from memory report their progress too, each from the start to the whole mix.
		for (const pass of [1, 2, 3]) {
			const done = reports.filter((report) => report.pass === pass).map((report) => report.done);
			expect(done).toHaveLength(16 * 10);
			expect(done[0]).toBeCloseTo(BLOCK / (RATE * 16), 9);
			expect(done.at(-1)).toBe(1);
		}
		expect(reports.map((report) => report.pass)).toEqual([...reports.map((report) => report.pass)].sort());
		expect(kept.gainDb).toBeCloseTo(plain.gainDb, 6);
		// The encoded pass: the kept mix at the chosen gain is what mixing again would give.
		const gain = 10 ** (kept.gainDb / 20);
		const replayed = await samples(kept.replay!(gain));
		const mixed = await samples(counting().mix({ gain }));
		expect(replayed.length).toBe(mixed.length);
		let worst = 0;
		for (let i = 0; i < mixed.length; i++) worst = Math.max(worst, Math.abs(replayed[i] - mixed[i]));
		expect(worst).toBeLessThan(1e-6);
		// The silent stretch stays silent.
		expect(replayed.slice(RATE * 8, RATE * 10).every((sample) => sample === 0)).toBe(true);
	}));

	test("the budget follows the device's memory, and the encoded replay lets the copy go as it goes", () => withAudioBuffer(async () => {
		const { keptMixBytes } = await import("./loudness-meter");
		expect([keptMixBytes(1), keptMixBytes(4), keptMixBytes(8), keptMixBytes(undefined)].map((bytes) => bytes / 1024 / 1024)).toEqual([16, 32, 48, 32]);
		const once = counting();
		const kept = await measureLoudnessGain({ target: -9, sampleRate: RATE, mix: once.mix, keep: { bytes: 64 * 1024 * 1024, ceiling: CEILING } });
		const gain = 10 ** (kept.gainDb / 20);
		const first = await samples(kept.replay!(gain));
		// Replayed once more, every block is silent: its samples were let go.
		const second = await samples(kept.replay!(gain));
		expect(second.length).toBe(first.length);
		expect(second.every((sample) => sample === 0)).toBe(true);
	}));

	// A guard: it passes before the change too, and fails if the budget is not checked.
	test("a mix too long to keep is mixed again for each pass, with no replay", () => withAudioBuffer(async () => {
		const tight = counting();
		const result = await measureLoudnessGain({ target: -9, sampleRate: RATE, mix: tight.mix, keep: { bytes: 1024 * 1024, ceiling: CEILING } });
		expect(tight.calls()).toBeGreaterThan(1);
		expect(result.replay).toBeUndefined();
	}));
});
