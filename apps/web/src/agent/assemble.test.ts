import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildDefaultScene } from "@/timeline/scenes";
import type { TimelineElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { assembleDraft, checkMusicBed, checkPlanEntry, type LineVoice, parseScript } from "./assemble";
import { wavDuration } from "./voice";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");
const { assembleCommand } = await import("./assemble-command");

/** A silent 16-bit mono PCM WAV of `seconds` at 8 kHz. */
function wav(seconds: number) {
	const rate = 8000, bytes = Math.round(seconds * rate) * 2;
	const out = new Uint8Array(44 + bytes);
	const view = new DataView(out.buffer);
	const tag = (at: number, text: string) => [...text].forEach((char, i) => { out[at + i] = char.charCodeAt(0); });
	tag(0, "RIFF"); view.setUint32(4, 36 + bytes, true); tag(8, "WAVE");
	tag(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
	view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
	tag(36, "data"); view.setUint32(40, bytes, true);
	return out;
}

const script = "Naskah\n\nA01. Kamu pengen main game ini?\nA02. Ternyata ada caranya.\n# a comment\nA03. Tapi belum ada buktinya.\n";

test("a script's coded lines are read in order, and a repeated code is an error", () => {
	expect(parseScript(script)).toEqual([
		{ code: "A01", text: "Kamu pengen main game ini?" },
		{ code: "A02", text: "Ternyata ada caranya." },
		{ code: "A03", text: "Tapi belum ada buktinya." },
	]);
	expect(parseScript("b12a) lower case code\nC3: colon")).toEqual([{ code: "B12A", text: "lower case code" }, { code: "C3", text: "colon" }]);
	expect(() => parseScript("A01. one\nA01. two")).toThrow("A01");
});

test("a WAV file's length comes from its header", () => {
	expect(wavDuration(wav(1.5), wav(1.5).length)).toBe(1.5);
	expect(wavDuration(new Uint8Array([1, 2, 3]), 3)).toBeNull();
	// The old 14-byte fmt chunk (no bits-per-sample field) still has its byte rate.
	const old = new Uint8Array(42 + 16000);
	const view = new DataView(old.buffer);
	const tag = (at: number, text: string) => [...text].forEach((char, i) => { old[at + i] = char.charCodeAt(0); });
	tag(0, "RIFF"); view.setUint32(4, 34 + 16000, true); tag(8, "WAVE");
	tag(12, "fmt "); view.setUint32(16, 14, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, 8000, true); view.setUint32(28, 16000, true); view.setUint16(32, 2, true);
	tag(34, "data"); view.setUint32(38, 16000, true);
	expect(wavDuration(old, old.length)).toBe(1);
});

test("lines play back to back with their captions; a line without a visual gets a placeholder, one without a voice is left out", () => {
	const voices = new Map<string, LineVoice>([
		["A01", { path: "voice/A01.wav", duration: 2, words: [{ text: "Kamu", start: 0.1, end: 0.4 }, { text: "pengen", start: 0.5, end: 0.9 }] }],
		["A03", { path: "voice/take.wav", duration: 1.5, start: 10, words: [{ text: "before", start: 9, end: 9.5 }, { text: "Tapi", start: 10.2, end: 10.5 }] }],
	]);
	const { ops, placed, targets, missing, duration } = assembleDraft({
		lines: parseScript(script), voices, options: { gap: 0.25, captionPreset: "reveal" },
		plan: { A01: { visual: { kind: "news", asset: { path: "shots/a01.png", type: "image" } } }, A03: { visual: { kind: "footage", note: "a crowd" } } },
	});
	expect(missing).toEqual([{ code: "A02", reason: "no voice take" }]);
	expect(placed).toEqual([
		{ code: "A01", start: 0, duration: 2, visual: "shots/a01.png" },
		{ code: "A03", start: 2.25, duration: 1.5, visual: "placeholder" },
	]);
	// Where footage for the placeholder goes, as a candidates target whose first pick takes the placeholder's place.
	expect(targets).toEqual({ A03: { start: 2.25, duration: 1.5, track: "Main", replaces: "todo-A03" } });
	expect(duration).toBe(3.75);
	const [vo1, cap1, vis1, vo3, cap3, todo3] = ops as { element: Record<string, any>; track: { name: string } }[];
	expect(vo1.element).toMatchObject({ agent_id: "vo-A01", start: 0, duration: 2, trimStart: 0, asset: { path: "voice/A01.wav", type: "audio" } });
	expect(cap1.element.caption).toEqual({ text: "Kamu pengen", words: [{ text: "Kamu", start: 0.1, end: 0.4 }, { text: "pengen", start: 0.5, end: 0.9 }], preset: "reveal" });
	// The picture covers the gap after its line.
	expect(vis1).toMatchObject({ track: { name: "Main" }, element: { start: 0, duration: 2.25, asset: { path: "shots/a01.png", type: "image" } } });
	// A span of a long take: trimmed to it, its words shifted to the clip.
	expect(vo3.element).toMatchObject({ start: 2.25, duration: 1.5, trimStart: 10 });
	expect(cap3.element.caption.words).toEqual([{ text: "Tapi", start: 0.2, end: 0.5 }]);
	expect(todo3).toMatchObject({ track: { name: "Placeholders" }, element: { duration: 1.5, caption: { text: "[A03 · footage] a crowd" } } });
});

test("the last line with a take ends with the draft, also before script lines without one; a block lasts as its line's picture (#1308)", () => {
	const voices = new Map<string, LineVoice>([["A01", { path: "voice/A01.wav", duration: 2 }], ["A02", { path: "voice/A02.wav", duration: 1 }]]);
	const title = { track: { name: "Titles", type: "text" }, element: { text: "Judul" } };
	const { ops, duration } = assembleDraft({
		lines: parseScript("A01. Satu.\nA02. Dua.\nA03. Tiga."), voices, options: { gap: 0.5 },
		plan: {
			A01: { blocks: [title] },
			A02: { visual: { asset: { path: "shots/a02.png", type: "image" } }, blocks: [title, { ...title, element: { text: "Lalu", start: 0.25 } }] },
		},
	});
	const element = (id: string) => (ops as { element: Record<string, any> }[]).find((op) => op.element.agent_id === id)!.element;
	expect(duration).toBe(3.5);
	// A01's picture and title stay through the gap until A02 starts.
	expect([element("todo-A01").duration, element("blk-A01-1").duration]).toEqual([2.5, 2.5]);
	// A02 is the last line with a take (A03 has none): its picture and title end with the draft.
	expect(element("vis-A02")).toMatchObject({ start: 2.5, duration: 1 });
	expect(element("blk-A02-1")).toMatchObject({ start: 2.5, duration: 1 });
	// A block that starts later in its line still ends there.
	expect(element("blk-A02-2")).toMatchObject({ start: 2.75, duration: 0.75 });
});

let root: string;
beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), "assemble-")); });
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });

test("the command finds each line's take, writes a draft the editor applies, and lists what is missing", async () => {
	await fs.mkdir(path.join(root, "voice"));
	await fs.writeFile(path.join(root, "naskah.txt"), script);
	await fs.writeFile(path.join(root, "voice", "A01.wav"), wav(2));
	await fs.writeFile(path.join(root, "voice", "A01.wav.words.json"), JSON.stringify([{ text: "Kamu", start: 0.1, end: 0.4 }]));
	await fs.writeFile(path.join(root, "voice", "A03.wav"), wav(1.25));
	await fs.writeFile(path.join(root, "plan.json"), JSON.stringify({ A01: { visual: { kind: "news", asset: { path: "shots/a01.png", type: "image" } } } }));
	const summary = await assembleCommand({ script: "naskah.txt", plan: "plan.json", name: "part 1" }, root, root);
	expect(summary).toMatchObject({ file: "assemble/part-1.draft.json", lines: 3, voiced: 2, placeholders: ["A03"],
		targets: { A03: { start: 2, duration: 1.25, track: "Main", replaces: "todo-A03" } },
		missing: [{ code: "A02", reason: "no voice take" }], duration: 3.25, ops: 6 });
	const draft = JSON.parse(await fs.readFile(path.join(root, "assemble", "part-1.draft.json"), "utf8"));
	expect(draft).toMatchObject({ schema: "opencut-agent-draft-1", atomic: true, label: "Assemble part 1" });

	// The ops apply as one draft: voice, captions, the picture and the placeholder land where planned.
	const scene = buildDefaultScene({ name: "Main", isMain: true });
	const media = (e: { asset?: { path?: string; type?: string } }) => e.asset?.path ? {
		id: e.asset.path, type: e.asset.type as "audio", duration: e.asset.path === "voice/A01.wav" ? 2 : 1.25,
		...(e.asset.type === "image" && { width: 1080, height: 1920 }),
	} : undefined;
	const outcome = computeAgentDraft({ scenes: [scene], rootSceneId: scene.id, ops: draft.ops, mediaFor: media as never, atomic: true,
		canvas: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 }, ripple: false });
	expect(outcome.applied).toBe(true);
	const tracks = outcome.scenes[0].tracks;
	const at = (elements: TimelineElement[]) => elements.map(({ name, startTime, duration }) => [name, startTime / TICKS_PER_SECOND, duration / TICKS_PER_SECOND]);
	expect(at(tracks.audio.find(({ name }) => name === "VO")!.elements)).toEqual([["A01", 0, 2], ["A03", 2, 1.25]]);
	expect(at(tracks.main.elements)).toEqual([["A01 news", 0, 2]]);
	expect(tracks.overlay.map(({ name, elements }) => [name, elements.length])).toEqual(expect.arrayContaining([["Captions", 2], ["Placeholders", 1]]));
});

test("a script or plan outside AGENT_FILES_ROOT is refused", async () => {
	await expect(assembleCommand({ script: "../elsewhere.txt" }, root, root)).rejects.toThrow("AGENT_FILES_ROOT");
});

test("lines that are spans of one long take read its words and length once, and send its words once", async () => {
	await fs.mkdir(path.join(root, "voice"));
	await fs.writeFile(path.join(root, "naskah.txt"), "A01. Satu dua.\nA02. Tiga empat.\nA03. Lima enam.\nA04. Tujuh.");
	await fs.writeFile(path.join(root, "voice", "take.wav"), wav(10));
	const words = ["satu", "dua", "tiga", "empat", "lima", "enam", "tujuh"].map((text, i) => ({ text, start: i + 0.1, end: i + 0.6 }));
	await fs.writeFile(path.join(root, "voice", "take.wav.words.json"), JSON.stringify(words));
	const span = (start: number, end?: number) => ({ voice: { path: "voice/take.wav", start, ...(end !== undefined && { end }) } });
	// Three spans give their end; the last runs to the end of the take, so its length is read once.
	await fs.writeFile(path.join(root, "plan.json"), JSON.stringify({ A01: span(0, 2), A02: span(2, 4), A03: span(4, 6), A04: span(6) }));
	const reads = spyOn(fs, "readFile");
	const opens = spyOn(fs, "open");
	try {
		const summary = await assembleCommand({ script: "naskah.txt", plan: "plan.json", name: "take" }, root, root);
		expect(summary).toMatchObject({ voiced: 4, missing: [] });
		const named = (calls: unknown[][], end: string) => calls.filter(([file]) => String(file).endsWith(end)).length;
		expect(named(reads.mock.calls, "take.wav.words.json")).toBe(1);
		expect(named(opens.mock.calls, "take.wav")).toBe(1);
	} finally {
		reads.mockRestore();
		opens.mockRestore();
	}
	const draft = JSON.parse(await fs.readFile(path.join(root, "assemble", "take.draft.json"), "utf8"));
	type Op = { element: { agent_id: string; captionOf?: string; trimStart?: number; duration: number; asset?: { words?: unknown[] }; caption?: { text: string; words?: { text: string; start: number; end: number }[] } } };
	const element = (id: string) => (draft.ops as Op[]).find((op) => op.element.agent_id === id)!.element;
	// The take's words go with its first reference only; each line keeps its trim and its caption words.
	expect(["vo-A01", "vo-A02", "vo-A03", "vo-A04"].map((id) => element(id).asset?.words?.length ?? 0)).toEqual([7, 0, 0, 0]);
	expect(["vo-A01", "vo-A02", "vo-A03", "vo-A04"].map((id) => [element(id).trimStart, element(id).duration])).toEqual([[0, 2], [2, 2], [4, 2], [6, 4]]);
	expect(element("cap-A02").caption).toEqual({ text: "tiga empat", words: [{ text: "tiga", start: 0.1, end: 0.6 }, { text: "empat", start: 1.1, end: 1.6 }] });
	expect(element("cap-A04").caption?.text).toBe("tujuh");
	// Each caption follows its line's voice clip when the human trims or moves it.
	expect(element("cap-A02").captionOf).toBe("vo-A02");
});

test("a plan's sound effects, blocks and music bed go with their lines; effects that would overlap get a track of their own", () => {
	const voices = new Map<string, LineVoice>([
		["A01", { path: "voice/A01.wav", duration: 2, words: [{ text: "Kamu", start: 0.5, end: 1 }] }],
		["A03", { path: "voice/A03.wav", duration: 3 }],
	]);
	const lengths = new Map([["sfx/whoosh.wav", 1.5], ["sfx/ding.wav", 0.4], ["music/bed.wav", 60]]);
	const { ops, sfx, blocks, music } = assembleDraft({
		lines: parseScript(script), voices, lengths,
		options: { music: { path: "music/bed.wav", volume: -8, duck: -10, fadeOut: 1 } },
		plan: {
			A01: {
				sfx: [{ path: "sfx/whoosh.wav", at: -0.3 }, { path: "sfx/ding.wav", at: 1, volume: -6 }],
				blocks: [{ track: { name: "Titles", type: "text" }, element: { text: "Judul", start: 0.5 } }],
			},
			// A02 has no take: its sound and block are left out with it.
			A02: { sfx: [{ path: "sfx/ding.wav" }], blocks: [{ track: { name: "Titles" }, element: { text: "never" } }] },
			A03: { blocks: [{ track: { name: "Cards", type: "text" }, element: { agent_id: "card", text: "Kartu", start: 1, duration: 1.5 } }] },
		},
	});
	expect([sfx, blocks]).toEqual([2, 2]);
	const byId = (id: string) => (ops as { track: { name: string }; element: Record<string, any> }[]).find((op) => op.element.agent_id === id)!;
	// The whoosh leads into the line from 0 (it cannot start earlier); the ding plays while it still sounds, so on SFX 2.
	expect(byId("sfx-A01-1")).toMatchObject({ track: { name: "SFX", type: "audio" }, element: { start: 0, duration: 1.5, asset: { path: "sfx/whoosh.wav", type: "audio", name: "whoosh.wav" } } });
	expect(byId("sfx-A01-2")).toMatchObject({ track: { name: "SFX 2" }, element: { start: 1, duration: 0.4, params: { volume: -6 } } });
	// A block starts after its line starts and ends with the line's picture unless it says otherwise.
	expect(byId("blk-A01-1")).toMatchObject({ track: { name: "Titles", type: "text" }, element: { text: "Judul", start: 0.5, duration: 1.5 } });
	expect(byId("card")).toMatchObject({ track: { name: "Cards" }, element: { start: 3, duration: 1.5 } });
	expect(ops.some((op) => (op as { element: { text?: string } }).element.text === "never")).toBe(false);
	// The bed runs under the whole draft and goes down while A01's word and all of A03 (no words) are spoken.
	expect(music).toEqual({ duration: 5, keyframes: expect.any(Number) });
	const bed = byId("music");
	expect(bed).toMatchObject({ track: { name: "Music", type: "audio" }, element: { start: 0, duration: 5, params: { volume: -8, fadeOut: 1 } } });
	const level = (time: number) => {
		const keys = bed.element.keyframes as { time: number; value: number }[];
		const after = keys.findIndex((key) => key.time > time);
		if (after === 0) return keys[0].value;
		if (after < 0) return keys[keys.length - 1].value;
		const [a, b] = [keys[after - 1], keys[after]];
		return a.value + ((b.value - a.value) * (time - a.time)) / (b.time - a.time);
	};
	expect(bed.element.keyframes.every((key: { path: string }) => key.path === "volume")).toBe(true);
	expect([level(0.1), level(0.75), level(1.8), level(3.5), level(4.9)]).toEqual([-8, -18, -8, -18, -18]);
});

test("a music bed stops where its file ends, keeps its level without ducking, and is refused past its end", () => {
	const voices = new Map<string, LineVoice>([["A01", { path: "voice/A01.wav", duration: 4 }]]);
	const lines = parseScript("A01. Satu.");
	const short = assembleDraft({ lines, voices, lengths: new Map([["m.wav", 3]]), options: { music: { path: "m.wav", trimStart: 1, duck: 0 } } });
	expect(short.music).toEqual({ duration: 2, keyframes: 0 });
	expect((short.ops.at(-1) as { element: Record<string, unknown> }).element).toMatchObject({ trimStart: 1, duration: 2, params: { volume: -10 } });
	expect(() => assembleDraft({ lines, voices, lengths: new Map([["m.wav", 3]]), options: { music: { path: "m.wav", trimStart: 3 } } })).toThrow("past the end");
	// A sound effect whose length is not known and not given cannot be placed.
	expect(() => assembleDraft({ lines, voices, plan: { A01: { sfx: [{ path: "x.ogg" }] } } })).toThrow("give it a duration");
});

test("plan entries the draft could not use are refused with the line they belong to", () => {
	expect(() => checkPlanEntry("A01", { sfx: [{ at: 1 }] })).toThrow("Plan A01: sfx 1 needs a path.");
	expect(() => checkPlanEntry("A01", { sfx: [{ path: "s.wav", duration: 0 }] })).toThrow("sfx 1 duration must be above 0");
	expect(() => checkPlanEntry("A02", { blocks: [{ element: {} }] })).toThrow("Plan A02: block 1 needs a track with a name.");
	expect(() => checkPlanEntry("A02", { blocks: [{ track: { name: "T" }, element: { start: "1" } }] })).toThrow("block 1 start must be a number");
	expect(() => checkPlanEntry("A03", "shots/a03.png")).toThrow("Plan A03: must be an object.");
	expect(() => checkMusicBed({ volume: -10 })).toThrow("Plan music: needs a path.");
	expect(() => checkMusicBed({ path: "m.mp3", fadeIn: -1 })).toThrow("0 or more");
	expect(() => checkPlanEntry("A01", { visual: { kind: "news" }, sfx: [{ path: "s.wav", at: -0.2, volume: -3 }] })).not.toThrow();
});

test("the command reads the music and sound effect lengths from the files, and the draft applies with its new tracks", async () => {
	await fs.mkdir(path.join(root, "voice"));
	await fs.mkdir(path.join(root, "sounds"));
	await fs.writeFile(path.join(root, "naskah.txt"), "A01. Satu.\nA02. Dua.");
	await fs.writeFile(path.join(root, "voice", "A01.wav"), wav(2));
	await fs.writeFile(path.join(root, "voice", "A02.wav"), wav(2));
	await fs.writeFile(path.join(root, "sounds", "hit.wav"), wav(0.5));
	await fs.writeFile(path.join(root, "sounds", "bed.wav"), wav(3));
	await fs.writeFile(path.join(root, "plan.json"), JSON.stringify({
		music: { path: "sounds/bed.wav", volume: -12 },
		A01: { sfx: [{ path: "sounds/hit.wav" }, { path: "sounds/hit.wav", at: 0.2 }], blocks: [{ track: { name: "Titles", type: "text" }, element: { text: "Judul" } }] },
		A02: { sfx: [{ path: "./sounds/hit.wav", at: 0.5, duration: 0.25 }] },
	}));
	const summary = await assembleCommand({ script: "naskah.txt", plan: "plan.json", name: "sound" }, root, root);
	// The bed is 3 s of the 4 s of lines: it stops where the file ends.
	expect(summary).toMatchObject({ voiced: 2, sfx: 3, blocks: 1, music: { duration: 3 } });
	const draft = JSON.parse(await fs.readFile(path.join(root, "assemble", "sound.draft.json"), "utf8"));
	const scene = buildDefaultScene({ name: "Main", isMain: true });
	const lengthOf: Record<string, number> = { "voice/A01.wav": 2, "voice/A02.wav": 2, "sounds/hit.wav": 0.5, "sounds/bed.wav": 3 };
	const media = (e: { asset?: { path?: string; type?: string } }) => e.asset?.path ? { id: e.asset.path, type: "audio" as const, duration: lengthOf[e.asset.path] } : undefined;
	const outcome = computeAgentDraft({ scenes: [scene], rootSceneId: scene.id, ops: draft.ops, mediaFor: media as never, atomic: true,
		canvas: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 }, ripple: false });
	expect(outcome.applied).toBe(true);
	const audio = outcome.scenes[0].tracks.audio;
	const at = (name: string) => audio.find((track) => track.name === name)!.elements.map(({ startTime, duration }) => [startTime / TICKS_PER_SECOND, duration / TICKS_PER_SECOND]);
	// The path written with ./ is the same file, named the same way.
	expect(at("SFX")).toEqual([[0, 0.5], [2.5, 0.25]]);
	expect(at("SFX 2")).toEqual([[0.2, 0.5]]);
	expect(at("Music")).toEqual([[0, 3]]);
	expect(outcome.scenes[0].tracks.overlay.find((track) => track.name === "Titles")!.elements).toHaveLength(1);
});

test("the command refuses a sound file it cannot read the length of", async () => {
	await fs.mkdir(path.join(root, "voice"));
	await fs.writeFile(path.join(root, "naskah.txt"), "A01. Satu.");
	await fs.writeFile(path.join(root, "voice", "A01.wav"), wav(1));
	await fs.writeFile(path.join(root, "broken.mp3"), "not a sound");
	await fs.writeFile(path.join(root, "plan.json"), JSON.stringify({ A01: { sfx: [{ path: "broken.mp3" }] } }));
	await expect(assembleCommand({ script: "naskah.txt", plan: "plan.json" }, root, root)).rejects.toThrow("Could not read how long Sound 1 of A01 (broken.mp3) is");
	await fs.writeFile(path.join(root, "plan.json"), JSON.stringify({ music: { path: "missing.mp3" } }));
	await expect(assembleCommand({ script: "naskah.txt", plan: "plan.json" }, root, root)).rejects.toThrow("not a file under AGENT_FILES_ROOT");
});
