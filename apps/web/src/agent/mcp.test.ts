import { afterAll, afterEach, beforeAll, expect, setSystemTime, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { CURRENT_PROJECT_VERSION } from "@/services/storage/migrations";
import { audio, fixture } from "@/timeline/__tests__/compound-fixtures";
import { importedBundleResponse, importReportResponse } from "./bundle-import-server";
import { handleCli } from "./cli-api";
import { buildBlockyCharacter } from "@/model3d/blocky-character";
import { drawSkin } from "@/model3d/draw-skin";
import { glbOf } from "@/model3d/glb-writer";
import { MADE_GAME, madeHouse, madeJar } from "@/minecraft/made-up";
import { encodePng } from "@/model3d/png";
import { claimDraftRev, resetDraftClaims } from "./draft-claims";
import { putAwayDraft } from "./draft-queue";
import { recordDraftResult } from "./draft-store";
import { FEW_TOOLS, handleMcp, MCP_TOOLS, type McpOptions } from "./mcp";
import { isPresenceSettled, PRESENCE_SETTLE_MS, renderPresence } from "./render-server";
import { buildSceneSnapshot } from "./snapshot";

let workspace: string;
let data: string | undefined;
beforeAll(async () => {
	workspace = await fs.mkdtemp(path.join(os.tmpdir(), "agent-mcp-"));
	data = process.env.BOPENCUT_DATA;
	process.env.BOPENCUT_DATA = workspace;
	const project = path.join(workspace, "projects", "demo");
	const metadata = path.join(project, "media", "_metadata");
	await fs.mkdir(metadata, { recursive: true });
	const [root] = fixture();
	root.tracks.main.elements = [];
	root.tracks.overlay = [];
	const { params: _params, ...clip } = audio("voice", 0, 8);
	const tracks = { ...root.tracks, audio: [{ ...root.tracks.audio[0], elements: [clip] }] };
	await fs.writeFile(path.join(project, "project.json"), JSON.stringify({ version: CURRENT_PROJECT_VERSION,
		metadata: { id: "demo", name: "Saved fixture", mode: "editing", createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-02T00:00:00.000Z" },
		scenes: [{ ...root, tracks }], currentSceneId: root.id }));
	await fs.writeFile(path.join(metadata, "media-voice.json"), JSON.stringify({ name: "Recording", duration: 8,
		words: [{ text: "hello", start: 1, end: 2 }, { text: "world", start: 3, end: 4 }] }));
});
afterAll(async () => {
	if (data === undefined) delete process.env.BOPENCUT_DATA;
	else process.env.BOPENCUT_DATA = data;
	await fs.rm(workspace, { recursive: true, force: true });
});

// No optional command, whatever this machine has set.
const closedEditor: McpOptions = { editorOpen: async () => false, openHidden: null, waitMs: 0,
	tts: undefined, separate: undefined, cutout: undefined, upscale: undefined, imageTo3d: undefined, autoRig: undefined };
let options = closedEditor;
afterEach(async () => {
	options = closedEditor;
	for (const name of ["draft.json", "draft-result.json", "draft-results", "drafts", "drafts-applied"]) await fs.rm(path.join(workspace, name), { recursive: true, force: true });
});

const post = (body: unknown, headers: Record<string, string> = {}, url = "http://127.0.0.1:3000/api/mcp") =>
	handleMcp(new Request(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers },
		body: typeof body === "string" ? body : JSON.stringify(body) }), workspace, options);
const rpc = async (method: string, params?: unknown, url?: string) => (await post({ jsonrpc: "2.0", id: 1, method, params }, {}, url)).json();
const call = async (name: string, args: Record<string, unknown> = {}, url?: string) => (await rpc("tools/call", { name, arguments: args }, url)).result;
const readWorkspace = async (name: string) => JSON.parse(await fs.readFile(path.join(workspace, name), "utf8"));
/** The drafts that wait, by file name. */
const waiting = async () => (await fs.readdir(path.join(workspace, "drafts")).catch(() => [] as string[])).sort();
/** What the open editor does with the waiting draft: put it away, then write its result. */
async function editorAnswers(result: Record<string, unknown>) {
	const [file] = await waiting();
	const draft = await readWorkspace(path.join("drafts", file));
	await putAwayDraft(workspace, draft.rev);
	await fs.writeFile(path.join(workspace, "draft-result.json"), JSON.stringify({
		rev: draft.rev, projectId: draft.projectId, appliedAt: new Date().toISOString(), ...result }));
	return draft;
}

test("list_versions and save_version, over MCP and the CLI", async () => {
	expect((await call("list_versions", { projectId: "demo" })).structuredContent).toEqual({ projectId: "demo", versions: [] });
	const kept = (await call("save_version", { projectId: "demo", name: "Before the new intro" })).structuredContent;
	expect(kept).toEqual({ projectId: "demo", made: true, version: { id: expect.any(String), at: expect.any(String), kind: "saved", label: "Before the new intro", seconds: 0, clips: 1 } });
	expect((await call("list_versions", { projectId: "demo" })).structuredContent.versions).toEqual([kept.version]);
	expect(await call("list_versions", { projectId: "nope" })).toMatchObject({ isError: true });
	const cli = async (projectId: string, body?: unknown) => {
		const response = await handleCli(new Request(`http://127.0.0.1:3000/api/agent/cli/versions?projectId=${projectId}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}), "versions", workspace);
		return { status: response.status, body: await response.json() };
	};
	expect(await cli("demo")).toEqual({ status: 200, body: { projectId: "demo", versions: [kept.version] } });
	// Nothing changed since: the same version, with its new name.
	expect((await cli("demo", { name: "Take two" })).body).toMatchObject({ made: false, version: { id: kept.version.id, label: "Take two" } });
	expect((await cli("nope", { name: "x" })).status).toBe(404);
	await fs.rm(path.join(workspace, "projects", "demo", "versions"), { recursive: true, force: true });
});

test("initialize negotiates the protocol version and lists the tools, marking those that change a project", async () => {
	const known = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
	expect(known.result).toMatchObject({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "bopcut" } });
	expect((await rpc("initialize", { protocolVersion: "1999-01-01" })).result.protocolVersion).toBe("2025-11-25");
	expect((await rpc("ping")).result).toEqual({});
	const { tools } = (await rpc("tools/list")).result;
	// Narration, subject cutout, upscaling, 3D models and skeletons each need their command: without
	// BOPENCUT_TTS, BOPENCUT_CUTOUT, BOPENCUT_UPSCALE, BOPENCUT_IMAGE_TO_3D or BOPENCUT_AUTO_RIG the tool is not offered.
	const optional = ["make_voice", "cut_out_subject", "upscale_clip", "image_to_3d", "rig_model"];
	const all = MCP_TOOLS.map(({ name }) => name);
	const offered = async () => (await rpc("tools/list")).result.tools.map(({ name }: { name: string }) => name);
	// The small ops need live sync; without it they could only refuse.
	const live = ["read_timeline", "apply_ops", "read_changes"];
	const plus = (...names: string[]) => all.filter((name) => names.includes(name) || (!optional.includes(name) && !live.includes(name)));
	expect(tools.map(({ name }: { name: string }) => name)).toEqual(plus());
	options = { ...closedEditor, tts: "speak" };
	expect(await offered()).toEqual(plus("make_voice"));
	options = { ...closedEditor, cutout: "matte" };
	expect(await offered()).toEqual(plus("cut_out_subject"));
	options = { ...closedEditor, upscale: "esrgan" };
	expect(await offered()).toEqual(plus("upscale_clip"));
	options = { ...closedEditor, imageTo3d: "trellis", upscale: " " };
	expect(await offered()).toEqual(plus("image_to_3d"));
	options = { ...closedEditor, autoRig: "unirig" };
	expect(await offered()).toEqual(plus("rig_model"));
	options = { ...closedEditor, tts: "speak", separate: "split", cutout: "matte", upscale: "esrgan", imageTo3d: "trellis", autoRig: "unirig" };
	expect(await offered()).toEqual(plus(...optional));
	expect(known.result.instructions).not.toContain("apply_ops");
	process.env.BOPENCUT_LIVE_SYNC = "1";
	try {
		expect(await offered()).toEqual(all);
		expect((await rpc("initialize", {})).result.instructions).toContain("apply_ops");
	} finally {
		delete process.env.BOPENCUT_LIVE_SYNC;
	}
	for (const name of optional) expect(MCP_TOOLS.find((tool) => tool.name === name)?.annotations.destructiveHint).toBe(true);
	options = closedEditor;
	const writers = ["create_project", "separate_voice", "make_character", "make_building", "add_to_brief", "propose_candidates", "set_script", "set_glossary", "get_words", "read_link", "save_takes", "save_editor_timeline", "plan_clean_takes", "submit_draft", "export_video", "get_frames", "look_at_media", "save_version", "reduce_noise", "cut_out_character", "remove_area", "reverse_clip", "stabilize_clip", "convert_video", "join_recording", "apply_ops", "import_bundle", "update_project", "make_animation", "make_story", "act", "cancel_job"];
	for (const tool of tools) {
		expect(tool).toMatchObject({ inputSchema: { type: "object" }, annotations: { readOnlyHint: !writers.includes(tool.name) } });
	}
	const destructive = tools.filter(({ annotations }: { annotations: { destructiveHint: boolean } }) => annotations.destructiveHint);
	// separate_voice, reduce_noise, cut_out_character, remove_area, reverse_clip and stabilize_clip need nothing installed, and replace overwrites an earlier file.
	expect(destructive.map(({ name }: { name: string }) => name)).toEqual(["set_script", "set_glossary", "submit_draft", "separate_voice", "reduce_noise", "cut_out_character", "remove_area", "reverse_clip", "stabilize_clip", "make_character", "make_building", "make_animation", "make_story", "act", "cancel_job"]);
	const notified = await post({ jsonrpc: "2.0", method: "notifications/initialized" });
	expect(notified.status).toBe(202);
	const batch = await (await post([{ jsonrpc: "2.0", id: "a", method: "ping" }, { jsonrpc: "2.0", method: "notifications/initialized" }])).json();
	expect(batch).toEqual([{ jsonrpc: "2.0", id: "a", result: {} }]);
});

test("create_project makes an empty project the other tools take, and says what it cannot make", async () => {
	const made = (await call("create_project", { name: "A short", shape: "tall" })).structuredContent;
	expect(made).toEqual({ projectId: expect.any(String), name: "A short", width: 1080, height: 1920, fps: 30 });
	expect((await call("list_projects")).structuredContent.projects).toContainEqual(expect.objectContaining({ id: made.projectId, name: "A short" }));
	const stored = JSON.parse(await fs.readFile(path.join(workspace, "projects", made.projectId, "project.json"), "utf8"));
	expect(stored).toMatchObject({ version: CURRENT_PROJECT_VERSION, settings: { canvasSize: { width: 1080, height: 1920 }, canvasSizeChosen: true, fps: { numerator: 30, denominator: 1 } } });
	expect(stored.scenes).toEqual([expect.objectContaining({ isMain: true })]);
	expect((await call("get_brief", { projectId: made.projectId })).isError).toBeUndefined();
	expect((await call("create_project", { name: "B", width: 1280, height: 720, fps: 60, mode: "creating" })).structuredContent).toMatchObject({ width: 1280, height: 720, fps: 60 });
	for (const [args, message] of [[{}, "Pass a name"], [{ name: "C", shape: "vertical" }, "tall, wide, square"], [{ name: "C", width: 100 }, "both width and height"], [{ name: "C", mode: "fun" }, "Pass mode as"]] as const) {
		expect(await call("create_project", args)).toMatchObject({ isError: true, content: [{ text: expect.stringContaining(message) }] });
	}
	for (const { id } of (await call("list_projects")).structuredContent.projects) if (id !== "demo") await fs.rm(path.join(workspace, "projects", id), { recursive: true, force: true });
});

test("make_character builds a character from a skin or from words, and says what is not a skin", async () => {
	options = { ...closedEditor, filesRoot: workspace };
	const made = (await call("make_character", { name: "ann", look: { hairStyle: "long", hair: "blonde", shirt: "red", glasses: true } })).structuredContent;
	expect(made).toMatchObject({ model: "models/ann.glb", source: "look", slim: false, asset: { path: "models/ann.glb", type: "model", name: "ann" } });
	expect(made.parts).toEqual(expect.arrayContaining(["Head", "ForearmR", "ShinL", "Mouth", "BrowL"]));
	expect((await fs.stat(path.join(workspace, "models", "ann.glb"))).size).toBe(made.bytes);
	await fs.writeFile(path.join(workspace, "ben.png"), drawSkin({ shirt: "green" }));
	expect((await call("make_character", { name: "ben", path: "ben.png" })).structuredContent).toMatchObject({ source: "ben.png", model: "models/ben.glb" });
	await fs.writeFile(path.join(workspace, "photo.png"), encodePng({ width: 8, height: 4, rgba: new Uint8Array(128) }));
	for (const [args, message] of [
		[{ name: "ann" }, "already exists. Pass replace: true"], [{ name: "x", path: "photo.png" }, "this is 8 × 4"], [{ name: "x", path: "ben.png", look: {} }, "not both"],
		[{ name: "x", look: { hairStyle: "shorts", shirt: "bleu", hat: "red" } }, "did you mean short?"], [{ name: "a b" }, "Pass a name"], [{ name: "x", path: "none.png" }, "No file at none.png"],
	] as const) expect(await call("make_character", args)).toMatchObject({ isError: true, content: [{ text: expect.stringContaining(message) }] });
	for (const file of ["ben.png", "photo.png", "models"]) await fs.rm(path.join(workspace, file), { recursive: true, force: true });
});

test("make_animation makes a project with the scenes in it, once more in their place, and nothing when the description is wrong", async () => {
	options = { ...closedEditor, filesRoot: workspace };
	const story = { name: "The cup", characters: [{ name: "Ann", look: { shirt: "red" } }, { name: "Ben" }], lines: [{ who: "Ann", says: "is that my cup", from: 0.4, to: 1.6 }, { who: "Ben", says: "no", from: 2, to: 2.4 }],
		scenes: [{ place: "room", cast: [{ who: "Ann", at: "left" }, { who: "Ben", at: "right", holds: "Cup" }], actions: [{ who: "Ben", do: "shake-head", when: "no" }] }] };
	const before = (await call("list_projects")).structuredContent.projects.length;
	const wrong = await call("make_animation", { ...story, voice: undefined, scenes: [{ place: "rom", cast: [{ who: "Bem", at: "left" }] }, { place: "yard", light: "sun" }] });
	expect(wrong.isError).toBe(true);
	for (const part of ["Nothing was placed. Change these 4 things", "did you mean Ben?", "scenes[0].place", "scenes[1].from", 'no "sun"']) expect(wrong.structuredContent.message).toContain(part);
	expect((await call("make_animation", { ...story, characters: [{ name: "Ann", skin: "none.png" }, { name: "Ben" }] })).structuredContent.message).toContain("characters[0].skin: No file at none.png");
	expect((await call("list_projects")).structuredContent.projects).toHaveLength(before);

	// Stands in for the editor, which loads the new characters and places.
	const sent: { projectId: string; ops: { op: string; track: { name: string }; element: { agent_id: string; compound?: { elements: { name: string; asset?: { path: string } }[] } } }[] }[] = [];
	options = { ...options, applyOnServer: async (projectId, rev) => {
		const [file] = await waiting(), draft = await readWorkspace(path.join("drafts", file));
		sent.push(draft);
		await putAwayDraft(workspace, rev);
		return { rev, projectId, applied: true, saved: true, results: draft.ops.map(() => ({ ok: true })) };
	} };
	// Ben is a model somebody made: his joints have other names, his hands and his face are not there.
	const { json, bin } = (() => { const glb = buildBlockyCharacter(drawSkin({})), end = 20 + new DataView(glb.buffer).getUint32(12, true); return { json: JSON.parse(new TextDecoder().decode(glb.subarray(20, end))), bin: glb.subarray(end + 8) }; })();
	json.asset.generator = "Another program";
	for (const node of json.nodes) if (node.name) node.name = /Hand|Mouth/.test(node.name) ? "Extra" : `His${node.name}`;
	await fs.writeFile(path.join(workspace, "robot.glb"), glbOf(json, bin));
	const robot = (parts?: object) => ({ ...story, characters: [story.characters[0], { name: "Ben", skin: "robot.glb", parts }] });
	expect((await call("make_animation", robot())).structuredContent.message).toContain("characters[1].skin: none of its parts is called Head, ArmR or ArmL");
	expect((await call("make_animation", robot({ ArmRight: "HisArmR" }))).structuredContent.message).toContain("characters[1].parts has no ArmRight");
	const acted = (await call("make_animation", robot({ Head: "HisHead", ArmR: "HisArmR", LegR: "HisLegR", ShinR: "HisShinR", LegL: "HisLegL", ShinL: "HisShinL" }))).structuredContent.result;
	expect(acted.notes.join(" ")).toContain("The model of Ben has no Body, ForearmR, HandR, ArmL, ForearmL, Mouth");
	expect(acted.notes.join(" ")).toContain("nobody sees them hold the Cup");
	const ben = sent.pop()!.ops[0].element.compound!.elements.find(({ name }) => name === "Ben")! as unknown as { keyframes: { path: string }[]; model3d: { params: object } };
	expect([...new Set(ben.keyframes.flatMap(({ path: key }) => /^part\.([^.]+)/.exec(key)?.[1] ?? []))].sort()).toEqual(["ArmR", "Head", "LegL", "LegR", "ShinL", "ShinR"].filter((name) => ben.keyframes.some(({ path: key }) => key.startsWith(`part.${name}.`))));
	expect(ben.model3d.params).not.toHaveProperty("modelTexture");
	await fs.rm(path.join(workspace, "robot.glb"));
	// A free character that comes with bopcut, by its name: it has every joint.
	const free = (await call("make_animation", { ...story, projectId: acted.projectId, characters: [story.characters[0], { name: "Ben", skin: "streamer" }] })).structuredContent.result;
	expect((free.notes ?? []).join(" ")).not.toContain("The model of Ben has no");
	expect(sent.pop()!.ops.find(({ element }) => element?.compound)!.element.compound!.elements.map(({ name }) => name)).toContain("Ben");
	await fs.rm(path.join(workspace, "projects", acted.projectId), { recursive: true, force: true });

	// The files have a character called Ben, and he was drawn: what to send is told, in the words to send it with.
	await fs.writeFile(path.join(workspace, "ben.glb"), glbOf({ ...json, nodes: json.nodes.map((node: { name?: string }) => ({ ...node, ...(node.name && { name: node.name.replace(/^His/, "") }) })) }, bin));
	const drawn = (await call("make_animation", story)).structuredContent;
	expect(drawn.result.check[0]).toBe('Ben is a drawn, blocky character without fingers, and the files have ben.glb. Send {"name":"Ben","skin":"ben.glb"} in characters');
	expect(drawn.message).toContain("put that right first");
	const own = (await call("make_animation", { ...story, projectId: drawn.result.projectId, characters: [story.characters[0], { name: "Ben", skin: "ben.glb" }] })).structuredContent.result;
	expect((own.check ?? []).join(" ")).not.toContain("drawn");
	await fs.rm(path.join(workspace, "projects", drawn.result.projectId), { recursive: true, force: true });
	await fs.rm(path.join(workspace, "ben.glb"));
	sent.length = 0;

	// A building from Minecraft is a place too, with a room of its own.
	const home = process.env.BOPENCUT_MINECRAFT;
	try {
		process.env.BOPENCUT_MINECRAFT = path.join(workspace, "made.jar");
		await fs.writeFile(process.env.BOPENCUT_MINECRAFT, madeJar(MADE_GAME));
		await fs.writeFile(path.join(workspace, "hut.litematic"), madeHouse());
		const inHut = (scene: object) => call("make_animation", { ...story, scenes: [{ ...story.scenes[0], place: "hut.litematic", ...scene }] });
		expect((await inHut({ area: "attic" })).structuredContent.message).toContain('scenes[0].area: no "attic". Pick one of front, inside');
		expect((await inHut({ area: "inside", cast: [{ who: "Ann", at: "bed" }] })).structuredContent.message).toContain("scenes[0].cast[0].at (in hut.litematic inside)");
		expect((await inHut({ place: "gone.litematic" })).structuredContent.message).toContain("scenes[0].place: No file at gone.litematic");
		expect((await inHut({ place: "room", area: "inside" })).structuredContent.message).toContain("scenes[0].area: only for a building");
		const outside = (await inHut({})).structuredContent.result;
		expect(outside.notes.join(" ")).toContain("hut.litematic: seen from the front. It has other areas: inside (a room: 34 blocks of floor");
		await fs.rm(path.join(workspace, "projects", outside.projectId), { recursive: true, force: true });
		const { projectId: hut } = (await inHut({ area: "inside", actions: [{ who: "Ben", do: "walk", to: "chest", when: 1 }] })).structuredContent.result, [{ element }] = sent.pop()!.ops;
		expect((element as unknown as { name: string }).name).toBe("1 hut inside");
		expect(element.compound!.elements.find(({ name }) => name === "Place")!.asset!.path).toMatch(/^animation\/place-hut-inside-/);
		await fs.rm(path.join(workspace, "projects", hut), { recursive: true, force: true });
		// The building brings its own light along, which is another one by day than at night.
		const both = (await call("make_animation", { ...story, scenes: [{ ...story.scenes[0], place: "hut.litematic", light: "day", actions: [] }, { ...story.scenes[0], place: "hut.litematic", light: "night", actions: [], from: 1.5 }] })).structuredContent.result;
		const places = sent.pop()!.ops.flatMap(({ element: scene }) => scene?.compound?.elements.filter(({ name }) => name === "Place" || name === "Sun" || name === "Moon") ?? []) as unknown as { name: string; asset?: { path: string }; graphic?: { params: { shadowOpacity: number } } }[];
		expect(places.flatMap(({ asset }) => asset?.path.replace(/-[0-9a-f]{10}\.glb$/, "") ?? [])).toEqual(["animation/place-hut-front-day", "animation/place-hut-front-night"]);
		expect(places.flatMap(({ graphic }) => graphic?.params.shadowOpacity ?? [])).toEqual([1, 1]);
		await fs.rm(path.join(workspace, "projects", both.projectId), { recursive: true, force: true });
		// Two who stand at both ends of a room are not seen from outside of it without a word.
		const ends = (await inHut({ area: "inside", cast: [{ who: story.scenes[0].cast[0].who, at: "off-left" }, { who: story.scenes[0].cast[1].who, at: "off-right" }], actions: [], shots: [{ shot: "two" }] })).structuredContent.result;
		expect(ends.check.join(" ")).toContain("stand far apart, so the two shot is taken from outside the room");
		await fs.rm(path.join(workspace, "projects", ends.projectId), { recursive: true, force: true });
	} finally {
		if (home === undefined) delete process.env.BOPENCUT_MINECRAFT; else process.env.BOPENCUT_MINECRAFT = home;
		for (const file of ["made.jar", "hut.litematic"]) await fs.rm(path.join(workspace, file), { force: true });
	}
	sent.length = 0;

	const { result, message } = (await call("make_animation", story)).structuredContent;
	expect((result.check ?? []).join(" ")).not.toContain("drawn");
	expect(result).toMatchObject({ scenes: 1, captions: 2, seconds: 3, lines: [{ who: "Ann", says: "is that my cup" }, { who: "Ben" }] });
	expect(message).toContain(`get_frames with times ${JSON.stringify(result.look.times)}`);
	expect(sent).toHaveLength(1);
	const [{ projectId, ops }] = sent;
	expect(projectId).toBe(result.projectId);
	expect(ops.map(({ op, element, track }) => [op, element.agent_id, track.name])).toEqual([["add", "the-cup-scene-1", "Main"], ["add", "the-cup-caption-1", "Captions"], ["add", "the-cup-caption-2", "Captions"]]);
	const models = ops[0].element.compound!.elements.filter(({ asset }) => asset);
	expect(models.map(({ name }) => name)).toEqual(["Ann", "Ben", "Place", "Sky"]);
	for (const { asset } of models) expect((await fs.stat(path.join(workspace, asset!.path))).size).toBeGreaterThan(1000);
	const stored = JSON.parse(await fs.readFile(path.join(workspace, "projects", projectId, "project.json"), "utf8"));
	expect(stored.settings.canvasSize).toEqual({ width: 1080, height: 1920 });
	// In a project that has the same name on its timeline already, the earlier one goes first.
	stored.scenes[0].tracks.overlay = [{ id: "o", name: "Captions", type: "text", hidden: false, elements: ["the-cup-caption-1", "the-cup-caption-7", "the-cup-2-caption-1", null].map((agentId, i) => ({ id: `c${i}`, type: "text", name: "c", agentId, startTime: i * 4000, duration: 4000, trimStart: 0, trimEnd: 0, params: {} })) }];
	await fs.writeFile(path.join(workspace, "projects", projectId, "project.json"), JSON.stringify(stored));
	expect((await call("make_animation", { ...story, projectId, shape: "wide" })).structuredContent.message).toContain("shape: this project is 1080 × 1920, and stays so");
	expect((await call("make_animation", { ...story, projectId, shape: "tall", captions: false })).structuredContent.result).toMatchObject({ replaced: true, captions: 0 });
	expect(sent[1].ops.slice(0, 2)).toEqual([{ op: "delete", match: { agentId: "the-cup-caption-1" } }, { op: "delete", match: { agentId: "the-cup-caption-7" } }] as never);
	expect(sent[1].ops).toHaveLength(3);
	await fs.rm(path.join(workspace, "projects", projectId), { recursive: true, force: true });
	await fs.rm(path.join(workspace, "animation"), { recursive: true, force: true });
});

test("make_story makes a project from a plan, once more in its place, and nothing when the plan is wrong", async () => {
	options = { ...closedEditor, filesRoot: workspace, tts: undefined, words: { env: {} } };
	const wav = (seconds: number) => { const data = new Uint8Array(44 + 16_000 * seconds), view = new DataView(data.buffer), put = (at: number, text: string) => { for (const [i, letter] of [...text].entries()) data[at + i] = letter.charCodeAt(0); }; put(0, "RIFF"); view.setUint32(4, data.length - 8, true); put(8, "WAVEfmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, 8000, true); view.setUint32(28, 16_000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); put(36, "data"); view.setUint32(40, data.length - 44, true); return data; };
	await fs.writeFile(path.join(workspace, "take.wav"), wav(8));
	await fs.writeFile(path.join(workspace, "take.wav.words.json"), JSON.stringify("um this is a castle but nobody lives there so long".split(" ").map((text, i) => ({ text, start: 0.5 + i * 0.5, end: 0.9 + i * 0.5 }))));
	await fs.writeFile(path.join(workspace, "castle.png"), new Uint8Array(8));
	// What the narrator says is read from the file, before there is a project.
	const heard = (await call("get_words", { file: "take.wav" })).structuredContent.result;
	expect(heard).toMatchObject({ file: "take.wav", seconds: 8, words: 11, text: expect.stringContaining("um this is a castle") });
	const partly = (await call("get_words", { file: "take.wav", from: 2.4, to: 4 })).structuredContent.result.text;
	expect(partly).toContain("castle but nobody"); expect(partly).not.toContain("um this"); expect(partly).toContain("2.5");
	expect((await call("get_words", { file: "castle.png" })).structuredContent.message).toContain("is a picture");
	expect((await call("get_words", { file: "take.wav", again: true })).content[0].text).toContain("leave out again");
	const story = { name: "The castle", voice: "take.wav", parts: [{ say: "This is a castle, but nobody lives there.", show: ["castle.png", { need: "an empty hall", when: "nobody" }] }, { say: "So long!", show: "castle.png" }] };
	const before = (await call("list_projects")).structuredContent.projects.length;
	const wrong = await call("make_story", { ...story, music: "none.mp3", parts: [{ ...story.parts[0], show: ["castel.png"] }, { clip: "castle.png", from: 0, to: 2 }] });
	expect(wrong.isError).toBe(true);
	for (const part of ["Change these 3 things and call make_story again", "music: No file at none.mp3", "parts[0].show[0]: No file at castel.png", "parts[1].clip: castle.png is a picture, and this takes a video"]) expect(wrong.structuredContent.message).toContain(part);
	expect((await call("make_story", { ...story, parts: [{ say: "Somebody else entirely spoke" }] })).structuredContent.message).toContain("was not heard");
	expect((await call("list_projects")).structuredContent.projects).toHaveLength(before);

	const sent: { ops: { op: string; track: { name: string }; element: { agent_id: string; start: number; duration: number; trimStart?: number } }[] }[] = [];
	options = { ...options, applyOnServer: async (projectId, rev) => {
		const [file] = await waiting(), draft = await readWorkspace(path.join("drafts", file));
		sent.push(draft);
		await putAwayDraft(workspace, rev);
		return { rev, projectId, applied: true, saved: true, results: draft.ops.map(() => ({ ok: true })) };
	} };
	const { result, message } = (await call("make_story", story)).structuredContent, [{ ops }] = sent;
	expect(ops.map(({ element, track }) => `${track.name} ${element.agent_id}`).filter((each) => !each.startsWith("Captions"))).toEqual([
		"Main story-the-castle-shot-castle", "Main story-the-castle-need-an-empty-hall", "Main story-the-castle-shot-castle-2", "Voice story-the-castle-voice-line-1", "Voice story-the-castle-voice-line-2",
	]);
	// The "um" is left out, and the second line starts between the two in the recording.
	expect(ops.find(({ element }) => element.agent_id.endsWith("line-1"))!.element.trimStart).toBeCloseTo(0.92, 2);
	expect(result.need).toMatchObject([{ what: "an empty hall" }]);
	expect(message).toContain("One picture is still to be found");
	expect((await call("make_story", { ...story, voice: undefined, projectId: result.projectId })).structuredContent.result.notes[0]).toContain("Nobody speaks yet");
	await fs.rm(path.join(workspace, "projects", result.projectId), { recursive: true, force: true });
	for (const file of ["take.wav", "take.wav.words.json", "castle.png"]) await fs.rm(path.join(workspace, file));
});

test("import_bundle names an asset without a key", async () => {
	const bundle = { name: "B", width: 1080, height: 1920, assets: [{ key: "a", path: "a.png", type: "image", name: "a" }, { path: "b.png", type: "image", name: "b" }] };
	expect(await call("import_bundle", { bundle })).toMatchObject({ isError: true, content: [{ text: expect.stringContaining("assets[1] has no key") }] });
	expect((await call("guide", { topic: "bundle" })).content[0].text).toContain("assets: [{key, path");
});

test("set_script says how a line gets its code", async () => {
	expect((await call("set_script", { projectId: "demo", text: "A01 One.\nA02 Two.\n" })).structuredContent).toMatchObject({ coded: 0, note: expect.stringContaining("A01. Text") });
	expect((await call("set_script", { projectId: "demo", text: "Just words." })).structuredContent.note).toBeUndefined();
	await fs.rm(path.join(workspace, "scripts"), { recursive: true, force: true });
});

test("set_script refuses a script that uses a line code twice, and saves one with unique codes", async () => {
	const twice = await call("set_script", { projectId: "demo", text: "A01. One.\nA02. Two.\na01. Again.\n" });
	expect(twice).toMatchObject({ isError: true, content: [{ text: expect.stringContaining("A01 is used more than once") }] });
	expect((await call("get_script", { projectId: "demo" })).structuredContent).toMatchObject({ text: null });
	const saved = await call("set_script", { projectId: "demo", text: "A01. One.\nA02. Two.\n" });
	expect(saved.structuredContent).toMatchObject({ lines: 2, coded: 2 });
	await fs.rm(path.join(workspace, "scripts"), { recursive: true, force: true });
});

test("set_glossary saves the glossary the Captions panel and speech-to-text read; empty text removes it", async () => {
	expect((await call("get_glossary", { projectId: "demo" })).structuredContent).toEqual({ text: null, terms: 0, fixes: 0, keywords: 0, problems: [] });
	const saved = await call("set_glossary", { projectId: "demo", text: "Budi, GTA VI\nbu di -> Budi\nbroken ->" });
	expect(saved.structuredContent).toEqual({ terms: 2, fixes: 1, keywords: 0, problems: [{ line: 3, reason: expect.stringContaining("arrow") }] });
	expect(await fs.readFile(path.join(workspace, "glossary", "demo.txt"), "utf8")).toBe("Budi, GTA VI\nbu di -> Budi\nbroken ->");
	expect((await call("get_glossary", { projectId: "demo" })).structuredContent).toMatchObject({ text: "Budi, GTA VI\nbu di -> Budi\nbroken ->", terms: 2 });
	expect((await call("set_glossary", { projectId: "missing", text: "Budi" })).content[0].text).toBe("No such project.");
	expect((await call("set_glossary", { projectId: "demo", text: "x".repeat(32 * 1024 + 1) })).isError).toBe(true);
	await call("set_glossary", { projectId: "demo", text: "" });
	expect((await call("get_glossary", { projectId: "demo" })).structuredContent).toMatchObject({ text: null });
});

test("tools read projects, transcripts and silence plans of the saved timeline", async () => {
	const listed = await call("list_projects");
	expect(listed.structuredContent).toEqual({ projects: [{ id: "demo", name: "Saved fixture", mode: "editing",
		updatedAt: "2026-11-02T00:00:00.000Z", createdAt: "2026-11-01T00:00:00.000Z" }] });
	// An archived project is still listed, marked.
	await fs.writeFile(path.join(workspace, "archived-projects.json"), JSON.stringify({ ids: ["demo"] }));
	expect((await call("list_projects")).structuredContent.projects[0]).toMatchObject({ id: "demo", archived: true });
	await fs.rm(path.join(workspace, "archived-projects.json"));
	const transcript = await call("read_transcript", { projectId: "demo" });
	expect(transcript.isError).toBeUndefined();
	expect(transcript.content[0].text).toContain("hello");
	expect((await call("read_transcript", { projectId: "demo", from: 0, to: 0.5 })).content[0].text).not.toContain("hello");
	expect(await call("read_transcript", { projectId: "demo", find: "hello" })).toMatchObject({ isError: true, content: [{ text: "Pass media with find: the recording to search." }] });
	expect(await call("read_transcript", { projectId: "demo", from: "soon" })).toMatchObject({ isError: true, content: [{ text: "Pass from as seconds." }] });
	const plan = await call("plan_silence_cuts", { projectId: "demo", ignoreMedia: ["Music"] });
	expect(plan.structuredContent.ops).toEqual([{ op: "cut", start: 63 / 30, end: 87 / 30 }, { op: "cut", start: 0, end: 27 / 30 }]);
	expect((await call("plan_silence_cuts", { projectId: "demo", keepLead: true, minGap: 1.5 })).structuredContent.ops).toEqual([]);
});

test("get_status answers in short by default, a part with from and to, clips in full with ids, and everything with detail full", async () => {
	const [root] = fixture();
	const view = buildSceneSnapshot({ scenes: [root], rootSceneId: root.id, mediaName: new Map([["media-bg", "talk.mp4"]]) });
	const snapshot = { projectId: "demo", projectName: "Saved fixture", ready: true, syncedAt: "2026-12-21T01:00:00.000Z", canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, notes: [], tracks: view.tracks, compounds: view.compounds, selection: null };
	await fs.mkdir(path.join(workspace, "sync"), { recursive: true });
	await fs.writeFile(path.join(workspace, "sync", "demo.json"), JSON.stringify(snapshot));
	try {
		const short = await call("get_status", { projectId: "demo" });
		expect(short.structuredContent).toEqual({ projectId: "demo", syncedAt: "2026-12-21T01:00:00.000Z" });
		expect(short.content[0].text).toContain('- bg video 0–10 s · "talk.mp4"');
		expect(short.content[0].text).toContain("- title text 2–5 s");
		expect((await call("get_status", { projectId: "demo", from: 6, to: 9 })).content[0].text).not.toContain("- title text");
		expect((await call("get_status", { projectId: "demo", ids: ["title", "gone"] })).structuredContent).toMatchObject({ clips: [{ id: "title", start: 2, end: 5 }], missing: ["gone"] });
		expect((await call("get_status", { projectId: "demo", detail: "full" })).structuredContent).toEqual({ projectId: "demo", snapshot });
		expect(await call("get_status", { projectId: "demo", detail: "all" })).toMatchObject({ isError: true });
		// A small model can list the everyday tools only; the others still answer.
		const few = (await rpc("tools/list", undefined, "http://127.0.0.1:3000/api/mcp?tools=few")).result.tools.map(({ name }: { name: string }) => name);
		expect(few).toEqual(FEW_TOOLS);
		expect((await call("list_versions", { projectId: "demo" }, "http://127.0.0.1:3000/api/mcp?tools=few")).isError).toBeUndefined();
	} finally {
		await fs.rm(path.join(workspace, "sync"), { recursive: true, force: true });
	}
});

test("get_status right after a draft waits for the snapshot that shows it, and not for one that never comes (L061)", async () => {
	const file = path.join(workspace, "sync", "demo.json"), kept = await fs.readFile(file, "utf8").catch(() => null), now = Date.now(), at = (ms: number) => new Date(now + ms).toISOString();
	const shows = (syncedAt: string) => fs.writeFile(file, JSON.stringify({ projectId: "demo", syncedAt, tracks: [] }));
	await fs.mkdir(path.dirname(file), { recursive: true });
	const status = async () => (await call("get_status", { projectId: "demo" })).structuredContent.syncedAt;
	try {
		await fs.writeFile(path.join(workspace, "draft-result.json"), JSON.stringify({ rev: "r", projectId: "demo", applied: true, savedAt: at(0) }));
		await shows(at(-9000));
		const asked = status();
		setTimeout(() => void shows(at(600)), 300);
		expect(await asked).toBe(at(600));
		// Applied long ago: what there is, is told at once.
		await shows(at(-90_000));
		await fs.writeFile(path.join(workspace, "draft-result.json"), JSON.stringify({ rev: "r", projectId: "demo", applied: true, savedAt: at(-60_000) }));
		const before = Date.now();
		expect(await status()).toBe(at(-90_000));
		expect(Date.now() - before).toBeLessThan(400);
	} finally {
		await fs.rm(path.join(workspace, "draft-result.json"), { force: true });
		if (kept === null) await fs.rm(file, { force: true }); else await fs.writeFile(file, kept);
	}
});

test("get_status of a Mix lists that Mix, not the timeline that is open, and an argument no tool has is told (L025)", async () => {
	const project = path.join(workspace, "projects", "mixed");
	const [root] = fixture();
	const [short] = fixture();
	short.tracks.overlay = [];
	await fs.mkdir(project, { recursive: true });
	await fs.writeFile(path.join(project, "project.json"), JSON.stringify({ version: CURRENT_PROJECT_VERSION,
		metadata: { id: "mixed", name: "My week", mode: "editing", createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-02T00:00:00.000Z" },
		settings: { canvasSize: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 } },
		scenes: [{ ...root, isMain: true }, { ...short, id: "mix-tall", name: "Short", isMain: false, canvasSize: { width: 1080, height: 1920 } }], currentSceneId: root.id }));
	try {
		const { structuredContent, content: [{ text }] } = await call("get_status", { projectId: "mixed", sceneId: "mix-tall" });
		expect(text).toContain('"My week" (mixed) · Mix "Short" (mix-tall) · 1080x1920 · 30 fps');
		expect(text).toContain("- bg video 0–10 s");
		expect(text).not.toContain("- title text");
		expect(structuredContent).toEqual({ projectId: "mixed", syncedAt: null });
		expect((await call("get_status", { projectId: "mixed", sceneId: "mix-tall", ids: ["bg", "title"] })).structuredContent).toMatchObject({ clips: [{ id: "bg" }], missing: ["title"] });
		expect((await call("get_status", { projectId: "mixed", sceneId: "gone" })).content[0].text).toBe('No Mix "gone" in this project: list_mixes names them.');
		expect((await call("read_transcript", { projectId: "mixed", sceneId: "mix-tall", media: "talk" })).content[0].text).toContain("Pass media or sceneId, not both");
		const wrong = await call("get_status", { projectId: "mixed", scene: "mix-tall" });
		expect(wrong).toMatchObject({ isError: true, content: [{ text: "get_status takes no scene. It takes projectId, sceneId, from, to, ids, detail." }] });
		// One that picks nothing is left out, and told after the answer.
		const extra = await call("get_status", { projectId: "mixed", sceneId: "mix-tall", waitSeconds: 5 });
		expect(extra.isError).toBeUndefined();
		expect(extra.content.map(({ text }: { text: string }) => text)).toEqual([text, "get_status takes no waitSeconds: left out. It takes projectId, sceneId, from, to, ids, detail."]);
	} finally {
		await fs.rm(project, { recursive: true, force: true });
	}
});

test("an empty open timeline names the Mix that has the clips, and a recording is found without its file's ending", async () => {
	const project = path.join(workspace, "projects", "elsewhere"), metadata = path.join(project, "media", "_metadata");
	const [root] = fixture();
	const { params: _params, ...clip } = audio("voice", 0, 8);
	const none = { overlay: [], main: { ...root.tracks.main, elements: [] }, audio: [] };
	await fs.mkdir(metadata, { recursive: true });
	await fs.writeFile(path.join(metadata, "media-voice.json"), JSON.stringify({ name: "my week.mp4", duration: 8, words: [{ text: "hello", start: 1, end: 2 }, { text: "world", start: 3, end: 4 }] }));
	await fs.writeFile(path.join(project, "project.json"), JSON.stringify({ version: CURRENT_PROJECT_VERSION,
		metadata: { id: "elsewhere", name: "My week", mode: "editing", createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-02T00:00:00.000Z" },
		settings: { canvasSize: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 } },
		scenes: [{ ...root, isMain: true, tracks: none }, { ...root, id: "mix-tall", name: "Short", isMain: false, tracks: { ...none, audio: [{ ...root.tracks.audio[0], elements: [clip] }] } }], currentSceneId: root.id }));
	try {
		const projectId = "elsewhere", note = 'This timeline is empty. The clips are in "Short": pass sceneId "mix-tall".';
		expect((await call("plan_silence_cuts", { projectId, audioCheck: false })).structuredContent).toMatchObject({ ops: [], note });
		expect((await call("check", { projectId })).structuredContent).toMatchObject({ checks: [], note });
		expect((await call("read_transcript", { projectId })).content[0].text).toBe(note);
		expect((await call("get_status", { projectId })).content[0].text).toStartWith(note);
		expect((await call("read_transcript", { projectId, sceneId: "mix-tall" })).content[0].text).toContain("hello");
		expect((await call("plan_silence_cuts", { projectId, sceneId: "mix-tall", audioCheck: false })).structuredContent.note).toBeUndefined();
		expect((await call("read_transcript", { projectId, media: "My week" })).content[0].text).toContain("hello");
		expect((await call("read_transcript", { projectId, media: "holiday" })).content[0].text).toBe('No project media matches this name or media ID. The project has "my week.mp4".');
	} finally {
		await fs.rm(project, { recursive: true, force: true });
	}
});

test("tool problems come back as tool errors with the CLI's messages", async () => {
	expect(await call("get_status", { projectId: "../demo" })).toMatchObject({ isError: true, content: [{ text: "Pass a projectId from list_projects." }] });
	expect(await call("get_status", { projectId: "missing" })).toMatchObject({ isError: true });
	expect(await call("plan_silence_cuts", { projectId: "demo", pad: -1 })).toMatchObject({ isError: true });
	expect(await call("plan_silence_cuts", { projectId: "demo", ignoreMedia: ["a,b"] })).toMatchObject({ isError: true });
	// The demo's only audio has stored words: a voice take, not music.
	expect(await call("analyze_music", { projectId: "demo" })).toMatchObject({ isError: true, content: [{ text: expect.stringContaining("No music plays on the timeline") }] });
	expect(await call("analyze_music", { projectId: "demo", media: ["a,b"] })).toMatchObject({ isError: true });
	expect(await call("plan_clean_takes", { projectId: "demo", breath: "maybe" })).toMatchObject({ isError: true, content: [{ text: "Pass breath as keep or cut." }] });
	expect((await rpc("tools/call", { name: "delete_everything" })).error).toMatchObject({ code: -32602 });
	expect((await rpc("resources/list")).error).toMatchObject({ code: -32601 });
});

test("only local clients reach the endpoint, with POST and valid JSON-RPC", async () => {
	expect((await post({ jsonrpc: "2.0", id: 1, method: "ping" }, { Origin: "http://evil.example" })).status).toBe(403);
	expect((await post({ jsonrpc: "2.0", id: 1, method: "ping" }, {}, "http://192.168.1.5:3000/api/mcp")).status).toBe(403);
	expect((await post({ jsonrpc: "2.0", id: 1, method: "ping" }, { "Sec-Fetch-Site": "cross-site" })).status).toBe(403);
	expect((await post({ jsonrpc: "2.0", id: 1, method: "ping" }, { Origin: "http://127.0.0.1:3000" })).status).toBe(200);
	expect((await handleMcp(new Request("http://127.0.0.1:3000/api/mcp"), workspace)).status).toBe(405);
	const broken = await post("{ not json");
	expect(broken.status).toBe(400);
	expect((await broken.json()).error.code).toBe(-32700);
	expect((await (await post({ id: 1, method: "ping" })).json()).error.code).toBe(-32600);
});

test("submit_draft writes draft.json for the editor and says when no editor has the project open", async () => {
	const ops = [{ op: "cut", start: 63 / 30, end: 87 / 30 }, { op: "cut", start: 0, end: 27 / 30 }];
	const sent = await call("submit_draft", { projectId: "demo", ops, label: " Cut dead air ", basedOn: "2026-11-26T10:00:00.000Z", atomic: true });
	expect(sent.isError).toBeUndefined();
	const { rev } = sent.structuredContent;
	expect(rev).toMatch(/^mcp-[\w-]+$/);
	expect(await waiting()).toEqual([`demo.${rev}.json`]);
	expect(await readWorkspace(`drafts/demo.${rev}.json`)).toEqual({ schema: "opencut-agent-draft-1", rev, projectId: "demo",
		label: "Cut dead air", basedOn: "2026-11-26T10:00:00.000Z", atomic: true, ops });
	expect(sent.structuredContent).toMatchObject({ rev, projectId: "demo", answered: false, editorOpen: false });
	expect(sent.structuredContent.message).toContain("Ask the person to open the project in the editor");
	expect(JSON.parse(sent.content[0].text)).toEqual(sent.structuredContent);
	const later = await call("get_draft_result", { projectId: "demo", rev, waitSeconds: 30 });
	expect(later.structuredContent).toMatchObject({ rev, answered: false, editorOpen: false });
});

test("with the project open, submit_draft returns the editor's result, and a refused draft is a tool error", async () => {
	let draft: Record<string, unknown> = {};
	options = { waitMs: 5000, editorOpen: async () => {
		draft = await editorAnswers({ applied: true, saved: true, savedAt: "2026-11-26T10:00:03.000Z", results: [{ op: "cut", ok: true }] });
		return true;
	} };
	const applied = await call("submit_draft", { projectId: "demo", ops: [{ op: "cut", start: 0, end: 0.9 }] });
	expect(applied.isError).toBeUndefined();
	expect(applied.structuredContent).toMatchObject({ rev: draft.rev, answered: true, applied: true,
		message: `Draft ${draft.rev} applied as one Undo step and was saved.`, result: { saved: true, results: [{ op: "cut", ok: true }] } });
	expect(await fs.readdir(path.join(workspace, "drafts-applied"))).toEqual([expect.stringMatching(new RegExp(`^${draft.rev}-\\d+\\.json$`))]);
	expect((await call("get_draft_result", { projectId: "demo", rev: draft.rev })).structuredContent).toMatchObject({ answered: true, applied: true });

	// An op that was refused is said beside the good news, not only in the list.
	options = { waitMs: 5000, editorOpen: async () => {
		draft = await editorAnswers({ applied: true, saved: true, results: [{ op: "cut", ok: true }, { op: "add", ok: false, error: "caption: word 2 is wrong" }] });
		return true;
	} };
	const partly = await call("submit_draft", { projectId: "demo", ops: [{ op: "cut", start: 0, end: 0.9 }, { op: "add" }] });
	expect(partly.structuredContent.message).toBe(`Draft ${draft.rev} applied as one Undo step and was saved. 1 of its 2 ops was refused and is NOT on the timeline: ` +
		"ops[1] (add): caption: word 2 is wrong. Fix it and send only that op again.");

	options = { waitMs: 5000, editorOpen: async () => {
		draft = await editorAnswers({ applied: true, saved: true, timelineChanged: false, results: [{ op: "line-up", ok: true }] });
		return true;
	} };
	expect((await call("submit_draft", { projectId: "demo", ops: [{ op: "line-up", match: [{ agentId: "a" }, { agentId: "b" }], move: false }] })).structuredContent)
		.toMatchObject({ applied: true, message: `Draft ${draft.rev} is done; it changed nothing on the timeline, so there is no Undo step.` });

	options = { waitMs: 5000, editorOpen: async () => {
		await editorAnswers({ applied: false, stale: true, error: "every op was stale; nothing was applied (re-read the snapshot and resend)" });
		return true;
	} };
	const stale = await call("submit_draft", { projectId: "demo", ops: [{ op: "delete", match: { agentId: "voice" } }], basedOn: "old" });
	expect(stale.isError).toBe(true);
	expect(stale.structuredContent).toMatchObject({ answered: true, applied: false });
	expect(stale.structuredContent.message).toContain("every op was stale");
	expect(stale.structuredContent.message).toContain("Read get_status again");
});

test("with no tab open, the draft goes to the hidden editor, which is waited for like an open tab", async () => {
	const opened: string[] = [];
	options = { waitMs: 5000, editorOpen: async () => false, openHidden: async (projectId) => {
		opened.push(projectId);
		setTimeout(() => void editorAnswers({ applied: true, saved: true, results: [{ op: "cut", ok: true }] }), 50);
		return "opened";
	} };
	const applied = await call("submit_draft", { projectId: "demo", ops: [{ op: "cut", start: 0, end: 0.9 }] });
	expect(opened).toEqual(["demo"]);
	expect(applied.structuredContent).toMatchObject({ answered: true, applied: true, result: { saved: true } });

	// Still loading when the wait ends: the answer says so, and asks to look again.
	options = { waitMs: 0, editorOpen: async () => false, openHidden: async () => "opened" };
	const loading = await call("submit_draft", { projectId: "demo", ops: [{ op: "cut", start: 0, end: 0.9 }] });
	expect(loading.structuredContent).toMatchObject({ answered: false, editorOpen: false, hiddenEditor: "opened" });
	expect(loading.structuredContent.message).toContain("hidden editor is loading the saved project");

	// Busy with another project's draft: the draft waits, and nothing else is opened.
	options = { waitMs: 0, editorOpen: async () => false, openHidden: async () => "busy" };
	const busy = await call("submit_draft", { projectId: "demo", ops: [{ op: "cut", start: 0, end: 0.9 }] });
	expect(busy.structuredContent).toMatchObject({ answered: false, hiddenEditor: "busy" });
	expect(busy.structuredContent.message).toContain("still busy with another project's draft");

	// Free again while the agent still waits: the same call opens the project and brings the result.
	await fs.rm(path.join(workspace, "drafts"), { recursive: true });
	let asked = 0;
	options = { waitMs: 8000, editorOpen: async () => false, openHidden: async () => {
		if (!asked++) return "busy";
		setTimeout(() => void editorAnswers({ applied: true, saved: true, results: [{ op: "cut", ok: true }] }), 50);
		return "opened";
	} };
	const freed = await call("submit_draft", { projectId: "demo", ops: [{ op: "cut", start: 0, end: 0.9 }] });
	expect(freed.structuredContent).toMatchObject({ answered: true, applied: true, hiddenEditor: "opened" });
	expect(asked).toBe(2);
}, 12_000);

test("just after a restart, a draft waits for a tab that may still be connecting again instead of applying without it", async () => {
	const applied: string[] = [];
	const opened: string[] = [];
	const presence = (answers: (boolean | null)[], onOpen?: () => Promise<unknown>) => {
		let asked = 0;
		return async () => {
			const answer = answers[Math.min(asked++, answers.length - 1)];
			if (answer === true) await onOpen?.();
			return answer;
		};
	};
	const elsewhere = {
		applyOnServer: async (projectId: string) => (applied.push(projectId), null),
		openHidden: async (projectId: string) => (opened.push(projectId), "busy" as const),
	};
	// The tab comes back: it applies the draft, and neither the server nor the hidden editor touches it.
	options = { waitMs: 5000, ...elsewhere, editorOpen: presence([null, null, true], () => editorAnswers({ applied: true, saved: true })) };
	const back = await call("submit_draft", { projectId: "demo", ops: [{ op: "cut", start: 0, end: 0.9 }] });
	expect(back.structuredContent).toMatchObject({ answered: true, applied: true });
	expect([applied, opened]).toEqual([[], []]);

	// The wait ends while it is still unknown: the draft keeps waiting, and the answer says why.
	options = { waitMs: 0, ...elsewhere, editorOpen: presence([null]) };
	const unknown = await call("submit_draft", { projectId: "demo", ops: [{ op: "cut", start: 0, end: 0.9 }] });
	expect(unknown.structuredContent).toMatchObject({ answered: false, editorOpen: false, reconnecting: true });
	expect(unknown.structuredContent.message).toContain("started moments ago");
	expect([applied, opened]).toEqual([[], []]);

	// Settled with no tab: then it goes on as with no tab open.
	options = { waitMs: 5000, ...elsewhere, editorOpen: presence([null, false]) };
	await call("get_draft_result", { projectId: "demo", rev: unknown.structuredContent.rev, waitSeconds: 1 });
	expect([applied, opened]).toEqual([["demo"], ["demo"]]);
});

test("a draft does not keep waiting for a tab that was closed just before it, but waits for one that is loaded again", async () => {
	const opened: string[] = [];
	const presence = (answers: boolean[]) => {
		let asked = 0;
		return async () => answers[Math.min(asked++, answers.length - 1)];
	};
	const openHidden = async (projectId: string) => (opened.push(projectId), "busy" as const);
	const send = () => call("submit_draft", { projectId: "demo", ops: [{ op: "cut", start: 0, end: 0.9 }] });
	// Still counted as open when the draft came, gone since: the draft goes on as with no tab open.
	options = { waitMs: 5000, openHidden, editorOpen: presence([true, false]) };
	const closed = await send();
	expect(opened).toEqual(["demo"]);
	expect(closed.structuredContent).toMatchObject({ answered: false, editorOpen: false, hiddenEditor: "busy" });

	// Gone for one look only: its tab was loaded again, and applies the draft itself.
	options = { waitMs: 7000, openHidden, editorOpen: presence([true, false, true]) };
	const again = await send();
	expect(opened).toEqual(["demo"]);
	expect(again.structuredContent).toMatchObject({ answered: false, editorOpen: true });
}, 20_000);

test("the editor's presence is settled once open tabs had time to connect again after a start", () => {
	expect([isPresenceSettled(0), isPresenceSettled(PRESENCE_SETTLE_MS - 1), isPresenceSettled(PRESENCE_SETTLE_MS)]).toEqual([false, false, true]);
});

test("an open editor that has not applied the draft yet is waited for, then reported as still waiting", async () => {
	options = { waitMs: 0, editorOpen: async () => true };
	const sent = await call("submit_draft", { projectId: "demo", ops: [{ op: "cut", start: 0, end: 0.9 }] });
	expect(sent.structuredContent).toMatchObject({ answered: false, editorOpen: true });
	expect(sent.structuredContent.message).toContain("has not applied after 0 s");
	const waited = call("get_draft_result", { projectId: "demo", rev: sent.structuredContent.rev, waitSeconds: 5 });
	await new Promise((resolve) => setTimeout(resolve, 200));
	await editorAnswers({ applied: true, saved: false, saveError: "disk full" });
	expect((await waited).structuredContent).toMatchObject({ answered: true, applied: true,
		message: `Draft ${sent.structuredContent.rev} applied as one Undo step; the project is not saved yet: disk full.` });
});

test("a draft's result is still found by its rev after a later draft's result became the latest", async () => {
	options = { waitMs: 0, editorOpen: async () => true };
	const sent = await call("submit_draft", { projectId: "demo", ops: [{ op: "cut", start: 0, end: 0.9 }] });
	const { rev } = sent.structuredContent;
	await putAwayDraft(workspace, rev);
	await recordDraftResult(workspace, { rev, projectId: "demo", startedAt: "2026-01-01T00:00:01.000Z", applied: false, error: "another project was opened" });
	await recordDraftResult(workspace, { rev: "newer", projectId: "other", startedAt: "2026-01-01T00:00:02.000Z", applied: true });
	expect((await readWorkspace("draft-result.json")).rev).toBe("newer");
	expect((await call("get_draft_result", { projectId: "demo", rev: sent.structuredContent.rev })).structuredContent).toMatchObject({ answered: true, applied: false });
});

test("a draft replaced while an editor was still applying it is waited for as long as asked", async () => {
	options = { waitMs: 0, editorOpen: async () => true };
	const sent = await call("submit_draft", { projectId: "demo", ops: [{ op: "cut", start: 0, end: 0.9 }] });
	const rev = sent.structuredContent.rev;
	// The editor picked it up; the agent's newer draft replaces it before its result is posted.
	await call("submit_draft", { projectId: "demo", ops: [{ op: "cut", start: 1, end: 1.9 }] });
	const waited = call("get_draft_result", { projectId: "demo", rev, waitSeconds: 3 });
	await new Promise((resolve) => setTimeout(resolve, 750));
	await recordDraftResult(workspace, { rev, projectId: "demo", applied: true, saved: true, appliedAt: new Date().toISOString() });
	expect((await waited).structuredContent).toMatchObject({ answered: true, applied: true });
});

test("a draft that has not applied yet is kept as superseded when the same agent sends a new one", async () => {
	const older = (await call("submit_draft", { projectId: "demo", ops: [{ op: "cut", start: 1, end: 1.9 }] })).structuredContent.rev;
	const sent = await call("submit_draft", { projectId: "demo", ops: [{ op: "cut", start: 0, end: 0.9 }] });
	expect(sent.structuredContent.replacedDraft).toEqual({ rev: older, projectId: "demo" });
	const [kept] = await fs.readdir(path.join(workspace, "drafts-applied"));
	expect(kept).toMatch(/^superseded-/);
	expect((await readWorkspace(path.join("drafts-applied", kept))).rev).toBe(older);
	expect(await waiting()).toEqual([`demo.${sent.structuredContent.rev}.json`]);
	const gone = await call("get_draft_result", { projectId: "demo", rev: older });
	expect(gone.isError).toBe(true);
	expect(gone.content[0].text).toContain("is not waiting and has no result yet");
	const otherProject = await call("get_draft_result", { projectId: "other", rev: sent.structuredContent.rev });
	expect(otherProject).toMatchObject({ isError: true, content: [{ text: `Draft ${sent.structuredContent.rev} belongs to project demo.` }] });
});

test("two agents' drafts wait side by side, and neither touches a script's draft.json", async () => {
	const other = path.join(workspace, "projects", "other");
	await fs.cp(path.join(workspace, "projects", "demo"), other, { recursive: true });
	try {
		const started = async () => (await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })).headers.get("mcp-session-id") ?? "";
		const [one, two] = [await started(), await started()];
		expect(one).toMatch(/^[\w-]{36}$/);
		expect(two).not.toBe(one);
		const send = async (session: string, projectId: string) => {
			const answer = await (await post({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "submit_draft", arguments: { projectId, ops: [{ op: "cut", start: 0, end: 0.9 }] } } }, { "Mcp-Session-Id": session })).json();
			return answer.result.structuredContent as { rev: string; replacedDraft?: { rev: string } };
		};
		await fs.writeFile(path.join(workspace, "draft.json"), JSON.stringify({ schema: "opencut-agent-draft-1", rev: "script", projectId: "demo", ops: [] }));
		const [a, b] = await Promise.all([send(one, "demo"), send(two, "other")]);
		const c = await send(two, "demo");
		expect([a.replacedDraft, b.replacedDraft, c.replacedDraft]).toEqual([undefined, undefined, undefined]);
		expect(await waiting()).toEqual([`demo.${a.rev}.json`, `demo.${c.rev}.json`, `other.${b.rev}.json`].sort());
		// Only its own waiting draft of that project gives way.
		const d = await send(two, "demo");
		expect(d.replacedDraft?.rev).toBe(c.rev);
		expect(await waiting()).toEqual([`demo.${a.rev}.json`, `demo.${d.rev}.json`, `other.${b.rev}.json`].sort());
		expect((await readWorkspace("draft.json")).rev).toBe("script");
	} finally {
		await fs.rm(other, { recursive: true, force: true });
	}
});

test("invalid drafts are refused before anything is written", async () => {
	const refused = async (args: Record<string, unknown>, message: string) => {
		expect(await call("submit_draft", { projectId: "demo", ops: [{ op: "cut", start: 0, end: 1 }], ...args }))
			.toMatchObject({ isError: true, content: [{ text: expect.stringContaining(message) }] });
	};
	await refused({ ops: [] }, "Pass ops as a list");
	await refused({ ops: [{ start: 1 }] }, "each with its \"op\"");
	await refused({ ops: "cut" }, "Pass ops as a list");
	await refused({ projectId: "missing" }, "Project was not found on disk");
	await refused({ onConflict: "maybe" }, "keep or refuse");
	await refused({ basedOn: " " }, "syncedAt");
	await refused({ label: "" }, "label");
	expect(await fs.readdir(workspace)).not.toContain("draft.json");
	expect(await call("get_draft_result", { projectId: "demo", rev: "../draft" })).toMatchObject({ isError: true });
	expect(await call("get_draft_result", { projectId: "demo", rev: "mcp-x", waitSeconds: 99 })).toMatchObject({ isError: true });
});

test("without a stub, the server asks its own agent routes whether the project is open", async () => {
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (req) => handleCli(req, "presence", workspace) });
	try {
		options = { waitMs: 0, openHidden: null };
		const endpoint = `http://127.0.0.1:${server.port}/api/mcp`;
		const closed = await call("submit_draft", { projectId: "demo", ops: [{ op: "cut", start: 0, end: 0.9 }] }, endpoint);
		expect(closed.structuredContent).toMatchObject({ answered: false, editorOpen: false });
		// An editor tab of the project asks for agent requests every 2 s.
		renderPresence(new Request("http://127.0.0.1:3000/api/agent/changes-request", { headers: { "x-bopencut-project": "demo" } }));
		const open = await call("get_draft_result", { projectId: "demo", rev: closed.structuredContent.rev, waitSeconds: 0 }, endpoint);
		expect(open.structuredContent).toMatchObject({ answered: false, editorOpen: true });
	} finally {
		server.stop(true);
	}
});

test("get_frames and export_video refuse compare and state with the reason instead of rendering the timeline now", async () => {
	// Stands in for the editor's render route: counts what reaches it.
	let renders = 0;
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (req) => {
		if (new URL(req.url).pathname === "/api/agent/cli/render") renders++;
		return Response.json({ error: "not here" }, { status: 503 });
	} });
	try {
		const endpoint = `http://127.0.0.1:${server.port}/api/mcp`;
		for (const [tool, extra, said] of [
			["get_frames", { compare: { draft: "d-1", side: "before" } }, "so compare cannot be used here"],
			["get_frames", { state: { syncedAt: "2026-01-01T00:00:00.000Z" } }, "so state cannot be used here"],
			["export_video", { state: { syncedAt: "2026-01-01T00:00:00.000Z" } }, "cannot export an earlier or before/after state: leave state out"],
		] as const) {
			const answer = await call(tool, { projectId: "demo", ...(tool === "get_frames" && { times: [0] }), ...extra }, endpoint);
			expect(answer.isError).toBe(true);
			expect(answer.content[0].text).toContain(said);
		}
		expect(renders).toBe(0);
		// null is not a request for another state: that call goes on to the render route.
		await call("get_frames", { projectId: "demo", times: [0], compare: null, state: null }, endpoint);
		expect(renders).toBe(1);
	} finally {
		server.stop(true);
	}
});

test("an AI adds sources and questions to the Brief, and reads them back with get_brief", async () => {
	const added = await call("add_to_brief", { projectId: "demo", sources: [
		{ kind: "link", value: "https://example.com/talk", note: "the part from 12:30" },
		{ kind: "note", value: "Should the video end on the price?" },
	] });
	expect(added.isError).toBeFalsy();
	expect(added.structuredContent).toMatchObject({ sources: 2, added: 2 });
	expect(added.structuredContent).not.toHaveProperty("skipped");
	const brief = (await call("get_brief", { projectId: "demo" })).structuredContent;
	expect(brief).toMatchObject({ project: { id: "demo", mode: "editing" }, goal: null, sources: [
		{ kind: "link", value: "https://example.com/talk", note: "the part from 12:30", by: "agent" },
		{ kind: "note", value: "Should the video end on the price?", by: "agent" },
	] });
	expect(brief.ask).toBeDefined();
	expect(await call("add_to_brief", { projectId: "missing", sources: [{ kind: "note", value: "x" }] })).toMatchObject({ isError: true, content: [{ text: "No such project." }] });
	expect(await call("add_to_brief", { projectId: "demo", sources: [] })).toMatchObject({ isError: true });
	// The Brief keeps 200 sources: an addition past that is refused whole, with the reason.
	const notes = (count: number) => Array.from({ length: count }, (_, index) => ({ kind: "note", value: `n${index}` }));
	for (const count of [50, 50, 50, 48]) expect((await call("add_to_brief", { projectId: "demo", sources: notes(count) })).isError).toBeFalsy();
	const unusable = await call("add_to_brief", { projectId: "demo", sources: [{ kind: "image", value: "x" }] });
	expect(unusable.isError).toBe(true);
	expect(unusable.content[0].text).toContain("none of these sources could be used");
	const full = await call("add_to_brief", { projectId: "demo", sources: notes(1) });
	expect(full.isError).toBe(true);
	expect(full.content[0].text).toContain("new sources up to 200");
	await fs.rm(path.join(workspace, "briefs"), { recursive: true, force: true });
});

test("an AI proposes footage candidates for a moment and reads back what the person chose (#13)", async () => {
	await fs.mkdir(path.join(workspace, "found"), { recursive: true });
	await fs.writeFile(path.join(workspace, "found", "bridge.mp4"), "x");
	options = { ...closedEditor, filesRoot: workspace };
	const target = { start: 4, duration: 3 };
	const proposed = await call("propose_candidates", { projectId: "demo", goalId: "A02", label: "The bridge", target,
		items: [{ title: "Bridge", path: "found/bridge.mp4", start: 10, end: 13, why: "Named in the line" }] });
	expect(proposed.isError).toBeFalsy();
	expect(proposed.structuredContent).toEqual({ goalId: "A02", candidates: [{ id: expect.any(String), title: "Bridge" }] });
	expect(await call("propose_candidates", { projectId: "demo", goalId: "A02", label: "The bridge", target, items: [{ title: "Gone", path: "found/gone.mp4", end: 2 }] }))
		.toMatchObject({ isError: true, content: [{ text: "No file at found/gone.mp4 under AGENT_FILES_ROOT." }] });
	expect(await call("propose_candidates", { projectId: "missing", goalId: "A02", label: "x", target, items: [] })).toMatchObject({ isError: true, content: [{ text: "No such project." }] });
	const listed = (await call("list_candidates", { projectId: "demo" })).structuredContent;
	expect(listed).toMatchObject({ goals: [{ goalId: "A02", target, candidates: [{ title: "Bridge", path: "found/bridge.mp4", type: "video", why: "Named in the line" }] }], decisions: [] });
	await fs.rm(path.join(workspace, "candidates"), { recursive: true, force: true });
	await fs.rm(path.join(workspace, "found"), { recursive: true, force: true });
});

test("find_media finds files under AGENT_FILES_ROOT by the words of their name and folders (#13)", async () => {
	await fs.mkdir(path.join(workspace, "footage", "crowd"), { recursive: true });
	await fs.writeFile(path.join(workspace, "footage", "crowd", "night.mp4"), "x");
	await fs.writeFile(path.join(workspace, "footage", "beach.png"), "x");
	options = { ...closedEditor, filesRoot: workspace };
	const found = await call("find_media", { query: "crowd" });
	expect(found.isError).toBeFalsy();
	expect(found.structuredContent).toMatchObject({ found: 1, truncated: false, results: [{ path: "footage/crowd/night.mp4", type: "video", matched: 1 }] });
	expect((await call("find_media", { type: "image" })).structuredContent.results).toMatchObject([{ path: "footage/beach.png" }]);
	expect(await call("find_media", { folder: "../up" })).toMatchObject({ isError: true, content: [{ text: "The folder ../up is not under AGENT_FILES_ROOT." }] });
	expect(await call("find_media", { type: "gif" })).toMatchObject({ isError: true, content: [{ text: "type must be video, image, audio, model, building or lut." }] });
	expect(await call("find_media", { limit: 0 })).toMatchObject({ isError: true });
	await fs.rm(path.join(workspace, "footage"), { recursive: true, force: true });
});

test("import_bundle makes a bundle a project in a hidden browser and answers with its ID (#1158)", async () => {
	const pages: string[] = [];
	let stopped = () => {};
	let stopping: Promise<void> = Promise.resolve();
	/** The import page: it reads the bundle waiting under its key, saves the project under the ID it got, and answers. */
	const launch = (url: string) => {
		pages.push(url);
		const key = new URL(url).pathname.split("/").at(-1)!;
		let close = () => {};
		const exited = new Promise<void>((resolve) => { close = resolve; });
		void (async () => {
			const { projectId } = await importedBundleResponse(key).json();
			await fs.mkdir(path.join(workspace, "projects", projectId), { recursive: true });
			await fs.writeFile(path.join(workspace, "projects", projectId, "project.json"), "{}");
			await importReportResponse(new Request(`http://127.0.0.1:3000/api/agent/import/${key}`, {
				method: "POST", body: JSON.stringify({ projectId }) }), key);
		})();
		return { exited, stop: async () => { await stopping; close(); } };
	};
	options = { ...closedEditor, jobWaitMs: 5000, launch };
	const bundle = { name: "Part 1", width: 1080, height: 1920, assets: [], main: [], audio: [], overlay: [] };
	const result = await call("import_bundle", { bundle });
	const { projectId } = result.structuredContent as { projectId: string };
	expect(projectId).toMatch(/^[0-9a-f-]{36}$/);
	expect(result.structuredContent).toMatchObject({ kind: "import", status: "done", result: { projectId, name: "Part 1" } });
	expect(pages).toHaveLength(1);
	expect(pages[0]).toMatch(/^http:\/\/127\.0\.0\.1:3000\/agent\/import\/[0-9a-f-]{36}$/);
	// A cancel that comes once the project is made is too late: the job ends done, never cancelled first.
	stopping = new Promise<void>((resolve) => { stopped = resolve; });
	options = { ...closedEditor, jobWaitMs: 0, launch };
	const { jobId } = (await call("import_bundle", { bundle })).structuredContent as { jobId: string };
	while (pages.length < 2) await new Promise((resolve) => setTimeout(resolve, 5));
	await new Promise((resolve) => setTimeout(resolve, 50));
	const cancelling = call("cancel_job", { jobId });
	expect((await call("get_job", { jobId, waitSeconds: 0 })).structuredContent).toMatchObject({ status: "running" });
	stopped();
	expect((await cancelling).structuredContent).toMatchObject({ status: "done", result: { name: "Part 1" } });
	expect(await call("import_bundle", {})).toMatchObject({ isError: true });
	expect(await call("import_bundle", { path: "missing/bundle.json" })).toMatchObject({ isError: true });
});

test("list_presets names the text styles, their settings and the default", async () => {
	const saved = process.env.AGENT_WORKSPACE;
	process.env.AGENT_WORKSPACE = workspace;
	try {
		await fs.mkdir(path.join(workspace, "presets"), { recursive: true });
		await fs.writeFile(path.join(workspace, "presets", "loud.json"), JSON.stringify({ name: "Loud", style: { fontSize: 9, color: "#ffd400" }, animation: { in: { type: "pop", duration: 0.3 } } }));
		await fs.writeFile(path.join(workspace, "presets", "default-text-preset.txt"), "Loud");
		const { structuredContent, isError } = await call("list_presets");
		expect(isError).toBeFalsy();
		expect(structuredContent).toEqual({ presets: [{ name: "Loud", default: true, style: { fontSize: 9, color: "#ffd400" }, animation: { in: { type: "pop", duration: 0.3 } } }] });
	} finally {
		if (saved === undefined) delete process.env.AGENT_WORKSPACE;
		else process.env.AGENT_WORKSPACE = saved;
		await fs.rm(path.join(workspace, "presets"), { recursive: true, force: true });
	}
});

test("list_templates and the CLI list the designs, without a project", async () => {
	const { structuredContent, isError } = await call("list_templates", { group: "names" });
	expect(isError).toBeFalsy();
	expect(structuredContent.templates[0]).toMatchObject({ id: "margin-name", fields: { title: "text 30: Name" } });
	expect((await call("list_templates", { group: "intros" })).isError).toBe(true);
	const cli = (query: string) => handleCli(new Request(`http://127.0.0.1:3000/api/agent/cli/templates${query}`), "templates", workspace);
	expect(await (await cli("?group=names")).json()).toEqual(structuredContent);
	expect((await cli("?group=intros")).status).toBe(400);

	// The person's own, from the workspace: a file that is none is named with the reason.
	await fs.mkdir(path.join(workspace, "templates"));
	await fs.writeFile(path.join(workspace, "templates", "mine.bopcut-template.json"), "{}");
	const own = (await call("list_templates", { group: "own" })).structuredContent;
	expect(own).toEqual({ templates: [], problems: [{ file: "mine.bopcut-template.json", problem: expect.any(String) }] });
	expect(await (await cli("?group=own")).json()).toEqual(own);
	await fs.rm(path.join(workspace, "templates"), { recursive: true });
});

test("a draft whose tab was closed while it applied it is answered, not waited for without end (L076)", async () => {
	options = { waitMs: 0, editorOpen: async () => true };
	const { rev } = (await call("submit_draft", { projectId: "demo", ops: [{ op: "cut", start: 0, end: 0.9 }] })).structuredContent;
	claimDraftRev({ rev, tab: "person" });
	const opened: string[] = [], result = () => call("get_draft_result", { projectId: "demo", rev, waitSeconds: 0 });
	try {
		setSystemTime(new Date(Date.now() + 130_000));
		// Its tab is there: it may still be busy with it, or have been loaded again.
		expect((await result()).structuredContent).toMatchObject({ answered: false, takenSeconds: 130, message: expect.stringContaining("when get_status does not show the change, send it again") });
		setSystemTime();
		options = { waitMs: 0, editorOpen: async () => false, openHidden: async (projectId) => (opened.push(projectId), "opened") };
		expect((await result()).structuredContent).toMatchObject({ answered: false, message: expect.stringContaining("may still be saving") });
		setSystemTime(new Date(Date.now() + 61_000));
		expect(await result()).toMatchObject({ isError: true, structuredContent: { answered: true, applied: false, message: expect.stringContaining("was closed while it applied the draft") } });
	} finally {
		setSystemTime();
		resetDraftClaims();
	}
	expect(opened).toEqual([]);
	expect(await waiting()).toEqual([]);
});

test("the hidden editor is opened again for a draft that still waits, a few times at most", async () => {
	let opened = 0;
	options = { waitMs: 9000, editorOpen: async () => false, openHidden: async () => (opened++, "opened") };
	const { structuredContent } = await call("submit_draft", { projectId: "demo", ops: [{ op: "cut", start: 0, end: 0.9 }] });
	expect(structuredContent).toMatchObject({ answered: false, hiddenEditor: "opened" });
	expect(opened).toBe(3);
}, 15_000);

test("a job neither replaces its agent's waiting draft nor leaves its own behind when it is cancelled (L077)", async () => {
	const session = { "mcp-session-id": "agent-1" }, ask = async (name: string, args: object) => (await (await post({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, session)).json()).result.structuredContent;
	options = { ...closedEditor, editorOpen: async () => true, filesRoot: workspace, jobWaitMs: 0 };
	const { projectId } = await ask("create_project", { name: "Jobs", shape: "tall" });
	const mine = (await ask("submit_draft", { projectId, ops: [{ op: "cut", start: 0, end: 0.9 }] })).rev;
	const scene = { projectId, characters: [{ name: "Ann" }], lines: [{ who: "Ann", says: "no", from: 0.4, to: 1 }], scenes: [{ place: "room", cast: [{ who: "Ann", at: "left" }] }] };
	const queued = async (count: number) => { for (let i = 0; i < 500 && (await waiting()).length < count; i++) await new Promise((resolve) => setTimeout(resolve, 20)); return waiting(); };
	try {
		const first = await ask("make_animation", { ...scene, name: "One" });
		const both = await queued(2);
		expect(both).toHaveLength(2);
		expect(both).toContain(`${projectId}.${mine}.json`);
		// No editor had it: it is taken back, and the agent's own draft waits on.
		expect((await ask("cancel_job", { jobId: first.jobId })).message).toBe("The job was cancelled.");
		expect(await waiting()).toEqual([`${projectId}.${mine}.json`]);
		const second = await ask("make_animation", { ...scene, name: "Two" });
		const taken = (await queued(2)).find((file) => !file.includes(mine))!;
		claimDraftRev({ rev: taken.slice(projectId.length + 1, -".json".length), tab: "person" });
		expect((await ask("cancel_job", { jobId: second.jobId })).message).toBe('The job was cancelled. An editor was applying "Animation Two" already, so it may be on the timeline: look at get_status.');
	} finally {
		resetDraftClaims();
		await fs.rm(path.join(workspace, "projects", projectId), { recursive: true, force: true });
	}
}, 30_000);
