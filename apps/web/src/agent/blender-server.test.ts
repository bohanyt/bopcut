import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { findBlender, handleBlender } from "./blender-server";
import { addWakeTab, resetWake } from "./wake-server";

let base: string;
let root: string;
const savedData = process.env.BOPENCUT_DATA;
const missing = path.join(os.tmpdir(), `bopcut-blender-unwatched-${process.pid}`);

/** A GLB of only a JSON chunk. */
function glb(json: object = {}): Buffer<ArrayBuffer> {
	let text = Buffer.from(JSON.stringify({ asset: { version: "2.0" }, ...json }));
	text = Buffer.concat([text, Buffer.alloc((4 - text.length % 4) % 4, 0x20)]);
	const out = Buffer.alloc(20 + text.length);
	out.writeUInt32LE(0x46546c67, 0); out.writeUInt32LE(2, 4); out.writeUInt32LE(out.length, 8);
	out.writeUInt32LE(text.length, 12); out.writeUInt32LE(0x4e4f534a, 16); text.copy(out, 20);
	return out;
}

beforeAll(async () => {
	base = await fs.mkdtemp(path.join(os.tmpdir(), "blender-test-"));
	root = path.join(base, "sessions");
	process.env.BOPENCUT_DATA = path.join(base, "data");
	const media = path.join(base, "data", "projects", "p1", "media");
	await fs.mkdir(path.join(media, "_metadata"), { recursive: true });
	for (const [id, file, bytes] of [["hero", "hero.vrm", glb({ nodes: [{ name: "Hero" }] })], ["cup", "cup.stl", Buffer.from("solid cup")], ["photo", "photo.png", Buffer.from("PNG")]] as const) {
		await fs.writeFile(path.join(media, file), bytes);
		await fs.writeFile(path.join(media, "_metadata", `${id}.json`), JSON.stringify({ name: id, type: "image", diskFile: file }));
	}
});
afterAll(async () => {
	if (savedData === undefined) delete process.env.BOPENCUT_DATA;
	else process.env.BOPENCUT_DATA = savedData;
	await fs.rm(base, { recursive: true, force: true });
});
afterEach(() => resetWake());

const started: { command: string[]; args: string[] }[] = [];
const options = () => ({ root, blender: ["blender"], start: async (command: string[], args: string[]) => { started.push({ command, args }); } });
const get = (query = "", host = "127.0.0.1:3000", action?: string) =>
	handleBlender(new Request(`http://${host}/api/agent/blender${action ? `/${action}` : ""}${query}`), action, options());
const post = (body: unknown, action?: string, { host = "localhost:3000", headers = {}, ...more }: { host?: string; headers?: Record<string, string> } & Partial<ReturnType<typeof options>> = {}) =>
	handleBlender(new Request(`http://${host}/api/agent/blender${action ? `/${action}` : ""}`, { method: "POST", headers, body: JSON.stringify(body) }), action, { ...options(), ...more });
/** Opens the media and reads what Blender's script is given. */
async function opened(mediaId = "hero") {
	started.length = 0;
	const response = await post({ projectId: "p1", mediaId });
	expect(response.status).toBe(200);
	const { session: id } = await response.json();
	const folder = path.join(root, id);
	const session = async () => JSON.parse(await fs.readFile(path.join(folder, "session.json"), "utf8"));
	return { id, folder, session, given: await session() };
}

test("finds Blender in the setting, the newest installed version, or on PATH", () => {
	const look = (options: Parameters<typeof findBlender>[0], files: string[]) => findBlender({ setting: "", env: {}, exists: (file) => files.includes(file), list: () => [], ...options });
	const windows = { platform: "win32" as const, env: { ProgramFiles: "C:\\Program Files", PATH: "C:\\tools;D:\\bin" } };
	const folder = "C:\\Program Files\\Blender Foundation";
	const list = () => ["Blender 4.5", "Blender 10.0", "Blender 5.3"];
	expect(look({ ...windows, list }, [`${folder}\\Blender 4.5\\blender-launcher.exe`, `${folder}\\Blender 5.3\\blender-launcher.exe`, `${folder}\\Blender 5.3\\blender.exe`])).toEqual([`${folder}\\Blender 5.3\\blender-launcher.exe`]);
	expect(look({ ...windows, list }, ["4.5", "5.3", "10.0"].map((version) => `${folder}\\Blender ${version}\\blender.exe`))).toEqual([`${folder}\\Blender 10.0\\blender.exe`]);
	expect(look({ ...windows, list: () => { throw new Error("ENOENT"); } }, ["D:\\bin\\blender.exe"])).toEqual(["D:\\bin\\blender.exe"]);
	expect(look({ platform: "darwin" }, ["/Applications/Blender.app/Contents/MacOS/Blender"])).toEqual(["/Applications/Blender.app/Contents/MacOS/Blender"]);
	expect(look({ platform: "linux", env: { PATH: "/usr/local/bin:/usr/bin" } }, ["/usr/bin/blender"])).toEqual(["/usr/bin/blender"]);
	expect(look({ platform: "linux" }, [])).toBeNull();
	expect(look({ platform: "linux", setting: '"/opt/blender 5/blender" --factory-startup' }, [])).toEqual(["/opt/blender 5/blender", "--factory-startup"]);
});

test("it is offered only in a browser on the server's own computer, with Blender there", async () => {
	expect(await (await get()).json()).toEqual({ available: true });
	expect(await (await get("", "studio.lan:3000")).json()).toEqual({ available: false });
	expect(await (await handleBlender(new Request("http://localhost:3000/api/agent/blender"), undefined, { root, blender: null })).json()).toEqual({ available: false });
	started.length = 0;
	expect((await post({ projectId: "p1", mediaId: "hero" }, undefined, { host: "studio.lan:3000" })).status).toBe(403);
	expect((await post({ projectId: "p1", mediaId: "hero" }, undefined, { headers: { Origin: "http://localhost:4000", Host: "localhost:3000" } })).status).toBe(403);
	expect(started).toEqual([]);
});

test("opening gives Blender a copy of the model, with the names its parts have", async () => {
	const { folder, given } = await opened();
	// A VRM is a GLB.
	expect(given).toMatchObject({ projectId: "p1", mediaIds: ["hero"], saves: 0, model: path.join(folder, "Model.glb"), url: "http://localhost:3000/api/agent/blender/save" });
	expect(await fs.readFile(given.model)).toEqual(glb({ nodes: [{ name: "Hero" }] }));
	expect(started).toEqual([{ command: ["blender"], args: ["--python", path.join(folder, "bopcut_blender.py"), "--", path.join(folder, "session.json")] }]);
	expect(await fs.readFile(started[0].args[1], "utf8")).toContain("Save to bopcut");
	// Blender names an STL's mesh after its file.
	expect(path.basename((await opened("cup")).given.model)).toBe("Model.stl");
	expect((await post({ projectId: "p1", mediaId: "photo" })).status).toBe(400);
	expect((await post({ projectId: "p1", mediaId: "gone" })).status).toBe(404);
	expect((await post({ projectId: "../p1", mediaId: "hero" })).status).toBe(400);
});

test("a Blender that does not start says so and leaves no folder behind", async () => {
	const before = await fs.readdir(root);
	const response = await post({ projectId: "p1", mediaId: "hero" }, undefined, { start: async () => { throw new Error("spawn blender ENOENT"); } });
	expect(await response.json()).toEqual({ error: "Blender could not be started (blender): spawn blender ENOENT" });
	expect(await fs.readdir(root)).toEqual(before);
});

test("each save goes to the tab that edits the project, under its own number", async () => {
	const { id, given, session } = await opened();
	const heard: unknown[] = [];
	const tab = (name: string, mode: "editor" | "viewer" | "agent", projectId = "p1") =>
		addWakeTab(missing, { projectId, id: name, mode, wake: () => {}, send: (event, data) => heard.push([name, event, data]) });
	tab("first", "editor");
	tab("second", "viewer");
	tab("hidden", "agent");
	tab("other", "editor", "p2");
	const save = async (bytes: Buffer, token = given.token) => {
		await fs.writeFile(given.export, bytes);
		return post({ session: id, token }, "save");
	};
	expect(await (await save(glb({ nodes: [{ name: "One" }] }))).json()).toEqual({ ok: true });
	expect(heard).toEqual([["first", "blender", { session: id, save: 1, mediaIds: ["hero"] }]]);
	// Once the clips show it, the next save replaces that one.
	expect((await post({ session: id, mediaId: "hero-2" }, "replaced")).status).toBe(200);
	await save(glb({ nodes: [{ name: "Two" }] }));
	expect(heard[1]).toEqual(["first", "blender", { session: id, save: 2, mediaIds: ["hero", "hero-2"] }]);
	const first = await get(`?session=${id}&save=1`, undefined, "file");
	expect(Buffer.from(await first.arrayBuffer())).toEqual(glb({ nodes: [{ name: "One" }] }));
	expect((await get(`?session=${id}&save=9`, undefined, "file")).status).toBe(404);
	expect((await get("?session=..&save=1", undefined, "file")).status).toBe(404);
	// Another program's save, and a damaged file, reach no tab.
	expect((await save(glb(), "guess")).status).toBe(403);
	expect(await (await save(glb().subarray(0, 24))).json()).toEqual({ error: "The 3D model file is incomplete or damaged" });
	expect(heard).toHaveLength(2);
	expect((await session()).saves).toBe(2);
});

test("a save with no tab of the project open says to open it; an unknown session says to open the clip again", async () => {
	const { id, given } = await opened();
	addWakeTab(missing, { projectId: "p1", id: "viewer", mode: "viewer", wake: () => {}, send: () => { throw new Error("not this tab"); } });
	await fs.writeFile(given.export, glb());
	const unheard = await post({ session: id, token: given.token }, "save");
	expect([unheard.status, await unheard.json()]).toEqual([409, { error: "Open the project in bopcut to edit it, then save again." }]);
	const unknown = await post({ session: "00000000-0000-0000-0000-000000000000", token: "x" }, "save");
	expect([unknown.status, await unknown.json()]).toEqual([404, { error: "bopcut no longer knows this model. Open the clip in Blender again." }]);
});

test("sessions not saved for a month are removed when another model is opened", async () => {
	const old = await opened(), recent = await opened();
	const longAgo = new Date(Date.now() - 31 * 24 * 3600 * 1000);
	await fs.utimes(path.join(old.folder, "session.json"), longAgo, longAgo);
	await opened();
	expect(await fs.stat(old.folder).catch(() => null)).toBeNull();
	expect((await fs.stat(recent.folder)).isDirectory()).toBe(true);
});

/** A tab that edits the project, and what it hears. */
function editing(projectId: string, mode: "editor" | "viewer" = "editor") {
	const heard: unknown[] = [];
	const close = addWakeTab(missing, { projectId, id: `tab-${projectId}`, mode, wake: () => {}, send: (event, data) => heard.push([event, data]) });
	return { heard, close };
}

test("a scene from Blender goes to the project that was opened last, once every model is checked", async () => {
	await fs.writeFile(path.join(base, "data", "projects", "p1", "project.json"), JSON.stringify({ metadata: { id: "p1", name: "My film" } }));
	const other = editing("p0"), { heard, close } = editing("p1");
	editing("p2", "viewer");
	const given = await (await post({}, "scene")).json();
	expect(given).toMatchObject({ project: "My film", most: 100, folder: path.join(root, given.session) });
	const send = (more: object = {}) => post({ session: given.session, token: given.token, objects: ["Floor", "Hero"], camera: { cameraFov: 23, cameraRoll: null, title: "x" }, seconds: 2.5, ...more }, "send");
	await fs.writeFile(path.join(given.folder, "save-1.glb"), glb({ nodes: [{ name: "Floor" }] }));
	await fs.writeFile(path.join(given.folder, "save-2.glb"), glb().subarray(0, 24));
	expect(await (await send()).json()).toEqual({ error: "Hero: The 3D model file is incomplete or damaged" });
	await fs.writeFile(path.join(given.folder, "save-2.glb"), glb());
	expect((await send({ token: "guess" })).status).toBe(403);
	expect((await send({ objects: [] })).status).toBe(400);
	expect(await (await send({ objects: Array(101).fill("Hero") })).json()).toEqual({ error: "Send 1 to 100 objects." });
	expect(heard).toEqual([]);
	expect(await (await send()).json()).toEqual({ ok: true });
	await send({ camera: null, seconds: -1 });
	expect(heard).toEqual([
		["blender", { scene: given.session, objects: ["Floor", "Hero"], camera: { cameraFov: 23 }, move: null, seconds: 2.5 }],
		["blender", { scene: given.session, objects: ["Floor", "Hero"], camera: {}, move: null, seconds: null }],
	]);
	// A camera that moves for minutes is sent frame by frame, and arrives as a few keyframes.
	const frames = 20_000, same = Array(frames).fill(1.2345);
	const values = { cameraOrbit: same.map((_, frame) => frame / 100), cameraElevation: same, cameraRoll: same, cameraTargetX: same, cameraTargetY: same, cameraTargetZ: same, cameraDistance: same, cameraFov: same };
	expect(await (await send({ move: { step: 1 / 24, values, cuts: [] } })).json()).toEqual({ ok: true });
	expect(heard.pop()).toMatchObject(["blender", { move: { cameraOrbit: [{ time: 0, value: 0 }, { value: 199.99 }] } }]);
	expect(other.heard).toEqual([]);
	// Closed while Blender was exporting.
	close();
	expect(await (await send()).json()).toEqual({ error: "Open a project in bopcut to edit it, then send again." });
	expect(Buffer.from(await (await get(`?session=${given.session}&save=2`, undefined, "file")).arrayBuffer())).toEqual(glb());
	// A scene is not a clip's model: its session takes no saves.
	expect((await post({ session: given.session, token: given.token }, "save")).status).toBe(404);
	expect((await post({ session: given.session, mediaId: "hero" }, "replaced")).status).toBe(404);
	// Its files go once the tab has them; a clip's model session stays.
	expect((await post({ session: given.session }, "taken")).status).toBe(200);
	expect(await fs.stat(given.folder).catch(() => null)).toBeNull();
	const model = await opened();
	expect((await post({ session: model.id }, "taken")).status).toBe(404);
	expect((await fs.stat(model.folder)).isDirectory()).toBe(true);
});

test("a scene needs a project that is open for editing, and a session of its own", async () => {
	editing("p2", "viewer");
	const before = await fs.readdir(root);
	const refused = await post({}, "scene");
	expect([refused.status, await refused.json()]).toEqual([409, { error: "Open a project in bopcut to edit it, then send again." }]);
	expect(await fs.readdir(root)).toEqual(before);
	const { id, given } = await opened();
	expect((await post({ session: id, token: given.token, objects: ["Hero"] }, "send")).status).toBe(403);
	expect((await post({}, "scene", { host: "studio.lan:3000" })).status).toBe(403);
	expect((await post({}, "scene", { headers: { origin: "http://localhost:5173" } })).status).toBe(403);
});
