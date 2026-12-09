import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { CURRENT_PROJECT_VERSION } from "@/services/storage/migrations";
import type { AudioElement, AudioTrack, TScene, VideoElement, VideoTrack } from "@/timeline";
import { mediaTimeFromSeconds } from "@/wasm";
import { parseArgs } from "../../scripts/agent";
import { findRepeats, formatScoreTable, parseUsage, type Score, scoreTimeline, totalScore } from "./scorecard";

const ticks = (seconds: number) => mediaTimeFromSeconds({ seconds });
const canvas = { width: 1920, height: 1080 };
const frame = 1 / 30;
const shot = (id: string, from: number, to: number, trim = 0): VideoElement => ({
	type: "video", id, name: id, mediaId: "voice", startTime: ticks(from), duration: ticks(to - from),
	trimStart: ticks(trim), trimEnd: ticks(0), params: {}, isSourceAudioEnabled: true,
});
const music = (from: number, to: number): AudioElement => ({
	type: "audio", sourceType: "upload", id: "music", name: "music", mediaId: "music", startTime: ticks(from), duration: ticks(to - from),
	trimStart: ticks(0), trimEnd: ticks(0), params: {},
});
const root = (elements: VideoElement[], audio: AudioElement[] = [], second?: VideoElement[]): TScene => ({
	id: "root", name: "root", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
	tracks: {
		main: { id: "main", name: "main", type: "video", elements, hidden: false, muted: false } satisfies VideoTrack,
		overlay: second ? [{ id: "second", name: "second", type: "video", elements: second, hidden: false, muted: false }] : [],
		audio: audio.length ? [{ id: "bed", name: "bed", type: "audio", elements: audio, muted: false } satisfies AudioTrack] : [],
	},
});
// A take with a restart ("aku pikir aku pikir"), a filler and a long pause; the first clip ends inside "selesai".
const words = ([["jadi", 0, 0.4], ["aku", 0.5, 0.8], ["pikir", 0.9, 1.3], ["aku", 1.4, 1.7], ["pikir,", 1.8, 2.2], ["eh", 2.3, 2.6],
	["terus", 4, 4.5], ["selesai", 4.6, 5.2], ["lagi", 6.2, 6.6]] as const).map(([text, start, end]) => ({ text, start, end }));
const media = [{ id: "voice", name: "voice.mp4", words }, { id: "music", name: "music.mp3" }];
const score = (scene: TScene) => scoreTimeline({ root: scene, scenes: [scene], media, fps: 30, canvas, signal: new AbortController().signal });
// The second clip starts a frame after the first ends: one frame of black.
const draft = () => root([shot("take", 0, 5), shot("rest", 5 + frame, 6 + frame, 6)], [music(0, 2)]);

test("a scorecard counts clipped words, restarts, fillers, dead air, unchecked sound and flashes on the timeline", () => {
	const result = score(draft());
	expect(result).toMatchObject({ seconds: 6.033, words: 8, clippedWords: 1, repeats: 1, fillers: 1, deadAir: 1, deadAirSeconds: 1.2,
		soundWithoutWords: 1, flashes: 1, motion: 0 });
	expect(result.places).toEqual({ clippedWords: [{ at: 5, word: "selesai" }], repeats: [{ at: 1.4, text: "aku pikir," }],
		fillers: [{ at: 2.3, text: "eh" }], deadAir: [{ start: 2.7, end: 3.9 }] });
	expect(result.pictures).toBeUndefined();
	// The same speech on a second audible track is one reading: no repeats, no extra words.
	const twice = score(root([shot("take", 0, 5)], [], [shot("copy", 0, 5)]));
	expect(twice).toMatchObject({ words: 7, repeats: 1, fillers: 1 });
});

test("a restart of one to three words counts once; the same word after a long pause does not", () => {
	const played = (...list: [string, number][]) => list.map(([text, start]) => ({ text, start, end: start + 0.3, key: text.toLowerCase() }));
	expect(findRepeats(played(["the", 0], ["The", 0.4], ["end", 0.8]))).toEqual([{ at: 0.4, text: "The" }]);
	expect(findRepeats(played(["I", 0], ["think", 0.4], ["I", 0.8], ["think", 1.2], ["so", 1.6]))).toEqual([{ at: 0.8, text: "I think" }]);
	expect(findRepeats(played(["ya", 0], ["ya", 0.4], ["ya", 0.8]))).toHaveLength(2);
	expect(findRepeats(played(["oke", 0], ["oke", 1.5]))).toEqual([]);
});

const blank: Score = { seconds: 10, words: 20, clippedWords: 2, repeats: 1, fillers: 3, deadAir: 2, deadAirSeconds: 1.5, soundWithoutWords: 0,
	flashes: 1, motion: 0, places: { clippedWords: [], repeats: [], fillers: [], deadAir: [] } };

test("two scores side by side say which mistakes got better or worse; length and words get no verdict", () => {
	const before: Score = { ...blank, pictures: { findings: { "freeze": 1 }, incomplete: false }, usage: { inputTokens: 1000, costUsd: 0.5 } };
	const after: Score = { ...blank, seconds: 8, clippedWords: 0, fillers: 4, pictures: { findings: { "small-text": 2 }, incomplete: true },
		usage: { inputTokens: 800, costUsd: 0.25 } };
	const lines = formatScoreTable(["A", "B"], [before, after]).split("\n");
	const row = (label: string) => lines.find((line) => line.startsWith(label + " "))?.split(/\s{2,}/);
	expect(row("seconds")).toEqual(["seconds", "10.00", "8.00", "-2.00"]);
	expect(row("clipped words")).toEqual(["clipped words", "2", "0", "-2", "better"]);
	expect(row("fillers")).toEqual(["fillers", "3", "4", "+1", "worse"]);
	expect(row("repeats")).toEqual(["repeats", "1", "1", "0"]);
	expect(row("picture: freeze")).toEqual(["picture: freeze", "1", "0", "-1", "better"]);
	expect(row("picture: small-text")).toEqual(["picture: small-text", "0", "2", "+2", "worse"]);
	expect(row("input tokens")).toEqual(["input tokens", "1000", "800", "-200", "better"]);
	expect(row("cost (USD)")).toEqual(["cost (USD)", "0.5000", "0.2500", "-0.2500", "better"]);
	expect(lines.find((line) => line.startsWith("output tokens"))).toBeUndefined();
	expect(lines).toContain("B: not every shot was decoded, so its picture counts are partial.");
	// Usage only counts in a total when every recording has it.
	expect(totalScore([before, after])).toMatchObject({ seconds: 18, clippedWords: 2, fillers: 7, usage: { inputTokens: 1800, costUsd: 0.75 },
		pictures: { findings: { freeze: 1, "small-text": 2 }, incomplete: true } });
	expect(totalScore([before, blank]).usage).toBeUndefined();
	expect(totalScore([before, blank]).pictures).toBeUndefined();
});

test("a usage file maps project IDs to tokens and cost", () => {
	expect(parseUsage('{"a": {"inputTokens": 5, "costUsd": 0.1}}', "usage.json")).toEqual(new Map([["a", { inputTokens: 5, costUsd: 0.1 }]]));
	expect(() => parseUsage("[]", "usage.json")).toThrow("must map project IDs");
	expect(() => parseUsage('{"a": {"outputTokens": -1}}', "usage.json")).toThrow("outputTokens of a");
	expect(() => parseUsage("{", "usage.json")).toThrow("Could not read the usage in usage.json");
});

test("scorecard compares saved projects pair by pair from disk, and totals several pairs", async () => {
	expect(parseArgs(["scorecard", "--project-id", "a,b", "--against", "c,d", "--json"]))
		.toMatchObject({ command: "scorecard", projects: ["a", "b"], against: ["c", "d"], pictures: false, json: true, timeoutMs: 30_000 });
	expect(parseArgs(["scorecard", "--project-id", "a", "--pictures"])).toMatchObject({ projects: ["a"], pictures: true, timeoutMs: 300_000 });
	expect(() => parseArgs(["scorecard", "--project-id", "a,b", "--against", "c"])).toThrow("one project per --project-id");
	expect(() => parseArgs(["scorecard", "--project-id", "a/b"])).toThrow("Use scorecard");
	const data = await mkdtemp(path.join(tmpdir(), "scorecard-"));
	const save = async (id: string, scene: TScene) => {
		const directory = path.join(data, "projects", id);
		await mkdir(path.join(directory, "media", "_metadata"), { recursive: true });
		await writeFile(path.join(directory, "project.json"), JSON.stringify({ version: CURRENT_PROJECT_VERSION, metadata: { id, name: `Take ${id}` },
			settings: { canvasSize: canvas, fps: { numerator: 30, denominator: 1 } }, scenes: [scene] }));
		for (const asset of media) await writeFile(path.join(directory, "media", "_metadata", `${asset.id}.json`), JSON.stringify(asset));
	};
	try {
		await save("before", draft());
		// The fixed pass: the restart, the filler and the pause are cut, the word plays out, and the clips touch.
		await save("after", root([shot("intro", 0, 0.5), shot("take", 0.5, 1.4, 1.3), shot("end", 1.4, 3.1, 3.9)]));
		const run = (...args: string[]) => {
			const result = Bun.spawnSync([process.execPath, path.resolve(import.meta.dir, "../../scripts/agent.ts"), "scorecard", ...args],
				{ env: { ...process.env, BOPENCUT_DATA: data, BOPENCUT_URL: "invalid" } });
			expect(result.stderr.toString()).toBe("");
			expect(result.exitCode).toBe(0);
			return result.stdout.toString();
		};
		const json = JSON.parse(run("--project-id", "before,before", "--against", "after,after", "--json"));
		expect(json.pairs[0].left).toMatchObject({ projectId: "before", name: "Take before", score: { clippedWords: 1, repeats: 1, fillers: 1, deadAir: 1 } });
		expect(json.pairs[0].right).toMatchObject({ projectId: "after", score: { clippedWords: 0, repeats: 0, fillers: 0, deadAir: 0, flashes: 0 } });
		expect(json.total).toMatchObject({ left: { clippedWords: 2, repeats: 2 }, right: { clippedWords: 0, repeats: 0 } });
		const text = run("--project-id", "before", "--against", "after");
		expect(text).toContain("A = Take before (before)\nB = Take after (after)\n");
		expect(text).toMatch(/^clipped words +1 +0 +-1 +better$/m);
		expect(text).not.toContain("Total");
	} finally {
		await rm(data, { recursive: true, force: true });
	}
});
