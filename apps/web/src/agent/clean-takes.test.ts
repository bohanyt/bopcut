import { describe, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { SourceWord } from "@/media/words";
import { CURRENT_PROJECT_VERSION } from "@/services/storage/migrations";
import { audio, fixture } from "@/timeline/__tests__/compound-fixtures";
import { handleCli } from "./cli-api";
import { TICKS_PER_SECOND } from "@/wasm";
import { CLEAN_TAKES_LOUDNESS, CLEAN_TAKES_PEAK, cleanTakesNotes, readCleanTakesPlan, renderVerifyAudio, type Scan, type VerifyWords } from "./clean-takes-server";
import { breathBefore, type CleanLine, DEFAULT_CLEAN_TAKES_OPTIONS, EDGE_FADE, planCleanTakes, SPLICE_FADE, splitUnheard, type TakeSound, unwordedSpeech, VERIFY_CONTEXT, VERIFY_GAP, verifyLayout, verifyLine } from "./clean-takes";
import type { FrameLoudness } from "./span-loudness";
import { mapPhrases, type TranscriptClip } from "./packed-transcript";
import { scriptLines } from "./script-lines";

/** Words from "text@start" pairs, each 0.3 s long. */
function said(...parts: string[]): SourceWord[] {
	return parts.flatMap((part) => {
		const [text, at] = part.split("@");
		const start = Number(at);
		return text.split(" ").map((word, index) => ({ text: word, start: start + index * 0.4, end: start + index * 0.4 + 0.3 }));
	});
}

/** Every 0.1 s for `seconds`: speech peaks at -6 dBTP, and `peak(time)` where it gives one (time is the frame's middle). */
function frames(seconds: number, peak: (middle: number) => number | undefined): FrameLoudness {
	const times = Array.from({ length: Math.round(seconds * 10) }, (_, index) => (index + 1) / 10);
	return { times, momentary: times.map(() => -20), peaks: times.map((time) => peak(Math.round((time - 0.05) * 100) / 100) ?? -6) };
}

/** A clip on the timeline that keeps `sourceStart..sourceEnd` of its media, at `start`. */
function clip(id: string, mediaId: string, words: SourceWord[], { start, sourceStart, sourceEnd }: { start: number; sourceStart: number; sourceEnd: number }): TranscriptClip {
	const end = start + sourceEnd - sourceStart;
	return { id, name: id, media: `${mediaId}.wav`, mediaId, start, end, sourceStart, sourceEnd, known: true, phrases: mapPhrases(words, start, end, sourceStart, undefined, false) };
}

const script = scriptLines([
	"A01. Kamu pengen main game ini?",
	"A02. Ternyata ada caranya.",
	"A03. Tapi belum ada buktinya.",
	"A04. Baris ini tidak direkam.",
	"A05. It doesn't have an Xbox.",
	"A06. No, no, that is wrong.",
].join("\n"));

// Take 1: A01 begun twice (the first stops early), a filler, A02 with "ada" said twice, then A05 with a restart.
const take1 = said("kamu pengen main@0", "eh@1.5", "kamu pengen main game ini@3", "ternyata ada ada caranya@7", "it doesn't have@12", "doesn't have an Xbox@13.5", "no no that is wrong@17");
// Take 2: the person already cut its start (a first A03 at 2 s) out of the clip; the clip keeps 10..20 s.
const take2 = said("tapi belum ada buktinya@2", "tapi belum ada bukti@12");
const clips = [
	clip("c1", "m1", take1, { start: 0, sourceStart: 0, sourceEnd: 20 }),
	clip("c2", "m2", take2, { start: 20, sourceStart: 10, sourceEnd: 20 }),
];

describe("clean takes", () => {
	const plan = planCleanTakes({ lines: script, clips });
	const line = (code: string) => plan.lines.find((entry) => entry.code === code)!;

	test("picks the last complete reading of each line, and says which lines have none", () => {
		expect(plan.lines.map(({ code, status, takes }) => [code, status, takes])).toEqual([
			["A01", "clean", 2], ["A02", "clean", 1], ["A03", "clean", 1], ["A04", "missing", 0], ["A05", "clean", 1], ["A06", "clean", 1],
		]);
		expect(line("A01").said).toBe("kamu pengen main game ini");
		// Lead and tail never reach into the neighbouring words.
		expect(line("A01").spans).toEqual([{ clip: "c1", mediaId: "m1", media: "m1.wav", sourceStart: 2.92, sourceEnd: 5.05 }]);
	});

	test("lists every reading of a line read more than once, and uses another one when asked", () => {
		expect(line("A01")).toMatchObject({ reading: 2, readings: [
			{ reading: 1, at: 0, complete: false, said: "kamu pengen main" },
			{ reading: 2, at: 3, complete: true, said: "kamu pengen main game ini" },
		] });
		expect(line("A02")).not.toHaveProperty("readings");
		const first = planCleanTakes({ lines: script, clips, options: { ...DEFAULT_CLEAN_TAKES_OPTIONS, takes: { A01: 1 } } });
		const a01 = first.lines.find((entry) => entry.code === "A01")!;
		expect(a01).toMatchObject({ status: "partial", reading: 1, said: "kamu pengen main", missing: ["game", "ini"] });
		expect(a01.spans[0].sourceStart).toBeLessThan(1);
		expect(first.lines.find((entry) => entry.code === "A02")!.said).toBe(line("A02").said);
		const pick = (takes: Record<string, number>) => () => planCleanTakes({ lines: script, clips, options: { ...DEFAULT_CLEAN_TAKES_OPTIONS, takes } });
		expect(pick({ A99: 1 })).toThrow("The script has no line A99");
		expect(pick({ A02: 2 })).toThrow("Line A02 has 1 reading: choose A02=1.");
		expect(pick({ A01: 3 })).toThrow("Line A01 has 2 readings: choose A01=1 to A01=2.");
		expect(pick({ A04: 1 })).toThrow("Line A04 has no reading in the takes.");
	});

	test("a word said twice in a row is cut to its last reading, in two spans; the script's own repeat stays", () => {
		expect(line("A02")).toMatchObject({ said: "ternyata caranya".replace(" ", " ada "), repeats: ["ada"] });
		expect(line("A02").spans).toHaveLength(2);
		expect(line("A05")).toMatchObject({ said: "it doesn't have an Xbox", repeats: ["doesn't have"] });
		expect(line("A05").spans.map(({ sourceStart }) => sourceStart)).toEqual([11.92, 13.42]);
		expect(line("A06")).not.toHaveProperty("repeats");
		expect(line("A06").said).toBe("no no that is wrong");
	});

	test("never brings back what the person cut out, and matches a suffix-less word", () => {
		expect(line("A03")).toMatchObject({ said: "tapi belum ada bukti", spans: [{ clip: "c2", mediaId: "m2" }] });
		expect(line("A03").spans[0].sourceStart).toBeGreaterThanOrEqual(10);
		expect(line("A03")).not.toHaveProperty("missing");
	});

	test("a line read across two recordings keeps one line with a piece from each, joined in the captions", () => {
		// The person stopped the first recording after "satu dua" and read the rest in a second one.
		const split = planCleanTakes({
			lines: scriptLines(["C01. Satu dua tiga empat lima.", "C02. Enam tujuh."].join("\n")),
			clips: [
				clip("r1", "m1", said("satu dua@8"), { start: 0, sourceStart: 0, sourceEnd: 10 }),
				clip("r2", "m2", said("tiga empat lima@1", "enam tujuh@4"), { start: 10, sourceStart: 0, sourceEnd: 6 }),
			],
		});
		const [joined, next] = split.lines;
		expect(joined).toMatchObject({ code: "C01", status: "clean", said: "satu dua tiga empat lima" });
		expect(joined.spans.map(({ clip, mediaId }) => [clip, mediaId])).toEqual([["r1", "m1"], ["r2", "m2"]]);
		expect(next.spans.map(({ mediaId }) => mediaId)).toEqual(["m2"]);
		const elements = split.ops.map((op) => op.element as Record<string, unknown> & { agent_id: string });
		const pieces = elements.filter((element) => /^clean-C01-\d$/.test(element.agent_id));
		// Each piece is its recording trimmed to the span, so trimming one back leaves room to extend the other.
		expect(pieces.map(({ mediaId, trimStart, duration }) => ({ mediaId, trimStart, duration }))).toEqual(
			joined.spans.map(({ mediaId, sourceStart, sourceEnd }) => ({ mediaId, trimStart: sourceStart, duration: round(sourceEnd - sourceStart) })),
		);
		expect(pieces.map(({ params }) => params)).toEqual([{ fadeIn: EDGE_FADE, fadeOut: SPLICE_FADE }, { fadeIn: SPLICE_FADE, fadeOut: EDGE_FADE }]);
		expect(pieces[1].start).toBe(round(Number(pieces[0].start) + Number(pieces[0].duration)));
		const caption = elements.find((element) => element.agent_id === "clean-cap-C01")!.caption as { text: string; words: { text: string; start: number }[] };
		expect(caption.text).toBe("satu dua tiga empat lima");
		// The second recording's words follow the first piece in the captions.
		const tiga = caption.words.find((word) => word.text === "tiga")!;
		expect(tiga.start).toBeGreaterThanOrEqual(Number(pieces[1].start));
	});

	test("a reading that misses words is partial and names them", () => {
		const partial = planCleanTakes({ lines: scriptLines("B01. Satu dua tiga empat lima enam."), clips: [clip("c3", "m3", said("satu dua tiga empat@0"), { start: 0, sourceStart: 0, sourceEnd: 5 })] });
		expect(partial.lines[0]).toMatchObject({ status: "partial", missing: ["lima", "enam"] });
	});

	test("the draft lays the lines back to back on a new track, with captions of the words said", () => {
		const adds = plan.ops.filter((op) => (op.track as { name: string }).name === DEFAULT_CLEAN_TAKES_OPTIONS.track).map((op) => op.element as Record<string, number | string>);
		expect(adds.map((element) => element.agent_id)).toEqual(["clean-A01", "clean-A02-1", "clean-A02-2", "clean-A03", "clean-A05-1", "clean-A05-2", "clean-A06"]);
		// Each piece starts where the one before ends; lines are 0.3 s apart.
		expect(adds[0]).toMatchObject({ start: 0, duration: 2.13, trimStart: 2.92, mediaId: "m1" });
		// A line in one piece fades softly at its edges; pieces of a spliced line fade where they meet.
		expect(adds[0]).toMatchObject({ params: { fadeIn: EDGE_FADE, fadeOut: EDGE_FADE } });
		expect(adds[1]).toMatchObject({ params: { fadeIn: EDGE_FADE, fadeOut: SPLICE_FADE } });
		expect(adds[2]).toMatchObject({ params: { fadeIn: SPLICE_FADE, fadeOut: EDGE_FADE } });
		expect(adds[1].start).toBe(2.43);
		expect(adds[2].start).toBe(round(2.43 + Number(adds[1].duration)));
		const caption = plan.ops.find((op) => (op.element as { agent_id: string }).agent_id === "clean-cap-A02")!.element as { start: number; caption: { text: string; words: { text: string; start: number }[] } };
		expect(caption.start).toBe(2.43);
		expect(caption.caption.text).toBe("ternyata ada caranya");
		expect(caption.caption.words.map(({ start }) => start)).toEqual(caption.caption.words.map(({ start }) => start).sort((a, b) => a - b));
		expect(plan.duration).toBeGreaterThan(0);
	});
});

const round = (value: number) => Math.round(value * 1000) / 1000;

describe("hearing the clean lines again", () => {
	const heard = (text: string) => text.split(" ").map((word) => ({ text: word }));

	test("against what the plan keeps: a word group heard twice, words heard on top, fillers, kept words not heard", () => {
		expect(verifyLine("ternyata ada caranya", heard("ternyata ada ada caranya"))).toEqual({ said: "ternyata ada ada caranya", repeats: ["ada"] });
		// A cut-off restart the first words missed, and a comment after the line.
		expect(verifyLine("it doesn't have an Xbox", heard("it doesn it doesn't have an Xbox"))).toMatchObject({ extra: ["it", "doesn"] });
		expect(verifyLine("tapi belum ada buktinya", heard("tapi belum ada buktinya oke ulang"))).toMatchObject({ extra: ["oke", "ulang"] });
		expect(verifyLine("ini baris kedua", heard("eh ini baris kedua"))).toEqual({ said: "eh ini baris kedua", fillers: ["eh"] });
		// A kept word cut off at a splice is not heard.
		expect(verifyLine("satu dua tiga empat", heard("satu tiga empat"))).toEqual({ said: "satu tiga empat", missing: ["dua"] });
		// The plan's own repeat, suffixes and punctuation are no mistakes; nothing heard misses every word.
		expect(verifyLine("no no that is wrong", heard("No, no, that is wrong."))).toEqual({ said: "No, no, that is wrong." });
		expect(verifyLine("lihat rumah itu", heard("lihat rumahnya itu"))).toEqual({ said: "lihat rumahnya itu" });
		expect(verifyLine("satu dua", [])).toEqual({ said: "", missing: ["satu", "dua"] });
	});

	test("a kept word heard as another word is told apart from a word heard on top (how the recogniser spells it)", () => {
		// What the narrator added to the script stays kept; a loanword spelled another way is a difference, not a leftover.
		expect(verifyLine("delapan hari kemudian, tanggal 27, satu proyek fans udah dicap", heard("8 hari kemudian, tanggal 27, satu project fans udah dicapai.")))
			.toEqual({ said: "8 hari kemudian, tanggal 27, satu project fans udah dicapai.", differ: [{ kept: "proyek", heard: "project" }, { kept: "dicap", heard: "dicapai" }] });
	});

	test("a kept word not heard is clipped by the cut only when the audio around the piece has it", () => {
		expect(splitUnheard(["kok", "lima"], heard("kenapa Microsoft kok"))).toEqual({ cut: ["kok"], unclear: ["lima"] });
	});

	test("lays the lines with pieces back to back, a gap apart", () => {
		const line = (code: string, ...lengths: number[]): CleanLine => ({ code, text: code, status: "clean", takes: 1,
			spans: lengths.map((length) => ({ clip: "c", mediaId: "m", media: "m", sourceStart: 1, sourceEnd: 1 + length })) });
		const layout = verifyLayout([line("A01", 1.5), { ...line("A02"), status: "missing", takes: 0 }, line("A03", 0.5, 0.75)]);
		expect(layout.map(({ line: { code }, start, end }) => [code, start, end])).toEqual([["A01", 0, 1.5], ["A03", 1.5 + VERIFY_GAP, 2.75 + VERIFY_GAP]]);
	});

	const ffmpeg = Bun.which("ffmpeg");
	test.skipIf(!ffmpeg)("renders the pieces one after another with the gaps, at the recogniser's rate", async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "clean-verify-"));
		try {
			const file = path.join(dir, "take.wav");
			expect(Bun.spawnSync([ffmpeg!, "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=f=300:d=3:sample_rate=44100", "-ac", "2", file]).exitCode).toBe(0);
			const audio = await renderVerifyAudio([[{ file, start: 0.5, end: 1.5 }], [{ file, start: 1, end: 1.5 }, { file, start: 2, end: 2.5 }]], AbortSignal.timeout(30_000), [ffmpeg!]);
			const mp3 = path.join(dir, "verify.mp3");
			await fs.writeFile(mp3, audio);
			const pcm = Bun.spawnSync([ffmpeg!, "-hide_banner", "-loglevel", "error", "-i", mp3, "-f", "s16le", "-ac", "1", "-ar", "16000", "-"]).stdout;
			expect(Math.abs(pcm.length / 2 / 16000 - (1 + VERIFY_GAP + 1))).toBeLessThan(0.1);
		} finally {
			await fs.rm(dir, { recursive: true, force: true });
		}
	});
});

describe("notes to listen through", () => {
	test("one over each line to check, on its pieces, and one at each splice; a frame that keeps a note gets none", () => {
		const placements = [
			{ code: "A01", start: 0, end: 2, splices: [], agentIds: ["clean-A01"] },
			{ code: "A02", start: 2.3, end: 5, splices: [3.5], agentIds: ["clean-A02-1", "clean-A02-2"] },
			{ code: "A03", start: 5.3, end: 7, splices: [5.8, 6.4], agentIds: ["clean-A03-1", "clean-A03-2", "clean-A03-3"] },
		];
		expect(cleanTakesNotes(placements, [{ code: "A02", reasons: ["heard twice: ada", "heard a filler: eh"] }], { fps: 30, taken: [5.81] })).toEqual([
			{ op: "note", text: "Clean takes · A02: heard twice: ada; heard a filler: eh", start: 2.3, end: 5, match: [{ agentId: "clean-A02-1" }, { agentId: "clean-A02-2" }] },
			{ op: "note", text: "Clean takes · A02: splice, listen here", start: 3.5 },
			{ op: "note", text: "Clean takes · A03: splice 2 of 2, listen here", start: 6.4 },
		]);
	});
});

describe("sound no word covers", () => {
	test("is what is neither a pause nor a word (a little wider), in pieces long enough to hear", () => {
		const words = [{ start: 1, end: 1.5 }, { start: 2.5, end: 3 }];
		// Sound from 0.5 to 3.2 with a pause 1.6..1.9: 1.9..2.42 has no word over it (a cut-off "ex—").
		expect(unwordedSpeech({ start: 0.5, end: 3.2 }, [[0, 0.5], [1.6, 1.9], [3.2, 9]], words)).toEqual([
			{ at: 0.5, seconds: 0.42 }, { at: 1.9, seconds: 0.52 },
		]);
		expect(unwordedSpeech({ start: 0.9, end: 3.1 }, [[0, 0.95], [1.55, 2.45], [3.05, 9]], words)).toEqual([]);
	});
});

describe("breaths", () => {
	// A word at 2 s; a pause until 1.3 s, then sound up to the word.
	const quiet = frames(4, (middle) => middle > 1.3 && middle < 1.95 ? -30 : undefined);
	const word = { start: 2, end: 2.5 };
	test("the quiet sound right before a word is a breath, kept from just before it", () => {
		expect(breathBefore({ wordStart: 2, from: 0.65, pauses: [[0.5, 1.3]], words: [word], frames: quiet, speechPeak: -6 })).toEqual({ start: 1.25, end: 1.92 });
	});
	test("never sound as loud as speech (a cut-off restart), sound going since before, or sound that ends long before the word", () => {
		const loud = frames(4, (middle) => middle > 1.3 && middle < 1.95 ? -12 : undefined);
		expect(breathBefore({ wordStart: 2, from: 0.65, pauses: [[0.5, 1.3]], words: [word], frames: loud, speechPeak: -6 })).toBeNull();
		// No pause in reach: the sound runs on from before (into the word before, or longer than a breath).
		expect(breathBefore({ wordStart: 2, from: 0.65, pauses: [], words: [word], frames: quiet, speechPeak: -6 })).toBeNull();
		expect(breathBefore({ wordStart: 2, from: 1.4, pauses: [[0.5, 1.3]], words: [word], frames: quiet, speechPeak: -6 })).toBeNull();
		// A pause again from 1.5 s: the sound ends half a second before the word.
		expect(breathBefore({ wordStart: 2, from: 0.65, pauses: [[0.5, 1.3], [1.5, 1.95]], words: [word], frames: quiet, speechPeak: -6 })).toBeNull();
	});
	test("kept: each line starts with its breath; a loud sound before a line stays out", () => {
		const lines = scriptLines("A01. Halo semua.\nA02. Ini baris kedua.");
		const take = [clip("c1", "m1", said("halo semua@1", "ini baris kedua@3"), { start: 0, sourceStart: 0, sourceEnd: 5 })];
		// A breath 0.5..0.92 before A01; before A02 a sound only 4 dB under the speech.
		const sound = new Map<string, TakeSound>([["m1", { pauses: [[0, 0.5], [1.7, 2.5]],
			frames: frames(5, (middle) => middle > 0.5 && middle < 0.95 ? -30 : middle > 2.5 && middle < 2.95 ? -10 : undefined) }]]);
		const kept = planCleanTakes({ lines, clips: take, options: { ...DEFAULT_CLEAN_TAKES_OPTIONS, breath: "keep" }, sound });
		expect(kept.lines.map((line) => [line.spans[0].sourceStart, line.breath])).toEqual([[0.45, { at: 0.45, seconds: 0.47 }], [2.92, undefined]]);
		// The caption shows with the first word (0.55 s into the line), not with the breath.
		const caption = kept.ops.find((op) => (op.element as { agent_id: string }).agent_id === "clean-cap-A01")!.element as { start: number; duration: number; caption: { words: { start: number }[] } };
		expect([caption.start, caption.caption.words[0].start]).toEqual([0.47, 0.08]);
		const piece = kept.ops.find((op) => (op.element as { agent_id: string }).agent_id === "clean-A01")!.element as { duration: number };
		expect(caption.duration).toBe(Math.round((piece.duration - 0.47) * 1000) / 1000);
		// Cut, the default: the same sound, each line just before its first word.
		const cut = planCleanTakes({ lines, clips: take, sound });
		expect(cut.lines.map((line) => [line.spans[0].sourceStart, line.breath])).toEqual([[0.92, undefined], [2.92, undefined]]);
	});
});

describe("clean-takes on a saved project", () => {
	test("reads the script and the takes' words, writes the plan and answers ops and lines to check", async () => {
		const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "clean-takes-"));
		const data = process.env.BOPENCUT_DATA;
		process.env.BOPENCUT_DATA = workspace;
		const call = (query: Record<string, string>) => handleCli(new Request(
			`http://127.0.0.1:3100/api/agent/cli/clean-takes?${new URLSearchParams(query)}`), "clean-takes", workspace);
		try {
			const project = path.join(workspace, "projects", "demo");
			const metadata = path.join(project, "media", "_metadata");
			await fs.mkdir(metadata, { recursive: true });
			const [root] = fixture();
			root.tracks.main.elements = [];
			root.tracks.overlay = [];
			const { params: _params, ...take } = audio("voice", 0, 10);
			const tracks = { ...root.tracks, audio: [{ ...root.tracks.audio[0], elements: [take] }] };
			await fs.writeFile(path.join(project, "project.json"), JSON.stringify({ version: CURRENT_PROJECT_VERSION,
				metadata: { id: "demo", name: "Saved fixture" }, scenes: [{ ...root, tracks }], currentSceneId: root.id }));
			await fs.writeFile(path.join(metadata, "media-voice.json"), JSON.stringify({ name: "Voice 1", type: "audio", duration: 10,
				words: said("halo semua@0.5", "halo semua selamat datang@2", "ini baris kedua@5") }));
			expect((await (await call({ projectId: "demo" })).json()).error).toContain("no script yet");
			await fs.mkdir(path.join(workspace, "scripts"), { recursive: true });
			await fs.writeFile(path.join(workspace, "scripts", "demo.md"), "# Part 1\nA01. Halo semua, selamat datang.\nA02. Ini baris kedua.\nA03. Baris yang belum direkam.");

			const result = await (await call({ projectId: "demo", gap: "0.5" })).json();
			expect(result).toMatchObject({ projectId: "demo", file: "clean-takes/demo.json", lines: 3, clean: 2, partial: 0, missing: ["A03"] });
			expect(result.check).toEqual([{ code: "A03", reasons: ["no reading found"] }]);
			expect(result.lineDetails[0]).toMatchObject({ code: "A01", takes: 2, said: "halo semua selamat datang", spans: [{ mediaId: "media-voice", media: "Voice 1" }] });
			const adds = result.ops.filter((op: { track: { name: string } }) => op.track.name === "Narration").map((op: { element: unknown }) => op.element);
			expect(adds).toMatchObject([{ agent_id: "clean-A01", mediaId: "media-voice", start: 0 }, { agent_id: "clean-A02", mediaId: "media-voice" }]);
			expect(adds[1].start).toBe(Math.round((adds[0].duration + 0.5) * 1000) / 1000);
			const stored = JSON.parse(await fs.readFile(path.join(workspace, "clean-takes", "demo.json"), "utf8"));
			expect(stored.ops).toEqual(result.ops);
			// Made again: the clean lines of the last plan (their agent ids) are replaced in the same draft.
			const earlier = { ...take, id: "earlier", agentId: "clean-A01", startTime: take.startTime + take.duration };
			await fs.writeFile(path.join(project, "project.json"), JSON.stringify({ version: CURRENT_PROJECT_VERSION,
				metadata: { id: "demo", name: "Saved fixture" },
				scenes: [{ ...root, tracks: { ...tracks, audio: [...tracks.audio, { ...tracks.audio[0], id: "t-clean", name: "Narration", elements: [earlier] }] } }],
				currentSceneId: root.id }));
			const again = await (await call({ projectId: "demo" })).json();
			expect(again.ops[0]).toEqual({ op: "delete", match: { agentId: "clean-A01" } });
			expect(again.ops.filter((op: { op: string }) => op.op === "delete")).toHaveLength(1);
			// The piece it replaces is no take: the same readings, from the take itself.
			expect(again.lineDetails[0]).toMatchObject({ takes: 2, spans: [{ clip: take.id }] });
			// Without captions, and refused options.
			const plain = await (await call({ projectId: "demo", captions: "0", track: "VO clean" })).json();
			expect(plain.ops.filter((op: { op: string }) => op.op === "add").every((op: { track: { name: string } }) => op.track.name === "VO clean")).toBe(true);
			// Another reading of A01, chosen by its number.
			const firstReading = await (await call({ projectId: "demo", take: "A01=1" })).json();
			expect(firstReading.lineDetails[0]).toMatchObject({ status: "partial", reading: 1, said: "halo semua", missing: ["selamat", "datang"] });
			expect((await (await call({ projectId: "demo", take: "A09=1" })).json()).error).toContain("no line A09");
			for (const take of ["A01=x", "A01=0", "A01", "A01=1,A01=2"]) expect((await call({ projectId: "demo", take })).status).toBe(400);
			expect((await call({ projectId: "demo", breath: "maybe" })).status).toBe(400);
			expect((await call({ projectId: "demo", gap: "-1" })).status).toBe(400);
			expect((await call({})).status).toBe(400);
		} finally {
			if (data === undefined) delete process.env.BOPENCUT_DATA;
			else process.env.BOPENCUT_DATA = data;
			await fs.rm(workspace, { recursive: true, force: true });
		}
	});

	test("verified: lists what speech-to-text heard wrong in the lines as they will play", async () => {
		const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "clean-takes-verify-"));
		const data = process.env.BOPENCUT_DATA;
		process.env.BOPENCUT_DATA = workspace;
		try {
			const project = path.join(workspace, "projects", "heard");
			const metadata = path.join(project, "media", "_metadata");
			await fs.mkdir(metadata, { recursive: true });
			const [root] = fixture();
			root.tracks.main.elements = [];
			root.tracks.overlay = [];
			const { params: _params, ...take } = audio("voice", 0, 10);
			await fs.writeFile(path.join(project, "project.json"), JSON.stringify({ version: CURRENT_PROJECT_VERSION,
				metadata: { id: "heard", name: "Saved fixture" }, scenes: [{ ...root, tracks: { ...root.tracks, audio: [{ ...root.tracks.audio[0], elements: [take] }] } }], currentSceneId: root.id }));
			await fs.writeFile(path.join(project, "media", "media-voice.wav"), "");
			await fs.writeFile(path.join(metadata, "media-voice.json"), JSON.stringify({ name: "Voice 1", type: "audio", duration: 10, diskFile: "media-voice.wav",
				words: said("halo semua selamat datang@1", "ini baris kedua@6") }));
			await fs.mkdir(path.join(workspace, "scripts"), { recursive: true });
			await fs.writeFile(path.join(workspace, "scripts", "heard.md"), "A01. Halo semua, selamat datang.\nA02. Ini baris kedua.");
			// Speech-to-text hears a word twice in the first line, and a filler and a comment in the second.
			const asked: { file: string; start: number; end: number }[][][] = [];
			const verifyWords: VerifyWords = async (lines) => {
				asked.push(lines);
				const second = lines[0].reduce((sum, piece) => sum + piece.end - piece.start, 0) + VERIFY_GAP;
				const at = (offset: number, text: string) => text.split(" ").map((word, index) => ({ text: word, start: offset + index * 0.3, end: offset + index * 0.3 + 0.25 }));
				return { words: [...at(0.05, "halo semua semua selamat datang"), ...at(second, "eh ini baris kedua oke")], model: "test-model" };
			};
			const read = (verify: boolean) => readCleanTakesPlan("heard", workspace, { verify, loudness: null }, AbortSignal.timeout(10_000), { scan: null, verifyWords });
			const plan = await read(true);
			expect(asked).toHaveLength(1);
			expect(asked[0].map((pieces) => pieces.map(({ file, start, end }) => [path.basename(file), start, end]))).toEqual(
				plan.lineDetails.map((line) => line.spans.map((span) => ["media-voice.wav", span.sourceStart, span.sourceEnd])));
			expect(plan.lineDetails.map((line) => line.heard)).toEqual([
				{ said: "halo semua semua selamat datang", repeats: ["semua"] },
				{ said: "eh ini baris kedua oke", extra: ["oke"], fillers: ["eh"] },
			]);
			expect(plan).toMatchObject({ verified: { model: "test-model", lines: 2 } });
			expect(plan.check).toEqual([
				{ code: "A01", reasons: ["heard twice: semua"] },
				{ code: "A02", reasons: ["heard words the plan does not keep: oke (a leftover or a comment?)", "heard a filler: eh"] },
			]);
			// Kept words not heard are heard once more with the audio around the pieces: the cut clips
			// "datang" (heard there), while "kedua" is not heard there either.
			const misses: VerifyWords = async (lines) => {
				asked.push(lines);
				const second = lines[0].reduce((sum, piece) => sum + piece.end - piece.start, 0) + VERIFY_GAP;
				const at = (offset: number, text: string) => text.split(" ").map((word, index) => ({ text: word, start: offset + index * 0.3, end: offset + index * 0.3 + 0.25 }));
				return { words: [...at(0.05, asked.length === 2 ? "halo semua selamat" : "halo semua selamat datang"), ...at(second, "ini baris")], model: "test-model" };
			};
			const missed = await readCleanTakesPlan("heard", workspace, { verify: true, loudness: null }, AbortSignal.timeout(10_000), { scan: null, verifyWords: misses });
			expect(asked).toHaveLength(3);
			// Wider by VERIFY_CONTEXT on both sides, never before the start or after the end of the recording.
			const spans = missed.lineDetails.map((line) => line.spans[0]);
			expect(asked[2].map(([piece]) => [piece.start, piece.end])).toEqual(spans.map((span) => [round(Math.max(0, span.sourceStart - VERIFY_CONTEXT)), round(Math.min(10, span.sourceEnd + VERIFY_CONTEXT))]));
			expect(missed.lineDetails.map((line) => line.heard)).toEqual([
				{ said: "halo semua selamat", missing: ["datang"] },
				{ said: "ini baris", unclear: ["kedua"] },
			]);
			expect(missed.check).toEqual([{ code: "A01", reasons: ["the cut clips: datang (heard with the audio around it, not in the cut)"] }]);
			// Not asked: nothing is sent.
			const plain = await read(false);
			expect(asked).toHaveLength(3);
			expect(plain.lineDetails.every((line) => !line.heard)).toBe(true);
			expect(plain).not.toHaveProperty("verified");
			// The lines to check get notes on their pieces.
			const notes = plan.ops.filter((op) => op.op === "note") as { text: string; start: number; match?: unknown }[];
			expect(notes.map((note) => note.text)).toEqual([
				"Clean takes · A01: heard twice: semua",
				"Clean takes · A02: heard words the plan does not keep: oke (a leftover or a comment?); heard a filler: eh",
			]);
			expect(notes[0]).toMatchObject({ start: 0, match: [{ agentId: "clean-A01" }] });
			expect(plan).toMatchObject({ notes: 2 });
			const quiet = await readCleanTakesPlan("heard", workspace, { verify: true, loudness: null, noNotes: true }, AbortSignal.timeout(10_000), { scan: null, verifyWords });
			expect(quiet.ops.some((op) => op.op === "note")).toBe(false);
			expect(quiet).not.toHaveProperty("notes");
			// Made again: the last plan's own notes go; one the person answered stays, and its frame gets no new note.
			const ticks = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND);
			const saved = JSON.parse(await fs.readFile(path.join(project, "project.json"), "utf8"));
			saved.scenes[0].bookmarks = [
				{ id: "old", time: 0, note: "Clean takes · A01: heard twice: semua", author: "agent" },
				{ id: "answered", time: ticks(notes[1].start), note: "Clean takes · A02: heard a filler: eh", author: "agent", replies: [{ id: "r", text: "keep it", author: "user", createdAt: "" }] },
				{ id: "theirs", time: ticks(9), note: "louder here", author: "user" },
			];
			await fs.writeFile(path.join(project, "project.json"), JSON.stringify(saved));
			const again = await read(true);
			expect(again.ops.filter((op) => op.op === "delete-note")).toEqual([{ op: "delete-note", id: "old" }]);
			expect((again.ops.filter((op) => op.op === "note") as { text: string }[]).map((note) => note.text)).toEqual(["Clean takes · A01: heard twice: semua"]);
		} finally {
			if (data === undefined) delete process.env.BOPENCUT_DATA;
			else process.env.BOPENCUT_DATA = data;
			await fs.rm(workspace, { recursive: true, force: true });
		}
	});

	test("brings each line to the loudness target by its pieces' volume, held back by a peak, and lists the lines that sound different", async () => {
		const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "clean-takes-loud-"));
		const data = process.env.BOPENCUT_DATA;
		process.env.BOPENCUT_DATA = workspace;
		try {
			const project = path.join(workspace, "projects", "loud");
			const metadata = path.join(project, "media", "_metadata");
			await fs.mkdir(metadata, { recursive: true });
			const [root] = fixture();
			root.tracks.main.elements = [];
			root.tracks.overlay = [];
			const { params: _params, ...take } = audio("voice", 0, 10);
			await fs.writeFile(path.join(project, "project.json"), JSON.stringify({ version: CURRENT_PROJECT_VERSION,
				metadata: { id: "loud", name: "Saved fixture" }, scenes: [{ ...root, tracks: { ...root.tracks, audio: [{ ...root.tracks.audio[0], elements: [take] }] } }], currentSceneId: root.id }));
			await fs.writeFile(path.join(project, "media", "media-voice.wav"), "");
			await fs.writeFile(path.join(metadata, "media-voice.json"), JSON.stringify({ name: "Voice 1", type: "audio", duration: 10, diskFile: "media-voice.wav",
				words: said("halo semua selamat datang@1", "ini baris kedua@6") }));
			await fs.mkdir(path.join(workspace, "scripts"), { recursive: true });
			await fs.writeFile(path.join(workspace, "scripts", "loud.md"), "A01. Halo semua, selamat datang.\nA02. Ini baris kedua.");
			// The first line is read at -26 LUFS with -12 dBTP peaks; the second at -30 LUFS with a -4 dBTP pop
			// (+14 dB would take the pop to +10 dBTP: 11 dB for the master limiter, which may take 4).
			const log = { times: [] as number[], momentary: [] as number[], peaks: [] as number[] };
			for (let i = 1; i <= 100; i++) {
				log.times.push(i / 10);
				log.momentary.push(i / 10 < 5 ? -26 : -30);
				log.peaks.push(i / 10 < 5 ? -12 : -4);
			}
			const scans: boolean[] = [];
			let level = -40;
			const scan: Scan = async (_file, { loudness }) => {
				scans.push(loudness);
				return { pauses: [], frames: loudness ? log : null, pauseLevel: level };
			};
			const read = (request: Parameters<typeof readCleanTakesPlan>[2]) => readCleanTakesPlan("loud", workspace, request, AbortSignal.timeout(10_000), { scan });
			const plan = await read({});
			expect(plan.lineDetails.map((line) => line.loudness)).toEqual([{ integrated: -26, truePeak: -12, gain: 10 }, { integrated: -30, truePeak: -4, gain: 7 }]);
			const volumes = plan.ops.filter((op) => op.op === "add" && (op.track as { name: string }).name === "Narration")
				.map((op) => (op.element as { params: { volume?: number } }).params.volume);
			expect(volumes).toEqual([10, 7]);
			expect(plan.ops.filter((op) => (op.track as { name: string } | undefined)?.name === "Captions").every((op) => !(op.element as { params?: unknown }).params)).toBe(true);
			expect(plan).toMatchObject({ loudness: { target: CLEAN_TAKES_LOUDNESS, maxPeak: CLEAN_TAKES_PEAK, lines: 2 } });
			expect(plan).not.toHaveProperty("noisyTakes");
			expect(plan.check).toEqual([{ code: "A02", reasons: ["a peak holds it at -23 LUFS, under the -16 target: its loudest peak would need over 4 dB of limiting (a pop or a knock?)"] }]);
			// A quieter target: the gain goes down, and a line already there gets no volume.
			const quieter = await read({ loudness: -30 });
			expect(quieter.lineDetails.map((line) => line.loudness?.gain)).toEqual([-4, 0]);
			expect(quieter.ops.flatMap((op) => (op.element as { params?: { volume?: number } }).params?.volume ?? [])).toEqual([-4]);
			expect(quieter.check).toEqual([]);
			// Off keeps the takes' levels, and the scan does not measure.
			const kept = await read({ loudness: null });
			expect(kept.lineDetails.every((line) => !line.loudness)).toBe(true);
			expect(kept.ops.some((op) => (op.element as { params?: { volume?: number } }).params?.volume !== undefined)).toBe(false);
			expect(kept).not.toHaveProperty("loudness");
			expect(scans).toEqual([true, true, false]);
			log.momentary.fill(-40);
			log.peaks.fill(-30);
			const quiet = await read({});
			// A quiet take is listed: its background noise comes up with it, and a clip's volume reaches +20 dB at most.
			expect(quiet.check.map((entry) => entry.reasons)).toEqual(Array(2).fill(["quiet take: +20 dB brings its background noise up too, and it still ends at -20 LUFS"]));
			// A take over a loud background: its pauses were measured over it, and the answer says at what level.
			level = -28;
			expect((await read({})).noisyTakes).toEqual([{ media: "Voice 1", pauseLevel: -28 }]);
		} finally {
			if (data === undefined) delete process.env.BOPENCUT_DATA;
			else process.env.BOPENCUT_DATA = data;
			await fs.rm(workspace, { recursive: true, force: true });
		}
	});

	test("keeps each line's breath when asked, and does not list it as sound without words", async () => {
		const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "clean-takes-breath-"));
		const data = process.env.BOPENCUT_DATA;
		process.env.BOPENCUT_DATA = workspace;
		try {
			const project = path.join(workspace, "projects", "breath");
			const metadata = path.join(project, "media", "_metadata");
			await fs.mkdir(metadata, { recursive: true });
			const [root] = fixture();
			root.tracks.main.elements = [];
			root.tracks.overlay = [];
			const { params: _params, ...take } = audio("voice", 0, 10);
			await fs.writeFile(path.join(project, "project.json"), JSON.stringify({ version: CURRENT_PROJECT_VERSION,
				metadata: { id: "breath", name: "Saved fixture" }, scenes: [{ ...root, tracks: { ...root.tracks, audio: [{ ...root.tracks.audio[0], elements: [take] }] } }], currentSceneId: root.id }));
			await fs.writeFile(path.join(project, "media", "media-voice.wav"), "");
			await fs.writeFile(path.join(metadata, "media-voice.json"), JSON.stringify({ name: "Voice 1", type: "audio", duration: 10, diskFile: "media-voice.wav",
				words: said("halo semua selamat datang@1", "ini baris kedua@6") }));
			await fs.mkdir(path.join(workspace, "scripts"), { recursive: true });
			await fs.writeFile(path.join(workspace, "scripts", "breath.md"), "A01. Halo semua, selamat datang.\nA02. Ini baris kedua.");
			// A breath 0.5..0.92 s before A01; before A02 a sound as loud as speech (a cut-off restart).
			const log = frames(10, (middle) => middle > 0.5 && middle < 0.95 ? -30 : middle > 5.4 && middle < 5.95 ? -8 : undefined);
			const scans: boolean[] = [];
			const scan: Scan = async (_file, { loudness }) => {
				scans.push(loudness);
				return { pauses: [[0, 0.5], [2.6, 5.4], [7.2, 10]], frames: loudness ? log : null };
			};
			const read = (request: Parameters<typeof readCleanTakesPlan>[2]) => readCleanTakesPlan("breath", workspace, request, AbortSignal.timeout(10_000), { scan });
			const kept = await read({ breath: "keep", loudness: null });
			// The loudness is measured for the breaths, though the takes keep their levels.
			expect(scans).toEqual([true]);
			expect(kept.lineDetails.map((line) => [line.spans[0].sourceStart, line.breath, line.unworded])).toEqual([[0.45, { at: 0.45, seconds: 0.47 }, undefined], [5.92, undefined, undefined]]);
			expect(kept).toMatchObject({ breaths: 1, check: [] });
			expect(kept.ops.find((op) => (op.element as { agent_id?: string } | undefined)?.agent_id === "clean-A01")).toMatchObject({ element: { trimStart: 0.45 } });
			// Cut, the default: the line starts just before its first word, and no breath count.
			const cut = await read({});
			expect(cut.lineDetails[0].spans[0].sourceStart).toBe(0.92);
			expect(cut).not.toHaveProperty("breaths");
		} finally {
			if (data === undefined) delete process.env.BOPENCUT_DATA;
			else process.env.BOPENCUT_DATA = data;
			await fs.rm(workspace, { recursive: true, force: true });
		}
	});
});
