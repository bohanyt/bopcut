import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildBlockyCharacter } from "@/model3d/blocky-character";
import { drawSkin } from "@/model3d/draw-skin";
import { emptyGeometry, glbOf, GlbWriter } from "@/model3d/glb-writer";
import { readStanding, worldsOf } from "@/model3d/own-character";
import { CURRENT_PROJECT_VERSION } from "@/services/storage/migrations";
import { CANVAS_UNITS } from "@/space3d/units";
import type { TimelineElement, TScene } from "@/timeline";
import { buildDefaultScene } from "@/timeline/scenes";
import { TICKS_PER_SECOND } from "@/wasm";
import { putAwayDraft } from "../draft-queue";
import type { DraftOp } from "../draft";
import { readReviewableProject } from "../transcript-view-server";
import { act } from "./act";
import { Actor, numbers, readModel } from "./check";
import { type Clip, contentOf } from "./kept";
import { add, minus, size, turned, type Vec3 } from "./rig";
import { keysOfClip, namesOf, placingOf, stagesOf } from "./stage";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("../draft");

const canvas = { width: 1080, height: 1920 }, T = TICKS_PER_SECOND, pixels = canvas.height / CANVAS_UNITS, signal = new AbortController().signal;
let workspace: string, data: string | undefined;
beforeAll(async () => { workspace = await fs.mkdtemp(path.join(os.tmpdir(), "agent-act-")); data = process.env.BOPENCUT_DATA; process.env.BOPENCUT_DATA = workspace; });
afterAll(async () => { if (data === undefined) delete process.env.BOPENCUT_DATA; else process.env.BOPENCUT_DATA = data; await fs.rm(workspace, { recursive: true, force: true }); });

const jsonOf = (glb: Uint8Array) => { const end = 20 + new DataView(glb.buffer, glb.byteOffset).getUint32(12, true); return { json: JSON.parse(new TextDecoder().decode(glb.subarray(20, end))), bin: glb.subarray(end + 8) }; };
/** A character as another program saves it: in centimetres, off the middle, seen from behind. */
const foreign = (() => {
	const { json, bin } = jsonOf(buildBlockyCharacter(drawSkin({ shirt: "red" })));
	json.nodes.push({ name: "Armature", children: json.scenes[0].nodes, rotation: [0, 1, 0, 0], translation: [300, 20, -100], scale: [100, 100, 100] });
	json.scenes[0].nodes = [json.nodes.length - 1];
	return glbOf(json, bin);
})();
/** `parts`: more boxes with a name, each by its foot and its size. */
function box([width, height, depth]: Vec3, parts: Record<string, [Vec3, Vec3]> = {}): Uint8Array {
	const file = new GlbWriter(), geometry = emptyGeometry();
	for (const x of [-0.5, 0.5]) for (const y of [0, 1]) for (const z of [-0.5, 0.5]) { geometry.pos.push(x, y, z); geometry.normal.push(0, 0, 1); geometry.uv.push(0, 0); }
	geometry.idx.push(0, 1, 2, 5, 6, 7);
	return file.finish({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0, ...Object.keys(parts).map((_, i) => i + 1)] }], nodes: [{ name: "Box", mesh: 0, scale: [width, height, depth] }, ...Object.entries(parts).map(([name, [translation, scale]]) => ({ name, mesh: 0, translation, scale }))], meshes: [{ primitives: [file.primitive(geometry, 0)] }], materials: [{ name: "One" }] } as never);
}
const FILES: Record<string, Uint8Array> = { kos: buildBlockyCharacter(drawSkin({ shirt: "green" })), tenant: foreign, machine: box([0.8, 1.7, 0.6], { Slot: [[0.4, 1.1, 0.1], [0.02, 0.04, 0.2]], Bell: [[-0.4, 1.3, 0], [0.02, 0.05, 0.05]] }), room: box([12, 3, 12]) };
const model = (name: string, mediaId: string, params: object, more: object = {}) => ({ name, mediaId, start: 0, duration: 6, params, ...more, track: { name } });
const X = 400, CONTENT = [
	{ agent_id: "cam", name: "Camera", graphic: { definitionId: "camera3d", params: { cameraOrbit: 90, cameraElevation: 10, cameraDistance: 6 } }, start: 0, duration: 6, params: { "transform.positionX": X }, keyframes: [{ path: "cameraDistance", time: 0, value: 6 }, { path: "cameraDistance", time: 6, value: 5 }], track: { name: "Camera" } },
	{ agent_id: "sun", name: "Sun", graphic: { definitionId: "light3d", params: { lightKind: "directional" } }, start: 0, duration: 6, track: { name: "Sun" } },
	// They stand in a row along z, seen from +x.
	model("Pak Kos.glb", "kos", { modelPlacement: "file", rotationY: 90, modelScale: 1.2, "transform.positionX": X, "transform.positionY": 300, "transform.positionZ": 500 }),
	model("tenant", "tenant", { modelScale: 1.8, rotationY: -90, "transform.positionX": X, "transform.positionY": -370, "transform.positionZ": -400, "part.ArmR.rotationX": -40, opacity: 0.9 }, { start: 1, duration: 5, keyframes: [{ path: "part.Head.rotationY", time: 0, value: 10 }, { path: "part.Head.rotationY", time: 2, value: 30 }] }),
	model("Machine", "machine", { modelPlacement: "file", "transform.positionX": X - 700, "transform.positionY": 300 }),
	model("Room", "room", { modelPlacement: "file", "transform.positionY": 300 }),
];

async function putMedia(dir: string, id: string, name: string, glb: Uint8Array) {
	await fs.writeFile(path.join(dir, "media", `${id}.glb`), glb);
	await fs.writeFile(path.join(dir, "media", "_metadata", `${id}.json`), JSON.stringify({ name, type: "model", diskFile: `${id}.glb` }));
}
const drafted = (scenes: TScene[], ops: unknown[], ids = new Map<string, string>()) => computeAgentDraft({
	scenes, rootSceneId: scenes[0].id, ops: ops as DraftOp[], canvas, fps: { numerator: 30, denominator: 1 }, ripple: false,
	mediaFor: (element) => { const id = element.mediaId ?? ids.get((element.asset as { path?: string } | undefined)?.path ?? ""); return id ? { id, type: "model" } : undefined; }, isModel: () => true,
});
/** A project on disk with the scene in it, 2 s into the timeline and trimmed by 0.5 s. */
async function project(content: object[] = CONTENT): Promise<string> {
	const id = `p-${randomUUID().slice(0, 8)}`, dir = path.join(workspace, "projects", id), root = buildDefaultScene({ name: "Main", isMain: true });
	await fs.mkdir(path.join(dir, "media", "_metadata"), { recursive: true });
	for (const [name, glb] of Object.entries(FILES)) await putMedia(dir, name, `${name}.glb`, glb);
	const { scenes, results } = drafted([root], [{ op: "add", element: { agent_id: "yard", name: "The yard", start: 2, duration: 5.5, trimStart: 0.5, compound: { space: "3d", elements: content } }, track: { name: "Scene", type: "video" } }]);
	expect((results as { ok: boolean; error?: string }[]).flatMap(({ ok, error }) => (ok ? [] : [error]))).toEqual([]);
	await save(id, scenes);
	return id;
}
const save = (id: string, scenes: TScene[]) => fs.writeFile(path.join(workspace, "projects", id, "project.json"), JSON.stringify({ version: CURRENT_PROJECT_VERSION, metadata: { id, name: "Act", mode: "editing", createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z" }, settings: { canvasSize: canvas, fps: { numerator: 30, denominator: 1 } }, scenes, currentSceneId: scenes[0].id }));
let sent: { op: string }[] = [];
const context = {
	get filesRoot() { return workspace; }, get workspace() { return workspace; }, signal, stage: () => {},
	get drafts() { return { workspace, signal, editorOpen: async () => false, waitMs: 0, openHidden: null, applyOnServer: async (projectId: string, rev: string) => {
		// Stands in for the editor: it takes the new files and applies the draft.
		const [file] = await fs.readdir(path.join(workspace, "drafts")), { ops } = JSON.parse(await fs.readFile(path.join(workspace, "drafts", file), "utf8")) as { ops: { op: string; asset?: { path: string; name: string }; element?: { asset?: { path: string; name: string } } }[] };
		const { scenes } = await readReviewableProject(projectId, signal), ids = new Map<string, string>();
		for (const { asset, element } of ops) { const given = asset ?? element?.asset; if (given && !ids.has(given.path)) { const id = `m${randomUUID().slice(0, 8)}`; ids.set(given.path, id); await putMedia(path.join(workspace, "projects", projectId), id, given.name, new Uint8Array(await fs.readFile(path.join(workspace, given.path)))); } }
		const result = drafted(scenes, ops, ids);
		sent = ops;
		await save(projectId, result.scenes);
		await putAwayDraft(workspace, rev);
		return { rev, projectId, applied: true, saved: true, results: result.results };
	} }; },
};
const doing = (projectId: string, args: object) => act({ projectId, ...args }, context as never);
/** The clips inside the scene, as they are saved. */
async function inside(projectId: string): Promise<{ raw: TimelineElement[]; clips: Clip[] }> {
	const { root, scenes } = await readReviewableProject(projectId, signal), scene = scenes.find(({ id }) => id !== root!.id)!, tracks = [...scene.tracks.overlay, scene.tracks.main];
	return { raw: tracks.flatMap((track): readonly TimelineElement[] => track.elements), clips: contentOf(scene.tracks).clips };
}
const glbOfClip = async (projectId: string, { mediaId }: Clip) => new Uint8Array(await fs.readFile(path.join(workspace, "projects", projectId, "media", `${mediaId}.glb`)));
/** Where a joint is as the file lies in the scene, before anything of it is turned. */
async function jointOf(projectId: string, clip: Clip, name: string): Promise<Vec3> {
	const glb = await glbOfClip(projectId, clip), { json } = jsonOf(glb), index = json.nodes.findIndex((node: { name?: string }) => node.name === name), world = worldsOf(json).get(index)!;
	return placingOf(clip, readStanding(glb), canvas).at([world[12], world[13], world[14]]);
}
const named = (clips: Clip[], name: string) => clips.find((clip) => clip.name === name)!;
const near = (a: Vec3, b: Vec3) => size(minus(a, b));
const STORY = {
	lines: [{ who: "tenant", says: "please send it for me", from: 3, to: 4.2 }], characters: [{ name: "tenant", holds: "phone" }],
	actions: [{ who: "tenant", do: "offer", at: "Pak Kos", when: 3 }, { who: "pak kos", do: "take", at: "tenant", when: 4.4 }, { who: "pak-kos", do: "tap", at: "machine", when: 6 }],
};

test("characters of a scene act where they stand, as large as they are, and nothing else of it changes (L037)", async () => {
	const id = await project(), before = await inside(id), was = { kos: await jointOf(id, named(before.clips, "Pak Kos.glb"), "Head"), tenant: await jointOf(id, named(before.clips, "tenant"), "Head") };
	const result = await doing(id, STORY), after = await inside(id);
	expect(result).toMatchObject({ scene: "The yard", from: 2, to: 7.5, acting: ["tenant", "Pak-Kos"], does: ["3 tenant offer", "4.4 Pak-Kos take", "6 Pak-Kos tap"] });
	expect(result.notes ?? []).toEqual([]);
	for (const name of ["Camera", "Sun", "Machine", "Room"]) expect(after.raw.find((clip) => clip.name === name)).toEqual(before.raw.find((clip) => clip.name === name)!);
	const kos = named(after.clips, "Pak Kos.glb"), tenant = named(after.clips, "tenant");
	expect(after.clips).toHaveLength(before.clips.length);
	expect([tenant.startTime, tenant.duration, kos.duration]).toEqual([1 * T, 5 * T, 6 * T]);
	expect(near(await jointOf(id, kos, "Head"), was.kos)).toBeLessThan(0.02);
	expect(near(await jointOf(id, tenant, "Head"), was.tenant)).toBeLessThan(0.02);
	expect(tenant.params).toMatchObject({ modelPlacement: "file", opacity: 0.9, "part.ArmR.rotationX": 0, "part.Phone.visible": true });
	expect(kos.params["part.Phone.visible"]).toBe(false);
	// The phone is in one hand at a time, from the first moment on (L037).
	const shown = (clip: Clip) => clip.animations["part.Phone.visible"].keys.map(({ time, value }) => [Math.round(((clip.startTime + time) / T) * 10) / 10, value] as unknown[]);
	expect([shown(tenant)[0], shown(kos)[0]]).toEqual([[1, true], [0, false]]);
	expect([shown(tenant).at(-1)![1], shown(kos).at(-1)![1], shown(tenant).at(-1)![0]]).toEqual([false, true, shown(kos).at(-1)![0]]);
	// The hand of whoever takes it gets to the one who holds it out, and later to the machine.
	const actor = async (clip: Clip) => new Actor(clip, readModel(await glbOfClip(id, clip)), pixels), [he, she] = [await actor(kos), await actor(tenant)];
	expect(Math.min(...[3, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6].map((time) => near(he.hand("R", time)!, she.hand("R", time)!)))).toBeLessThan(0.45);
	const front = (X - 700) / pixels + 0.4, taps = [4.6, 4.7, 4.8, 4.9, 5, 5.1].map((time) => Math.min(...(["R", "L"] as const).map((side) => he.hand(side, time)![0])));
	expect(Math.min(...taps)).toBeLessThan(front + 0.35);
	// Their feet stay on the floor they had.
	for (const time of [0.5, 2, 4]) expect(Math.min(he.sole("R", time)![1], he.sole("L", time)![1])).toBeCloseTo(-300 / pixels, 1);
	expect(tenant.animations["part.Mouth.positionZ"].keys.length).toBeGreaterThan(4);
});

test("asked again, they start from where they stood and act anew", async () => {
	const id = await project(), things = [{ name: "Card", model: "card.glb" }];
	await fs.writeFile(path.join(workspace, "card.glb"), box([0.3, 0.2, 0.01]));
	const story = { things, characters: [{ name: "tenant", holds: "card" }], actions: [{ who: "tenant", do: "offer", at: "Pak Kos", when: 3 }, { who: "Pak Kos", do: "take", when: 4.4 }] };
	await doing(id, story);
	const first = await inside(id), cards = first.clips.filter(({ name }) => name === "Card");
	expect(cards.map(({ agentId }) => agentId)).toEqual(["act-yard-tenant-thing-card-1"]);
	await doing(id, story);
	const second = await inside(id);
	expect(second.clips.filter(({ name }) => name === "Card")).toHaveLength(1);
	for (const name of ["tenant", "Pak Kos.glb"]) {
		const [one, two] = [named(first.clips, name), named(second.clips, name)];
		for (const path of ["transform.positionX", "transform.positionY", "transform.positionZ", "modelScale", "rotationY"]) expect(Math.abs(Number(two.params[path]) - Number(one.params[path]))).toBeLessThan(path.startsWith("transform") ? 2 : 0.5);
		for (const path of Object.keys(one.animations)) expect(Math.abs(two.animations[path].keys.length - one.animations[path].keys.length)).toBeLessThan(12);
	}
	// Without the card in the story, it is gone.
	await doing(id, { actions: [{ who: "tenant", do: "wave", when: 3 }] });
	expect((await inside(id)).clips.filter(({ name }) => name === "Card")).toEqual([]);
	expect(sent.map(({ op }) => op)).toEqual(["delete", "replace-media", "set"]);
});

test("in one of two scenes of the same name, acting anew takes its own things away (L073)", async () => {
	const id = await project(), elements = CONTENT.map((clip) => ({ ...clip, agent_id: undefined })), { root, scenes } = await readReviewableProject(id, signal);
	const more = [2, 9].map((start) => ({ op: "add", element: { name: "Shop", start: start + 6, duration: 6, compound: { space: "3d", elements } }, track: { name: "Shops", type: "video" } }));
	const added = drafted([root!, ...scenes.filter((scene) => scene.id !== root!.id)], more);
	expect((added.results as { ok: boolean }[]).every(({ ok }) => ok)).toBe(true);
	await save(id, added.scenes);
	await fs.writeFile(path.join(workspace, "card.glb"), box([0.3, 0.2, 0.01]));
	const shops = contentOf((await readReviewableProject(id, signal)).root!.tracks).clips.filter(({ name }) => name === "Shop");
	expect(shops).toHaveLength(2);
	const cards = async () => { const { scenes: all } = await readReviewableProject(id, signal); return shops.map(({ sceneId }) => contentOf(all.find((scene) => scene.id === sceneId)!.tracks).clips.filter(({ name }) => name === "Card").length); };
	const story = (scene: string, when: number) => ({ scene, things: [{ name: "Card", model: "card.glb" }], characters: [{ name: "tenant", holds: "card" }], actions: [{ who: "tenant", do: "wave", when }] });
	await doing(id, story(shops[0].id, 10));
	await doing(id, story(shops[1].id, 17));
	expect(await cards()).toEqual([1, 1]);
	// The first acts without the card: that one goes, and the other scene keeps its own.
	await doing(id, { scene: shops[0].id, actions: [{ who: "tenant", do: "wave", when: 10 }] });
	expect(await cards()).toEqual([0, 1]);
});

test("a card goes into the slot of a machine that is there, on the side the slot is on", async () => {
	const id = await project();
	await fs.writeFile(path.join(workspace, "card.glb"), box([0.3, 0.2, 0.01]));
	const story = { things: [{ name: "Card", model: "card.glb" }], characters: [{ name: "pak kos", holds: "card" }], actions: [{ who: "pak kos", do: "insert", at: "machine.slot", when: 4 }] }, result = await doing(id, story);
	expect(result.notes ?? []).toEqual([]);
	const card = named((await inside(id)).clips, "Card"), actor = new Actor(card, readModel(await glbOfClip(id, card)), pixels), end = (card.startTime + card.duration) / T;
	const slot: Vec3 = [(X - 700) / pixels + 0.41, -300 / pixels + 1.12, 0.1];
	// Its end is at the slot at the second that was named (4 s of the timeline is 2.5 s of the scene), and it is all inside at the end.
	const ends = (time: number) => { const { place, turn } = actor.root(time); return [0, 0.2].map((y) => add(place, turned(turn, [0, y, 0]))).sort((a, b) => a[0] - b[0]); };
	expect(near(ends(2.5)[0], slot)).toBeLessThan(0.08);
	expect(ends(end - 0.01)[1][0]).toBeLessThan(slot[0] + 0.02);
	expect(end).toBeLessThan(4);
	await expect(doing(id, { ...story, actions: [{ who: "pak kos", do: "insert", at: "Machine.lid", when: 4 }] })).rejects.toThrow('Machine has no part "lid", or several. Pick one of Machine.Box, Machine.Slot, Machine.Bell');
});

test("what is wrong is told at once, in the names of the scene", async () => {
	const id = await project(), before = JSON.stringify(await inside(id));
	const told = async (args: object) => doing(id, args).then(() => "", (error: Error) => error.message);
	const wrong = await told({ characters: [{ name: "tenant", hold: "Phone", holds: "Fone" }], actions: [{ who: "Tenan", do: "wave" }, { who: "tenant", do: "wavee", when: 3 }, { who: "tenant", do: "look", at: "Tree", when: 4 }, { who: "tenant", do: "nod", when: 9 }] });
	for (const part of ['no "Tenan" in The yard. Characters there: tenant; Pak-Kos', "characters tenant has no hold: it takes", 'characters tenant.holds: no "Fone"', "actions[1].do", "did you mean wave?", 'actions[2].at: no "Tree"', "Machine", "actions[3].when: 9 is not inside 1.5 to 7.5 s (seconds of the timeline)"]) expect(wrong).toContain(part);
	expect(wrong).not.toContain("scenes[0]");
	expect(await told({ scene: "garden", actions: [{ who: "tenant", do: "wave" }] })).toContain('no "garden". There: The yard (yard), 2–7.5 s, with');
	expect(await told({ actions: [{ who: "Machine", do: "wave" }] })).toContain("Machine: ");
	expect(await told({ actions: [{ who: "Machine", do: "wave" }] })).toContain("act moves one character to a clip");
	expect(await told({})).toContain("actions: a list");
	expect(JSON.stringify(await inside(id))).toBe(before);
	const lying = await project(CONTENT.map((each) => (each.name === "tenant" ? { ...each, params: { ...each.params, rotationX: 80 } } : each)));
	expect(await doing(lying, { actions: [{ who: "tenant", do: "wave", when: 3 }] }).catch((error: Error) => error.message)).toContain("tenant leans or lies");
});

test("somebody carried elsewhere by what they are attached to does not act there, and says how to let them go; a thing is where it is seen (L089)", async () => {
	const holder = { agent_id: "ctrl", name: "Ctrl", graphic: { definitionId: "rectangle" }, start: 0, duration: 8, params: {} as Record<string, number>, track: { name: "Ctrl", type: "graphic" } };
	const tied = (who: string, moves: boolean) => [{ ...holder, ...(moves && { keyframes: [{ path: "transform.positionX", time: 0, value: 0 }, { path: "transform.positionX", time: 1, value: 700 }] }) }, ...CONTENT.map((each) => (each.name === who ? { ...each, attachTo: { agentId: "ctrl", at: 0 } } : each))];
	const wave = { actions: [{ who: "tenant", do: "wave", when: 3 }] }, tell = (error: Error) => error.message;
	const told = await doing(await project(tied("tenant", true)), wave).then(() => "", tell);
	expect(told).toContain("tenant is attached to a clip that carries it elsewhere");
	expect(told).toContain('"attachTo":null');
	expect(await doing(await project(tied("tenant", false)), wave).then(() => "", tell)).toBe("");
	const { root, scenes } = await readReviewableProject(await project(tied("Machine", true)), signal), { stages } = stagesOf(root!, scenes), still = await readReviewableProject(await project(), signal);
	const where = (clips: readonly Clip[]) => numbers(named([...clips], "Machine"))("transform.positionX")(4);
	expect(where(stages[0].clips) - where(stagesOf(still.root!, still.scenes).stages[0].clips)).toBeCloseTo(700, 0);
});

test("somebody who sits keeps sitting, and walks only from a stand", async () => {
	const id = await project(CONTENT.map((each) => (each.name === "Pak Kos.glb" ? { ...each, params: { ...each.params, "part.LegR.rotationX": -85, "part.LegL.rotationX": -85, "part.ShinR.rotationX": 80, "part.ShinL.rotationX": 80 } } : each)));
	await doing(id, { actions: [{ who: "Pak Kos", do: "nod", when: 3 }, { who: "Pak Kos", do: "stand", when: 4 }, { who: "Pak Kos", do: "walk", to: "far-left", when: 4.8, until: 7 }] });
	const { clips } = await inside(id), kos = named(clips, "Pak Kos.glb"), model = readModel(await glbOfClip(id, kos)), actor = new Actor(kos, model, pixels), leg = (time: number) => actor.bend("LegR", time)![8];
	expect([leg(0.2) < 0.3, leg(3.2) > 0.85]).toEqual([true, true]);
	// The camera looks along -x, so its left is +z.
	expect(actor.root(5.9).place[2] - actor.root(3).place[2]).toBeGreaterThan(2.5);
});

test("a set shows and hides a part with keyframes, as an add does (L036)", async () => {
	const { scenes } = await readReviewableProject(await project(), signal), keyframes = [{ path: "part.Mouth.visible", time: 0, value: false, interpolation: "hold" }, { path: "part.Mouth.visible", time: 1, value: true, interpolation: "hold" }];
	const { results, scenes: next } = drafted(scenes, [{ op: "set", match: { agentId: "yard" }, name: "Yard" }, { op: "set", match: { id: contentOf(scenes[1].tracks).clips.find(({ name }) => name === "Pak Kos.glb")!.id }, keyframes }]);
	expect((results as { ok: boolean }[]).map(({ ok }) => ok)).toEqual([true, true]);
	expect(next.flatMap(({ tracks }) => contentOf(tracks).clips).find(({ name }) => name === "Pak Kos.glb")!.animations["part.Mouth.visible"].keys.map(({ value }) => value) as unknown[]).toEqual([false, true]);
});

test("names are one word, however they are written, and keys are cut to a clip", () => {
	const clip = (name: string, more: object = {}) => ({ id: name, name, type: "image", ...more }) as unknown as Clip;
	const { named: all, find } = namesOf([clip("Pak Kos.glb"), clip("pak kos", { id: "2" }), clip("Sun", { definitionId: "light3d" }), clip("Off", { hidden: true })]);
	expect([[...all.keys()], find("pak kos.GLB"), find("pak-kos-2"), find("Sun"), find(3)]).toEqual([["Pak-Kos", "pak-kos-2"], "Pak-Kos", "pak-kos-2", undefined, undefined]);
	const keys = keysOfClip([{ path: "a", time: 0, value: 0 }, { path: "a", time: 4, value: 8 }, { path: "b", time: 0, value: 1, interpolation: "hold" }, { path: "b", time: 2, value: 0, interpolation: "hold" }], 1, 2);
	expect(keys.map(({ path, time, value }) => [path, time, value])).toEqual([["a", 0, 2], ["a", 2, 6], ["b", 0, 1], ["b", 1, 0]]);
});
