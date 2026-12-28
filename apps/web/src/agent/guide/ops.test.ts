import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { Canvas } from "@napi-rs/canvas";
import type { SourceWord } from "@/media/words";
import type { TScene, TimelineElement, VideoElement } from "@/timeline";
import { audio, scene, t, text, video } from "@/timeline/__tests__/compound-fixtures";
import type { DraftOp } from "../draft";
import { videoTiming } from "../point-follow-prep";
import { OP_CARDS, OP_NAMES, unknownOp } from "./ops";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("../draft");
const { guideText } = await import("./index");
const { freezeStill } = await import("../freeze");

// Captions measure their text.
const previous = Object.getOwnPropertyDescriptor(globalThis, "OffscreenCanvas");
beforeAll(() => Object.defineProperty(globalThis, "OffscreenCanvas", { configurable: true, writable: true, value: Canvas }));
afterAll(() => {
	if (previous) Object.defineProperty(globalThis, "OffscreenCanvas", previous);
	else Reflect.deleteProperty(globalThis, "OffscreenCanvas");
});

const say = (line: string, from = 0): SourceWord[] => line.split(" ").map((word, i) => ({ text: word, start: from + i * 0.5, end: from + i * 0.5 + 0.4 }));
/** Recordings are 40 s long, so each clip has more of its recording on both sides. */
const named = <T extends TimelineElement>(element: T, agentId: string, more: Partial<TimelineElement> = {}) => ({ ...element, agentId, sourceDuration: t(40), ...more }) as T;
const talk = (n: number) => named(video(`talk-${n}`, (n - 1) * 6, 6), `talk-${n}`, { mediaId: "media-talk", trimStart: t((n - 1) * 6 + 1) } as never);

/** A talk cut in three, a second camera, a title, a photo, two voices and a 3D character, with a note. */
function project(): TScene[] {
	return [scene("main", {
		main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [talk(1), talk(2), talk(3)] },
		overlay: [
			{ id: "t-title", name: "Titles", type: "text", hidden: false, elements: [named(text("title", 1, 3), "title")] },
			{ id: "t-photo", name: "Pictures", type: "video", muted: false, hidden: false, elements: [named({ ...video("photo", 4, 4), type: "image", mediaId: "media-photo" } as never, "photo")] },
			{ id: "t-cam", name: "Cam B", type: "video", muted: false, hidden: false, elements: [named(video("cam-b", 20, 18), "cam-b")] },
		],
		audio: [
			{ id: "t-vo", name: "Voice", type: "audio", muted: false, elements: [named(audio("vo-1", 0, 6), "vo-1")] },
			{ id: "t-vo2", name: "Voice 2", type: "audio", muted: false, elements: [named(audio("vo-2", 20, 6), "vo-2")] },
		],
	} as never, { bookmarks: [{ id: "note-1", time: t(4), note: "Shorter here", author: "user" }, { id: "note-2", time: t(9), note: "A title here?", author: "agent" }] as never })];
}

const WORDS: Record<string, SourceWord[]> = {
	"media-talk": say("so this is the story of the baker who opened his shop on a rainy day and nobody came until the evening when everyone came at once and he sold out", 1),
	"media-vo-1": say("the baker opens his shop and then it rains"),
	"media-vo-2": say("the baker opens his shop and then it rains", 0.2),
};
const SIZE: Record<string, { width: number; height: number }> = { "media-talk": { width: 1920, height: 1080 }, "media-photo": { width: 1600, height: 900 } };
const TYPE: Record<string, string> = { "media-talk": "video", "media-cam-b": "video", "media-photo": "image", "media-vo-1": "audio", "media-vo-2": "audio" };
// The editor reads the frozen frame first: at 4 s, talk-1 shows second 5 of its recording.
const still = freezeStill(OP_CARDS.freeze.example as never);
still.sourceSeconds = 5;

/** Ops an example needs before it: what it works on. */
const BEFORE: Partial<Record<DraftOp["op"], DraftOp[]>> = {
	ungroup: [{ ...OP_CARDS.group.example, agent_id: "badge" } as DraftOp],
	angles: [OP_CARDS.multicam.example],
	"words-per-caption": [OP_CARDS.captions.example],
	"typing-sound": [{ op: "animate", match: { agentId: "title" }, in: "typewriter" }],
	motion: [{ op: "add", track: { name: "Cast", type: "video" }, element: { agent_id: "hero", name: "Hero", asset: { path: "models/hero.glb", type: "model", name: "Hero" }, start: 0, duration: 6 } }],
};

function run(ops: DraftOp[]) {
	const scenes = project();
	const talk1 = scenes[0].tracks.main.elements[0];
	return computeAgentDraft({
		scenes, rootSceneId: "main", ops, canvas: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 }, ripple: false,
		mediaFor: (element) => element === still ? { id: "frame", type: "image", width: 1920, height: 1080 }
			: typeof element.asset === "object" ? { id: `loaded-${element.name}`, type: element.asset.type, width: 1600, height: 900, duration: 10 }
			: element.mediaId ? { id: element.mediaId, type: TYPE[element.mediaId] as never, ...SIZE[element.mediaId], duration: 40 } : undefined,
		wordsOf: (id) => WORDS[id], sizeOf: (id) => SIZE[id], mediaType: (id) => TYPE[id], isModel: (id) => id === "loaded-Hero",
		captionsOf: () => ({ preset: null, glossary: { fixes: [], keywords: [] } }),
		followOf: () => [{ clip: talk1 as VideoElement, plan: { scale: 1.6, zoom: 1, keys: [{ time: 0, positionX: 0, positionY: 0 }, { time: 2, positionX: 40, positionY: 0 }], lostShare: 0, inWindow: false } }],
		// Seen at every frame it is looked for.
		pointOf: () => ({ at: t(1), point: { x: 0.5, y: 0.4 }, seen: { get: () => ({ x: 0.5, y: 0.4, lost: false }) } as never, timing: videoTiming(talk1), media: SIZE["media-talk"] }),
		shotsOf: () => ({ cuts: [t(4)], found: 1, read: talk1 as never }),
		coverOf: () => ({ canvas: { width: 1080, height: 1920 }, picture: { mediaId: "frame", name: "frame", width: 1920, height: 1080 }, seconds: 4, noSubject: "test" }),
		typing: { nameOf: (name) => `${name} · typing`, mediaOf: () => ({ id: "media-vo-1", type: "audio", duration: 40 }) },
		lineUpOf: () => [{ id: "media-talk", group: 0, at: 0 }, { id: "media-cam-b", group: 0, at: 1 }, { id: "media-vo-1", group: 0, at: 0.5 }],
	});
}

test("every op has a card, and every card's example does what it says on a real timeline", () => {
	const failed: string[] = [];
	for (const name of OP_NAMES) {
		const { example } = OP_CARDS[name];
		expect(example.op).toBe(name);
		if (name === "restore-version") continue;
		const before = BEFORE[name] ?? [];
		const { results } = run([...before, example]);
		const result = results.at(-1);
		if (!result?.ok) failed.push(`${name}: ${result?.error ?? JSON.stringify(result)}`);
	}
	expect(failed).toEqual([]);
	// The one op an editor runs alone.
	expect(run([OP_CARDS["restore-version"].example, OP_CARDS.cut.example]).results[0].error).toContain("only op");
});

test("an op that does not exist is answered with the one to use, and every op there is", () => {
	expect(unknownOp("trim")).toStartWith("unknown op: trim. Use set with duration and trimStart. The ops are add, set,");
	expect(unknownOp("anmiate")).toContain("Use animate.");
	expect(unknownOp("Words_Per_Caption")).toContain("Use words-per-caption.");
	expect(unknownOp("teleport")).toStartWith("unknown op: teleport. The ops are");
	expect(run([{ op: "split", match: { agentId: "talk-1" } } as never]).results[0].error).toContain("cut takes a range out");
});

test("the guide answers in a few lines: an index, an op, a job, a list", async () => {
	const index = await guideText();
	expect(index.length).toBeLessThan(1500);
	expect(index).toContain("short-from-stream");
	expect(await guideText("op:cut")).toContain('Example: {"op":"cut","start":4.2,"end":5.1}');
	// captions is an op and a job: both come.
	expect(await guideText("captions")).toContain("1. read_transcript");
	expect(await guideText("captions")).toContain('{"op":"captions"');
	expect(await guideText("job:captions")).not.toContain("Example:");
	expect(await guideText("list:effects")).toMatch(/- blur: intensity 0–100/);
	expect(await guideText("transitions")).toContain("crossfade");
	await expect(guideText("short-from-strem")).rejects.toThrow("Did you mean short-from-stream?");
	for (const topic of index.match(/^Jobs: .*$/m)![0].matchAll(/([a-z-]+) \(/g)) expect((await guideText(`job:${topic[1]}`)).length).toBeLessThan(topic[1] === "animation" ? 2048 : 1024);
	// Everyday words lead to the job that makes them.
	for (const word of ["character", "minecraft", "3D", "skin", "camera3d"]) expect(await guideText(word)).toStartWith("animation: ");
	for (const word of ["keyframes", "easing", "ease-in-out", "smooth"]) expect(await guideText(word)).toContain("1 leaves it as it was");
	expect((await guideText("keyframes")).length).toBeLessThan(1200);
	// How a thing looks from a moment on is on the page of places.
	expect(await guideText("states")).toContain('{"what":"Car","state":"broken","from":"it melts","pop":true}');
	for (const list of ["shots", "places", "real-light", "held"]) expect((await guideText(list)).length).toBeLessThan(1200);
	// What makes a 3D scene look real is on one page, found by what people call it.
	expect(await guideText("hdr")).toContain('"lightRoom":"photo"');
	expect(await guideText("puddles")).toContain('"groundWet":0.7');
	for (const name of OP_NAMES) expect((await guideText(`op:${name}`)).length).toBeLessThan(1200);
});

test("docs/agent/ops.md is written from the same cards (bun apps/web/scripts/ops-page.ts)", async () => {
	const { opsPage } = await import("./page");
	// A Windows checkout may have its lines end in CRLF.
	expect((await Bun.file(new URL("../../../../../docs/agent/ops.md", import.meta.url)).text()).replaceAll("\r\n", "\n")).toBe(opsPage());
});
