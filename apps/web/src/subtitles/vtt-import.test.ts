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
