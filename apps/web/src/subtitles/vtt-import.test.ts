import { expect, test } from "bun:test";
import { parseSubtitleFile } from "./parse";

const vtt = [
	"﻿WEBVTT",
	"",
	"NOTE made by a test",
	"",
	"STYLE",
	"::cue { color: yellow }",
	"",
	"1",
	"00:00:01.000 --> 00:00:02.500 align:start line:90%",
	"Halo semua",
	"",
	"00:03.000 --> 00:04.250",
	"<v Bohan>Dua</v> baris",
	"di sini",
	"",
	"00:00:05.000 --> 00:00:04.000",
	"Waktunya terbalik",
].join("\r\n");

test("a WebVTT file imports like SRT: text and timing, comments and styling left out", () => {
	const result = parseSubtitleFile({ fileName: "talk.VTT", input: vtt });
	expect(result.captions).toEqual([
		{ text: "Halo semua", startTime: 1, duration: 1.5 },
		{ text: "Dua baris\ndi sini", startTime: 3, duration: 1.25 },
	]);
	expect(result.skippedCueCount).toBe(1);
});

test("a .vtt file without the WEBVTT header gives no cues", () => {
	expect(parseSubtitleFile({ fileName: "talk.vtt", input: "00:00:01.000 --> 00:00:02.000\nHalo" }).captions).toEqual([]);
});

const timed = (cue: string) => `WEBVTT\n\n00:00:00.500 --> 00:00:02.000\n${cue}\n`;

test("inline word times are kept, from the cue's start (#1133)", () => {
	const [caption] = parseSubtitleFile({ fileName: "talk.vtt", input: timed("oke<00:00:00.780> kita<00:00:01.140> mulai") }).captions;
	expect(caption.text).toBe("oke kita mulai");
	expect(caption.words?.map(({ text, start, end, approximate }) => [text, +start.toFixed(6), +end.toFixed(6), approximate])).toEqual([
		["oke", 0, 0.28, undefined],
		["kita", 0.28, 0.64, undefined],
		["mulai", 0.64, 1.5, undefined],
	]);
});

test("a timed piece of several words spreads them over its span, marked approximate", () => {
	const [caption] = parseSubtitleFile({ fileName: "talk.vtt", input: timed("oke<00:00:01.000> kita mulai") }).captions;
	expect(caption.words?.map(({ text, start, end, approximate }) => [text, +start.toFixed(6), +end.toFixed(6), approximate])).toEqual([
		["oke", 0, 0.5, undefined],
		["kita", 0.5, 1, true],
		["mulai", 1, 1.5, true],
	]);
});

test("a cue without inline times has no words, so they are spread evenly as before", () => {
	expect(parseSubtitleFile({ fileName: "talk.vtt", input: timed("oke kita mulai") }).captions[0].words).toBeUndefined();
});
