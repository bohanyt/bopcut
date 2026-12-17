import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { DELETE, GET, PATCH, POST } from "@/app/api/agent/templates/route";
import { listPacks } from "@/packs/packs";
import { calculateTotalDuration } from "@/timeline";
import type { CompoundElement } from "@/timeline";
import { t } from "@/timeline/__tests__/compound-fixtures";
import { buildTemplate } from "./build";
import { BUILT_IN_TEMPLATES } from "./built-in";
import { readTemplateFields } from "./fields";
import { checkTemplateFile, type TemplateFile } from "./file";
import { buildOwnTemplate } from "./build-own";
import { listTemplates } from "./catalog";
import type { TemplateHead } from "./own-types";
import { toPictureData } from "./picture-data";
import { fieldChoices, toTemplateFile } from "./save";
import { namedLike } from "./save-draft";
import { clipList } from "./tracks";

const WIDE = { width: 1920, height: 1080 }, TALL = { width: 1080, height: 1920 };
const STRIP = `data:image/webp;base64,${btoa("RIFF\x10\x00\x00\x00WEBPVP8 more")}`;
let folder: string;
let before: string | undefined;
beforeEach(async () => {
	before = process.env.AGENT_WORKSPACE;
	folder = await fs.mkdtemp(path.join(os.tmpdir(), "templates-"));
	process.env.AGENT_WORKSPACE = folder;
});
afterEach(async () => {
	if (before === undefined) delete process.env.AGENT_WORKSPACE;
	else process.env.AGENT_WORKSPACE = before;
	await fs.rm(folder, { recursive: true, force: true });
});

const request = (query = "", init: RequestInit & { body?: string } = {}) =>
	new Request(`http://localhost:3000/api/agent/templates${query}`, { ...init, headers: { host: "localhost:3000", ...(init.body && { "content-type": "application/json" }), ...init.headers } });
const send = (method: string, body: unknown) => request("", { method, body: JSON.stringify(body) });
const list = async () => (await (await GET(request())).json()) as { templates: TemplateHead[]; problems: { file: string; problem: string }[] };
const files = async () => (await fs.readdir(path.join(folder, "templates")).catch(() => [])).sort();

const { scene } = buildTemplate({ definition: BUILT_IN_TEMPLATES[0], frame: WIDE, locale: "en" });
const fileOf = (name: string, more: Partial<Parameters<typeof toTemplateFile>[0]> = {}): TemplateFile => toTemplateFile({
	content: scene, id: "any", name, group: "names", frame: WIDE, timing: { in: 0.7, out: 0.4 },
	fields: fieldChoices(scene).filter(({ on }) => on).map(({ id, set, name: called = id }) => ({ id, name: called, set })), ...more,
});
/** As the dialog sends a new one: without an id. */
const fresh = (name: string, more: Parameters<typeof fileOf>[1] = {}) => ({ ...fileOf(name, more), id: undefined });
const save = async (file: unknown, replace = false) => (await (await POST(send("POST", { file, replace }))).json()) as TemplateHead;

test("a template gets a readable name of its own, is listed without its content and comes back whole", async () => {
	expect(await list()).toEqual({ templates: [], problems: [] });
	expect(await files()).toEqual([]);
	const head = await save(fresh("Episode: Opener!", { strip: STRIP, about: "Starts each episode" }));
	expect([head.id, head.name, head.duration, head.in, head.out]).toEqual(["episode-opener", "Episode: Opener!", 5, 0.7, 0.4]);
	expect(head.fields[0]).toEqual({ id: "title", name: "Name", kind: "text" });
	expect((await save(fresh("Episode opener"))).id).toBe("episode-opener-2");
	expect((await save(fresh("Margin name"))).id).toBe("margin-name-2");
	expect((await save(fresh("???"))).id).toBe("template");
	expect((await save(fresh("Judul Épisode 話"))).id).toBe("judul-épisode-話");
	const { templates, problems } = await list();
	expect(templates.map(({ name }) => name)).toEqual(["???", "Episode opener", "Episode: Opener!", "Judul Épisode 話", "Margin name"]);
	expect(problems).toEqual([]);
	expect(JSON.stringify(templates)).not.toContain("transform.");

	const found = (await (await GET(request("?id=episode-opener"))).json()) as { file: TemplateFile; hash: string };
	expect(found.hash).toBe(head.hash);
	expect(found.file).toEqual(checkTemplateFile({ ...fileOf("Episode: Opener!", { about: "Starts each episode" }), id: "episode-opener" }));
	const pictures = await GET(request(`?id=episode-opener&strip=${head.strip}`));
	expect([pictures.headers.get("content-type"), pictures.headers.get("x-content-type-options"), new TextDecoder().decode(await pictures.arrayBuffer()).slice(8, 12)]).toEqual(["image/webp", "nosniff", "WEBP"]);
	expect((await GET(request("?id=episode-opener-2&strip=1"))).status).toBe(404);
	expect((await GET(request("?id=nothing"))).status).toBe(404);
});

test("those of a pack come after the person's own, with the pack's name before their id; they are used, not changed", async () => {
	const put = async (file: string, content: unknown) => {
		await fs.mkdir(path.dirname(path.join(folder, file)), { recursive: true });
		await fs.writeFile(path.join(folder, file), typeof content === "string" ? content : JSON.stringify(content));
	};
	await put("packs/house/pack.json", { name: "House style" });
	await put("packs/house/templates/opener.bopcut-template.json", fileOf("Opener", { strip: STRIP }));
	// In a pack it can have the name of one that bopcut comes with.
	await put("packs/house/templates/margin-name.bopcut-template.json", fileOf("Guest"));
	await put("packs/house/templates/broken.bopcut-template.json", "{}");
	await put("packs/house/templates/old/opener.bopcut-template.json", fileOf("Old"));
	await put("packs/house/templates/notes.json", {});
	await put("packs/other/templates/opener.bopcut-template.json", fileOf("No pack"));
	const own = await save(fresh("Opener"));
	const { templates, problems } = await list();
	expect(templates.map(({ id, name, pack }) => [id, name, pack])).toEqual([["opener", "Opener", undefined], ["house:margin-name", "Guest", "House style"], ["house:opener", "Opener", "House style"]]);
	expect(problems).toEqual([]);

	const found = (await (await GET(request("?id=house:opener"))).json()) as { file: TemplateFile; hash: string };
	expect([found.file.id, found.hash]).toEqual(["house:opener", templates[2].hash]);
	expect(buildOwnTemplate({ ...found, frame: WIDE }).scene.template?.from).toMatchObject({ id: "house:opener", hash: found.hash });
	expect((await GET(request(`?id=house:opener&strip=${templates[2].strip}`))).headers.get("content-type")).toBe("image/webp");
	for (const id of ["house:gone", "other:opener", "gone:opener", "house:", ":opener", "house:../../../templates/opener", "..:opener", "house:x:opener"]) expect([id, (await GET(request(`?id=${encodeURIComponent(id)}`))).status]).toEqual([id, 404]);
	expect((await DELETE(request("?id=house:opener", { method: "DELETE" }))).status).toBe(404);
	expect((await PATCH(send("PATCH", { id: "house:opener", name: "Mine" }))).status).toBe(404);
	expect((await POST(send("POST", { file: { ...fileOf("Opener"), id: "house:opener" }, replace: true }))).status).toBe(404);
	// Its name is free for one of their own.
	expect([namedLike(templates, "guest"), namedLike(templates, "opener")?.id]).toEqual([undefined, own.id]);

	const { packs } = await listPacks({ AGENT_WORKSPACE: folder });
	expect(packs.map(({ id, templates: ids, ignored }) => [id, ids, ignored])).toEqual([["house", ["house:margin-name", "house:opener"], expect.any(Array)]]);
	const elsewhere = "a template is a file <name>.bopcut-template.json in the pack's templates/ folder itself";
	expect(Object.fromEntries(packs[0].ignored.map(({ file, problem }) => [file, problem]))).toEqual({
		"templates/broken.bopcut-template.json": "this is not a bopcut template", "templates/notes.json": elsewhere, "templates/old/opener.bopcut-template.json": elsewhere,
	});
	expect([listTemplates(undefined, { templates, problems }).templates.slice(0, 3).map(({ id, ...head }) => [id, "own" in head, "pack" in head && head.pack]), listTemplates("own", { templates, problems }).templates.map(({ id }) => id)])
		.toEqual([[["opener", true, false], ["house:margin-name", false, "House style"], ["house:opener", false, "House style"]], ["opener"]]);
	// One that cannot be read for a moment is read the next time, though its file is the same.
	await fs.utimes(path.join(folder, "templates", "opener.bopcut-template.json"), new Date(), new Date(1));
	const held = spyOn(fs, "readFile").mockImplementation(async () => { throw Object.assign(new Error("EBUSY: resource busy"), { code: "EBUSY" }); });
	const { problems: whileHeld } = await list().finally(() => held.mockRestore());
	expect(whileHeld).toEqual([{ file: "opener.bopcut-template.json", problem: "EBUSY: resource busy" }]);
	expect((await list()).problems).toEqual([]);
	// The pack is taken out again.
	await fs.rm(path.join(folder, "packs"), { recursive: true });
	expect((await list()).templates.map(({ id }) => id)).toEqual(["opener"]);
});

test("replaced it keeps its id, and only other content makes it a newer version", async () => {
	const { id, hash } = await save(fresh("Opener"));
	const renamed = (await (await PATCH(send("PATCH", { id, name: "Weekly opener" }))).json()) as TemplateHead;
	expect([renamed.id, renamed.name, renamed.hash]).toEqual([id, "Weekly opener", hash]);
	const same = await save({ ...fileOf("Opener", { strip: STRIP }), id }, true);
	expect([same.id, same.name, same.hash, !!same.strip]).toEqual([id, "Opener", hash, true]);
	const other = await save({ ...fileOf("Opener", { timing: { in: 1, out: 0.4 } }), id }, true);
	expect([other.id, other.hash === hash]).toEqual([id, false]);
	expect(await files()).toEqual(["opener.bopcut-template.json"]);
	expect((await POST(send("POST", { file: { ...fileOf("X"), id: "gone" }, replace: true }))).status).toBe(404);
	expect((await PATCH(send("PATCH", { id: "gone", name: "X" }))).status).toBe(404);
	expect((await PATCH(send("PATCH", { id, name: "" }))).status).toBe(400);
	expect((await list()).templates[0].name).toBe("Opener");
});

test("its pictures are part of its version, and one without any keeps the version it had before there were any", async () => {
	const { id, hash } = await save(fresh("Opener"));
	const { frame, duration, in: start, out, fields, space, tracks, clip } = JSON.parse(await fs.readFile(path.join(folder, "templates", `${id}.bopcut-template.json`), "utf8"));
	expect(hash).toBe(createHash("sha256").update(JSON.stringify([frame, duration, start, out, fields, space, tracks, clip])).digest("hex").slice(0, 16));
	const withLogo = (color: string) => {
		const canvas = createCanvas(8, 4);
		canvas.getContext("2d").fillStyle = color;
		canvas.getContext("2d").fillRect(0, 0, 8, 4);
		const { tracks: layers, ...file } = fileOf("Logo");
		const logo = { id: "logo", type: "image", name: "logo", mediaId: "a", startTime: 0, duration: t(5), trimStart: 0, trimEnd: 0, params: { "box.shape": 2 } };
		return {
			...file, id: undefined, tracks: { ...layers, overlay: [...layers.overlay, { id: "logos", name: "", type: "video", hidden: false, muted: false, elements: [logo] }] },
			pictures: { a: { type: "image/png", data: toPictureData(new Uint8Array(canvas.toBuffer("image/png"))) } },
		};
	};
	const [red, blue] = [await save(withLogo("#ff0000")), await save(withLogo("#0000ff"))];
	expect(red.hash === blue.hash).toBe(false);
	// The list says it has them without sending them.
	expect(JSON.stringify(await list())).not.toContain(withLogo("#ff0000").pictures.a.data);
});

test("a deleted one comes back as it was, under its own id", async () => {
	const head = await save(fresh("Opener", { strip: STRIP }));
	const { file } = (await (await DELETE(request(`?id=${head.id}`, { method: "DELETE" }))).json()) as { file: TemplateFile };
	expect(await files()).toEqual([]);
	const back = await save(file);
	expect({ ...back, strip: 0 }).toEqual({ ...head, strip: 0 });
	// When another took the id meanwhile, it gets one of its own.
	expect((await save(file)).id).toBe("opener-2");
	expect((await DELETE(request("?id=gone", { method: "DELETE" }))).status).toBe(404);
});

test("one that cannot be read is not deleted, as it could not be brought back", async () => {
	await save(fresh("Opener"));
	await fs.writeFile(path.join(folder, "templates", "opener.bopcut-template.json"), "{ half of");
	expect((await DELETE(request("?id=opener", { method: "DELETE" }))).status).toBe(400);
	expect(await files()).toEqual(["opener.bopcut-template.json"]);
});

test("no file gets a name that Windows takes for a device", async () => {
	expect((await save(fresh("Con"))).id).toBe("con-2");
	expect((await save({ ...fileOf("Nul"), id: "nul" })).id).toBe("nul-2");
	expect((await GET(request("?id=aux"))).status).toBe(404);
});

test("several saved at once each get an id", async () => {
	const heads = await Promise.all(["Opener", "opener", "OPENER"].map((name) => save(fresh(name))));
	expect(heads.map(({ id }) => id).sort()).toEqual(["opener", "opener-2", "opener-3"]);
});

test("nothing outside the folder can be read, written or deleted, and other sites are refused", async () => {
	const secret = path.join(folder, "secret.bopcut-template.json");
	await fs.writeFile(secret, "{}");
	await fs.mkdir(path.join(folder, "templates"));
	for (const id of ["../secret", "..%2Fsecret", "a/b", "", ".", "C:secret"]) {
		expect([id, (await GET(request(`?id=${encodeURIComponent(id)}`))).status]).toEqual([id, 404]);
		expect([id, (await DELETE(request(`?id=${encodeURIComponent(id)}`, { method: "DELETE" }))).status]).toEqual([id, 404]);
		expect([id, (await PATCH(send("PATCH", { id, name: "X" }))).status]).toEqual([id, 404]);
	}
	expect((await save({ ...fileOf("Opener"), id: "../secret" })).id).toBe("opener");
	expect(await fs.readFile(secret, "utf8")).toBe("{}");

	const elsewhere = { origin: "https://example.com" };
	const body = JSON.stringify({ file: fresh("X") });
	expect((await POST(request("", { method: "POST", body, headers: elsewhere }))).status).toBe(403);
	expect((await DELETE(request("?id=opener", { method: "DELETE", headers: elsewhere }))).status).toBe(403);
	expect((await POST(request("", { method: "POST", body, headers: { "content-type": "text/plain" } }))).status).toBe(415);
	expect((await GET(request("", { headers: { host: "evil.example" } }))).status).toBe(403);
	expect((await GET(request("", { headers: { "sec-fetch-site": "cross-site" } }))).status).toBe(403);
});

test("a file that is no template is named with the reason, and the others are still listed", async () => {
	await save(fresh("Opener"));
	const put = (name: string, content: string) => fs.writeFile(path.join(folder, "templates", name), content);
	await put("broken.bopcut-template.json", "{");
	await put("other.bopcut-template.json", JSON.stringify({ format: "something" }));
	await put("margin-name.bopcut-template.json", JSON.stringify(fileOf("Mine")));
	await put("notes.txt", "not listed");
	// One put there by hand is known by its file's name, whatever it says it is.
	await put("By-hand.bopcut-template.json", JSON.stringify({ ...fileOf("By hand"), id: "../../x" }));
	const { templates, problems } = await list();
	expect(templates.map(({ id }) => id)).toEqual(["By-hand", "opener"]);
	expect(problems.map(({ file }) => file).sort()).toEqual(["broken.bopcut-template.json", "margin-name.bopcut-template.json", "other.bopcut-template.json"]);
	expect(problems.find(({ file }) => file.startsWith("other"))!.problem).toBe("this is not a bopcut template");
	expect((await GET(request("?id=other"))).status).toBe(400);
	// Mended, it is listed the next time.
	await put("other.bopcut-template.json", JSON.stringify(fileOf("Other")));
	expect((await list()).templates.map(({ id }) => id)).toEqual(["By-hand", "opener", "other"]);
	expect((await POST(send("POST", { file: { format: "something" } }))).status).toBe(400);
	expect((await POST(send("POST", null))).status).toBe(400);
});

test("placed, it is a template with new ids, made for the Mix's frame and as long as wanted", () => {
	const clip = { id: "c", type: "compound", name: "x", sceneId: scene.id, startTime: t(0), duration: t(5), trimStart: t(0), trimEnd: t(0), params: { "transform.positionX": 192, "transform.positionY": -108, "transform.scaleX": 0.5 } } as unknown as CompoundElement;
	const file = { ...fileOf("Opener", { clip }), id: "opener" };
	const [one, two] = [buildOwnTemplate({ file, hash: "h", frame: WIDE }), buildOwnTemplate({ file, hash: "h", frame: TALL, duration: 8 })];
	const values = ({ scene: content }: typeof one) => readTemplateFields(content).map(({ field, value }) => [field.id, value]);
	expect(values(one)).toEqual(readTemplateFields(scene).map(({ field, value }) => [field.id, value]));
	expect(values(two)).toEqual(values(one));
	expect(one.scene.template).toMatchObject({ from: { id: "opener", hash: "h" }, name: "Opener", frame: WIDE, in: t(0.7), out: t(0.4) });
	expect([one.element.name, one.element.sceneId, Number(one.element.duration), Number(two.element.duration)]).toEqual(["Opener", one.scene.id, Number(t(5)), Number(t(8))]);
	expect([calculateTotalDuration({ tracks: two.scene.tracks }), two.scene.template!.frame]).toEqual([t(8), TALL]);
	const ids = [...clipList(one.scene.tracks), ...clipList(two.scene.tracks)].map(({ id }) => id);
	expect([new Set(ids).size, ids.includes("title"), one.scene.id === two.scene.id]).toEqual([ids.length, false, false]);
	// The clip itself is as far across the frame, and as large a part of it.
	const place = ({ element: { params } }: typeof one) => [params["transform.positionX"], params["transform.positionY"], params["transform.scaleX"], params.opacity];
	expect([place(one), place(two)]).toEqual([[192, -108, 0.5, 1], [108, -192, 0.5, 1]]);
});
