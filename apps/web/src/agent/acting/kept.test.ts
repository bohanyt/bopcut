import { expect, mock, test } from "bun:test";
import type { TimelineElement, TScene } from "@/timeline";
import { buildDefaultScene } from "@/timeline/scenes";
import { TICKS_PER_SECOND } from "@/wasm";
import type { DraftOp } from "../draft";
import { type Clip, type Made, pieceOf, readMade, redoEdits } from "./kept";
import { buildAnimation, readAnimation } from "./script";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("../draft");

const canvas = { width: 1080, height: 1920 }, T = TICKS_PER_SECOND;
const assets = { character: (name: string) => ({ mediaId: name }), place: (name: string) => ({ mediaId: name }), sky: (name: string) => ({ mediaId: name }) };
const mine = ({ agentId }: Clip) => /^a-(scene|caption)-\d+$/.test(agentId ?? "");
const LINES = [{ who: "Ann", says: "is that my cup", from: 0.4, to: 1.6 }, { who: "Ben", says: "no", from: 2, to: 2.4 }];
const SCENE = { place: "room", cast: [{ who: "Ann", at: "left" }, { who: "Ben", at: "right" }], shots: [{ shot: "two" }, { shot: "close", on: "Ben", when: 1.8 }] };

function draft(scenes: TScene[], ops: unknown[]): TScene[] {
	const result = computeAgentDraft({
		scenes, rootSceneId: scenes[0].id, ops: ops as DraftOp[], canvas, fps: { numerator: 30, denominator: 1 }, ripple: false,
		mediaFor: (element) => (element.mediaId ? { id: element.mediaId, type: "model" } : undefined), isModel: () => true,
	});
	expect((result.results as { ok: boolean; error?: string }[]).flatMap(({ ok, error }) => (ok ? [] : [error]))).toEqual([]);
	return result.scenes;
}
/** The animation placed on an empty timeline. */
function placed(more: object = {}, lines: object[] = LINES): { scenes: TScene[]; made: Made } {
	const { animation, problems } = readAnimation({ lines, scenes: [SCENE], ...more } as never, ["Ann", "Ben"], { heard: null, length: null });
	expect(problems).toEqual([]);
	const built = buildAnimation(animation, { canvas, assets, id: "a" }), track = { name: "Animation", type: "video" };
	const scenes = draft([buildDefaultScene({ name: "Main", isMain: true })], [...built.scenes.map((element) => ({ op: "add", element, track })), ...built.captions.map((element) => ({ op: "add", element, track: { name: "Captions", type: "text" } }))]);
	const said = Object.fromEntries(animation.scenes.map((scene, i) => [`a-scene-${i + 1}`, animation.lines.filter(({ from }) => from >= scene.from && from < scene.to).map(({ words }) => words.map(({ text }) => text).join(" ")).join()]));
	return { scenes, made: made(scenes, said) };
}
const made = (scenes: TScene[], said = {}) => readMade({ root: scenes[0], scenes, mine, said });
const all = (scenes: TScene[]) => readMade({ root: scenes[0], scenes, mine: () => true });
/** The scenes with each clip as `change` gives it back; none takes it away. */
const byHand = (scenes: TScene[], change: (clip: TimelineElement & { agentId: string }) => object | null) => scenes.map((scene) => {
	const edit = <Track extends { elements: readonly unknown[] }>(track: Track) => ({ ...track, elements: track.elements.flatMap((clip) => change(clip as never) ?? []) });
	return { ...scene, tracks: { main: edit(scene.tracks.main), overlay: scene.tracks.overlay.map(edit), audio: scene.tracks.audio.map(edit) } } as TScene;
});
const clipOf = (scenes: TScene[], agentId: string) => scenes.flatMap(({ tracks }) => [tracks.main, ...tracks.overlay, ...tracks.audio].flatMap((track): readonly TimelineElement[] => track.elements)).find((clip) => clip.agentId === agentId) as unknown as Clip;
const valueAt = ({ animations, params }: Clip, path: string, time: number) => {
	const keys = animations?.[path]?.keys ?? [], next = keys.findIndex((key) => key.time > time * T);
	if (!keys.length) return Number(params[path] ?? 0);
	if (next <= 0) return Number(keys.at(next < 0 ? -1 : 0)!.value);
	const [a, b] = [keys[next - 1], keys[next]];
	return Number(a.value) + ((Number(b.value) - Number(a.value)) * (time * T - a.time)) / (b.time - a.time);
};
const again = (old: Made, now: TScene[], next: ReturnType<typeof placed>) => {
	const { ops, kept, lost } = redoEdits({ made: old, now: all(now), next: next.made });
	return { ops, kept, lost, scenes: ops.length ? draft(next.scenes, ops) : next.scenes };
};
const ANN = "a-scene-1-1-ann", ARM = "part.ArmR.rotationX";
/** Her arm 40 higher at 1.2 s, as when somebody turns it there. */
const armUp = (clip: { agentId: string; animations?: unknown }) => {
	if (clip.agentId !== ANN) return clip;
	const own = clip as unknown as Clip, ticks = (time: number) => ({ id: `k${time}`, time: Math.round(time * T), segmentToNext: "linear", tangentMode: "flat" }), keys = own.animations[ARM].keys.filter(({ time }) => time < 1 * T || time > 1.4 * T);
	return { ...own, animations: { ...own.animations, [ARM]: { keys: [...keys, ...[1, 1.2, 1.4].map((time) => ({ ...ticks(time), value: Math.round(valueAt(own, ARM, time)) + (time === 1.2 ? 40 : 0) }))].sort((a, b) => a.time - b.time) } } };
};

test("nothing was changed: nothing is done again", () => {
	const first = placed(), { ops, kept, lost } = again(first.made, first.scenes, placed());
	expect([ops, kept, lost]).toEqual([[], [], []]);
});

test("made again as it was, the animation has every change by hand, and the next time too", () => {
	const first = placed(), cut = 0.3 * T;
	const now = byHand(first.scenes, (clip) => {
		if (clip.agentId === "a-scene-1-sky") return null;
		if (clip.agentId === "a-scene-1-camera-1") return { ...clip, duration: clip.duration - cut };
		if (clip.agentId === "a-scene-1-camera-2") return { ...clip, startTime: clip.startTime - cut, duration: clip.duration + cut };
		if (clip.agentId === "a-scene-1-2-ben") return { ...clip, params: { ...clip.params, "transform.positionX": Number(clip.params["transform.positionX"]) + 60 } };
		if (clip.agentId === "a-caption-1") return { ...clip, params: { ...clip.params, content: "is that MY cup" }, caption: { words: (clip as unknown as Clip).caption!.words.map((word, i) => (i === 2 ? { ...(word as object), text: "MY" } : word)), approximate: false } };
		return armUp(clip);
	});
	const withText = draft(now, [{ op: "add", element: { name: "Sign", text: "SALE", start: 0.5, duration: 1, keyframes: [{ path: "opacity", time: 0, value: 0 }, { path: "opacity", time: 0.5, value: 1, easing: "ease" }] }, track: { name: "Sign", type: "text", compound: { agentId: "a-scene-1" } } }]);
	const check = (scenes: TScene[]) => {
		expect(clipOf(scenes, "a-scene-1-sky")).toBeUndefined();
		for (const id of ["a-scene-1-camera-1", "a-scene-1-camera-2"]) expect([clipOf(scenes, id).startTime, clipOf(scenes, id).duration]).toEqual([clipOf(now, id).startTime, clipOf(now, id).duration]);
		expect(clipOf(scenes, "a-scene-1-2-ben").params).toEqual(clipOf(now, "a-scene-1-2-ben").params);
		expect(clipOf(scenes, "a-caption-1").params.content).toBe("is that MY cup");
		expect(clipOf(scenes, "a-caption-1").caption!.words[2]).toMatchObject({ text: "MY" });
		for (let time = 0; time < 2.9; time += 0.05) expect(valueAt(clipOf(scenes, ANN), ARM, time)).toBeCloseTo(valueAt(clipOf(now, ANN), ARM, time), 2);
		const sign = scenes.flatMap(({ tracks }) => tracks.overlay).find(({ name }) => name === "Sign")!.elements[0] as unknown as Clip;
		expect([sign.params.content, sign.startTime, sign.animations.opacity.keys.length]).toEqual(["SALE", 0.5 * T, 2]);
	};
	const second = placed(), kept = again(first.made, withText, second);
	expect(kept.lost).toEqual([]);
	expect(kept.kept).toEqual(expect.arrayContaining(["scene 1 room, Ann: ArmR at 0.9–1.4 s", "scene 1 room, Sky: deleted", "scene 1 room, Ben: position", "scene 1 room, Camera 1: two: timing", "scene 1 room: Sign, which was added"]));
	check(kept.scenes);
	// What is remembered is the version without them, so they are found once more.
	const third = again(second.made, kept.scenes, placed());
	expect(third.lost).toEqual([]);
	check(third.scenes);
});

test("a clip somebody added and attached goes with the same character again (L090)", () => {
	const first = placed(), BEN = "a-scene-1-2-ben", sign = (scenes: TScene[]) => scenes.flatMap(({ tracks }) => tracks.overlay).find(({ name }) => name === "Sign")!.elements[0] as TimelineElement;
	const now = draft(first.scenes, [{ op: "add", element: { name: "Sign", text: "SALE", start: 0.5, duration: 1, attachTo: BEN }, track: { name: "Sign", type: "text", compound: { agentId: "a-scene-1" } } }]);
	const kept = again(first.made, now, placed());
	expect(kept.lost).toEqual([]);
	expect(kept.kept).toEqual(["scene 1 room: Sign, which was added and goes with Ben"]);
	expect(sign(kept.scenes).attachedTo?.to).toEqual([clipOf(kept.scenes, BEN).id]);
	// Attached to what is not in the new version, and hidden: it is there, and what is not kept is told.
	const other = byHand(now, (clip) => (clip.name === "Sign" ? { ...clip, hidden: true, attachedTo: { ...clip.attachedTo, to: ["elsewhere"] } } : clip)), told = again(first.made, other, placed());
	expect(told.lost).toEqual(["scene 1 room: what Sign was attached to", "scene 1 room: that Sign was hidden"]);
	expect(sign(told.scenes).attachedTo).toBeUndefined();
	// One of its own clips that was attached since.
	const tied = draft(first.scenes, [{ op: "set", match: { agentId: ANN }, attachTo: BEN }]);
	expect(again(first.made, tied, placed()).lost).toEqual(["scene 1 room, Ann: what it was attached to"]);
});

test("on another gesture, a turned joint is turned as much more, and only where it was", () => {
	const first = placed(), now = byHand(first.scenes, armUp), next = placed({ scenes: [{ ...SCENE, actions: [{ who: "Ann", do: "point", when: 0.9, until: 2 }] }] }), { scenes, lost } = again(first.made, now, next);
	expect(lost).toEqual([]);
	const [fresh, arm] = [clipOf(next.scenes, ANN), clipOf(scenes, ANN)].map((clip) => (time: number) => valueAt(clip, ARM, time));
	expect(Math.abs(fresh(1.2) - valueAt(clipOf(first.scenes, ANN), ARM, 1.2))).toBeGreaterThan(20);
	expect(arm(1.2) - fresh(1.2)).toBeCloseTo(40, -0.5);
	for (const time of [0, 0.5, 0.8, 1.7, 2.2, 2.8]) expect(arm(time)).toBeCloseTo(fresh(time), 3);
});

test("a scene is known by its words when one comes before it, and what has no place anymore is told", () => {
	const first = placed(), now = byHand(first.scenes, (clip) => (clip.agentId === "a-scene-1-camera-2" ? { ...clip, params: { ...clip.params, "transform.positionX": 5 } } : armUp(clip)));
	const later = LINES.map((line) => ({ ...line, from: line.from + 3, to: line.to + 3 }));
	const moved = again(first.made, now, placed({ scenes: [{ ...SCENE, shots: undefined }, { ...SCENE, from: 3, shots: [{ shot: "two" }] }] }, later));
	expect(moved.kept).toEqual(["scene 1 room, Ann: ArmR at 3.9–4.4 s"]);
	expect(moved.ops[0].match).toEqual({ agentId: "a-scene-2-1-ann" });
	expect(moved.lost).toEqual(["scene 1 room, Camera 2: close: position (the new version has no such clip)"]);
	expect(again(first.made, now, placed({ scenes: [{ place: "yard", cast: SCENE.cast }] })).lost).toEqual(["scene 1 room: everything changed in it (the new version has no such scene)"]);
});

test("a scene that was trimmed is told, and the piece of one that was cut is known", () => {
	const first = placed(), now = byHand(first.scenes, (clip) => (clip.agentId === "a-scene-1" ? { ...clip, duration: 1.5 * T } : clip));
	expect(again(first.made, now, placed()).lost).toEqual(["1 room: timing"]);
	const scene = first.made.clips.find(({ agentId }) => agentId === "a-scene-1")!;
	expect([pieceOf(first.made, { ...scene, id: "other", agentId: undefined }), pieceOf(first.made, scene), pieceOf(first.made, { ...scene, id: "x", sceneId: "y", agentId: undefined })]).toEqual([true, false, false]);
});
