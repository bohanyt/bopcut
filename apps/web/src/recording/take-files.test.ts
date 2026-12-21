import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { crc32 } from "node:zlib";
import { scriptLines } from "@/agent/script-lines";
import { zipSize, zipStream } from "@/services/storage/server/zip";
import { TICKS_PER_SECOND } from "@/wasm/ticks";
import { planTakeFiles, type TakeClip, type TakeMedia } from "./take-files";

const SCRIPT = scriptLines("A01. One.\nA02. Two.\nA03. Three.\nA04. Four.");
const take = (id: string, name: string, seconds = 3): TakeMedia => ({ id, name, seconds, extension: ".wav" });
const clip = (mediaId: string, at: number, duration = 3, from = 0): TakeClip => ({ mediaId, at, duration, from });
const files = (media: TakeMedia[], clips: TakeClip[], lines = SCRIPT) => planTakeFiles({ lines, media, clips }).takes.map(({ file, mediaId }) => `${file}=${mediaId}`);

describe("which recording is saved for a line", () => {
	test("one file per line, by its code, in the order of the script", () => {
		const { takes, missing } = planTakeFiles({
			lines: SCRIPT,
			media: [take("b", "Voice 2 · A02"), take("a", "Voice 1 · A01", 2.5), take("m", "Night drive")],
			clips: [clip("b", 0), clip("a", 5, 2), clip("a", 7, 0.25, 2.25), clip("m", 0)],
		});
		expect(takes).toEqual([
			{ mediaId: "a", file: "A01.wav", lines: ["A01"], text: ["One."], name: "Voice 1 · A01", seconds: 2.5, parts: [{ at: 5, duration: 2, from: 0 }, { at: 7, duration: 0.25, from: 2.25 }] },
			{ mediaId: "b", file: "A02.wav", lines: ["A02"], text: ["Two."], name: "Voice 2 · A02", seconds: 3, parts: [{ at: 0, duration: 3, from: 0 }] },
		]);
		expect(missing).toEqual(["A03", "A04"]);
	});

	test("of two takes of a line, the one on the timeline; with none there, the last", () => {
		const twice = [take("old", "Rekaman 1 · A01"), take("new", "Voice 2 · A01")];
		expect(files(twice, [clip("old", 0)])).toEqual(["A01.wav=old"]);
		expect(files(twice, [])).toEqual(["A01.wav=new"]);
		// Both are heard: both are saved.
		expect(files(twice, [clip("new", 0), clip("old", 4)])).toEqual(["A01.wav=new", "A01-2.wav=old"]);
	});

	test("a take of several lines is one file, and stands for an older take of one of them", () => {
		const { takes, missing } = planTakeFiles({ lines: SCRIPT, media: [take("x", "Voice 1 · A02"), take("y", "Voice 2 · A01–A03")], clips: [clip("y", 0)] });
		expect(takes.map(({ file, text }) => [file, text])).toEqual([["A01-A03.wav", ["One.", "Two.", "Three."]]]);
		expect(missing).toEqual(["A04"]);
	});

	test("without a script, the takes that play are saved under their own names; other sounds never are", () => {
		const media = [take("a", "Rekaman 1"), take("b", "Rekaman 2"), take("c", "Voice over the hill"), take("d", "Voice 3 · B07")];
		expect(files(media, [clip("b", 0), clip("c", 0), clip("d", 4)], [])).toEqual(["Rekaman 2.wav=b", "B07.wav=d"]);
	});
});

describe("on disk", () => {
	const before = process.env.BOPENCUT_DATA;
	let root = "";
	const wav = (byte: number) => new Uint8Array(3000).fill(byte);
	const element = (mediaId: string, at: number) => ({ id: `c-${mediaId}`, type: "audio", sourceType: "upload", mediaId, name: mediaId, startTime: at * TICKS_PER_SECOND, duration: TICKS_PER_SECOND, trimStart: 0, trimEnd: 0 });
	const place = (...elements: unknown[]) => fs.writeFile(path.join(root, "data", "projects", "p1", "project.json"), JSON.stringify({
		metadata: { id: "p1", name: "My / film" }, scenes: [{ id: "s", isMain: true, tracks: { main: { elements: [] }, overlay: [], audio: [{ id: "a", type: "audio", elements }] } }],
	}));

	beforeAll(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), "takes-"));
		process.env.BOPENCUT_DATA = path.join(root, "data");
		const media = path.join(root, "data", "projects", "p1", "media");
		await fs.mkdir(path.join(media, "_metadata"), { recursive: true });
		await fs.mkdir(path.join(root, "ws", "scripts"), { recursive: true });
		await fs.writeFile(path.join(root, "ws", "scripts", "p1.txt"), "A01. Satu.\nA02. Dua.\n");
		for (const [id, name, byte] of [["one", "Voice 1 · A01", 1], ["again", "Voice 2 · A01", 2], ["two", "Voice 3 · A02", 3]] as const) {
			await fs.writeFile(path.join(media, `${id}.wav`), wav(byte));
			await fs.writeFile(path.join(media, "_metadata", `${id}.json`), JSON.stringify({ id, name, type: "audio", diskFile: `${id}.wav`, duration: 1 }));
		}
		await place(element("one", 0), element("two", 2));
	});
	afterAll(async () => {
		if (before === undefined) delete process.env.BOPENCUT_DATA;
		else process.env.BOPENCUT_DATA = before;
		await fs.rm(root, { recursive: true, force: true });
	});

	test("save-takes writes each line's recording and the list, and clears what it wrote before", async () => {
		const { saveTakes } = await import("./take-files-server");
		const where = { workspace: path.join(root, "ws"), projectId: "p1" };
		const { folder, takes, missing } = await saveTakes(where);
		expect(folder).toBe(path.join(root, "ws", "takes", "p1"));
		expect([takes.map(({ file, parts }) => [file, parts[0].at]), missing]).toEqual([[["A01.wav", 0], ["A02.wav", 2]], []]);
		expect(new Uint8Array(await fs.readFile(path.join(folder, "A01.wav")))).toEqual(wav(1));
		expect(JSON.parse(await fs.readFile(path.join(folder, "takes.json"), "utf8"))).toEqual({ version: 1, project: { id: "p1", name: "My / film" }, takes, missing });
		// The other take of A01 goes on the timeline, A02 is gone; a file of the person's stays.
		await fs.writeFile(path.join(folder, "mine.txt"), "x");
		await place(element("again", 0));
		await fs.rm(path.join(root, "data", "projects", "p1", "media", "_metadata", "two.json"));
		expect((await saveTakes(where)).missing).toEqual(["A02"]);
		expect((await fs.readdir(folder)).sort()).toEqual(["A01.wav", "mine.txt", "takes.json"]);
		expect(new Uint8Array(await fs.readFile(path.join(folder, "A01.wav")))).toEqual(wav(2));
		await expect(saveTakes({ ...where, projectId: "nope" })).rejects.toThrow("No such project.");
	});

	test("the person's download is a zip named after the project, and the project stays as it was", async () => {
		const { takesZip } = await import("./take-files-server");
		await place(element("one", 0));
		const project = path.join(root, "data", "projects", "p1", "project.json"), stored = await fs.readFile(project, "utf8");
		const { fileName, size, stream } = await takesZip({ workspace: path.join(root, "ws"), projectId: "p1" });
		expect(fileName).toBe("My - film takes.zip");
		expect((await new Response(stream).arrayBuffer()).byteLength).toBe(size);
		expect(await fs.readFile(project, "utf8")).toBe(stored);
		await fs.mkdir(path.join(root, "data", "projects", "p2"), { recursive: true });
		await fs.writeFile(path.join(root, "data", "projects", "p2", "project.json"), JSON.stringify({ metadata: { id: "p2", name: "Empty" }, scenes: [] }));
		await expect(takesZip({ workspace: path.join(root, "ws"), projectId: "p2" })).rejects.toThrow("no takes yet");
	});

	test("the zip has the size it says, and any program opens it", async () => {
		const file = path.join(root, "a.wav");
		await fs.writeFile(file, wav(7));
		const entries = [{ path: "takes.json", bytes: new TextEncoder().encode("{}") }, { path: "Suara é.wav", file, size: 3000 }];
		const bytes = Buffer.from(await new Response(zipStream(entries, new Date(2026, 11, 22, 3, 4, 6))).arrayBuffer());
		expect(bytes.length).toBe(zipSize(entries));
		// Read back by the list at its end, as an unzip program does.
		const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
		expect(bytes.readUInt16LE(end + 10)).toBe(2);
		let at = bytes.readUInt32LE(end + 16);
		const read: Record<string, Buffer> = {};
		for (let i = 0; i < 2; i++) {
			const name = bytes.subarray(at + 46, at + 46 + bytes.readUInt16LE(at + 28)).toString("utf8");
			const local = bytes.readUInt32LE(at + 42), size = bytes.readUInt32LE(at + 24);
			expect(bytes.readUInt32LE(local)).toBe(0x04034b50);
			const start = local + 30 + bytes.readUInt16LE(local + 26);
			read[name] = bytes.subarray(start, start + size);
			expect(crc32(read[name])).toBe(bytes.readUInt32LE(at + 16));
			at += 46 + bytes.readUInt16LE(at + 28);
		}
		expect(Object.keys(read)).toEqual(["takes.json", "Suara é.wav"]);
		expect(new Uint8Array(read["Suara é.wav"])).toEqual(wav(7));
		// And by one, where this computer has it.
		const zip = path.join(root, "t.zip");
		await fs.writeFile(zip, bytes);
		try { execFileSync("unzip", ["-v"], { stdio: "ignore" }); } catch { return; }
		expect(execFileSync("unzip", ["-t", zip], { stdio: ["ignore", "pipe", "pipe"] }).toString()).toContain("No errors detected");
	});
});
