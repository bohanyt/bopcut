import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { toast } from "sonner";
import { GET, HEAD, POST, PUT, DELETE } from "../../../app/api/storage/[...slug]/route";
import { StorageService } from "../service";
import { projectListStorage } from "../project-summaries";
import { DiskAdapter, ProjectSaveConflict } from "../disk-adapter";
import { IndexedDBAdapter } from "../indexeddb-adapter";
import { EditorCore } from "@/core";
import type { TProject } from "@/project/types";
import { CURRENT_PROJECT_VERSION } from "@/services/storage/migrations";
import { MULTICAM_PROJECT_VERSION } from "@/services/storage/migrations/version";
import { multicam } from "@/multicam/__tests__/multicam-fixtures";
import { audio, scene, t, text } from "@/timeline/__tests__/compound-fixtures";

let root: string;
let previous: string | undefined;
beforeAll(async () => {
	previous = process.env.BOPENCUT_DATA;
	root = await fs.mkdtemp(path.join(os.tmpdir(), "project-persistence-"));
	process.env.BOPENCUT_DATA = root;
});
afterAll(async () => {
	if (previous === undefined) delete process.env.BOPENCUT_DATA;
	else process.env.BOPENCUT_DATA = previous;
	await fs.rm(root, { recursive: true, force: true });
});

const base = "/api/storage/projects";
function route(method: "GET" | "PUT" | "DELETE", id = "", suffix = "", init: RequestInit = {}) {
	const slug = ["projects", ...[id, suffix].filter(Boolean)];
	const url = `http://localhost/api/storage/${slug.join("/")}`;
	const handlers = { GET, PUT, DELETE };
	return handlers[method](new Request(url, { ...init, method }), { params: Promise.resolve({ slug }) });
}
const projectPath = (id: string, file = "project.json") => path.join(root, "projects", id, file);
const fixture = (id: string, version = 31) => ({
	metadata: { id, name: id, duration: 0, createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString() },
	version,
	currentSceneId: "main",
	scenes: [],
});
async function writeLegacy<T extends { metadata: { id: string } }>(project: T) {
	const file = projectPath(project.metadata.id);
	await fs.mkdir(path.dirname(file), { recursive: true });
	await fs.writeFile(file, JSON.stringify(project));
}

test("the list says which projects have a 3D scene, also over a summary kept before it did", async () => {
	const listed = async (id: string) => (await (await route("GET")).json()).find(({ metadata }: { metadata: { id: string } }) => metadata.id === id).metadata.has3dScene;
	const flat = { ...fixture("flat"), scenes: [{ id: "main", tracks: { main: { elements: [] } } }] };
	await writeLegacy(flat);
	const space = { id: "space", kind: "compound", space: "3d", tracks: { main: { elements: [] } } };
	const holding = (id: string, sceneId: string) => ({ id, tracks: { overlay: [{ elements: [{ type: "compound", sceneId }] }], main: { elements: [] } } });
	await writeLegacy({ ...fixture("deep"), scenes: [holding("main", "group"), { ...holding("group", "space"), kind: "compound" }, space] });
	// Its clip was deleted: the scene is only left over in the file.
	await writeLegacy({ ...fixture("gone"), scenes: [...flat.scenes, space] });
	expect([await listed("flat"), await listed("deep"), await listed("gone")]).toEqual([undefined, true, undefined]);
	const file = projectPath("deep", "summary.json");
	const kept = JSON.parse(await fs.readFile(file, "utf8"));
	delete kept.summary.metadata.has3dScene;
	delete kept.format;
	await fs.writeFile(file, JSON.stringify(kept));
	expect(await listed("deep")).toBe(true);
	for (const id of ["flat", "deep", "gone"]) await fs.rm(path.dirname(projectPath(id)), { recursive: true });
});

test("lists compact summaries for legacy projects and reflects rename and delete", async () => {
	const id = "legacy-summary";
	const stored = {
		...fixture(id),
		scenes: [{ id: "main", tracks: { main: { elements: Array.from({ length: 500 }, () => ({ text: "caption".repeat(50) })) } } }],
	};
	await writeLegacy(stored);
	const body = await (await route("GET")).text();
	expect(body.length).toBeLessThan(1024);
	expect(JSON.parse(body)).toContainEqual({ metadata: stored.metadata, version: 31 });
	const summary = projectPath(id, "summary.json");
	const before = await fs.stat(summary);
	await route("GET");
	expect((await fs.stat(summary)).mtimeMs).toBe(before.mtimeMs);
	const full = await route("GET", id);
	expect((await full.json()).scenes).toEqual(stored.scenes);
	const renamed = { ...stored, metadata: { ...stored.metadata, name: "Renamed" } };
	expect((await route("PUT", id, "", {
		headers: { "if-match": full.headers.get("etag")! }, body: JSON.stringify(renamed),
	})).ok).toBe(true);
	expect(await (await route("GET")).json()).toContainEqual({ metadata: renamed.metadata, version: 31 });
	expect((await route("DELETE", id)).ok).toBe(true);
	expect(await (await route("GET")).json()).not.toContainEqual({ metadata: renamed.metadata, version: 31 });
});

test("a save checks the file it replaces against the revision written last, and hashes a file changed by anything else", async () => {
	const id = "known-revision";
	await writeLegacy(fixture(id));
	const known = () => (globalThis as { __bopcutProjectRevisions?: Map<string, { stamp: string; revision: string }> }).__bopcutProjectRevisions?.get(id);
	const save = (etag: string, name: string) => route("PUT", id, "", {
		headers: { "if-match": etag }, body: JSON.stringify({ ...fixture(id), metadata: { ...fixture(id).metadata, name } }),
	});
	const hashOfFile = async () => createHash("sha256").update(await fs.readFile(projectPath(id), "utf8")).digest("hex");
	const first = (await route("GET", id)).headers.get("etag")!;
	expect(first).toBe(await hashOfFile());
	const saved = await save(first, "one");
	expect(saved.ok).toBe(true);
	const second = saved.headers.get("etag")!;
	expect(second).toBe(await hashOfFile());
	// What the server wrote is remembered by the file's stamp, and the next save checks against that.
	expect(known()?.revision).toBe(second);
	known()!.revision = "remembered";
	expect((await save(second, "two")).headers.get("etag")).toBe("remembered");
	const third = (await save("remembered", "two")).headers.get("etag")!;
	expect(third).toBe(await hashOfFile());
	// Another program putting a file of the same size in place, by a rename as this server writes.
	const text = await fs.readFile(projectPath(id), "utf8");
	await fs.writeFile(`${projectPath(id)}.other`, text.replace('"name":"two"', '"name":"owt"'));
	await fs.rename(`${projectPath(id)}.other`, projectPath(id));
	const renamed = await save(third, "x");
	expect(renamed.status).toBe(409);
	expect(renamed.headers.get("etag")).toBe(await hashOfFile());
	expect(renamed.headers.get("etag")).not.toBe(third);
	// Another program replacing the file: the save is checked against what the file now holds.
	await writeLegacy({ ...fixture(id), metadata: { ...fixture(id).metadata, name: "elsewhere" } });
	const conflict = await save(renamed.headers.get("etag")!, "three");
	expect(conflict.status).toBe(409);
	expect(conflict.headers.get("etag")).toBe(await hashOfFile());
	// The same project written again in another layout keeps its revision.
	const parsed = JSON.parse(await fs.readFile(projectPath(id), "utf8"));
	await fs.writeFile(projectPath(id), JSON.stringify(parsed, null, 2));
	expect((await route("GET", id)).headers.get("etag")).toBe(conflict.headers.get("etag"));
	expect((await save(conflict.headers.get("etag")!, "four")).ok).toBe(true);
	await route("DELETE", id);
});

test("navigation survives content saves without changing project bytes or their revision", async () => {
	const id = "navigation";
	const stored = {
		...fixture(id),
		scenes: [{ id: "main" }, { id: "second" }],
		timelineViewState: { zoomLevel: 1, scrollLeft: 12, playheadTime: 0 },
	};
	await writeLegacy(stored);
	const original = await fs.readFile(projectPath(id), "utf8");
	const first = await route("GET", id);
	expect((await first.json()).timelineViewState).toEqual(stored.timelineViewState);
	const navigation = { currentSceneId: "second", timelineViewState: { zoomLevel: 2, scrollLeft: 860, playheadTime: 48_000 } };
	const save = () => route("PUT", id, "navigation", { body: JSON.stringify(navigation) });
	expect((await save()).status).toBe(204);
	expect(await fs.readFile(projectPath(id), "utf8")).toBe(original);
	const sidecar = projectPath(id, "navigation.json");
	const before = await fs.stat(sidecar);
	expect(before.size).toBeLessThan(128);
	expect((await save()).status).toBe(204);
	expect(await fs.stat(sidecar)).toMatchObject({ ino: before.ino, mtimeMs: before.mtimeMs });
	expect((await route("GET", id)).headers.get("etag")).toBe(first.headers.get("etag"));
	const edited = { ...stored, metadata: { ...stored.metadata, name: "Edited" } };
	expect((await route("PUT", id, "", {
		headers: { "if-match": first.headers.get("etag")! }, body: JSON.stringify(edited),
	})).ok).toBe(true);
	expect(await (await route("GET", id)).json()).toMatchObject({ metadata: { name: "Edited" }, navigation });
	await route("DELETE", id);
	expect((await save()).status).toBe(404);
	expect(await fs.stat(projectPath(id)).catch(() => null)).toBeNull();
});

test("an editor save keeps its loaded revision despite later reads and detects changes after a conflict", async () => {
	const id = "two-tab-conflict";
	await writeLegacy(fixture(id));
	const handleFetch = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (url: RequestInfo | URL, init?: RequestInit) => {
		expect(String(url)).toBe(`${base}/${id}`);
		return route(init?.method === "PUT" ? "PUT" : "GET", id, "", init);
	}, { preconnect: fetch.preconnect }));
	try {
		const first = new StorageService();
		const second = new StorageService();
		const opened = (await first.loadProject({ id, readOnly: true }))!;
		const other = (await second.loadProject({ id, readOnly: true }))!;
		const firstRevision = { value: opened.storageRevision };
		const secondRevision = { value: other.storageRevision };
		expect(firstRevision.value).toBeTruthy();
		const rename = (project: TProject, name: string) => ({ ...project, metadata: { ...project.metadata, name } });
		await second.saveProject({ project: rename(other.project, "Other tab"), saveRevision: secondRevision });
		await first.loadProject({ id, readOnly: true });

		const saveStale = () => first.saveProject({ project: rename(opened.project, "Pending edits"), saveRevision: firstRevision });
		const conflict = await saveStale().catch((error: unknown) => error);
		expect(conflict).toBeInstanceOf(ProjectSaveConflict);
		expect(firstRevision.value).toBe(opened.storageRevision);
		expect(await (await route("GET", id)).json()).toMatchObject({ metadata: { name: "Other tab" } });

		await second.saveProject({ project: rename(other.project, "Newer edit"), saveRevision: secondRevision });
		firstRevision.value = (conflict as ProjectSaveConflict).diskRevision ?? undefined;
		await expect(saveStale()).rejects.toBeInstanceOf(ProjectSaveConflict);
		expect(await (await route("GET", id)).json()).toMatchObject({ metadata: { name: "Newer edit" } });

		firstRevision.value = secondRevision.value;
		await saveStale();
		expect(await (await route("GET", id)).json()).toMatchObject({ metadata: { name: "Pending edits" } });
	} finally {
		handleFetch.mockRestore();
	}
});

test("lists older projects with numeric-keyed tracks even when duration is missing", async () => {
	const { duration: _duration, ...metadata } = fixture("numeric-tracks", 25).metadata;
	await writeLegacy({
		...fixture(metadata.id, 25),
		metadata,
		scenes: [{ isMain: true, tracks: { 0: { elements: [{ startTime: 120_000, duration: 360_000 }] }, 1: {} } }],
	});
	await expect((await route("GET")).json()).resolves.toContainEqual({
		metadata: { ...metadata, duration: 480_000 },
		version: 25,
	});
});

test("serves old inline thumbnails as images and keeps them out of subsequent content writes", async () => {
	const id = "legacy-thumbnail";
	const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(80_000)]);
	const inline = `data:image/png;base64,${png.toString("base64")}`;
	const initial = fixture(id);
	await writeLegacy({ ...initial, metadata: { ...initial.metadata, thumbnail: inline } });
	expect((await (await route("GET")).text()).length).toBeLessThan(1024);
	const first = await route("GET", id);
	const body = await first.text();
	expect(body.length).toBeLessThan(1024);
	expect(JSON.parse(body).metadata.thumbnail).toBe(`${base}/${id}/thumbnail`);
	const legacy = await route("GET", id, "thumbnail");
	expect(legacy.headers.get("content-type")).toBe("image/png");
	expect(Buffer.from(await legacy.arrayBuffer()).equals(png)).toBe(true);
	expect((await route("PUT", id, "", { headers: { "if-match": first.headers.get("etag")! }, body })).ok).toBe(true);
	expect((await fs.stat(projectPath(id))).size).toBeLessThan(1024);
	const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
	const upload = await route("PUT", id, "thumbnail", { body: jpeg });
	expect(upload.status).toBe(204);
	const updated = await route("GET", id, "thumbnail");
	expect(upload.headers.get("etag")).toBe(updated.headers.get("etag"));
	expect(updated.headers.get("content-type")).toBe("image/jpeg");
	expect(new Uint8Array(await updated.arrayBuffer())).toEqual(jpeg);
	expect((await route("GET", id, "thumbnail", {
		headers: { "if-none-match": updated.headers.get("etag")! },
	})).status).toBe(304);
});

test("direct loads migrate only the requested version and the listing makes one compact request", async () => {
	const id = "open-old";
	const other = "leave-old";
	await writeLegacy(fixture(id, 30));
	await writeLegacy(fixture(other, 30));
	const paths: string[] = [];
	const handleFetch: (...args: Parameters<typeof fetch>) => ReturnType<typeof fetch> = async (url, init) => {
		const relative = String(url);
		paths.push(relative);
		const req = new Request(`http://localhost${relative}`, init);
		const handle = req.method === "PUT" ? PUT : GET;
		return handle(req, { params: Promise.resolve({ slug: relative.split("/").slice(3) }) });
	};
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
		Object.assign(handleFetch, { preconnect: fetch.preconnect }),
	);
	try {
		const result = await new StorageService().loadProject({ id });
		expect(result?.project.version).toBe(31);
		expect(paths.every((url) => url === `${base}/${id}`)).toBe(true);
		expect(JSON.parse(await fs.readFile(projectPath(other), "utf8")).version).toBe(30);
		paths.length = 0;
		expect(await projectListStorage.loadProjectSummaries()).toContainEqual(expect.objectContaining({ id: other }));
		expect(paths).toEqual([base]);
	} finally {
		fetchSpy.mockRestore();
	}
});

test("refuses unsupported project versions without writing and still lists their metadata", async () => {
	const versions = [["future", MULTICAM_PROJECT_VERSION + 1], ["future-string", String(MULTICAM_PROJECT_VERSION + 1)],
		["missing-version", undefined], ["bad-version", "unknown"], ["numeric-version", String(CURRENT_PROJECT_VERSION - 1)]] as const;
	const projects = versions.map(([id, version]) => ({ ...fixture(id), version }));
	for (const project of projects) await writeLegacy(project);
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (url: RequestInfo | URL, init?: RequestInit) => {
		const [, id = ""] = String(url).slice("/api/storage/".length).split("/");
		if (!id) {
			const summaries = await (await route("GET")).json() as typeof projects;
			return Response.json(summaries.filter((summary) => projects.some((project) => project.metadata.id === summary.metadata.id)));
		}
		return route(init?.method === "PUT" ? "PUT" : "GET", id, "", init);
	}, { preconnect: fetch.preconnect }));
	try {
		const storage = new StorageService();
		for (const project of projects.slice(0, 4)) {
			const { id } = project.metadata;
			const message = id.startsWith("future") ? "made with a newer version of bopcut" : "does not have a valid version";
			for (const readOnly of [false, true]) await expect(storage.loadProject({ id, readOnly })).rejects.toThrow(message);
			await expect(storage.renameProject({ id, name: "Renamed" })).rejects.toThrow(message);
			expect(await fs.readFile(projectPath(id), "utf8")).toBe(JSON.stringify(project));
		}
		expect((await projectListStorage.loadProjectSummaries()).map(({ id }) => id).sort()).toEqual(versions.map(([id]) => id).sort());
		expect((await storage.loadAllProjects()).map(({ metadata, version }) => [metadata.id, version]))
			.toEqual([["numeric-version", CURRENT_PROJECT_VERSION]]);
	} finally {
		fetchSpy.mockRestore();
	}
});

test("saved human fields survive a reload and project duplication", async () => {
	const id = "ownership-round-trip";
	const clip = {
		...text("caption", 0, 2),
		agentId: "phrase",
		humanFields: ["duration", "params.content", "keyframes.constructor"],
	};
	const legacyClip = { ...text("legacy", 2, 1), agentId: "legacy" };
	const project: TProject = {
		metadata: { id, name: id, duration: t(3), createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [scene("main", {
			main: { id: "main", name: "Main", type: "video", muted: false, hidden: false, elements: [] },
			overlay: [{ id: "titles", name: "Titles", type: "text", hidden: false, elements: [clip, legacyClip] }],
			audio: [],
		})],
		currentSceneId: "main",
		version: CURRENT_PROJECT_VERSION,
		settings: {
			fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 },
			background: { type: "color", color: "#000000" },
		},
	};
	const handleFetch: typeof fetch = Object.assign(async (url: RequestInfo | URL, init?: RequestInit) => {
		const relative = String(url);
		const req = new Request(`http://localhost${relative}`, init);
		const handle = req.method === "PUT" ? PUT : GET;
		return handle(req, { params: Promise.resolve({ slug: relative.split("/").slice(3) }) });
	}, { preconnect: fetch.preconnect });
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(handleFetch);
	try {
		const storage = new StorageService();
		await storage.saveProject({ project });
		const loaded = await storage.loadProject({ id });
		const [duplicateId] = await EditorCore.getInstance().project.duplicateProjects({ ids: [id] });
		expect(duplicateId).toBeTruthy();
		expect(duplicateId).not.toBe(id);
		const duplicate = await storage.loadProject({ id: duplicateId });
		for (const result of [loaded, duplicate]) {
			const elements = result?.project.scenes[0].tracks.overlay[0].elements;
			expect(elements?.[0]).toMatchObject({
				agentId: "phrase", duration: t(2), humanFields: ["duration", "params.content"],
			});
			expect(elements?.[1].humanFields).toBeUndefined();
		}
	} finally {
		EditorCore.reset();
		fetchSpy.mockRestore();
	}
});

test("a project is stored for a bopcut that knows multicam clips only while it has one", async () => {
	const id = "multicam-version";
	const { scenes } = multicam();
	const project: TProject = {
		metadata: { id, name: id, duration: t(60), createdAt: new Date(0), updatedAt: new Date(0) },
		scenes, currentSceneId: "main", version: CURRENT_PROJECT_VERSION,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } },
	};
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (url: RequestInfo | URL, init?: RequestInit) => {
		const relative = String(url);
		const req = new Request(`http://localhost${relative}`, init);
		return (req.method === "PUT" ? PUT : GET)(req, { params: Promise.resolve({ slug: relative.split("/").slice(3) }) });
	}, { preconnect: fetch.preconnect }));
	const stored = async () => JSON.parse(await fs.readFile(projectPath(id), "utf8")).version;
	try {
		const storage = new StorageService();
		await storage.saveProject({ project });
		expect(await stored()).toBe(MULTICAM_PROJECT_VERSION);
		const loaded = (await storage.loadProject({ id }))!.project;
		// In the editor it is a project like any other.
		expect(loaded.version).toBe(CURRENT_PROJECT_VERSION);
		expect(loaded.scenes.find((each) => each.multicam)?.multicam).toEqual({ angles: ["angle-1", "angle-2"] });
		await storage.saveProject({ project: { ...loaded, scenes: loaded.scenes.filter((each) => !each.multicam) } });
		expect(await stored()).toBe(CURRENT_PROJECT_VERSION);
	} finally {
		fetchSpy.mockRestore();
	}
});

test("migration existence uses file presence without parsing the saved timeline", async () => {
	const id = "migration-presence";
	await fs.mkdir(path.dirname(projectPath(id)), { recursive: true });
	await fs.writeFile(projectPath(id), "unreadable JSON");
	try {
		const response = await route("GET", id, "migration");
		expect(response.ok).toBe(true);
		expect(await response.json()).toEqual({ exists: true });
	} finally {
		await route("DELETE", id);
	}
});

test("a saved draft import stays in both bins when its last clip is removed before promotion", async () => {
	const id = "saved-draft-media";
	const mediaAsset = { id: "voice", name: "Voice", type: "audio" as const, file: new File(["test"], "voice.wav") };
	const privateAsset = { ...mediaAsset, id: "private-voice" };
	const fetchStub = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (url: RequestInfo | URL, init?: RequestInit) => {
		const relative = String(url);
		const request = new Request(`http://localhost${relative}`, init);
		const methods: Record<string, typeof GET> = { GET, HEAD, POST, PUT, DELETE };
		return methods[request.method](request, { params: Promise.resolve({ slug: relative.split("/").slice(3) }) });
	}, { preconnect: fetch.preconnect }));
	try {
		const storage = new StorageService();
		const tracks = {
			main: { id: "main", name: "Main", type: "video" as const, muted: false, hidden: false, elements: [] },
			overlay: [], audio: [],
		};
		const project: TProject = {
			metadata: { id, name: "Draft", duration: t(0), createdAt: new Date(0), updatedAt: new Date(0) },
			scenes: [scene("main", tracks)], currentSceneId: "main", version: CURRENT_PROJECT_VERSION,
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } },
		};
		await storage.saveProject({ project });
		await storage.saveMediaAsset({ projectId: id, mediaAsset, staged: true });
		await storage.saveMediaAsset({ projectId: id, mediaAsset: privateAsset, staged: true });
		expect(await storage.loadAllMediaAssets({ projectId: id })).toHaveLength(0);
		const manifest = () => fetch(`${base}/${id}/media`).then((response) => response.json());
		const hasMedia = (mediaId: string) => storage.hasStoredMediaAsset({ projectId: id, id: mediaId, signal: AbortSignal.timeout(1000) });
		const stale = (await manifest()).find((asset: { id: string }) => asset.id === mediaAsset.id);
		expect(stale.staged).toBe(true);
		expect(await hasMedia(mediaAsset.id)).toBe(false);
		const clip = { ...audio("voice-clip", 0, 1), mediaId: mediaAsset.id };
		const committed = { ...tracks, audio: [{ id: "a", name: "Audio", type: "audio" as const, muted: false, elements: [clip] }] };
		const rejected = await route("PUT", id, "", {
			headers: { "if-match": "stale" }, body: JSON.stringify({ ...project, scenes: [scene("main", committed)] }),
		});
		expect(rejected.status).toBe(409);
		expect(await hasMedia(mediaAsset.id)).toBe(false);
		await storage.saveProject({ project: { ...project, scenes: [scene("main", committed)] } });
		expect(await hasMedia(mediaAsset.id)).toBe(true);
		const active = await manifest();
		expect(active.find((asset: { id: string }) => asset.id === mediaAsset.id)?.staged).toBeUndefined();
		expect(active.find((asset: { id: string }) => asset.id === privateAsset.id)?.staged).toBe(true);
		await storage.saveProject({ project });
		// A delayed metadata edit from a second tab may still carry the old staged flag.
		expect((await fetch(`${base}/${id}/media/${mediaAsset.id}`, {
			method: "POST", body: JSON.stringify({ ...stale, words: [{ text: "updated", start: 0, end: 1 }] }),
		})).ok).toBe(true);
		const [copy] = await EditorCore.getInstance().project.duplicateProjects({ ids: [id] });
		const reopened = await new StorageService().loadAllMediaAssets({ projectId: id });
		const copied = await new StorageService().loadAllMediaAssets({ projectId: copy });
		for (const asset of [...reopened, ...copied]) if (asset.url) URL.revokeObjectURL(asset.url);
		expect([reopened.map(({ id }) => id), copied.map(({ id }) => id)]).toEqual([[mediaAsset.id], [mediaAsset.id]]);
		expect(reopened[0].words?.[0].text).toBe("updated");
	} finally {
		EditorCore.reset();
		fetchStub.mockRestore();
	}
});

test("a duplicate's media are copied by the server; one that fails leaves no half copy, and a file that is gone is named", async () => {
	const id = "copied-by-server";
	const sent: string[] = [];
	let refuse = false;
	const fetchStub = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (url: RequestInfo | URL, init?: RequestInit) => {
		const relative = String(url);
		const request = new Request(`http://localhost${relative}`, init);
		if (request.method === "PUT" && relative.includes("/media/")) {
			sent.push(`${request.headers.get("x-media-from-project")} ${init?.body ? "body" : "no body"}`);
			if (refuse) return Response.json({ error: "The disk with the projects folder is full" }, { status: 507 });
		}
		const methods: Record<string, typeof GET> = { GET, HEAD, POST, PUT, DELETE };
		return methods[request.method](request, { params: Promise.resolve({ slug: relative.split("/").slice(3) }) });
	}, { preconnect: fetch.preconnect }));
	const error = spyOn(toast, "error").mockImplementation(() => "");
	const warning = spyOn(toast, "warning").mockImplementation(() => "");
	try {
		const storage = new StorageService();
		const clips = ["one", "two"].map((mediaId, index) => ({ ...audio(`clip-${mediaId}`, index, 1), mediaId }));
		const tracks = { main: { id: "m", name: "Main", type: "video" as const, muted: false, hidden: false, elements: [] }, overlay: [], audio: [{ id: "a", name: "Audio", type: "audio" as const, muted: false, elements: clips }] };
		const project: TProject = {
			metadata: { id, name: "Copy me", duration: t(2), createdAt: new Date(0), updatedAt: new Date(0) },
			scenes: [scene("main", tracks)], currentSceneId: "main", version: CURRENT_PROJECT_VERSION,
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } },
		};
		const projects = async () => (await (await route("GET")).json() as unknown[]).length;
		await storage.saveProject({ project });
		for (const mediaId of ["one", "two"]) await storage.saveMediaAsset({ projectId: id, mediaAsset: { id: mediaId, name: `${mediaId}.wav`, type: "audio", file: new File([mediaId], `${mediaId}.wav`) } });
		sent.length = 0;
		const manager = EditorCore.getInstance().project;
		const [copy] = await manager.duplicateProjects({ ids: [id] });
		expect(sent).toEqual([`${id} no body`, `${id} no body`]);
		expect((await new StorageService().loadAllMediaAssets({ projectId: copy })).map(({ id }) => id).sort()).toEqual(["one", "two"]);
		expect(await Promise.all(["one", "two"].map((mediaId) => fs.readFile(projectPath(copy, `media/${mediaId}.wav`), "utf8")))).toEqual(["one", "two"]);
		expect(warning).not.toHaveBeenCalled();

		refuse = true;
		const before = await projects();
		await expect(manager.duplicateProjects({ ids: [id] })).rejects.toThrow("full");
		expect(await projects()).toBe(before);
		refuse = false;

		await fs.rm(projectPath(id, "media/two.wav"));
		await manager.duplicateProjects({ ids: [id] });
		expect(String(warning.mock.calls.at(-1)?.[0])).toContain("two.wav");

		// Once a relink put another file in its place, a later open no longer reports it, unless a clip uses it.
		const failed = async (usedIds?: Set<string>) => {
			const names: string[] = [];
			await new StorageService().loadAllMediaAssets({ projectId: id, usedIds, onFailed: ({ name }) => names.push(name) });
			return names;
		};
		expect(await failed()).toEqual(["two.wav"]);
		await storage.setMediaReplaced({ projectId: id, id: "two" });
		expect(await failed()).toEqual([]);
		expect(await failed(new Set(["two"]))).toEqual(["two.wav"]);
	} finally {
		EditorCore.reset();
		for (const stub of [fetchStub, error, warning]) stub.mockRestore();
	}
});

test("a sound's licence and credit stay with its media item, and a credit that is not one is left out (#1712)", async () => {
	const id = "sound-credit";
	const credit = {
		license: "CC BY 4.0", licenseUrl: "https://creativecommons.org/licenses/by/4.0/", creator: "Kinoton", attributionRequired: true, shareAlike: false,
		credit: '"Deep Whoosh" by Kinoton is licensed under CC BY 4.0.', title: "Deep Whoosh", pageUrl: "https://freesound.org/people/Kinoton/sounds/351256",
	};
	const mediaAsset = { id: "whoosh", name: "Deep Whoosh", type: "audio" as const, file: new File(["test"], "whoosh.wav"), credit };
	const fetchStub = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (url: RequestInfo | URL, init?: RequestInit) => {
		const relative = String(url);
		const request = new Request(`http://localhost${relative}`, init);
		const methods: Record<string, typeof GET> = { GET, HEAD, POST, PUT, DELETE };
		return methods[request.method](request, { params: Promise.resolve({ slug: relative.split("/").slice(3) }) });
	}, { preconnect: fetch.preconnect }));
	try {
		const storage = new StorageService();
		const tracks = { main: { id: "main", name: "Main", type: "video" as const, muted: false, hidden: false, elements: [] }, overlay: [], audio: [] };
		await storage.saveProject({ project: {
			metadata: { id, name: "Credit", duration: t(0), createdAt: new Date(0), updatedAt: new Date(0) },
			scenes: [scene("main", tracks)], currentSceneId: "main", version: CURRENT_PROJECT_VERSION,
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } },
		} });
		await storage.saveMediaAsset({ projectId: id, mediaAsset });
		const [loaded] = await new StorageService().loadAllMediaAssets({ projectId: id });
		if (loaded.url) URL.revokeObjectURL(loaded.url);
		expect(loaded.credit).toEqual(credit);
		// A later metadata write keeps it; one that is not a credit (or a page that is no web link) is not read.
		const stored = (await fetch(`${base}/${id}/media`).then((response) => response.json()))[0];
		expect((await fetch(`${base}/${id}/media/${mediaAsset.id}`, { method: "POST", body: JSON.stringify({ ...stored, credit: { ...credit, pageUrl: "javascript:alert(1)" } }) })).ok).toBe(true);
		const [again] = await new StorageService().loadAllMediaAssets({ projectId: id });
		if (again.url) URL.revokeObjectURL(again.url);
		const { pageUrl: _page, ...withoutPage } = credit;
		expect(again.credit).toStrictEqual(withoutPage);
		await fetch(`${base}/${id}/media/${mediaAsset.id}`, { method: "POST", body: JSON.stringify({ ...stored, credit: { license: 4 } }) });
		const [bad] = await new StorageService().loadAllMediaAssets({ projectId: id });
		if (bad.url) URL.revokeObjectURL(bad.url);
		expect(bad).not.toHaveProperty("credit");
	} finally {
		EditorCore.reset();
		fetchStub.mockRestore();
		await route("DELETE", id);
	}
});

test("browser copying marks completion only after all legacy stores have been checked", async () => {
	const storage = new Map<string, string>();
	const overrides = {
		indexedDB: {},
		localStorage: { getItem: (key: string) => storage.get(key), setItem: (key: string, value: string) => storage.set(key, value) },
	};
	const originals = Object.keys(overrides).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
	for (const [key, value] of Object.entries(overrides)) {
		Object.defineProperty(globalThis, key, { configurable: true, value });
	}
	const legacy = spyOn(IndexedDBAdapter.prototype, "getAll").mockResolvedValue([]);
	const sounds = spyOn(IndexedDBAdapter.prototype, "get")
		.mockRejectedValueOnce(new Error("Legacy sounds unavailable"))
		.mockResolvedValue(null);
	try {
		await new StorageService().ensureMigrations();
		expect(storage.size).toBe(0);
		await new StorageService().ensureMigrations();
		expect(storage.size).toBe(1);
		await new StorageService().ensureMigrations();
		expect(legacy.mock.calls).toEqual([[{ existingOnly: true }], [{ existingOnly: true }]]);
		expect(sounds.mock.calls).toEqual([["user-sounds", { existingOnly: true }], ["user-sounds", { existingOnly: true }]]);
	} finally {
		legacy.mockRestore();
		sounds.mockRestore();
		for (const [key, descriptor] of originals) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else Reflect.deleteProperty(globalThis, key);
		}
	}
});

test("browser projects this version can't copy end the copy once; a failed save is tried again, a newer editor tries them once more", async () => {
	const storage = new Map<string, string>();
	const overrides = {
		indexedDB: {},
		localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
	};
	const originals = Object.keys(overrides).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
	for (const [key, value] of Object.entries(overrides)) {
		Object.defineProperty(globalThis, key, { configurable: true, value });
	}
	const projects = [fixture("from-the-future", 9999), fixture("copies"), fixture("server-hiccup")];
	const legacy = spyOn(IndexedDBAdapter.prototype, "getAll").mockImplementation(async function (this: unknown) {
		return (this as { storeName: string }).storeName === "projects" ? projects : [];
	} as never);
	const sounds = spyOn(IndexedDBAdapter.prototype, "get").mockResolvedValue(null);
	const onDisk = new Set<string>();
	let hiccups = 1;
	const exists = spyOn(DiskAdapter.prototype, "migrationExists").mockImplementation(async (id) => onDisk.has(id));
	const migrate = spyOn(DiskAdapter.prototype, "migrate").mockImplementation(async (project) => {
		if (project.metadata.id === "server-hiccup" && hiccups-- > 0) throw new Error("The editor's server does not answer");
		onDisk.add(project.metadata.id);
		return true;
	});
	const scans = () => legacy.mock.calls.filter((_, i) => (legacy.mock.contexts[i] as { storeName: string }).storeName === "projects").length;
	const errors = spyOn(console, "error").mockImplementation(() => {});
	try {
		// A failed save can pass: the copy is not done.
		await new StorageService().ensureMigrations();
		expect([...onDisk]).toEqual(["copies"]);
		expect(storage.size).toBe(0);
		// The next load copies it. The project from a newer editor fails the same way, and the copy ends.
		await new StorageService().ensureMigrations();
		expect([...onDisk].sort()).toEqual(["copies", "server-hiccup"]);
		expect([...storage.values()]).toEqual([`v${CURRENT_PROJECT_VERSION}`]);
		await new StorageService().ensureMigrations();
		await new StorageService().ensureMigrations();
		expect(scans()).toBe(2);
		// An editor with a newer project version tries the one left once more.
		storage.set([...storage.keys()][0], "v1");
		await new StorageService().ensureMigrations();
		await new StorageService().ensureMigrations();
		expect(scans()).toBe(3);
		expect(migrate.mock.calls.map(([project]) => project.metadata.id)).toEqual(["copies", "server-hiccup", "server-hiccup"]);
	} finally {
		for (const spy of [legacy, sounds, exists, migrate, errors]) spy.mockRestore();
		for (const [key, descriptor] of originals) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else Reflect.deleteProperty(globalThis, key);
		}
	}
});

test("a project's mode is stored with it, listed, changed and cleared; an unknown one is left out", async () => {
	const id = "with-mode";
	await writeLegacy({ ...fixture(id), metadata: { ...fixture(id).metadata, mode: "creating" } });
	await writeLegacy({ ...fixture("odd-mode"), metadata: { ...fixture("odd-mode").metadata, mode: "dancing" } });
	const handleFetch: (...args: Parameters<typeof fetch>) => ReturnType<typeof fetch> = async (url, init) => {
		const relative = String(url);
		const req = new Request(`http://localhost${relative}`, init);
		const handle = req.method === "PUT" ? PUT : GET;
		return handle(req, { params: Promise.resolve({ slug: relative.split("/").slice(3) }) });
	};
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(Object.assign(handleFetch, { preconnect: fetch.preconnect }));
	try {
		const storage = new StorageService();
		const listed = async () => Object.fromEntries((await projectListStorage.loadProjectSummaries())
			.filter((project) => project.id === id || project.id === "odd-mode")
			.map((project) => [project.id, project.mode ?? null]));
		expect(await listed()).toEqual({ [id]: "creating", "odd-mode": null });
		const loaded = (await storage.loadProject({ id }))!.project;
		expect(loaded.metadata.mode).toBe("creating");
		// An editor save keeps it.
		await storage.saveProject({ project: { ...loaded, metadata: { ...loaded.metadata, name: "Saved" } } });
		expect(JSON.parse(await fs.readFile(projectPath(id), "utf8")).metadata).toMatchObject({ name: "Saved", mode: "creating" });

		expect((await storage.setProjectMode({ id, mode: "editing" }))?.mode).toBe("editing");
		expect(JSON.parse(await fs.readFile(projectPath(id), "utf8")).metadata.mode).toBe("editing");
		expect(await listed()).toEqual({ [id]: "editing", "odd-mode": null });

		await storage.setProjectMode({ id, mode: null });
		expect("mode" in JSON.parse(await fs.readFile(projectPath(id), "utf8")).metadata).toBe(false);
		expect(await listed()).toEqual({ [id]: null, "odd-mode": null });
	} finally {
		fetchSpy.mockRestore();
	}
});
