import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DELETE, GET, POST, PUT } from "../../../app/api/storage/[...slug]/route";
import type { ProjectVersion, VersionKind } from "../types";
import { EARLIER_DAYS, LATEST_VERSIONS } from "../version-limits";
import { deleteVersion, keepVersion, listVersions, noteDraft, openVersion, versionsToKeep } from "./versions";

let root: string;
const previous = process.env.BOPENCUT_DATA;
beforeAll(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "bopencut-versions-"));
	process.env.BOPENCUT_DATA = root;
});
afterAll(async () => {
	if (previous === undefined) delete process.env.BOPENCUT_DATA;
	else process.env.BOPENCUT_DATA = previous;
	await fs.rm(root, { recursive: true, force: true });
});

const dir = (id: string) => path.join(root, "projects", id);
const copies = async (id: string) => (await fs.readdir(path.join(dir(id), "versions"))).filter((name) => name.endsWith(".gz")).sort();
/** A stored project with `clips` clips on its main track; `mediaId` is what they show. */
async function store(id: string, clips: number, mediaId?: string) {
	await fs.mkdir(dir(id), { recursive: true });
	await fs.writeFile(path.join(dir(id), "project.json"), JSON.stringify({
		version: 1, metadata: { id, name: id, duration: clips * 100 },
		scenes: [{ id: "main", tracks: { main: { elements: Array.from({ length: clips }, (_, i) => ({ id: `e${i}`, type: "video", ...(mediaId && { mediaId }) })) }, overlay: [{ elements: [{ id: "text", type: "text" }] }], audio: [] } }],
	}));
}
const call = (url: string, method = "GET", body?: unknown) => {
	const slug = url.split("?")[0].split("/").map(decodeURIComponent);
	const run = { GET, POST, DELETE, PUT }[method]!;
	return run(new Request(`http://127.0.0.1:3021/api/storage/${url}`, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) }), { params: Promise.resolve({ slug }) });
};

describe("earlier versions of a project", () => {
	test("keep the stored timeline with its length and clips, and give it back", async () => {
		await store("keep", 2);
		const kept = await keepVersion("keep", { kind: "draft", label: "  Cut\n the  pauses ", now: () => Date.parse("2026-12-01T10:00:00Z") });
		expect(kept).toEqual({ made: true, version: { id: "1796119200000-draft", at: "2026-12-01T10:00:00.000Z", kind: "draft", label: "Cut the pauses", duration: 200, clips: 3, revision: expect.any(String) } });
		await store("keep", 5);
		expect((await openVersion("keep", kept!.version.id))?.scenes[0].tracks.main.elements).toHaveLength(2);
		expect(await listVersions("keep")).toEqual([kept!.version]);
		expect(await keepVersion("no-such-project", { kind: "draft" })).toBeNull();
		expect(await openVersion("keep", "1796119200001-draft")).toBeNull();
	});

	test("the same timeline is not kept twice in a row, and shows the reason that says more", async () => {
		await store("same", 1);
		const first = await keepVersion("same", { kind: "draft", label: "One" });
		expect(await keepVersion("same", { kind: "draft", label: "Two" })).toEqual({ made: false, version: first!.version });
		expect((await keepVersion("same", { kind: "export", label: "out.mp4" }))).toMatchObject({ made: false, version: { at: first!.version.at, kind: "export", label: "out.mp4" } });
		expect((await keepVersion("same", { kind: "restore" }))?.version.kind).toBe("export");
		// The file name does not become the person's name for it; saving again without a name keeps theirs.
		expect((await keepVersion("same", { kind: "saved" }))?.version).not.toHaveProperty("label");
		expect((await keepVersion("same", { kind: "saved", label: "Good one" }))?.version.label).toBe("Good one");
		expect((await keepVersion("same", { kind: "saved" }))?.version.label).toBe("Good one");
		expect((await keepVersion("same", { kind: "export", label: "again.mp4" }))?.version).toMatchObject({ kind: "saved", label: "Good one" });
		const [saved, ...others] = await listVersions("same");
		expect([others, await copies("same")]).toEqual([[], [`${saved.id}.json.gz`]]);
		// The draft that made the copy can no longer drop it, and it stays saved when the index is lost.
		expect(await deleteVersion("same", first!.version.id)).toBe(false);
		expect(await openVersion("same", saved.id)).not.toBeNull();
		await fs.rm(path.join(dir("same"), "versions", "index.json"));
		expect(await listVersions("same")).toMatchObject([{ id: saved.id, kind: "saved" }]);
	});

	test("an applied draft is noted on the copy it started from, also one that was there already", async () => {
		const draft = { at: "2026-12-01T12:00:00.000Z", changes: 3 };
		await store("noted", 1);
		const exported = (await keepVersion("noted", { kind: "export", label: "out.mp4" }))!.version;
		const started = (await keepVersion("noted", { kind: "draft", label: "Cut" }))!;
		expect(started).toEqual({ made: false, version: exported });
		expect(await noteDraft("noted", started.version.id, draft)).toBe(true);
		expect(await listVersions("noted")).toEqual([{ ...exported, draft }]);
		expect(await noteDraft("noted", "1796119200000-draft", draft)).toBe(false);
		// That draft was undone and the project saved as it was: it left nothing.
		expect((await keepVersion("noted", { kind: "saved" }))!.version).not.toHaveProperty("draft");
	});

	test("kept in one millisecond, or after the clock was set back, versions still sort and keep their own files", async () => {
		const ids: string[] = [];
		for (const [i, at] of [5_000_000_000_000, 5_000_000_000_000, 4_000_000_000_000].entries()) {
			await store("clock", i + 1);
			ids.unshift((await keepVersion("clock", { kind: "draft", now: () => at }))!.version.id);
		}
		expect(ids).toEqual(["5000000000002-draft", "5000000000001-draft", "5000000000000-draft"]);
		expect((await listVersions("clock")).map(({ id }) => id)).toEqual(ids);
	});

	test("many drafts in one afternoon push out neither yesterday nor what the person saved", () => {
		const version = (day: number, minute: number, kind: VersionKind = "draft"): ProjectVersion => {
			const at = new Date(2026, 10, day, 12, minute);
			return { id: `${at.getTime()}-${kind}`, at: at.toISOString(), kind, duration: 0, clips: 0, revision: "" };
		};
		const today = Array.from({ length: 40 }, (_, i) => version(28, 59 - i));
		const before = Array.from({ length: 20 }, (_, i) => [version(27 - i, 30), version(27 - i, 10)]).flat();
		const saved = version(1, 0, "saved");
		const kept = versionsToKeep([...today, ...before, saved]);
		expect(kept.slice(0, LATEST_VERSIONS)).toEqual(today.slice(0, LATEST_VERSIONS));
		// The last one of each earlier day, then the one the person saved long ago.
		expect(kept.slice(LATEST_VERSIONS)).toEqual([...before.filter((_, i) => i % 2 === 0).slice(0, EARLIER_DAYS), saved]);
	});

	test("copies that no longer stay are deleted from the disk", async () => {
		for (let i = 0; i < LATEST_VERSIONS + 3; i++) {
			await store("prune", i + 1);
			await keepVersion("prune", { kind: i === 0 ? "saved" : "draft", now: () => 5_000_000_000_000 + i });
		}
		const listed = (await listVersions("prune")).map(({ id }) => `${id}.json.gz`).sort();
		expect(listed).toHaveLength(LATEST_VERSIONS + 1);
		expect(listed[0]).toBe("5000000000000-saved.json.gz");
		expect(await copies("prune")).toEqual(listed);
	});

	test("a lost or damaged index is made again from the copies, without one that cannot be read", async () => {
		await store("index", 1);
		const first = (await keepVersion("index", { kind: "saved", label: "Mine", now: () => 5_000_000_000_000 }))!.version;
		await store("index", 2);
		const second = (await keepVersion("index", { kind: "draft", now: () => 5_000_000_000_001 }))!.version;
		const folder = path.join(dir("index"), "versions");
		await fs.writeFile(path.join(folder, "5000000000002-draft.json.gz"), "broken");
		await fs.writeFile(path.join(folder, "index.json"), "{");
		const { label: _label, ...unnamed } = first;
		expect(await listVersions("index")).toEqual([second, unnamed]);
	});

	test("media removed a moment ago come back with the version that uses them", async () => {
		await store("media", 1, "m1");
		const metadata = { id: "m1", fileName: "a.mp4", fileType: "video/mp4" };
		const media = "projects/media/media/m1";
		const put = await PUT(new Request(`http://127.0.0.1:3021/api/storage/${media}`, { method: "PUT", body: "video", headers: { "x-media-metadata": encodeURIComponent(JSON.stringify(metadata)) } }), { params: Promise.resolve({ slug: media.split("/") }) });
		expect(put.ok).toBe(true);
		expect((await call(media, "POST", { id: "m1", name: "a.mp4", type: "video", fileName: "a.mp4", fileType: "video/mp4" })).ok).toBe(true);
		const { version } = (await keepVersion("media", { kind: "draft" }))!;
		await store("media", 0);
		expect((await DELETE(new Request(`http://127.0.0.1:3021/api/storage/${media}`, { method: "DELETE", headers: { "X-Media-Preserve-For-Undo": "1" } }), { params: Promise.resolve({ slug: media.split("/") }) })).ok).toBe(true);
		const listed = async () => (await (await call("projects/media/media")).json()) as { id: string }[];
		// Only looked at, it puts nothing back.
		expect((await (await call(`projects/media/versions/${version.id}`)).json()).scenes[0].tracks.main.elements).toHaveLength(1);
		expect(JSON.stringify(await listed())).not.toContain("m1");
		await openVersion("media", version.id);
		expect(JSON.stringify(await listed())).toContain("m1");
	});

	test("the changes of a draft that staged edits for review are kept as long as the version from before it", async () => {
		const ask = (note: string) => call(`projects/staged/versions?staged=${note}`);
		const note = (versionId: string, notes: string[], changes: string) => noteDraft("staged", versionId, { at: new Date(0).toISOString(), changes: 1, staged: { notes, changes } });
		await store("staged", 1);
		const { version } = (await keepVersion("staged", { kind: "draft" }))!;
		expect(await note("1796119200000-draft", ["n1"], "{}")).toBe(false);
		expect(await note(version.id, ["n1", "n2"], "{\"ops\":[]}")).toBe(true);
		expect(await (await ask("n2")).json()).toMatchObject({ project: { metadata: { id: "staged" } }, changes: "{\"ops\":[]}" });
		expect((await ask("n3")).status).toBe(404);
		expect(await copies("staged")).toEqual([`${version.id}.changes.gz`, `${version.id}.json.gz`]);
		// The draft was undone and the project saved as it was: its changes go, the copy stays.
		const saved = (await keepVersion("staged", { kind: "saved" }))!.version;
		expect(saved).not.toHaveProperty("staged");
		expect([await copies("staged"), (await ask("n1")).status]).toEqual([[`${saved.id}.json.gz`], 404]);
		// So do those of a draft that started from the saved copy, once it is saved again.
		await note(saved.id, ["n3"], "{}");
		expect((await keepVersion("staged", { kind: "saved" }))!.version).toEqual(saved);
		expect(await copies("staged")).toEqual([`${saved.id}.json.gz`]);
		await store("staged", 2);
		const next = (await keepVersion("staged", { kind: "draft" }))!.version;
		await note(next.id, ["n4"], "{}");
		await deleteVersion("staged", next.id);
		expect(await copies("staged")).toEqual([`${saved.id}.json.gz`]);
	});

	test("over HTTP: list, keep, open and delete, and what is refused", async () => {
		await store("http", 1);
		expect(await (await call("projects/http/versions")).json()).toEqual({ versions: [] });
		const kept = await (await call("projects/http/versions", "POST", { kind: "saved", label: "Mine" })).json();
		expect(kept).toMatchObject({ made: true, version: { kind: "saved", label: "Mine", clips: 2 } });
		const url = `projects/http/versions/${kept.version.id}`;
		expect(await (await call("projects/http/versions")).json()).toEqual({ versions: [kept.version] });
		expect((await (await call(url, "POST")).json()).metadata.id).toBe("http");
		expect((await call("projects/http/versions", "POST", { kind: "other" })).status).toBe(400);
		expect((await call("projects/http/versions/1796119200001-draft")).status).toBe(404);
		expect((await call("projects/none/versions", "POST", { kind: "draft" })).status).toBe(404);
		expect((await call("projects/http/versions/..%2F..%2Fproject", "POST")).status).toBe(404);
		expect((await call(url, "DELETE")).status).toBe(200);
		expect((await call(url, "DELETE")).status).toBe(404);
		expect((await call(url, "POST")).status).toBe(404);
		expect(await copies("http")).toEqual([]);
		expect(await deleteVersion("http", kept.version.id)).toBe(false);
	});
});
