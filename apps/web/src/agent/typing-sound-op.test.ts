import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { Canvas } from "@napi-rs/canvas";
import * as mediaProcessing from "@/media/processing";
import type { TProject } from "@/project/types";
import { resetTextMeasurementContext } from "@/text/measure-element";
import type { AudioElement, SceneTracks, TScene } from "@/timeline";
import { scene, t } from "@/timeline/__tests__/compound-fixtures";
import type { DraftOp } from "./draft";
import type { TypingSounds } from "./draft-ops/typing-sound";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { computeAgentDraft } = await import("./draft");
const { applyDraft } = await import("./bridge");
const { storageService } = await import("@/services/storage/service");

const previous = Object.getOwnPropertyDescriptor(globalThis, "OffscreenCanvas");
beforeAll(() => {
	Object.defineProperty(globalThis, "OffscreenCanvas", { configurable: true, writable: true, value: Canvas });
	resetTextMeasurementContext();
});
afterAll(() => {
	if (previous) Object.defineProperty(globalThis, "OffscreenCanvas", previous);
	else Reflect.deleteProperty(globalThis, "OffscreenCanvas");
	resetTextMeasurementContext();
});
let restore = () => {};
afterEach(() => {
	restore();
	restore = () => {};
	mock.restore();
	EditorCore.reset();
});

const empty = () => ({ overlay: [], main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, audio: [] }) as unknown as SceneTracks;
/** Ten letters in a second, from 0.1 s after the text starts. */
const hook = (start = 2, track = "Hook") => ({ op: "add", track: { name: track, type: "text" }, element: { agent_id: track.toLowerCase(), name: track, text: "halo semua", start, duration: 6, animate: { in: { type: "typewriter", duration: 1 } } } });
const typing = (more: object = {}) => ({ op: "typing-sound", match: { agentId: "hook" }, ...more });

const made: TypingSounds = { nameOf: (name) => `${name} · typing`, mediaOf: ({ keys }) => ({ id: `keys-${keys.length}`, type: "audio", duration: 1.03, hasAudio: true }) };
function run(ops: object[], { scenes = [scene("main", empty())] as TScene[], sounds = made as TypingSounds | null } = {}) {
	return computeAgentDraft({
		scenes, rootSceneId: "main", ops: ops as DraftOp[], canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false, typing: sounds ?? undefined,
		mediaFor: ({ mediaId }) => (mediaId ? { id: mediaId, type: "audio", duration: 1.03, hasAudio: true } : undefined),
	});
}
const heard = (tracks: SceneTracks) => tracks.audio.flatMap((track) => track.elements.map((clip) => [track.name, clip.name, clip.startTime, clip.agentId, (clip as AudioElement).params.volume] as const));

test("a text added in the same draft gets its typing sound from its first letter, at the volume asked for", () => {
	const { scenes, results } = run([hook(), typing({ volume: -4, agent_id: "clicks" })]);
	expect(results[1]).toMatchObject({ ok: true, keys: 10, elements: [{ agentId: "clicks" }] });
	expect(heard(scenes[0].tracks)).toEqual([["Typing", "Hook · typing", t(2.1), "clicks", -4]]);
});

test("asked for again, the sound at the same moment is replaced and keeps its volume; one over another gets a track of its own", () => {
	const first = run([hook(), typing({ volume: -4 })]);
	const again = run([typing()], { scenes: first.scenes });
	expect(again.results[0]).toMatchObject({ ok: true, replaced: 1 });
	expect(heard(again.scenes[0].tracks)).toEqual([["Typing", "Hook · typing", t(2.1), undefined, -4]]);
	const two = run([hook(2.5, "Second"), typing({ match: { agentId: "second" } })], { scenes: first.scenes });
	expect(heard(two.scenes[0].tracks).map(([track, name]) => [track, name])).toEqual([["Typing", "Hook · typing"], ["Typing 2", "Second · typing"]]);
});

test("a text inside a compound clip has its sound in there", () => {
	const { scenes, results } = run([hook(), { op: "group", agent_id: "card", name: "Card", match: [{ agentId: "hook" }] }, typing()]);
	expect(results.map(({ error }) => error)).toEqual([undefined, undefined, undefined]);
	const root = scenes.find(({ id }) => id === "main")!, card = [...root.tracks.overlay.flatMap((track) => track.elements as { type: string }[]), ...root.tracks.main.elements].find(({ type }) => type === "compound");
	expect(heard(root.tracks)).toEqual([]);
	expect(heard(scenes.find(({ id }) => id === (card as unknown as { sceneId: string }).sceneId)!.tracks)).toEqual([["Typing", "Hook · typing", t(0.1), undefined, 0]]);
});

test("another text of the same name that starts with it keeps its own sound", () => {
	const twin = { ...hook(2, "Other"), element: { ...hook(2, "Other").element, name: "Hook" } };
	const both = run([hook(), twin, typing({ agent_id: "clicks" }), typing({ match: { agentId: "other" }, agent_id: "clicks-b" })]);
	expect(heard(both.scenes[0].tracks).map(([track, , , id]) => [track, id])).toEqual([["Typing", "clicks"], ["Typing 2", "clicks-b"]]);
	const again = run([typing({ agent_id: "clicks", volume: -9 })], { scenes: both.scenes });
	expect(again.results[0]).toMatchObject({ ok: true, replaced: 1 });
	expect(heard(again.scenes[0].tracks).map(([, , , id, volume]) => [id, volume]).sort()).toEqual([["clicks", -9], ["clicks-b", 0]]);
});

test("a locked text gets its sound, a muted Typing track is passed over, and a text of another timeline is refused", () => {
	const [{ tracks }] = run([hook()]).scenes;
	const locked = { ...tracks, overlay: tracks.overlay.map((track) => ({ ...track, locked: true })), audio: [{ id: "quiet", name: "Typing", type: "audio", muted: true, elements: [] }] } as unknown as SceneTracks;
	const { scenes, results } = run([typing()], { scenes: [scene("main", locked)] });
	expect(results[0]).toMatchObject({ ok: true, keys: 10 });
	expect(heard(scenes[0].tracks).map(([track]) => track)).toEqual(["Typing 2"]);
	const other = run([typing({ match: { agentId: "hook", sceneId: "short" } })], { scenes: [scene("main", empty()), scene("short", tracks)] });
	expect(other.results[0].error).toContain("another timeline");
	expect(other.scenes.map((each) => heard(each.tracks))).toEqual([[], []]);
});

test("it says why there is no typing sound", () => {
	const error = (ops: object[], sounds: TypingSounds | null = made) => run(ops, { sounds }).results.at(-1).error;
	const still = { ...hook(), element: { ...hook().element, animate: undefined } };
	expect(error([still, typing()])).toContain("no letter of hook is typed; give it {op: animate, in: typewriter} first");
	expect(error([{ op: "add", track: { name: "S", type: "graphic" }, element: { agent_id: "hook", name: "S", graphic: { definitionId: "line" }, start: 0, duration: 1 } }, typing()])).toContain("is for a text, and hook is graphic");
	expect(error([hook(), typing()], null)).toContain("open editor");
	expect(error([hook(), typing({ volume: "loud" })])).toContain("volume is in dB");
	expect(error([hook(), typing({ gain: 2 })])).toContain("unknown field gain");
});

test("the editor makes the file for a text that is new in the draft, without words, as one Undo step", async () => {
	const files: File[] = [], results: unknown[] = [];
	spyOn(mediaProcessing, "processMediaFile").mockImplementation(async ({ file }) => {
		files.push(file as File);
		return { name: file.name, type: "audio", file, duration: 1.03, hasAudio: true } as never;
	});
	const realFetch = globalThis.fetch;
	globalThis.fetch = (async (url: string, init?: { body?: string }) => {
		if (String(url) === "/api/agent/applied") results.push(JSON.parse(init?.body ?? "{}"));
		return new Response("{}");
	}) as typeof fetch;
	const saved: { words?: unknown }[] = [];
	const stubs = { promoteMediaAssets: async () => {}, deleteMediaAsset: async () => {}, saveMediaAsset: async ({ mediaAsset }: { mediaAsset: { words?: unknown } }) => { saved.push(mediaAsset); } };
	Object.assign(storageService, stubs);
	restore = () => {
		globalThis.fetch = realFetch;
		for (const key of Object.keys(stubs)) Reflect.deleteProperty(storageService, key);
	};
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = [scene("main", empty())];
	editor.project.setActiveProject({ project: { metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main", settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } } } as unknown as TProject });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.media.setAssets({ assets: [] });

	await applyDraft({ schema: "opencut-agent-draft-1", rev: "typed", ops: [hook(), typing({ volume: -4 })] } as never);
	// Saving is off here.
	expect(results.at(-1)).toMatchObject({ applied: true, results: [{ ok: true }, { ok: true, keys: 10 }] });
	expect(files.map(({ name, type, size }) => [name, type, size])).toEqual([["Hook · typing.wav", "audio/wav", 44 + 1.03 * 48_000 * 2]]);
	expect(saved.map(({ words }) => words)).toEqual([[]]);
	const [asset] = editor.media.getAssets();
	const clips = () => editor.scenes.getActiveScene().tracks.audio.flatMap(({ elements }) => elements as AudioElement[]);
	expect(clips()).toMatchObject([{ mediaId: asset.id, name: "Hook · typing", startTime: t(2.1) }]);
	editor.command.undo();
	expect(clips()).toEqual([]);
});
