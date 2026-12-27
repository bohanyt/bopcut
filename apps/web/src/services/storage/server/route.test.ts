import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spyOn } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { GET, HEAD, PUT, POST, DELETE, PATCH } from "../../../app/api/storage/[...slug]/route";
import { MediaThumbnailCache, mediaThumbnailReference } from "./media-thumbnails";
import { KEEP_REMOVED_MEDIA_MS, SWEEP_REMOVED_MEDIA_MS, atomicWrite, purgeRemovedMedia, repairedThumbnailFile, resetRemovedMediaSweep, sweepRemovedMedia, withProjectLock } from "./files";
import { StorageService } from "../service";
import { RemovedMediaGone } from "../removed-media-gone";
import { RemoteMediaFile, wholeMediaFile } from "@/media/media-file";
import { addWakeTab } from "@/agent/wake-server";
import { isUseKnown } from "@/agent/render-server";
import { DiskAdapter, type ProjectSaveRevision } from "../disk-adapter";
import type { SerializedProject } from "../types";
import { projectFile, readStoredProject } from "./projects";
import { fixture, t, text } from "@/timeline/__tests__/compound-fixtures";
import type { TScene } from "@/timeline/types";
import { scenesToStored } from "@/sync/stored-scenes";
import { encodeSyncJson, type TimelineOp } from "@/sync/ops";

let root: string;
let previous: string | undefined;
beforeAll(async () => {
	previous = process.env.BOPENCUT_DATA;
	root = await fs.mkdtemp(path.join(os.tmpdir(), "bopencut-route-"));
	process.env.BOPENCUT_DATA = root;
});
afterAll(async () => {
	if (previous === undefined) delete process.env.BOPENCUT_DATA;
	else process.env.BOPENCUT_DATA = previous;
	await fs.rm(root, { recursive: true, force: true });
});
test("Merge in Storage is refused while it is not known which projects are in use, and leaves out one a tab has open", async () => {
	const media = (id: string) => path.join(root, "projects", id, "media", "a.mp4"), ids = ["merge-one", "merge-two", "merge-open"];
	for (const id of ids) {
		await fs.mkdir(path.dirname(media(id)), { recursive: true });
		await fs.writeFile(media(id), Buffer.alloc(5 * 1024 * 1024, 1));
	}
	const merge = () => POST(new Request("http://localhost:3000/api/storage/usage/merge", { method: "POST" }), { params: Promise.resolve({ slug: ["usage", "merge"] }) });
	const { ino } = await fs.stat(media("merge-open"), { bigint: true });
	const uptime = spyOn(process, "uptime").mockReturnValue(5);
	const close = addWakeTab(root, { projectId: "merge-open", mode: "viewer", wake: () => {} } as Parameters<typeof addWakeTab>[1]);
	try {
		expect((await merge()).status).toBe(409);
		uptime.mockReturnValue(60);
		// A render that runs in the agents' route, which has its own copy of the render code.
		const agents = await import(`${"../../../agent/render-server.ts?agents"}`) as typeof import("@/agent/render-server");
		expect(agents.isUseKnown).not.toBe(isUseKnown);
		const project = Promise.withResolvers<string>();
		const render = agents.startRender(new Request("http://localhost:3000/api/agent/cli/render", { method: "POST", body: JSON.stringify({ command: "frames", request: {}, timeoutMs: 1000 }) }), root, () => project.promise);
		expect((await merge()).status).toBe(409);
		project.reject(new Error("no project"));
		expect((await render).ok).toBe(false);
		expect(await (await merge()).json()).toEqual({ files: 2, bytes: 10 * 1024 * 1024, open: [], left: 0 });
	} finally {
		close();
		uptime.mockRestore();
	}
	// The open project's file is the one that stays.
	expect(await Promise.all(ids.map(async (id) => (await fs.stat(media(id))).nlink))).toEqual([3, 3, 3]);
	expect((await fs.stat(media("merge-open"), { bigint: true })).ino).toBe(ino);
	for (const id of ids) await fs.rm(path.join(root, "projects", id), { recursive: true });
});
const ctx = (id: string) => ({
	params: Promise.resolve({ slug: ["projects", id] }),
});
const request = (
	id: string,
	method: string,
	headers: Record<string, string> = {},
	body?: unknown,
) =>
	new Request(`http://127.0.0.1:3021/api/storage/projects/${id}`, {
		method,
		headers,
		...(body === undefined ? {} : { body: JSON.stringify(body) }),
	});

describe("project adapter", () => {
	test("a late media write cannot restore a deleted project", async () => {
		const id = "deleted-with-media";
		expect((await PUT(request(id, "PUT", { "if-match": "new" }, { metadata: { id, name: id } }), ctx(id))).status).toBe(200);
		expect((await DELETE(request(id, "DELETE"), ctx(id))).status).toBe(200);
		const metadata = { id: "late", fileName: "late.png", fileType: "image/png" };
		const result = await PUT(
			request(`${id}/media/late`, "PUT", { "x-media-metadata": encodeURIComponent(JSON.stringify(metadata)) }, "png"),
			{ params: Promise.resolve({ slug: ["projects", id, "media", "late"] }) },
		);
		expect(result.status).toBe(404);
		expect(await fs.readdir(path.join(root, "projects"))).not.toContain(id);
	});

	test("a media upload streams without holding the project lock", async () => {
		const id = "slow-upload";
		expect((await PUT(request(id, "PUT", { "if-match": "new" }, { metadata: { id, name: id } }), ctx(id))).status).toBe(200);
		let controller!: ReadableStreamDefaultController<Uint8Array>;
		const body = new ReadableStream<Uint8Array>({ start: (control) => { controller = control; } });
		const metadata = { id: "slow", fileName: "slow.mp4", fileType: "video/mp4" };
		const media = { params: Promise.resolve({ slug: ["projects", id, "media", "slow"] }) };
		const upload = PUT(new Request(`http://127.0.0.1:3021/api/storage/projects/${id}/media/slow`, {
			method: "PUT",
			headers: { "x-media-metadata": encodeURIComponent(JSON.stringify(metadata)) },
			body,
		}), media);
		controller.enqueue(new TextEncoder().encode("first "));
		await Bun.sleep(50);
		// A timeline save of the same project gets the lock while the body is still arriving.
		const save = withProjectLock(id, async () => "saved");
		expect(await Promise.race([save, Bun.sleep(500).then(() => "waited")])).toBe("saved");
		controller.enqueue(new TextEncoder().encode("second"));
		controller.close();
		expect((await upload).status).toBe(200);
		expect(await (await GET(request(`${id}/media/slow`, "GET"), media)).text()).toBe("first second");
		expect(await fs.readdir(path.join(root, "uploads"))).toEqual([]);
	});

	test("a media upload that ends before the length it declared is refused, and nothing of it is kept", async () => {
		const id = "cut-upload";
		expect((await PUT(request(id, "PUT", { "if-match": "new" }, { metadata: { id, name: id } }), ctx(id))).status).toBe(200);
		const upload = (mediaId: string, declared: number) => PUT(new Request(`http://127.0.0.1:3021/api/storage/projects/${id}/media/${mediaId}`, {
			method: "PUT",
			headers: {
				"x-media-metadata": encodeURIComponent(JSON.stringify({ id: mediaId, fileName: `${mediaId}.mp4`, fileType: "video/mp4" })),
				"content-length": String(declared),
			},
			// A stream, so the length sent is the one declared here (a proxy that cuts a body keeps the header).
			body: new ReadableStream<Uint8Array>({ start: (control) => { control.enqueue(new TextEncoder().encode("first part")); control.close(); } }),
		}), { params: Promise.resolve({ slug: ["projects", id, "media", mediaId] }) });
		const cut = await upload("cut", 10_485_760);
		expect(cut.status).toBe(400);
		expect((await cut.json()).error).toBe("The upload ended after 10 of 10485760 bytes");
		expect((await GET(request(`${id}/media/cut`, "GET"), { params: Promise.resolve({ slug: ["projects", id, "media", "cut"] }) })).status).toBe(404);
		expect(await fs.readdir(path.join(root, "uploads"))).toEqual([]);
		expect((await upload("whole", 10)).status).toBe(200);
	});

	test("a delete that cannot move the project keeps its migration marker and the project", async () => {
		const id = "locked-project";
		expect((await PUT(request(id, "PUT", { "if-match": "new" }, { metadata: { id, name: id } }), ctx(id))).status).toBe(200);
		const markerFile = path.join(root, "migrated", `${id}.json`);
		await fs.mkdir(path.dirname(markerFile), { recursive: true });
		await fs.writeFile(markerFile, JSON.stringify({ migrated: true }));
		const busy = Object.assign(new Error("resource busy"), { code: "EBUSY" });
		const realRename = fs.rename.bind(fs);
		// Only the move into the trash fails (atomic writes rename temp files too).
		const rename = spyOn(fs, "rename").mockImplementation(async (from, to) => {
			if (String(to).includes(`${path.sep}trash${path.sep}`)) throw busy;
			return realRename(from, to);
		});
		try {
			expect((await DELETE(request(id, "DELETE"), ctx(id))).status).not.toBe(200);
		} finally {
			rename.mockRestore();
		}
		expect(JSON.parse(await fs.readFile(markerFile, "utf8"))).toEqual({ migrated: true });
		expect((await GET(request(id, "GET"), ctx(id))).status).toBe(200);
		expect((await DELETE(request(id, "DELETE"), ctx(id))).status).toBe(200);
		expect(JSON.parse(await fs.readFile(markerFile, "utf8"))).toEqual({ deleted: true });
	});

	test("detects stale revisions and migration does not restore deleted projects", async () => {
		const id = "test-project";
		const first = { metadata: { id, name: "awal" } };
		const created = await PUT(
			request(id, "PUT", { "if-match": "new" }, first),
			ctx(id),
		);
		expect(created.status).toBe(200);
		const old = created.headers.get("etag")!;
		const updated = await PUT(
			request(
				id,
				"PUT",
				{ "if-match": old },
				{ metadata: { id, name: "baru" } },
			),
			ctx(id),
		);
		expect(updated.status).toBe(200);
		expect(
			(await PUT(request(id, "PUT", { "if-match": old }, first), ctx(id)))
				.status,
		).toBe(409);
		expect((await GET(request(id, "GET"), ctx(id))).status).toBe(200);
		await DELETE(request(id, "DELETE"), ctx(id));
		const migration = await PUT(
			request(id, "PUT", { "x-migration": "1" }, first),
			ctx(id),
		);
		expect((await migration.json()).skipped).toBe(true);
		expect((await PUT(request(id, "PUT", { "if-match": "new" }, first), ctx(id))).status).toBe(404);
		expect((await GET(request(id, "GET"), ctx(id))).status).toBe(404);
	});
	test("open tabs of a project hear its rename (and whether only the name changed) and its delete", async () => {
		const id = "told-project";
		const heard: { event: string; data: unknown }[] = [];
		const workspace = path.join(root, "no-workspace");
		const removeTab = addWakeTab(workspace, { projectId: id, wake: () => {}, send: (event, data) => heard.push({ event, data }) });
		const removeOther = addWakeTab(workspace, { projectId: "other", wake: () => {}, send: (event, data) => heard.push({ event: `other ${event}`, data }) });
		try {
			const stored = { metadata: { id, name: "one" }, currentSceneId: "main", scenes: [{ id: "main" }] };
			const etag = (response: Response) => response.headers.get("etag")!;
			const first = etag(await PUT(request(id, "PUT", { "if-match": "new" }, stored), ctx(id)));
			const part = (name: string, body: BodyInit) => [
				new Request(`http://127.0.0.1:3021/api/storage/projects/${id}/${name}`, { method: "PUT", body }),
				{ params: Promise.resolve({ slug: ["projects", id, name] }) },
			] as const;
			expect((await PUT(...part("navigation", JSON.stringify({ currentSceneId: "main" })))).status).toBe(204);
			expect((await PUT(...part("thumbnail", new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0])))).status).toBe(204);
			// The project list renames the stored copy as it reads it: its view and thumbnail link come along.
			const read = await (await GET(request(id, "GET"), ctx(id))).json();
			expect(read.navigation).toBeDefined();
			expect(read.metadata.thumbnail).toContain("/thumbnail");
			const second = etag(await PUT(request(id, "PUT", { "if-match": first }, { ...read, metadata: { ...read.metadata, name: "two", updatedAt: "later" } }), ctx(id)));
			// A save that keeps the name says nothing; one that renames and changes the timeline says so.
			const third = etag(await PUT(request(id, "PUT", { "if-match": second }, { ...stored, metadata: { id, name: "two" }, scenes: [] }), ctx(id)));
			const fourth = etag(await PUT(request(id, "PUT", { "if-match": third }, { ...stored, metadata: { id, name: "three" } }), ctx(id)));
			await DELETE(request(id, "DELETE"), ctx(id));
			expect(heard).toEqual([
				{ event: "project", data: { name: "two", was: "one", revision: second, previous: first, nameOnly: true } },
				{ event: "project", data: { name: "three", was: "two", revision: fourth, previous: third, nameOnly: false } },
				{ event: "project", data: { deleted: true } },
			]);
		} finally {
			removeTab();
			removeOther();
		}
	});

	test("open tabs hear a change of mode, which is no other change than that", async () => {
		const id = "told-mode";
		const heard: unknown[] = [];
		const removeTab = addWakeTab(path.join(root, "no-workspace"), { projectId: id, wake: () => {}, send: (_event, data) => heard.push(data) });
		try {
			const stored = { metadata: { id, name: "one" }, currentSceneId: "main", scenes: [{ id: "main" }] };
			const save = async (revision: string, value: object) => (await PUT(request(id, "PUT", { "if-match": revision }, value), ctx(id))).headers.get("etag")!;
			const first = await save("new", stored);
			const second = await save(first, { ...stored, metadata: { id, name: "one", mode: "creating" } });
			const third = await save(second, { ...stored, scenes: [], metadata: { id, name: "one" } });
			expect(heard).toEqual([
				{ name: "one", was: "one", revision: second, previous: first, nameOnly: true, mode: "creating", modeWas: null },
				{ name: "one", was: "one", revision: third, previous: second, nameOnly: false, mode: null, modeWas: "creating" },
			]);
		} finally {
			removeTab();
		}
	});

	test("a rename that clears the placeholder mark of a new project is still only a rename", async () => {
		const id = "auto-named";
		const heard: unknown[] = [];
		const removeTab = addWakeTab(path.join(root, "no-workspace"), { projectId: id, wake: () => {}, send: (_event, data) => heard.push(data) });
		try {
			const stored = { metadata: { id, name: "New project", autoNamed: true }, currentSceneId: "main", scenes: [{ id: "main" }] };
			const first = (await PUT(request(id, "PUT", { "if-match": "new" }, stored), ctx(id))).headers.get("etag")!;
			const second = (await PUT(request(id, "PUT", { "if-match": first }, { ...stored, metadata: { id, name: "Trip" } }), ctx(id))).headers.get("etag")!;
			expect(heard).toEqual([{ name: "Trip", was: "New project", revision: second, previous: first, nameOnly: true }]);
		} finally {
			removeTab();
		}
	});

	test("rejects foreign origins and traversal IDs", async () => {
		expect(
			(
				await GET(
					request("valid", "GET", { origin: "https://example.com" }),
					ctx("valid"),
				)
			).status,
		).toBe(403);
		expect((await GET(request("valid", "GET"), ctx("../escape"))).status).toBe(
			400,
		);
	});

	test("refuses another local server's page, which the browser counts as the same site", async () => {
		const from = (origin: string) => request("valid", "PUT", { origin, "sec-fetch-site": "same-site" }, { id: "valid" });
		expect((await PUT(from("http://localhost:5173"), ctx("valid"))).status).toBe(403);
		expect((await PUT(from("http://127.0.0.1:8080"), ctx("valid"))).status).toBe(403);
		// The editor's own page, and clients that send no Origin (the CLI), still save.
		expect((await GET(request("valid", "GET", { origin: "http://127.0.0.1:3021" }), ctx("valid"))).status).not.toBe(403);
		expect((await GET(request("valid", "GET"), ctx("valid"))).status).not.toBe(403);
		// As a browser sends it: the Host header names the server, the Origin the page.
		const own = new Request("http://localhost:3021/api/storage/projects/valid", { headers: { host: "localhost:3021", origin: "http://localhost:3021" } });
		expect((await GET(own, ctx("valid"))).status).not.toBe(403);
		const ipv6 = new Request("http://[::1]:3021/api/storage/projects/valid", { headers: { host: "[::1]:3021", origin: "http://[::1]:3021" } });
		expect((await GET(ipv6, ctx("valid"))).status).not.toBe(403);
	});
});

describe("a save as the page closes (#1456)", () => {
	const settings = { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } } as SerializedProject["settings"];
	const project = (id: string, name: string, scenes: TScene[]): SerializedProject => ({
		metadata: { id, name, duration: t(90), createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-02T00:00:00.000Z" },
		scenes: scenesToStored(scenes), currentSceneId: "main", settings, version: 1,
	});
	/** A timeline with many captions: far more than a request that outlives the page may carry. */
	const captioned = () => {
		const scenes = fixture();
		scenes[0].tracks.overlay[0].elements = Array.from({ length: 800 }, (_, i) => text(`caption-${i}`, i / 10, 0.1));
		return scenes;
	};
	const stored = async (id: string) => JSON.parse(await fs.readFile(projectFile(id), "utf8")) as SerializedProject;
	/** The page's requests, answered by the route. */
	function serve() {
		const sent: { method: string; keepalive: boolean; bytes: number }[] = [];
		const spy = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = new URL(String(input), "http://127.0.0.1:3021");
			sent.push({ method: init?.method ?? "GET", keepalive: init?.keepalive === true, bytes: new TextEncoder().encode(typeof init?.body === "string" ? init.body : "").byteLength });
			const slug = url.pathname.slice("/api/storage/".length).split("/").map(decodeURIComponent);
			const { keepalive: _keepalive, ...rest } = init ?? {};
			return GET(new Request(url, rest), { params: Promise.resolve({ slug }) });
		}, { preconnect: fetch.preconnect }));
		return { sent, restore: () => spy.mockRestore() };
	}

	test("a project too big to outlive the page sends only its changes, and is stored as the whole of it would be", async () => {
		const { sent, restore } = serve();
		try {
			const adapter = new DiskAdapter();
			const saveRevision: ProjectSaveRevision = { value: "new" };
			await adapter.set({ key: "leave-big", value: project("leave-big", "Before", captioned()), saveRevision });
			// The last edits: a clip moved, a caption deleted, one added, and the project renamed.
			const scenes = captioned();
			scenes[0].tracks.main.elements[0] = { ...scenes[0].tracks.main.elements[0], startTime: t(1) } as never;
			scenes[0].tracks.overlay[0].elements = [...scenes[0].tracks.overlay[0].elements.filter((element) => element.id !== "caption-5"), text("late", 85, 1)] as never;
			const after = project("leave-big", "After", scenes);
			expect(JSON.stringify(after).length).toBeGreaterThan(64 * 1024);
			await adapter.set({ key: "leave-big", value: after, saveRevision, keepalive: true });
			expect(sent.map((request) => [request.method, request.keepalive])).toEqual([["PUT", false], ["PATCH", true]]);
			expect(sent[1].bytes).toBeLessThan(4 * 1024);
			// The same project saved whole, for comparison.
			const whole = { ...after, metadata: { ...after.metadata, id: "leave-big-whole" } };
			expect((await PUT(request("leave-big-whole", "PUT", { "if-match": "new" }, whole), ctx("leave-big-whole"))).status).toBe(200);
			const [patched, put] = [await stored("leave-big"), await stored("leave-big-whole")];
			expect({ ...patched, metadata: { ...patched.metadata, id: "" } }).toEqual({ ...put, metadata: { ...put.metadata, id: "" } });
			// The revision it answered is the stored one: the next save goes on from it, again as its changes.
			expect(saveRevision.value).toBe((await readStoredProject("leave-big"))!.revision);
			await adapter.set({ key: "leave-big", value: project("leave-big", "Again", scenes), saveRevision, keepalive: true });
			expect(sent.at(-1)).toMatchObject({ method: "PATCH", keepalive: true });
			expect((await stored("leave-big")).metadata.name).toBe("Again");
		} finally {
			restore();
		}
	});

	test("changes from another copy than the stored one are refused whole", async () => {
		const id = "leave-refused";
		const before = project(id, "Before", fixture());
		const put = await PUT(request(id, "PUT", { "if-match": "new" }, before), ctx(id));
		const revision = put.headers.get("etag")!;
		const patch = (ifMatch: string, ops: TimelineOp[]) => PATCH(new Request(`http://127.0.0.1:3021/api/storage/projects/${id}`, {
			method: "PATCH",
			headers: { "content-type": "application/json", "if-match": ifMatch },
			body: encodeSyncJson({ ops, project: { ...before, scenes: undefined, metadata: { ...before.metadata, name: "After" } } }),
		}), ctx(id));
		const move = (from: number, to: number): TimelineOp => ({ op: "element.set", sceneId: "main", trackId: "t-main", elementId: "bg", field: "startTime", from, to });
		// Saved since: the revision moved.
		const stale = await patch("older", [move(0, t(1))]);
		expect([stale.status, stale.headers.get("etag"), stale.headers.get("x-patch-conflict")]).toEqual([409, revision, null]);
		// The same revision, but a change whose old value is not the stored one: nothing of it is written.
		const misfit = await patch(revision, [move(t(1), t(2)), { op: "element.set", sceneId: "main", trackId: "t-main", elementId: "bg", field: "name", from: "bg", to: "Kept?" }]);
		expect([misfit.status, misfit.headers.get("x-patch-conflict")]).toEqual([409, "1"]);
		expect((await readStoredProject(id))!.revision).toBe(revision);
		// A kind of op the server does not know is refused, not passed over.
		const unknown = await patch(revision, [{ op: "element.nudge", sceneId: "main" } as never]);
		expect(unknown.status).toBe(400);
		// Another project's id in the body is refused.
		const other = await PATCH(new Request(`http://127.0.0.1:3021/api/storage/projects/${id}`, {
			method: "PATCH", headers: { "if-match": revision }, body: encodeSyncJson({ ops: [], project: { metadata: { id: "else" } } }),
		}), ctx(id));
		expect(other.status).toBe(400);
		const fits = await patch(revision, [move(0, t(1))]);
		expect(fits.status).toBe(200);
		expect((await stored(id)).metadata.name).toBe("After");
		// Deleted meanwhile: refused as a PUT based on a copy is, with no revision to go on from.
		expect((await DELETE(request(id, "DELETE"), ctx(id))).status).toBe(200);
		const gone = await patch(fits.headers.get("etag")!, [move(t(1), t(2))]);
		expect([gone.status, gone.headers.get("etag")]).toEqual([409, null]);
	});
});

describe("media thumbnails", () => {
	const inline = "data:image/jpeg;base64,/9j/2Q==";
	const bytes = [255, 216, 255, 217];

	async function legacyMedia(id: string) {
		const dir = path.join(root, "projects", id, "media");
		await fs.mkdir(path.join(dir, "_metadata"), { recursive: true });
		const metadata = { id: "m", name: "video", type: "video", fileType: "video/mp4", diskFile: "m.mp4", thumbnailUrl: inline };
		const metadataFile = path.join(dir, "_metadata", "m.json");
		await fs.writeFile(metadataFile, JSON.stringify(metadata));
		await fs.writeFile(path.join(dir, "m.mp4"), "original");
		return { dir, metadata, metadataFile };
	}

	test("media HEAD remains a bodyless existence check", async () => {
		const id = "media-head";
		const { dir } = await legacyMedia(id);
		const media = { params: Promise.resolve({ slug: ["projects", id, "media", "m"] }) };
		const probe = request(`${id}/media/m`, "HEAD", { range: "bytes=99-" });
		const present = await HEAD(probe, media);
		expect(present.status).toBe(204);
		expect(present.body).toBeNull();
		await fs.unlink(path.join(dir, "m.mp4"));
		expect((await HEAD(probe, media)).status).toBe(404);
	});

	async function call(url: string, method = "GET", headers?: Record<string, string>, body?: string, signal?: AbortSignal) {
		const req = new Request(`http://127.0.0.1:3021${url}`, { method, headers, body, signal });
		const slug = new URL(req.url).pathname.slice("/api/storage/".length).split("/");
		const handler = method === "DELETE" ? DELETE : method === "POST" ? POST : method === "PUT" ? PUT : GET;
		return handler(req, { params: Promise.resolve({ slug }) });
	}

	test("bodies over a route's limit answer 413 and change nothing", async () => {
		const id = "too-large";
		const { metadata, metadataFile } = await legacyMedia(id);
		const before = await fs.readFile(metadataFile, "utf8");
		// Media details past 64 MB (a word list cannot be that long).
		const huge = JSON.stringify({ ...metadata, words: "w".repeat(64 * 1024 * 1024) });
		expect((await call(`/api/storage/projects/${id}/media/m`, "POST", {}, huge)).status).toBe(413);
		expect(await fs.readFile(metadataFile, "utf8")).toBe(before);
		// A view position past 1 MB.
		expect((await call(`/api/storage/projects/${id}/navigation`, "PUT", {}, JSON.stringify({ currentSceneId: "x".repeat(1024 * 1024) }))).status).toBe(413);
		// Not JSON: 400, as before.
		expect((await call(`/api/storage/projects/${id}/media/m`, "POST", {}, "{nope")).status).toBe(400);
	});

	test.each(["replace", "clear"])("bin undo preserves a transcript another tab wrote before removal (%s)", async (operation) => {
		const id = `undo-media-${operation}`;
		const { metadata, metadataFile } = await legacyMedia(id);
		const url = `/api/storage/projects/${id}/media/m`;
		const stale = { ...metadata, words: [{ text: "old", start: 0, end: 1 }] };
		const words = operation === "replace" ? [{ text: "new", start: 0, end: 1 }] : undefined;
		await atomicWrite(metadataFile, JSON.stringify({ ...stale, futureField: "preserve" }));
		expect((await call(url, "POST", {}, JSON.stringify({ ...stale, words }))).ok).toBe(true);
		expect((await call(url, "DELETE", { "X-Media-Preserve-For-Undo": "1" })).ok).toBe(true);
		// The file stays readable while the removal can be undone.
		expect(await (await call(url)).text()).toBe("original");

		const restore = { "X-Media-Restore": "1" };
		const upload = { id: "m", fileName: "video.mp4", fileType: "video/mp4" };
		expect((await call(url, "PUT", {
			...restore, "X-Media-Metadata": encodeURIComponent(JSON.stringify(upload)),
		}, "original")).ok).toBe(true);
		const finish = () => call(url, "POST", restore, JSON.stringify(stale));
		expect((await (await finish()).json()).media.words).toEqual(words);
		expect(await (await call(url)).text()).toBe("original");
		expect(JSON.parse(await fs.readFile(metadataFile, "utf8")).futureField).toBe("preserve");

		const duringRestore = [{ text: "latest", start: 0, end: 1 }];
		expect((await call(url, "POST", {}, JSON.stringify({ ...metadata, words: duringRestore }))).ok).toBe(true);
		expect((await (await finish()).json()).media.words).toEqual(duringRestore);
	});

	test("Undo of a removal puts a file read from the server back without reading or uploading it", async () => {
		const id = "undo-kept-file";
		await legacyMedia(id);
		const seen: string[] = [];
		const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (url: RequestInfo | URL, init?: RequestInit) => {
			const req = new Request(`http://localhost${String(url)}`, init);
			const kept = req.headers.get("x-media-restore-kept") === "1";
			seen.push(`${req.method}${kept ? " kept" : ""}${req.method === "PUT" && req.body ? " upload" : ""}`);
			const methods = { GET, PUT, DELETE, POST };
			return methods[req.method as keyof typeof methods](req, {
				params: Promise.resolve({ slug: new URL(req.url).pathname.split("/").slice(3) }),
			});
		}, { preconnect: fetch.preconnect }));
		const storage = new StorageService();
		try {
			const [loaded] = await storage.loadAllMediaAssets({ projectId: id });
			await storage.deleteMediaAsset({ projectId: id, id: "m", preserveForUndo: true });
			seen.length = 0;
			let restored: { name?: string } | undefined;
			await storage.saveMediaAsset({ projectId: id, mediaAsset: loaded, restore: true, onRestored: (saved) => { restored = saved; } });
			expect(seen).toEqual(["PUT kept", "POST"]);
			expect(restored?.name).toBe("video");
			expect((await storage.loadAllMediaAssets({ projectId: id })).map(({ id }) => id)).toEqual(["m"]);
		} finally {
			fetchSpy.mockRestore();
		}
	});

	test("an image opens without its bytes, which are read when needed; Undo puts it back without an upload; an empty one opens", async () => {
		const id = "image-on-demand";
		const dir = path.join(root, "projects", id, "media");
		await fs.mkdir(path.join(dir, "_metadata"), { recursive: true });
		for (const [mediaId, bytes] of [["pic", "png-bytes"], ["blank", ""]] as const) {
			await fs.writeFile(path.join(dir, "_metadata", `${mediaId}.json`), JSON.stringify({
				id: mediaId, name: mediaId, type: "image", fileType: "image/png", diskFile: `${mediaId}.png`,
			}));
			await fs.writeFile(path.join(dir, `${mediaId}.png`), bytes);
		}
		const seen: string[] = [];
		const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (url: RequestInfo | URL, init?: RequestInit) => {
			const req = new Request(`http://localhost${String(url)}`, init);
			const kept = req.headers.get("x-media-restore-kept") === "1";
			const range = req.headers.get("range");
			seen.push(`${req.method} ${new URL(req.url).pathname.split("/").pop()}${kept ? " kept" : ""}${range ? ` ${range}` : ""}${req.method === "PUT" && req.body ? " upload" : ""}`);
			const methods = { GET, PUT, DELETE, POST };
			return methods[req.method as keyof typeof methods](req, {
				params: Promise.resolve({ slug: new URL(req.url).pathname.split("/").slice(3) }),
			});
		}, { preconnect: fetch.preconnect }));
		const storage = new StorageService();
		try {
			const assets = await storage.loadAllMediaAssets({ projectId: id, concurrency: 1 });
			const pic = assets.find((asset) => asset.id === "pic")!;
			const blank = assets.find((asset) => asset.id === "blank")!;
			// One byte asked for each: an empty file has none, and the server's 416 with its size 0 opens it empty.
			expect(seen.filter((line) => line.startsWith("GET ") && !line.startsWith("GET media")).sort()).toEqual(["GET blank bytes=0-0", "GET pic bytes=0-0"]);
			expect(pic.file).toBeInstanceOf(RemoteMediaFile);
			expect(pic.file.size).toBe(9);
			expect(blank.file).toBeInstanceOf(File);
			expect(blank.file.size).toBe(0);
			// Its bytes are read whole when something needs them (its thumbnail, a 3D model).
			expect(await (await wholeMediaFile(pic.file)).text()).toBe("png-bytes");
			await storage.deleteMediaAsset({ projectId: id, id: "pic", preserveForUndo: true });
			seen.length = 0;
			await storage.saveMediaAsset({ projectId: id, mediaAsset: pic, restore: true });
			expect(seen).toEqual(["PUT pic kept", "POST pic"]);
			expect((await storage.loadAllMediaAssets({ projectId: id })).map(({ id }) => id).sort()).toEqual(["blank", "pic"]);
		} finally {
			fetchSpy.mockRestore();
		}
	});

	test("Undo with nothing kept uploads a file the tab holds, and says a file read from the server is gone", async () => {
		const id = "undo-nothing-kept";
		await legacyMedia(id);
		const seen: string[] = [];
		const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (url: RequestInfo | URL, init?: RequestInit) => {
			const req = new Request(`http://localhost${String(url)}`, init);
			const kept = req.headers.get("x-media-restore-kept") === "1";
			seen.push(`${req.method}${kept ? " kept" : ""}${req.method === "PUT" && req.body ? " upload" : ""}`);
			const methods = { GET, PUT, DELETE, POST };
			return methods[req.method as keyof typeof methods](req, {
				params: Promise.resolve({ slug: new URL(req.url).pathname.split("/").slice(3) }),
			});
		}, { preconnect: fetch.preconnect }));
		const storage = new StorageService();
		try {
			const [loaded] = await storage.loadAllMediaAssets({ projectId: id });
			// Removed for good: nothing is kept.
			await storage.deleteMediaAsset({ projectId: id, id: "m" });
			seen.length = 0;
			await expect(storage.saveMediaAsset({ projectId: id, mediaAsset: loaded, restore: true })).rejects.toBeInstanceOf(RemovedMediaGone);
			expect(seen).toEqual(["PUT kept"]);
			seen.length = 0;
			const local = { ...loaded, file: new File(["original"], "video.mp4", { type: "video/mp4" }) };
			await storage.saveMediaAsset({ projectId: id, mediaAsset: local, restore: true });
			expect(seen).toEqual(["PUT kept", "PUT upload", "POST"]);
		} finally {
			fetchSpy.mockRestore();
		}
	});

	test("a delayed delete response does not evict the restored media from the client manifest", async () => {
		const id = "undo-delayed-reply";
		await legacyMedia(id);
		const deleted = Promise.withResolvers<void>();
		const reply = Promise.withResolvers<void>();
		const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (url: RequestInfo | URL, init?: RequestInit) => {
			const req = new Request(`http://localhost${String(url)}`, init);
			const methods = { GET, PUT, DELETE, POST };
			const response = await methods[req.method as keyof typeof methods](req, {
				params: Promise.resolve({ slug: new URL(req.url).pathname.split("/").slice(3) }),
			});
			if (req.method === "DELETE") {
				deleted.resolve();
				await reply.promise;
			}
			return response;
		}, { preconnect: fetch.preconnect }));
		const storage = new StorageService();
		let removal: Promise<void> | undefined;
		try {
			expect(await storage.loadAllMediaAssets({ projectId: id })).toHaveLength(1);
			removal = storage.deleteMediaAsset({ projectId: id, id: "m", preserveForUndo: true });
			await deleted.promise;
			let words: unknown;
			await storage.saveMediaAsset({
				projectId: id,
				mediaAsset: {
					id: "m", name: "video", type: "video",
					file: new File(["original"], "video.mp4", { type: "video/mp4" }),
					words: [{ text: "stale", start: 0, end: 1 }],
				},
				restore: true,
				onRestored: (saved) => { words = saved.words; },
			});
			expect(words).toBeUndefined();
			reply.resolve();
			await removal;
			await expect(storage.setMediaWords({ projectId: id, id: "m", words: [{ text: "updated", start: 0, end: 1 }] })).resolves.toBeUndefined();
		} finally {
			reply.resolve();
			await removal?.catch(() => {});
			fetchSpy.mockRestore();
		}
	});

	test("a converted GIF keeps its source file, cadence and variable delays through saving, transcript writes and reopening", async () => {
		const id = "gif-imported-from";
		const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (url: RequestInfo | URL, init?: RequestInit) => {
			const req = new Request(`http://localhost${String(url)}`, init);
			const methods = { GET, PUT, DELETE, POST };
			return methods[req.method as keyof typeof methods](req, {
				params: Promise.resolve({ slug: new URL(req.url).pathname.split("/").slice(3) }),
			});
		}, { preconnect: fetch.preconnect }));
		const importedFrom = { name: "loop.gif", size: 3, lastModified: 1_700_000_000_000 };
		try {
			await fs.mkdir(path.join(root, "projects", id), { recursive: true });
			await new StorageService().saveMediaAsset({
				projectId: id,
				mediaAsset: {
					id: "m", name: "loop.mp4", type: "video", file: new File(["converted"], "loop.mp4", { type: "video/mp4" }),
					// The GIF's own cadence, not the converted video's constant rate.
					fps: 12.5, hasVariableGifDelay: true, importedFrom,
				},
			});
			const writer = new StorageService();
			await writer.loadAllMediaAssets({ projectId: id });
			await writer.setMediaWords({ projectId: id, id: "m", words: [{ text: "hi", start: 0, end: 1 }] });
			const [reopened] = await new StorageService().loadAllMediaAssets({ projectId: id });
			expect(reopened.importedFrom).toEqual(importedFrom);
			expect(reopened.fps).toBe(12.5);
			expect(reopened.hasVariableGifDelay).toBe(true);
			expect(reopened.words).toEqual([{ text: "hi", start: 0, end: 1 }]);
			// A malformed value on disk is ignored.
			const metadataFile = path.join(root, "projects", id, "media", "_metadata", "m.json");
			await atomicWrite(metadataFile, JSON.stringify({ ...JSON.parse(await fs.readFile(metadataFile, "utf8")), importedFrom: { name: "loop.gif" } }));
			expect((await new StorageService().loadAllMediaAssets({ projectId: id }))[0]).not.toHaveProperty("importedFrom");
		} finally {
			fetchSpy.mockRestore();
		}
	});

	/** Storage requests go to the route handlers; `hold` can keep a response back after it was made. */
	function routeFetch(hold?: (req: Request) => Promise<void> | undefined) {
		return spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (url: RequestInfo | URL, init?: RequestInit) => {
			const req = new Request(`http://localhost${String(url)}`, init);
			const methods = { GET, PUT, DELETE, POST };
			const response = await methods[req.method as keyof typeof methods](req, {
				params: Promise.resolve({ slug: new URL(req.url).pathname.split("/").slice(3) }),
			});
			await hold?.(req);
			return response;
		}, { preconnect: fetch.preconnect }));
	}
	const stagedImage = (writer: StorageService, projectId: string) => writer.saveMediaAsset({
		projectId, staged: true, mediaAsset: { id: "m", name: "a.png", type: "image", file: new File(["image"], "a.png", { type: "image/png" }) },
	});
	const words = [{ text: "hi", start: 0, end: 1 }];

	test("a promotion and a words write sent together both land", async () => {
		const id = "promote-and-words";
		// The words are on disk, but their answer is slow: the promotion is asked for meanwhile.
		let slowWords = true;
		const fetchSpy = routeFetch((req) => {
			if (!slowWords || req.method !== "POST" || !req.url.endsWith(`/projects/${id}/media/m`)) return;
			slowWords = false;
			return new Promise((resolve) => setTimeout(resolve, 30));
		});
		try {
			await fs.mkdir(path.join(root, "projects", id), { recursive: true });
			const writer = new StorageService();
			await stagedImage(writer, id);
			// Each write sends the whole metadata: one made from what the other had not written yet would undo it.
			await Promise.all([writer.setMediaWords({ projectId: id, id: "m", words }), writer.promoteMediaAssets({ projectId: id, ids: ["m"] })]);
			// Not staged any more: a load without the timeline's ids includes it, with its words.
			const reopened = await new StorageService().loadAllMediaAssets({ projectId: id });
			expect(reopened.map(({ id, words }) => ({ id, words }))).toEqual([{ id: "m", words }]);
		} finally {
			fetchSpy.mockRestore();
		}
	});

	test("a media list made before a words write and delivered after it does not undo the words", async () => {
		const id = "stale-media-list";
		let holding = false;
		const listed = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const fetchSpy = routeFetch((req) => {
			if (!holding || req.method !== "GET" || !req.url.endsWith(`/projects/${id}/media`)) return;
			holding = false;
			listed.resolve();
			return release.promise;
		});
		try {
			await fs.mkdir(path.join(root, "projects", id), { recursive: true });
			const writer = new StorageService();
			await stagedImage(writer, id);
			holding = true;
			// The project opens: its media list is read before "m" has words, then held back.
			const opening = writer.loadAllMediaAssets({ projectId: id, usedIds: new Set(["m"]) });
			await listed.promise;
			await writer.setMediaWords({ projectId: id, id: "m", words });
			release.resolve();
			await opening;
			// The draft's promotion comes after: it starts from the words, not from the late list.
			await writer.promoteMediaAssets({ projectId: id, ids: ["m"] });
			const reopened = await new StorageService().loadAllMediaAssets({ projectId: id });
			expect(reopened.map(({ id, words }) => ({ id, words }))).toEqual([{ id: "m", words }]);
		} finally {
			fetchSpy.mockRestore();
		}
	});

	test("media deletion keeps bytes used by a saved compound scene", async () => {
		const id = "referenced-media";
		await legacyMedia(id);
		const base = `/api/storage/projects/${id}`;
		const project = { metadata: { id, name: id }, scenes: [{ kind: "compound", tracks: {
			main: { elements: [] }, overlay: [{ elements: [{ mediaId: "m" }] }], audio: [],
		} }] };
		const initial = await call(base, "PUT", { "If-Match": "new" }, JSON.stringify(project));
		expect(initial.status).toBe(200);
		expect((await call(`${base}/media/m`, "DELETE")).status).toBe(409);
		expect(await (await call(`${base}/media/m`)).text()).toBe("original");

		project.scenes[0].tracks.overlay = [];
		expect((await call(base, "PUT", { "If-Match": initial.headers.get("etag")! }, JSON.stringify(project))).status).toBe(200);
		expect((await call(`${base}/media/m`, "DELETE")).status).toBe(200);
		expect((await call(`${base}/media/m`)).status).toBe(404);
	});

	test("writes one matching missing thumbnail and leaves media and project bytes alone", async () => {
		const id = "missing-thumbnail";
		const { dir, metadata, metadataFile } = await legacyMedia(id);
		const { thumbnailUrl: _thumbnail, ...withoutThumbnail } = metadata;
		const metadataBytes = JSON.stringify({ ...withoutThumbnail, futureField: 42 });
		await fs.writeFile(metadataFile, metadataBytes);
		const projectFile = path.join(dir, "..", "project.json");
		const project = JSON.stringify({ metadata: { id, name: id } });
		await fs.writeFile(projectFile, project);
		const source = `/api/storage/projects/${id}/media/m`;
		const response = await call(source);
		const revision = response.headers.get("X-Media-Revision")!;
		expect(await response.text()).toBe("original");
		expect((await call(`${source}/thumbnail`, "POST", { "X-Media-Revision": "stale" }, inline)).status).toBe(409);
		const save = (data: string) => call(`${source}/thumbnail`, "POST", { "X-Media-Revision": revision }, data);
		const alternate = "data:image/jpeg,%FF%D8%FF%D9%80";
		const results = await Promise.all([save(inline), save(alternate)]);
		const [winner, other] = await Promise.all(results.map((result) => result.json()));
		expect(winner).toEqual(other);
		const sidecar = repairedThumbnailFile(id, "m");
		const stored = await fs.readFile(sidecar, "utf8");
		const saved = JSON.parse(stored);
		expect(saved.revision).toBe(revision);
		expect([inline, alternate]).toContain(saved.thumbnail);
		const expectedBytes = saved.thumbnail === inline ? bytes : [...bytes, 128];
		expect(await (await call(winner.url)).arrayBuffer()).toEqual(Uint8Array.from(expectedBytes).buffer);
		const [{ thumbnailUrl }] = await (await call(`/api/storage/projects/${id}/media`)).json();
		expect(thumbnailUrl).toBe(winner.url);
		const before = await fs.stat(sidecar);
		await save(inline);
		const after = await fs.stat(sidecar);
		expect(after).toMatchObject({ ino: before.ino, mtimeMs: before.mtimeMs });
		expect(await fs.readFile(metadataFile, "utf8")).toBe(metadataBytes);
		expect(await fs.readFile(projectFile, "utf8")).toBe(project);
		expect(await fs.readFile(path.join(dir, "m.mp4"), "utf8")).toBe("original");
		await fs.writeFile(path.join(dir, "m.mp4"), "external replacement");
		expect((await call(winner.url)).status).toBe(404);
		expect((await (await call(`/api/storage/projects/${id}/media`)).json())[0].thumbnailUrl).toBeUndefined();
		await fs.rm(path.join(dir, "m.mp4"));
		expect((await call(source, "PUT", { "X-Media-Metadata": encodeURIComponent(JSON.stringify({
			id: "m", fileName: "m.mp4", fileType: "video/mp4",
		})) }, "uploaded replacement")).ok).toBe(true);
		expect(await fs.stat(sidecar).catch(() => null)).toBeNull();
		const nextMedia = await call(source);
		const nextRevision = nextMedia.headers.get("X-Media-Revision")!;
		await nextMedia.text();
		expect((await call(`${source}/thumbnail`, "POST", { "X-Media-Revision": nextRevision }, inline)).ok).toBe(true);
		expect((await call(source, "DELETE")).ok).toBe(true);
		expect(await fs.stat(sidecar).catch(() => null)).toBeNull();
	});

	test("the cube that older versions stored for a 3D model counts as no picture, and one of the model takes its place", async () => {
		const id = "model-cube";
		const { dir, metadata, metadataFile } = await legacyMedia(id);
		const cube = `data:image/svg+xml,${encodeURIComponent("<svg/>")}`;
		const stored = JSON.stringify({ ...metadata, type: "image", name: "Chair", fileName: "chair.GLB", fileType: "model/gltf-binary", diskFile: "m.glb", thumbnailUrl: cube });
		await fs.writeFile(metadataFile, stored);
		await fs.writeFile(path.join(dir, "m.glb"), "original");
		const pictureOf = async () => (await (await call(`/api/storage/projects/${id}/media`)).json())[0].thumbnailUrl;
		expect(await pictureOf()).toBeUndefined();
		const source = `/api/storage/projects/${id}/media/m`;
		const response = await call(source);
		await response.text();
		const saved = await call(`${source}/thumbnail`, "POST", { "X-Media-Revision": response.headers.get("X-Media-Revision")! }, inline);
		expect(await pictureOf()).toBe((await saved.json()).url);
		expect(await fs.readFile(metadataFile, "utf8")).toBe(stored);
		// Undo of its removal brings no cube back either.
		const restored = await call(source, "POST", { "X-Media-Restore": "1" }, JSON.stringify({ id: "m" }));
		expect((await restored.json()).media.thumbnailUrl).toBeUndefined();
		// Nor does a copy of the project, which asks for the picture in the file's own words.
		expect((await call(`${source}/thumbnail`, "GET", { Accept: "text/plain" })).status).toBe(404);
		// The picture of an SVG is one.
		await fs.writeFile(metadataFile, JSON.stringify({ ...JSON.parse(stored), fileName: "logo.svg" }));
		expect(await pictureOf()).toStartWith(`${source}/thumbnail/`);
	});

	test("an aborted repair waiting for the project lock never writes", async () => {
		const id = "aborted-thumbnail";
		const { metadata, metadataFile } = await legacyMedia(id);
		const { thumbnailUrl: _thumbnail, ...rest } = metadata;
		await fs.writeFile(metadataFile, JSON.stringify(rest));
		const source = `/api/storage/projects/${id}/media/m`;
		const file = await call(source);
		const revision = file.headers.get("X-Media-Revision")!;
		await file.text();
		const entered = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const lock = withProjectLock(id, async () => { entered.resolve(); await release.promise; });
		await entered.promise;
		const controller = new AbortController();
		const pending = call(`${source}/thumbnail`, "POST", { "X-Media-Revision": revision }, inline, controller.signal);
		await new Promise((resolve) => setImmediate(resolve));
		controller.abort();
		release.resolve();
		await lock;
		expect((await pending).status).toBe(499);
		expect(await fs.stat(repairedThumbnailFile(id, "m")).catch(() => null)).toBeNull();
	});

	test.each(["junction", "hard link"])("ignores repaired thumbnails behind a %s", async (kind) => {
		const id = kind === "junction" ? "thumbnail-junction" : "thumbnail-hard-link";
		const { metadata, metadataFile } = await legacyMedia(id);
		const { thumbnailUrl: _thumbnail, ...rest } = metadata;
		await fs.writeFile(metadataFile, JSON.stringify(rest));
		const source = `/api/storage/projects/${id}/media/m`;
		const media = await call(source);
		const revision = media.headers.get("X-Media-Revision")!;
		await media.text();
		const sidecar = repairedThumbnailFile(id, "m");
		const outside = await fs.mkdtemp(path.join(root, "outside-thumbnails-"));
		const target = path.join(outside, "m.json");
		const data = JSON.stringify({ revision, thumbnail: inline });
		await fs.writeFile(target, data);
		if (kind === "junction") await fs.symlink(outside, path.dirname(sidecar), "junction");
		else {
			await fs.mkdir(path.dirname(sidecar));
			await fs.link(target, sidecar);
		}
		try {
			expect((await (await call(`/api/storage/projects/${id}/media`)).json())[0].thumbnailUrl).toBeUndefined();
			const reference = mediaThumbnailReference(id, "m", inline)!;
			expect((await call(reference)).status).toBe(404);
			expect((await call(`${source}/thumbnail`, "POST", { "X-Media-Revision": revision }, inline)).status).toBe(409);
			expect((await call(source, "DELETE")).ok).toBe(true);
			expect(await fs.readFile(target, "utf8")).toBe(data);
			expect(await fs.readFile(sidecar, "utf8")).toBe(data);
		} finally {
			if (kind === "junction") await fs.unlink(path.dirname(sidecar));
		}
	});

	test("sidecar cleanup errors do not prevent media replacement or removal", async () => {
		const id = "thumbnail-cleanup-error";
		const { dir } = await legacyMedia(id);
		const sidecar = repairedThumbnailFile(id, "m");
		await fs.mkdir(path.dirname(sidecar));
		await fs.writeFile(sidecar, "{}");
		await fs.rm(path.join(dir, "m.mp4"));
		const originalRemove = fs.rm.bind(fs);
		const remove = spyOn(fs, "rm").mockImplementation(async (file, options) => {
			if (file === sidecar) throw new Error("sidecar locked");
			return originalRemove(file, options);
		});
		const log = spyOn(console, "warn").mockImplementation(() => {});
		const source = `/api/storage/projects/${id}/media/m`;
		try {
			expect((await call(source, "PUT", { "X-Media-Metadata": encodeURIComponent(JSON.stringify({
				id: "m", fileName: "m.mp4", fileType: "video/mp4",
			})) }, "replacement")).ok).toBe(true);
			expect(await (await call(source)).text()).toBe("replacement");
			expect((await call(source, "DELETE")).ok).toBe(true);
			expect((await call(source)).status).toBe(404);
			expect(await fs.readFile(sidecar, "utf8")).toBe("{}");
			expect(log).toHaveBeenCalledTimes(2);
		} finally {
			remove.mockRestore();
			log.mockRestore();
		}
	});

	test("projects legacy thumbnails into compact references without changing any files", async () => {
		const id = "legacy";
		const { dir, metadata, metadataFile } = await legacyMedia(id);
		const list = await (await call(`/api/storage/projects/${id}/media`)).json();
		const url = list[0].thumbnailUrl;
		expect(url).toStartWith(`/api/storage/projects/${id}/media/m/thumbnail/`);
		expect(JSON.parse(await fs.readFile(metadataFile, "utf8"))).toEqual(metadata);
		expect(await fs.readdir(dir)).not.toContain("_thumbnails");

		const response = await call(url);
		expect(response.headers.get("Content-Type")).toBe("image/jpeg");
		expect([...new Uint8Array(await response.arrayBuffer())]).toEqual(bytes);
		expect(await fs.readFile(metadataFile, "utf8")).toBe(JSON.stringify(metadata));
		expect(await fs.readdir(dir)).not.toContain("_thumbnails");
		expect(await fs.readFile(path.join(dir, "m.mp4"), "utf8")).toBe("original");
		expect((await call(url, "GET", { "If-None-Match": response.headers.get("ETag")! })).status).toBe(304);
	});

	test("a replacement file changes the waveform revision even when its metadata and size match", async () => {
		const id = "file-revision";
		const { dir } = await legacyMedia(id);
		const url = `/api/storage/projects/${id}/media/m`;
		const before = await call(url);
		expect(await before.text()).toBe("original");
		const file = path.join(dir, "m.mp4");
		await fs.writeFile(file, "replaced");
		await fs.utimes(file, new Date(0), new Date(0));
		const after = await call(url);
		expect(await after.text()).toBe("replaced");
		expect(after.headers.get("X-Media-Revision")).toBeTruthy();
		expect(after.headers.get("X-Media-Revision")).not.toBe(before.headers.get("X-Media-Revision"));
	});

	test("read-only thumbnail retrieval neither waits for a lock nor overwrites an external metadata edit", async () => {
		const id = "busy";
		const { metadata, metadataFile } = await legacyMedia(id);
		const [{ thumbnailUrl }] = await (await call(`/api/storage/projects/${id}/media`)).json();
		const write = Promise.withResolvers<void>();
		const held = withProjectLock(id, () => write.promise);
		try {
			const response = await call(thumbnailUrl);
			expect([...new Uint8Array(await response.arrayBuffer())]).toEqual(bytes);
			expect(JSON.parse(await fs.readFile(metadataFile, "utf8"))).toEqual(metadata);
		} finally {
			write.resolve();
			await held;
		}
		const updated = { ...metadata, thumbnailUrl: "data:image/jpeg,%FF%D8%FF%D9%80", words: [{ text: "new" }] };
		await atomicWrite(metadataFile, JSON.stringify(updated));
		expect((await call(thumbnailUrl)).status).toBe(404);
		const [current] = await (await call(`/api/storage/projects/${id}/media`)).json();
		const response = await call(current.thumbnailUrl);
		expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([...bytes, 128]);
		const currentUrl = `/api/storage/projects/${id}/media/m/thumbnail`;
		expect((await call(currentUrl)).status).toBe(404);
		expect(await (await call(currentUrl, "GET", { Accept: "text/plain" })).text()).toBe(updated.thumbnailUrl);
		expect(JSON.parse(await fs.readFile(metadataFile, "utf8"))).toEqual(updated);
	});

	test("metadata writes preserve the current inline thumbnail and unknown fields when given a stale reference", async () => {
		const { metadata, metadataFile } = await legacyMedia("merge");
		const base = "/api/storage/projects/merge/media";
		const [entry] = await (await call(base)).json();
		const changed = "data:image/jpeg,%FF%D8";
		await atomicWrite(metadataFile, JSON.stringify({ ...metadata, thumbnailUrl: changed, futureField: "keep", words: ["before"], staged: true }));
		expect((await call(`${base}/m`, "POST", {}, JSON.stringify({ ...entry, futureField: "stale", invented: true }))).status).toBe(200);
		const next = JSON.parse(await fs.readFile(metadataFile, "utf8"));
		expect(next).toEqual({ ...metadata, thumbnailUrl: changed, futureField: "keep" });
		expect((await call(`${base}/m`, "POST", {}, JSON.stringify({ ...entry, thumbnailUrl: inline }))).status).toBe(200);
		expect(JSON.parse(await fs.readFile(metadataFile, "utf8"))).toEqual({ ...next, thumbnailUrl: inline });
	});

	test("metadata POST reads disk after the body and preserves a newer malformed thumbnail until explicit clear", async () => {
		const id = "pending-body";
		const base = `/api/storage/projects/${id}/media/m`;
		const { metadata, metadataFile } = await legacyMedia(id);
		const { thumbnailUrl: _thumbnail, ...fields } = metadata;
		const reading = Promise.withResolvers<void>();
		const parsed = Promise.withResolvers<void>();
		// A body that arrives only once the file on disk has changed.
		const body = new ReadableStream<Uint8Array>({
			async pull(controller) {
				reading.resolve();
				await parsed.promise;
				controller.enqueue(new TextEncoder().encode(JSON.stringify({ ...fields, name: "renamed", futureField: "stale" })));
				controller.close();
			},
		}, { highWaterMark: 0 });
		const req = new Request(`http://127.0.0.1:3021${base}`, { method: "POST", body, duplex: "half" } as RequestInit);
		const posting = POST(req, { params: Promise.resolve({ slug: ["projects", id, "media", "m"] }) });
		await reading.promise;
		const malformed = { unexpected: "thumbnail value" };
		try {
			await atomicWrite(metadataFile, JSON.stringify({ ...metadata, thumbnailUrl: malformed, futureField: "current" }));
		} finally {
			parsed.resolve();
		}
		expect((await posting).status).toBe(200);
		const current = { ...fields, thumbnailUrl: malformed, futureField: "current", name: "renamed" };
		expect(JSON.parse(await fs.readFile(metadataFile, "utf8"))).toEqual(current);
		expect((await call(base, "POST", {}, JSON.stringify({ ...fields, thumbnailUrl: "data:image/jpeg;base64,!!" }))).status).toBe(200);
		expect(JSON.parse(await fs.readFile(metadataFile, "utf8")).thumbnailUrl).toEqual(malformed);
		expect((await call(base, "POST", {}, JSON.stringify({ ...fields, thumbnailUrl: null }))).status).toBe(200);
		expect(JSON.parse(await fs.readFile(metadataFile, "utf8"))).toEqual({ ...fields, futureField: "current" });
	});

	test.each([false, true])("a filesystem copy survives removal of the original (hard links: %s)", async (linked) => {
		const from = linked ? "linked-original" : "copied-original";
		const to = linked ? "linked" : "copied";
		const { dir } = await legacyMedia(from);
		const copy = path.join(root, "projects", to, "media");
		await fs.mkdir(path.join(copy, "_metadata"), { recursive: true });
		const transfer = linked ? fs.link : fs.copyFile;
		for (const file of ["m.mp4", "_metadata/m.json"]) await transfer(path.join(dir, file), path.join(copy, file));
		await call(`/api/storage/projects/${from}/media/m`, "DELETE");
		const [{ thumbnailUrl }] = await (await call(`/api/storage/projects/${to}/media`)).json();
		expect(thumbnailUrl).toStartWith(`/api/storage/projects/${to}/media/`);
		expect([...new Uint8Array(await (await call(thumbnailUrl)).arrayBuffer())]).toEqual(bytes);
	});

	test.each([false, true])("broken thumbnails return 404 and never prevent deletion (staged: %s)", async (staged) => {
		const { dir, metadata, metadataFile } = await legacyMedia("broken");
		const base = "/api/storage/projects/broken/media";
		for (const thumbnailUrl of ["data:image/jpeg;base64,!!", "data:image/jpeg,%xy"]) {
			await atomicWrite(metadataFile, JSON.stringify({ ...metadata, thumbnailUrl, staged }));
			const [entry] = await (await call(base)).json();
			expect((await call(entry.thumbnailUrl)).status).toBe(404);
		}
		expect((await call(`${base}/m`, "DELETE")).status).toBe(200);
		expect((await fs.readdir(dir)).sort()).toEqual(["_metadata"]);
	});

	test("undo and duplication can read the exact original data URL without modifying it", async () => {
		const { metadataFile } = await legacyMedia("undo");
		const base = "/api/storage/projects/undo/media";
		const [{ thumbnailUrl }] = await (await call(base)).json();
		const response = await call(thumbnailUrl, "GET", { Accept: "text/plain" });
		expect(response.headers.get("Vary")).toBe("Accept");
		expect(await response.text()).toBe(inline);
		expect(JSON.parse(await fs.readFile(metadataFile, "utf8")).thumbnailUrl).toBe(inline);
	});

	test("cache bounds bytes and entry count and evicts the least recently used", () => {
		const cache = new MediaThumbnailCache(5, 2);
		const thumb = (length: number) => ({ type: "image/jpeg", bytes: new Uint8Array(length) });
		cache.set("first", thumb(2));
		cache.set("second", thumb(2));
		expect(cache.get("first")).toBeDefined();
		cache.set("third", thumb(1));
		expect(cache.get("second")).toBeUndefined();
		cache.set("fourth", thumb(5));
		expect(cache.get("first")).toBeUndefined();
		expect(cache.get("third")).toBeUndefined();
		cache.set("oversize", thumb(6));
		expect(cache.get("oversize")).toBeUndefined();
		expect(cache.get("fourth")).toBeDefined();
	});
});

describe("media files on disk", () => {
	test("the project's media files are listed by id from folder listings alone; other files are not ids", async () => {
		const id = "files-on-disk";
		const media = path.join(root, "projects", id, "media");
		const list = async () => {
			const response = await GET(new Request(`http://127.0.0.1:3021/api/storage/projects/${id}/media-files`), { params: Promise.resolve({ slug: ["projects", id, "media-files"] }) });
			expect(response.headers.get("cache-control")).toBe("no-store");
			return ((await response.json()) as { ids: string[] }).ids.sort();
		};
		// No media folder yet: nothing is there.
		expect(await list()).toEqual([]);
		await fs.mkdir(path.join(media, "_metadata"), { recursive: true });
		await fs.writeFile(path.join(media, "clip-1.webm"), "x");
		await fs.writeFile(path.join(media, "photo_2.png"), "x");
		await fs.writeFile(path.join(media, "_metadata", "clip-1.json"), "{}");
		await fs.writeFile(path.join(media, "notes"), "x");
		await fs.writeFile(path.join(media, "bad name.mp4"), "x");
		expect(await list()).toEqual(["clip-1", "photo_2"]);
		await fs.rm(path.join(media, "clip-1.webm"));
		expect(await list()).toEqual(["photo_2"]);
		// A file kept only for the Undo of its removal is not listed; stored again, it is.
		await fs.mkdir(path.join(media, "_removed"), { recursive: true });
		await fs.writeFile(path.join(media, "_removed", "photo_2.json"), JSON.stringify({ diskFile: "photo_2.png" }));
		expect(await list()).toEqual([]);
		await fs.writeFile(path.join(media, "_metadata", "photo_2.json"), "{}");
		expect(await list()).toEqual(["photo_2"]);
	});
});

describe("media waveforms", () => {
	async function call(url: string, method = "GET", headers?: Record<string, string>, body?: BodyInit) {
		const req = new Request(`http://127.0.0.1:3021${url}`, { method, headers, body });
		const slug = new URL(req.url).pathname.slice("/api/storage/".length).split("/");
		const handler = method === "DELETE" ? DELETE : method === "PUT" ? PUT : GET;
		return handler(req, { params: Promise.resolve({ slug }) });
	}

	async function savedVideo(id: string) {
		const dir = path.join(root, "projects", id, "media");
		await fs.mkdir(path.join(dir, "_metadata"), { recursive: true });
		await fs.writeFile(path.join(dir, "..", "project.json"), JSON.stringify({ metadata: { id, name: id } }));
		const metadata = { id: "m", name: "video", type: "video", fileType: "video/mp4", diskFile: "m.mp4" };
		await fs.writeFile(path.join(dir, "_metadata", "m.json"), JSON.stringify(metadata));
		await fs.writeFile(path.join(dir, "m.mp4"), "original");
		const source = `/api/storage/projects/${id}/media/m`;
		return { dir, source, url: `${source}/waveform/0`, file: path.join(dir, "_waveforms", "m.0.bin"), revision: await revisionOf(source) };
	}

	async function revisionOf(source: string) {
		const response = await call(source);
		await response.text();
		return response.headers.get("X-Media-Revision")!;
	}

	const peaks = new Float32Array([0.25, 0.5, 1]);
	// 300 frames in buckets of 128 frames: three peaks.
	const shape = { "X-Waveform-Sample-Rate": "48000", "X-Waveform-Total-Samples": "300", "X-Waveform-Bucket-Size": "128" };
	const store = (url: string, revision: string, body: Float32Array<ArrayBuffer> = peaks) =>
		call(url, "PUT", { ...shape, "X-Media-Revision": revision }, body);
	async function read(url: string, revision: string) {
		const response = await call(url, "GET", { "X-Media-Revision": revision });
		if (!response.ok) return response.status;
		return { headers: Object.fromEntries(response.headers), peaks: [...new Float32Array(await response.arrayBuffer())] };
	}

	test("a summary saved for the file as it is is read back, the first one is kept, and none is for another revision", async () => {
		const { dir, source, url, file, revision } = await savedVideo("waveform-saved");
		expect(await read(url, revision)).toBe(404);
		expect((await store(url, "stale")).status).toBe(409);
		expect((await store(url, revision, new Float32Array([0.25, 0.5]))).status).toBe(400);
		expect((await store(url, revision, new Float32Array([0.25, Number.NaN, 1]))).status).toBe(400);
		expect((await store(`${source}/waveform/x`, revision)).status).toBe(400);
		expect(await fs.stat(file).catch(() => null)).toBeNull();

		expect((await store(url, revision)).status).toBe(204);
		expect(await read(url, revision)).toEqual({
			headers: expect.objectContaining({
				"x-waveform-sample-rate": "48000", "x-waveform-total-samples": "300", "x-waveform-bucket-size": "128",
			}),
			peaks: [...peaks],
		});
		const before = await fs.stat(file);
		expect((await store(url, revision, new Float32Array([1, 1, 1]))).status).toBe(204);
		expect(await fs.stat(file)).toMatchObject({ ino: before.ino, mtimeMs: before.mtimeMs });
		expect(await read(`${source}/waveform/1`, revision)).toBe(404);
		expect(await read(url, "another")).toBe(404);

		// A file changed outside bopcut has another revision: the summary of the old one is not used.
		await fs.writeFile(path.join(dir, "m.mp4"), "changed outside");
		expect(await read(url, await revisionOf(source))).toBe(404);
	});

	test("removed media keeps its file for Undo: still readable, put back without an upload, with its summaries", async () => {
		const { dir, source, url, revision } = await savedVideo("kept-removal");
		const slug = source.slice("/api/storage/".length).split("/");
		const head = () => HEAD(new Request(`http://127.0.0.1:3021${source}`, { method: "HEAD" }), { params: Promise.resolve({ slug }) });
		const putBack = () => call(source, "PUT", {
			"X-Media-Restore": "1", "X-Media-Restore-Kept": "1",
			"X-Media-Metadata": encodeURIComponent(JSON.stringify({ id: "m", fileName: "video.mp4", fileType: "video/mp4" })),
		});
		expect((await store(url, revision)).status).toBe(204);
		expect((await call(source, "DELETE", { "X-Media-Preserve-For-Undo": "1" })).ok).toBe(true);
		// The file never moved and still reads, with the same revision; the project no longer has it.
		expect(await fs.readFile(path.join(dir, "m.mp4"), "utf8")).toBe("original");
		const served = await call(source);
		expect([served.status, await served.text(), served.headers.get("X-Media-Revision")]).toEqual([200, "original", revision]);
		expect((await head()).status).toBe(404);

		// Undo sends no file: the metadata comes back, under the revision the editor read before.
		const back = await putBack();
		expect([back.status, back.headers.get("X-Media-Revision")]).toEqual([200, revision]);
		expect((await head()).status).toBe(204);
		expect(await fs.stat(path.join(dir, "_removed", "m.json")).catch(() => null)).toBeNull();
		expect(await read(url, revision)).toMatchObject({ peaks: [...peaks] });
		// Already stored: answered again the same way.
		expect((await putBack()).headers.get("X-Media-Revision")).toBe(revision);

		// A removal for good deletes the file; with nothing kept, 409 asks for the upload.
		expect((await call(source, "DELETE")).ok).toBe(true);
		expect(await fs.stat(path.join(dir, "m.mp4")).catch(() => null)).toBeNull();
		expect((await putBack()).status).toBe(409);
	});

	test("a repeated removal for Undo keeps the file for that Undo, and new bytes under the id drop the kept metadata", async () => {
		const { dir, source, revision } = await savedVideo("kept-twice");
		const putBack = () => call(source, "PUT", {
			"X-Media-Restore": "1", "X-Media-Restore-Kept": "1",
			"X-Media-Metadata": encodeURIComponent(JSON.stringify({ id: "m", fileName: "video.mp4", fileType: "video/mp4" })),
		});
		// A retried request, or another tab whose bin still lists it.
		expect((await call(source, "DELETE", { "X-Media-Preserve-For-Undo": "1" })).ok).toBe(true);
		expect((await call(source, "DELETE", { "X-Media-Preserve-For-Undo": "1" })).ok).toBe(true);
		const back = await putBack();
		expect([back.status, back.headers.get("X-Media-Revision")]).toEqual([200, revision]);

		expect((await call(source, "DELETE", { "X-Media-Preserve-For-Undo": "1" })).ok).toBe(true);
		const upload = await call(source, "PUT", {
			"X-Media-Metadata": encodeURIComponent(JSON.stringify({ id: "m", fileName: "video.mp4", fileType: "video/mp4" })),
		}, "replacement");
		expect(upload.ok).toBe(true);
		expect(await fs.stat(path.join(dir, "_removed", "m.json")).catch(() => null)).toBeNull();
	});

	test("a removal for good after one for Undo deletes the kept file and what was kept for it", async () => {
		const { dir, source } = await savedVideo("kept-then-gone");
		expect((await call(source, "DELETE", { "X-Media-Preserve-For-Undo": "1" })).ok).toBe(true);
		expect((await call(source, "DELETE")).ok).toBe(true);
		expect(await fs.stat(path.join(dir, "m.mp4")).catch(() => null)).toBeNull();
		expect(await fs.stat(path.join(dir, "_removed", "m.json")).catch(() => null)).toBeNull();
		expect((await call(source)).status).toBe(404);
	});

	test("Undo of a removal when the media is stored again answers with the stored file and drops what was kept", async () => {
		const { dir, source } = await savedVideo("kept-stored-again");
		expect((await call(source, "DELETE", { "X-Media-Preserve-For-Undo": "1" })).ok).toBe(true);
		// Put back by another tab, say, without clearing the kept metadata.
		await fs.copyFile(path.join(dir, "_removed", "m.json"), path.join(dir, "_metadata", "m.json"));
		const revision = await revisionOf(source);
		const back = await call(source, "PUT", { "X-Media-Restore-Kept": "1" });
		expect([back.status, back.headers.get("X-Media-Revision")]).toEqual([200, revision]);
		expect(await fs.stat(path.join(dir, "_removed", "m.json")).catch(() => null)).toBeNull();
		expect(await fs.readFile(path.join(dir, "m.mp4"), "utf8")).toBe("original");
	});

	test("a removal for Undo of media whose metadata cannot be read removes it for good, with what was kept", async () => {
		const { dir, source } = await savedVideo("kept-unreadable");
		expect((await call(source, "DELETE", { "X-Media-Preserve-For-Undo": "1" })).ok).toBe(true);
		// Metadata that cannot be read next to a kept record (written by hand, or a crash): this is not a
		// repeated removal of the kept file, and nothing readable is there to keep.
		await fs.writeFile(path.join(dir, "_metadata", "m.json"), "{");
		expect((await call(source, "DELETE", { "X-Media-Preserve-For-Undo": "1" })).ok).toBe(true);
		expect(await fs.stat(path.join(dir, "_metadata", "m.json")).catch(() => null)).toBeNull();
		expect(await fs.stat(path.join(dir, "m.mp4")).catch(() => null)).toBeNull();
		expect(await fs.readdir(path.join(dir, "_removed"))).toEqual([]);
	});

	test("new bytes under a removed media's id, under another extension, replace the kept file", async () => {
		const { dir, source } = await savedVideo("kept-replaced");
		expect((await call(source, "DELETE", { "X-Media-Preserve-For-Undo": "1" })).ok).toBe(true);
		const upload = await call(source, "PUT", {
			"X-Media-Metadata": encodeURIComponent(JSON.stringify({ id: "m", fileName: "video.webm", fileType: "video/webm" })),
		}, "replacement");
		expect(upload.ok).toBe(true);
		expect((await fs.readdir(dir)).filter((name) => name.startsWith("m."))).toEqual(["m.webm"]);
		expect(await fs.stat(path.join(dir, "_removed", "m.json")).catch(() => null)).toBeNull();
	});

	test("a kept file that cannot be deleted keeps its record for the next try, and the others still go", async () => {
		const dir = path.join(root, "projects", "kept-purge-stuck", "media");
		await fs.mkdir(path.join(dir, "_removed"), { recursive: true });
		for (const mediaId of ["a", "b"]) {
			await fs.writeFile(path.join(dir, "_removed", `${mediaId}.json`), JSON.stringify({ id: mediaId, name: mediaId, diskFile: `${mediaId}.mp4` }));
		}
		// A folder where the file should be: deleting it fails.
		await fs.mkdir(path.join(dir, "a.mp4"));
		await fs.writeFile(path.join(dir, "b.mp4"), "b");
		const warnings: unknown[][] = [];
		const warn = spyOn(console, "warn").mockImplementation((...args: unknown[]) => void warnings.push(args));
		try {
			await withProjectLock("kept-purge-stuck", () => purgeRemovedMedia("kept-purge-stuck", Date.now() + KEEP_REMOVED_MEDIA_MS + 60_000));
		} finally {
			warn.mockRestore();
		}
		expect(await fs.readdir(path.join(dir, "_removed"))).toEqual(["a.json"]);
		expect(await fs.stat(path.join(dir, "b.mp4")).catch(() => null)).toBeNull();
		expect(warnings.map(([message]) => message)).toEqual(["Could not delete media a removed earlier:"]);
	});

	test("the project list starts the sweep", async () => {
		const { dir, source } = await savedVideo("kept-sweep-list");
		expect((await call(source, "DELETE", { "X-Media-Preserve-For-Undo": "1" })).ok).toBe(true);
		// The purge after the removal is done before the file is made old: only the list's sweep can delete it.
		await withProjectLock("kept-sweep-list", async () => {});
		const dayAgo = new Date(Date.now() - KEEP_REMOVED_MEDIA_MS - 60_000);
		await fs.utimes(path.join(dir, "_removed", "m.json"), dayAgo, dayAgo);
		resetRemovedMediaSweep();
		expect((await call("/api/storage/projects")).ok).toBe(true);
		// Not waited for by the list: the sweep deletes the kept file, then its record.
		const deadline = Date.now() + 2000;
		const swept = async () => !(await fs.stat(path.join(dir, "m.mp4")).catch(() => null)) && (await fs.readdir(path.join(dir, "_removed"))).length === 0;
		while (!(await swept())) {
			if (Date.now() > deadline) throw new Error("the sweep did not delete the kept file and its record");
			await new Promise((resolve) => setTimeout(resolve, 5));
		}
		expect(await fs.readdir(path.join(dir, "_removed"))).toEqual([]);
	});

	test("reading the project list also deletes media removed in projects not opened again, at most once an hour", async () => {
		const first = await savedVideo("kept-sweep-first");
		expect((await call(first.source, "DELETE", { "X-Media-Preserve-For-Undo": "1" })).ok).toBe(true);
		// Far enough ahead that a sweep run by an earlier project list read does not hold this one back.
		const later = Date.now() + 1000 * KEEP_REMOVED_MEDIA_MS;
		await sweepRemovedMedia(["kept-sweep-first", "missing-project"], later);
		expect(await fs.stat(path.join(first.dir, "m.mp4")).catch(() => null)).toBeNull();

		const second = await savedVideo("kept-sweep-second");
		expect((await call(second.source, "DELETE", { "X-Media-Preserve-For-Undo": "1" })).ok).toBe(true);
		await sweepRemovedMedia(["kept-sweep-second"], later + SWEEP_REMOVED_MEDIA_MS - 60_000);
		expect(await fs.readFile(path.join(second.dir, "m.mp4"), "utf8")).toBe("original");
		await sweepRemovedMedia(["kept-sweep-second"], later + SWEEP_REMOVED_MEDIA_MS);
		expect(await fs.stat(path.join(second.dir, "m.mp4")).catch(() => null)).toBeNull();
	});

	test("media removed for Undo is deleted a day later, unless it is in use again", async () => {
		const { dir, source } = await savedVideo("kept-purge");
		expect((await call(source, "DELETE", { "X-Media-Preserve-For-Undo": "1" })).ok).toBe(true);
		await withProjectLock("kept-purge", () => purgeRemovedMedia("kept-purge", Date.now() + KEEP_REMOVED_MEDIA_MS - 60_000));
		expect(await fs.readFile(path.join(dir, "m.mp4"), "utf8")).toBe("original");
		await withProjectLock("kept-purge", () => purgeRemovedMedia("kept-purge", Date.now() + KEEP_REMOVED_MEDIA_MS + 60_000));
		expect(await fs.stat(path.join(dir, "m.mp4")).catch(() => null)).toBeNull();
		expect(await fs.stat(path.join(dir, "_removed", "m.json")).catch(() => null)).toBeNull();
		expect((await call(source)).status).toBe(404);

		// Stored again under its id meanwhile: only the kept metadata goes.
		const used = await savedVideo("kept-purge-used");
		expect((await call(used.source, "DELETE", { "X-Media-Preserve-For-Undo": "1" })).ok).toBe(true);
		await fs.writeFile(path.join(used.dir, "_metadata", "m.json"), JSON.stringify({ id: "m", name: "video", type: "video", fileType: "video/mp4", diskFile: "m.mp4" }));
		await withProjectLock("kept-purge-used", () => purgeRemovedMedia("kept-purge-used", Date.now() + KEEP_REMOVED_MEDIA_MS + 60_000));
		expect(await fs.readFile(path.join(used.dir, "m.mp4"), "utf8")).toBe("original");
		expect(await fs.stat(path.join(used.dir, "_removed", "m.json")).catch(() => null)).toBeNull();

		// Stored again under another extension: the old kept file goes, the live one stays.
		const other = await savedVideo("kept-purge-other");
		expect((await call(other.source, "DELETE", { "X-Media-Preserve-For-Undo": "1" })).ok).toBe(true);
		await fs.writeFile(path.join(other.dir, "m.webm"), "new");
		await fs.writeFile(path.join(other.dir, "_metadata", "m.json"), JSON.stringify({ id: "m", name: "video", type: "video", fileType: "video/webm", diskFile: "m.webm" }));
		await withProjectLock("kept-purge-other", () => purgeRemovedMedia("kept-purge-other", Date.now() + KEEP_REMOVED_MEDIA_MS + 60_000));
		expect(await fs.stat(path.join(other.dir, "m.mp4")).catch(() => null)).toBeNull();
		expect(await fs.readFile(path.join(other.dir, "m.webm"), "utf8")).toBe("new");

		// A later removal in the project deletes what was removed more than a day before.
		const old = await savedVideo("kept-purge-later");
		expect((await call(old.source, "DELETE", { "X-Media-Preserve-For-Undo": "1" })).ok).toBe(true);
		const dayAgo = new Date(Date.now() - KEEP_REMOVED_MEDIA_MS - 60_000);
		await fs.utimes(path.join(old.dir, "_removed", "m.json"), dayAgo, dayAgo);
		await fs.writeFile(path.join(old.dir, "n.mp4"), "second");
		await fs.writeFile(path.join(old.dir, "_metadata", "n.json"), JSON.stringify({ id: "n", name: "second", type: "video", fileType: "video/mp4", diskFile: "n.mp4" }));
		expect((await call(old.source.replace(/m$/, "n"), "DELETE", { "X-Media-Preserve-For-Undo": "1" })).ok).toBe(true);
		// After its answer, under the project lock: done once the lock is free again.
		await withProjectLock("kept-purge-later", async () => {});
		expect(await fs.stat(path.join(old.dir, "m.mp4")).catch(() => null)).toBeNull();
		expect(await fs.readFile(path.join(old.dir, "n.mp4"), "utf8")).toBe("second");
	});

	test("removing a file removes its summaries, Undo brings them back, and another file under its id drops them", async () => {
		const { dir, source, url, file, revision } = await savedVideo("waveform-removed");
		expect((await store(url, revision)).status).toBe(204);
		expect((await call(source, "DELETE", { "X-Media-Preserve-For-Undo": "1" })).ok).toBe(true);
		expect(await read(url, revision)).toBe(404);

		const upload = (body: string, headers: Record<string, string> = {}) => call(source, "PUT", {
			...headers,
			"X-Media-Metadata": encodeURIComponent(JSON.stringify({ id: "m", fileName: "video.mp4", fileType: "video/mp4" })),
		}, body);
		const restored = await upload("original", { "X-Media-Restore": "1" });
		expect(restored.ok).toBe(true);
		expect(await read(url, restored.headers.get("X-Media-Revision")!)).toMatchObject({ peaks: [...peaks] });

		await fs.rm(path.join(dir, "m.mp4"));
		const replaced = await upload("replacement");
		expect(replaced.ok).toBe(true);
		expect(await fs.stat(file).catch(() => null)).toBeNull();
		expect((await store(url, replaced.headers.get("X-Media-Revision")!)).status).toBe(204);
		expect((await call(source, "DELETE")).ok).toBe(true);
		expect(await fs.stat(file).catch(() => null)).toBeNull();
	});
});
