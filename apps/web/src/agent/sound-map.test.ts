import { expect, test } from "bun:test";
import { isLaugh, packSounds, SOUND_RATE, soundListener, type SoundSpan, withLaughs } from "./sound-map";

/** Made-up sound: a voice is a tone of 180 Hz with overtones, noise is no voice, and the rest is a very soft hiss. */
function sound(length: number, parts: { from: number; to: number; loud: number; as?: "voice" | "noise" }[]): Uint8Array {
	const samples = new Int16Array(length * SOUND_RATE);
	let seed = 7;
	const hiss = () => { seed = (seed * 48271) % 2147483647; return (seed / 2147483647) * 2 - 1; };
	samples.forEach((_, i) => {
		const time = i / SOUND_RATE, part = parts.find(({ from, to }) => time >= from && time < to);
		const tone = [1, 0.6, 0.4, 0.2].reduce((sum, share, n) => sum + share * Math.sin(2 * Math.PI * 180 * (n + 1) * time), 0) / 2;
		samples[i] = Math.round(32767 * (part ? part.loud * (part.as === "noise" ? hiss() : tone) : 0.001 * hiss()));
	});
	return new Uint8Array(samples.buffer);
}
const word = (start: number, end: number, text = "kata") => ({ start, end, text });
/** Heard in pieces of an odd length, as a pipe gives them. */
const hear = (bytes: Uint8Array, words: { start: number; end: number }[], from = 0) => {
	const listener = soundListener(words, from);
	for (let at = 0; at < bytes.length; at += 4097) listener.add(bytes.subarray(at, at + 4097));
	return listener.heard();
};
const near = (span: SoundSpan | undefined, start: number, end: number) => !!span && Math.abs(span.start - start) < 0.1 && Math.abs(span.end - end) < 0.1;

test("silence, a voice nobody wrote down and its loudness are told apart; a click, noise and what is said are not named", () => {
	const words = [word(0, 2), word(8, 10)];
	const { spans, music } = hear(sound(16, [{ from: 0, to: 2, loud: 0.1 }, { from: 3.5, to: 4.7, loud: 0.4 }, { from: 6, to: 6.2, loud: 0.1 }, { from: 8, to: 10, loud: 0.1 }, { from: 10.5, to: 11.5, loud: 0.1 }, { from: 12, to: 13, loud: 0.1, as: "noise" }]), words);
	expect(music).toBe(false);
	expect(spans.map(({ kind, loud }) => [kind, !!loud])).toEqual([["silent", false], ["voice", true], ["silent", false], ["silent", false], ["voice", false], ["silent", false]]);
	expect([near(spans[1], 3.5, 4.7), near(spans[4], 10.5, 11.5), near(spans[0], 2, 3.5), near(spans.at(-1), 13, 16)]).toEqual([true, true, true, true]);
	// From the middle of a file on, its times are still the file's.
	expect(near(hear(sound(4, [{ from: 1, to: 2, loud: 0.3 }]), [], 100).spans.find(({ kind }) => kind === "voice"), 101, 102)).toBe(true);
	expect(hear(new Uint8Array(0), []).spans).toEqual([]);
});

test("short breaks in a laugh do not split it, and a tune under everything is told", () => {
	const laugh = Array.from({ length: 6 }, (_, i) => ({ from: 3 + i * 0.25, to: 3 + i * 0.25 + 0.15, loud: 0.2 }));
	const voices = hear(sound(8, [{ from: 0, to: 2, loud: 0.1 }, ...laugh]), [word(0, 2)]).spans.filter(({ kind }) => kind === "voice");
	expect([voices.length, near(voices[0], 3, 4.4)]).toEqual([1, true]);
	expect(hear(sound(40, [{ from: 0, to: 40, loud: 0.1 }]), [word(0, 2)]).music).toBe(true);
});

test("written laughter is known, and what only looks like it is not", () => {
	expect(["Hahaha!", "wkwkwk,", "hehe", "Wahahaha", "hihihi", "[laughter]", "(tertawa)", "[tawa kecil]", "ahaha"].map(isLaugh)).toEqual(Array(9).fill(true));
	expect(["ha", "hai", "hah?", "tertawa", "laugh", "haha-nya", "wk", "kakak", "[music]"].map(isLaugh)).toEqual(Array(9).fill(false));
});

test("a laugh takes the voice beside its word, and leaves one that is further off", () => {
	const spans: SoundSpan[] = [{ start: 1, end: 2.5, kind: "voice", loud: true }, { start: 3, end: 5, kind: "silent" }, { start: 6, end: 7, kind: "voice" }];
	expect(withLaughs(spans, [word(0, 0.5), word(2.6, 2.9, "wkwkwk"), word(3, 3.2, "haha")])).toEqual([
		{ start: 1, end: 3.2, kind: "laugh", word: "wkwkwk", loud: true }, { start: 3, end: 5, kind: "silent" }, { start: 6, end: 7, kind: "voice" }]);
	expect(withLaughs(spans, [word(0, 0.5)])).toEqual(spans);
});

test("the answer names each place with the words around it, and says where to read on when it is long", () => {
	const words = [word(0, 1, "kok"), word(1, 2, "bisa?"), word(5, 6, "gila")], spans: SoundSpan[] = [{ start: 2.1, end: 3.4, kind: "voice", loud: true }, { start: 3.5, end: 4.8, kind: "silent" }];
	const answer = packSounds([{ name: "talk.mp4", spans, words }], { mode: "source" });
	expect(answer).toContain("# 0 laugh, 1 voice without words, 1 silent");
	expect(answer).toContain("2.1-3.4 voice, no words, loud | kok bisa? > gila\n3.5-4.8 silent\n");
	expect(answer).not.toContain("talk.mp4");
	expect(packSounds([{ name: "a.mp4", spans, words }, { name: "b.mp4", spans, words, music: true }], { mode: "timeline", from: 3 })).toMatch(/voice, no words, loud \(a\.mp4\)[^]*# b\.mp4: Music or a hum/);
	// Every place exactly once, over as many answers as it takes.
	const many = Array.from({ length: 1500 }, (_, i): SoundSpan => ({ start: i * 5, end: i * 5 + 2, kind: i % 2 ? "voice" : "silent" })), seen: number[] = [];
	let from: number | undefined = 0, answers = 0;
	while (from !== undefined && answers++ < 20) {
		const part = packSounds([{ name: "a", spans: many, words }], { mode: "source", from });
		expect(new TextEncoder().encode(part).length).toBeLessThan(19_500);
		seen.push(...part.split("\n").filter((line) => /^\d/.test(line)).map((line) => Number.parseFloat(line)));
		const on = part.match(/from=([\d.]+)\./);
		from = on ? Number(on[1]) : undefined;
	}
	expect(answers).toBeGreaterThan(1);
	expect(seen).toEqual(many.map(({ start }) => start));
});
