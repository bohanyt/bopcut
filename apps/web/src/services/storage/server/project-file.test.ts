import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { localizeErrorDetail } from "@/i18n/error-details";
import { createTranslator } from "@/i18n/translate";
import { withProjectLock } from "./files";
import { openProjectFile, PROJECT_FILE_CUT_OFF, ProjectFileError, projectFileStream } from "./project-file";
import { END_OF_ARCHIVE, entryHeader, padding, readTar } from "./tar";

let data: string;
const saved = process.env.BOPENCUT_DATA;
const ID = "p1";
const folder = (id = ID) => path.join(data, "projects", id);
const VIDEO = new Uint8Array(5 * 1024 * 1024).map((_, i) => (i * 7) % 251);

async function makeProject() {
	await rm(folder(), { recursive: true, force: true });
	await mkdir(path.join(folder(), "media", "_metadata"), { recursive: true });
	await mkdir(path.join(folder(), "media", "_removed"), { recursive: true });
	await mkdir(path.join(folder(), "versions"), { recursive: true });
	await writeFile(path.join(folder(), "project.json"), JSON.stringify({ metadata: { id: ID, name: "Trip / day 1" }, scenes: [{ tracks: { main: { elements: [{ mediaId: "m1" }] } } }] }));
	await writeFile(path.join(folder(), "media", "m1.mp4"), VIDEO);
	await writeFile(path.join(folder(), "media", "_metadata", "m1.json"), JSON.stringify({ name: "Clip", words: [{ text: "hi" }] }));
	// Removed for Undo as removeMedia does it: the details move, the file and its sound summary stay.
	await mkdir(path.join(folder(), "media", "_waveforms"), { recursive: true });
	await writeFile(path.join(folder(), "media", "_removed", "old.json"), JSON.stringify({ name: "Not for others", diskFile: "old.mp4" }));
	await writeFile(path.join(folder(), "media", "old.mp4"), "undo only");
	await writeFile(path.join(folder(), "media", "_waveforms", "old.0.bin"), "undo only");
	// Put back, with the note of its removal not cleared.
	await writeFile(path.join(folder(), "media", "_removed", "m1.json"), JSON.stringify({ name: "Clip", diskFile: "m1.mp4" }));
	// A save that was stopped before its file was in place.
	await writeFile(path.join(folder(), "project.json.0b1f3a52-7a35-4c1e-9f0e-0123456789ab.tmp"), "{");
	await writeFile(path.join(folder(), "versions", "1.json"), "{}");
}

async function filesOf(root: string): Promise<Record<string, string>> {
	const out: Record<string, string> = {};
	for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
		if (!entry.isFile()) continue;
		const file = path.join(entry.parentPath, entry.name);
		out[path.relative(root, file).split(path.sep).join("/")] = Buffer.from(await readFile(file)).toString("base64").slice(0, 40) + `:${(await readFile(file)).length}`;
	}
	return out;
}

/** What a project file holds of a folder: not the media removed for Undo, nor a write that never got to its place. */
const shared = (files: Record<string, string>) => Object.fromEntries(Object.entries(files).filter(([name]) => !name.startsWith("media/_removed/") && !/(^|\/)old\./.test(name) && !name.endsWith(".tmp")));
async function saveBytes(media = true) {
	const { size, stream, fileName } = await projectFileStream(ID, { media });
	const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
	return { size, bytes, fileName };
}
const streamOf = (bytes: Uint8Array, chunk = 65_536) => new ReadableStream<Uint8Array>({
	start(controller) {
		for (let at = 0; at < bytes.length; at += chunk) controller.enqueue(bytes.slice(at, at + chunk));
		controller.close();
	},
});
const leftovers = async () => (await readdir(path.join(data, "projects"))).filter((name) => name.startsWith("."));

beforeAll(async () => {
	data = await mkdtemp(path.join(os.tmpdir(), "project-file-"));
	process.env.BOPENCUT_DATA = data;
});
afterAll(async () => {
	if (saved === undefined) delete process.env.BOPENCUT_DATA;
	else process.env.BOPENCUT_DATA = saved;
	await rm(data, { recursive: true, force: true });
});
beforeEach(makeProject);

describe("a project as one file", () => {
	test("saved, deleted and opened again, it is the same project, and its size was known up front", async () => {
		const before = await filesOf(folder());
		const { size, bytes, fileName } = await saveBytes();
		expect(bytes.length).toBe(size);
		expect(fileName).toBe("Trip - day 1.bopcut");
		await rm(folder(), { recursive: true });
		// Chunks that cut headers and files anywhere.
		expect(await openProjectFile(streamOf(bytes, 777))).toEqual({ id: ID, name: "Trip / day 1", media: true });
		expect(await filesOf(folder())).toEqual(shared(before));
		expect(Object.keys(shared(before)).sort()).toEqual(["media/_metadata/m1.json", "media/m1.mp4", "project.json", "versions/1.json"]);
		expect(await leftovers()).toEqual([]);
	});

	test("without media it is small, and opens with the media to be found again", async () => {
		const { bytes } = await saveBytes(false);
		expect(bytes.length).toBeLessThan(10_000);
		await rm(folder(), { recursive: true });
		expect((await openProjectFile(streamOf(bytes))).media).toBe(false);
		expect(Object.keys(await filesOf(folder())).sort()).toEqual(["media/_metadata/m1.json", "project.json", "versions/1.json"]);
	});

	test("a project already here is never replaced; one deleted here can come back", async () => {
		const { bytes } = await saveBytes();
		const refused = await openProjectFile(streamOf(bytes)).catch((error) => error);
		expect(refused).toBeInstanceOf(ProjectFileError);
		expect(refused.status).toBe(409);
		expect(refused.message).toContain("already here");
		expect(await leftovers()).toEqual([]);
		await rm(folder(), { recursive: true });
		await mkdir(path.join(data, "migrated"), { recursive: true });
		await writeFile(path.join(data, "migrated", `${ID}.json`), JSON.stringify({ deleted: true }));
		await openProjectFile(streamOf(bytes));
		expect(await readdir(path.join(data, "migrated"))).toEqual([]);
	});

	test("a cut-off or damaged file is refused with a clear message and leaves nothing behind", async () => {
		const { bytes } = await saveBytes();
		await rm(folder(), { recursive: true });
		const cut = await openProjectFile(streamOf(bytes.slice(0, Math.floor(bytes.length / 2)))).catch((error) => error);
		expect(cut.message).toBe(PROJECT_FILE_CUT_OFF);
		const damaged = bytes.slice();
		damaged[700_000] ^= 0xff;
		const bad = await openProjectFile(streamOf(damaged)).catch((error) => error);
		expect(bad.message).toBe("media/m1.mp4 in the project file is damaged.");
		const noise = await openProjectFile(streamOf(new TextEncoder().encode("not a project".repeat(100)))).catch((error) => error);
		expect(noise).toBeInstanceOf(ProjectFileError);
		expect(await readdir(path.join(data, "projects"))).toEqual([]);
		// Each reason is told in the editor's language too (i18n/error-details).
		const id = createTranslator("id");
		for (const { message } of [cut, bad, noise]) expect(localizeErrorDetail(message, id)).not.toBe(message);
	});

	test("a project whose media file is already gone still opens again, and says how many are missing", async () => {
		await rm(path.join(folder(), "media", "m1.mp4"));
		const before = await filesOf(folder());
		const { bytes } = await saveBytes();
		await rm(folder(), { recursive: true });
		expect(await openProjectFile(streamOf(bytes))).toEqual({ id: ID, name: "Trip / day 1", media: true, missing: 1 });
		expect(await filesOf(folder())).toEqual(shared(before));
	});

	test("it waits for a save in progress, so the timeline and its media are of one moment", async () => {
		const before = await filesOf(folder());
		let saving!: Promise<{ bytes: Uint8Array }>;
		await withProjectLock(ID, async () => {
			saving = saveBytes();
			await rm(path.join(folder(), "versions", "1.json"));
			await new Promise((resolve) => setTimeout(resolve, 30));
			await writeFile(path.join(folder(), "versions", "1.json"), "{}");
		});
		const { bytes } = await saving;
		await rm(folder(), { recursive: true });
		await openProjectFile(streamOf(bytes));
		expect(await filesOf(folder())).toEqual(shared(before));
	});

	test("a file that would write outside the project folder is refused", async () => {
		const evil = new TextEncoder().encode("x");
		const parts = [entryHeader("project/../../escape.txt", 1), evil, new Uint8Array(padding(1)), END_OF_ARCHIVE];
		const bytes = new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer());
		await rm(folder(), { recursive: true });
		const refused = await openProjectFile(streamOf(bytes)).catch((error) => error);
		expect(refused.message).toContain("cannot be used");
		expect(await readdir(data)).not.toContain("escape.txt");
		expect(await leftovers()).toEqual([]);
	});
});

test("tar headers hold long paths and sizes of 8 GiB and more (pax)", async () => {
	const long = `project/${"a".repeat(150)}/${"b".repeat(80)}.json`;
	const header = entryHeader(long, 9 * 1024 ** 3);
	const seen: { path: string; size: number }[] = [];
	// The header alone: readTar stops at the missing content, after it read the entry.
	await readTar(streamOf(header), async (entry) => {
		seen.push(entry);
		throw new Error("enough");
	}).catch(() => {});
	expect(seen).toEqual([{ path: long, size: 9 * 1024 ** 3 }]);
});
