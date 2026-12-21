import { describe, expect, test } from "bun:test";
import { MicCheck, takeSound } from "./mic-check";

/** The verdict after `seconds` of readings, 20 a second, as the microphone gives them. */
function after(check: MicCheck, seconds: number, peak: number | ((reading: number) => number), from = 0) {
	let verdict = "";
	for (let i = 0; i <= seconds * 20; i++) verdict = check.read(typeof peak === "number" ? peak : peak(i), from + i * 50);
	return verdict;
}

describe("the microphone before a take", () => {
	test("a muted microphone sends exact silence: told within three seconds", () => {
		const check = new MicCheck();
		expect(after(check, 2, 0)).toBe("listening");
		expect(after(check, 1, 0, 2000)).toBe("silent");
		// Unmuted, it goes on listening.
		expect(after(check, 0.1, 0.01, 3100)).toBe("quiet");
	});

	test("room noise alone is not a voice, and a knock is not either", () => {
		expect(after(new MicCheck(), 3, (i) => (i === 10 ? 0.5 : 0.004))).toBe("quiet");
	});

	test("a voice is heard at once, and stays heard while the person pauses", () => {
		const check = new MicCheck();
		expect(after(check, 0.3, 0.2)).toBe("good");
		expect(after(check, 5, 0.003, 400)).toBe("good");
	});

	test("a microphone muted in the middle of a take is told, a pause is not", () => {
		const check = new MicCheck();
		after(check, 1, 0.2);
		// Some microphones cut the noise between sentences to nothing.
		expect(after(check, 4, 0, 1050)).toBe("good");
		expect(after(check, 3, 0, 5100)).toBe("silent");
	});

	test("too loud is told while it lasts and for a moment after", () => {
		const check = new MicCheck();
		expect(after(check, 1, (i) => (i % 4 === 0 ? 1 : 0.6))).toBe("loud");
		expect(after(check, 2, 0.3, 1050)).toBe("loud");
		expect(after(check, 2, 0.3, 3100)).toBe("good");
	});
});

describe("a finished take", () => {
	const RATE = 48_000;
	const tone = (seconds: number, size: number) => Int16Array.from({ length: seconds * RATE }, (_, i) =>
		Math.max(-32768, Math.min(32767, Math.round(Math.sin(i / 20) * size * 32767))));

	test("its levels go on over the pieces it arrived in", () => {
		const { levels } = takeSound([tone(0.5, 0.2), new Int16Array(RATE / 2), tone(0.5, 0.4)], RATE);
		const at = (seconds: number) => Math.round(levels.amplitudes[Math.floor((seconds * RATE) / levels.bucketSize)] * 10) / 10;
		expect([at(0.25), at(0.75), at(1.25)]).toEqual([0.2, 0, 0.4]);
		expect(levels.amplitudes.length).toBe(Math.ceil((1.5 * RATE) / levels.bucketSize));
	});

	test("one that broke at the top is too loud, one nobody can hear is soft", () => {
		expect(takeSound([tone(1, 0.5)], RATE).problem).toBeNull();
		expect(takeSound([tone(1, 1.6)], RATE).problem).toBe("loud");
		expect(takeSound([tone(1, 0.02)], RATE).problem).toBe("quiet");
		// A single knock on the desk.
		expect(takeSound([tone(1, 0.5), new Int16Array(40).fill(32767), tone(1, 0.5)], RATE).problem).toBeNull();
	});
});
