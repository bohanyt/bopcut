import { expect, test } from "bun:test";
import { decodeSubtitleFile } from "./decode";

const srt = "1\n00:00:01,000 --> 00:00:02,000\n¿Qué pasó, señor?";

test("a subtitle file is read as UTF-8, as UTF-16 with a mark, and else as Windows-1252", () => {
	expect(decodeSubtitleFile(new TextEncoder().encode(`\ufeff${srt}`))).toBe(srt);
	const units = Uint16Array.from(`\ufeff${srt}`, (letter) => letter.charCodeAt(0));
	const little = new Uint8Array(units.buffer);
	expect(decodeSubtitleFile(little)).toBe(srt);
	expect(decodeSubtitleFile(Uint8Array.from(little, (_, i) => little[i ^ 1]))).toBe(srt);
	expect(decodeSubtitleFile(Uint8Array.from(srt, (letter) => letter.charCodeAt(0)))).toBe(srt);
});
