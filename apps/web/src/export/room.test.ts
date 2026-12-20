import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { saveExport } from "@/agent/export-server";
import type { FreeSpace } from "@/media/convert-disk";
import { getExportFailure } from "./failure";
import { NoExportRoom, checkExportRoom, estimateExportBytes } from "./room";
import { handleExportRoom, noRoomFor } from "./room-server";

const MB = 1024 * 1024;
const signal = new AbortController().signal;
const noQuota = async () => ({ quotaBytes: null, usageBytes: null, headroomBytes: null, availableBytes: null });
const quotaLeft = (availableBytes: number) => async () => ({ quotaBytes: null, usageBytes: null, headroomBytes: null, availableBytes });

describe("export room", () => {
	test("estimates the size from the bitrate, the length and the sound", () => {
		expect(estimateExportBytes({ videoBitrate: 12_000_000, seconds: 60, sound: false })).toBe(90_000_000);
		expect(estimateExportBytes({ videoBitrate: 12_000_000, seconds: 60, sound: true })).toBe(92_880_000);
	});

	test("adds up what goes to one disk, and tells disks apart", async () => {
		const measure: FreeSpace = async (dir) => ({ free: 1000 * MB, drive: dir.startsWith("c") ? "c" : "d" });
		expect(await noRoomFor([{ dir: "c1", bytes: 500 * MB }, { dir: "d1", bytes: 500 * MB }], measure)).toBeNull();
		expect(await noRoomFor([{ dir: "c1", bytes: 500 * MB }, { dir: "c2", bytes: 500 * MB }], measure)).toEqual({ needed: 1100 * MB, free: 1000 * MB });
		expect(await noRoomFor([{ dir: "c1", bytes: 5000 * MB }], async () => null)).toBeNull();
	});

	test("the server counts the browser's copy and the saved or downloaded one", async () => {
		const asked: string[] = [];
		const measure: FreeSpace = async (dir) => { asked.push(dir); return { free: 150 * MB, drive: dir }; };
		const ask = async (query: string, host = "localhost:3000") =>
			(await handleExportRoom(new Request(`http://${host}/api/agent/export-room?${query}`, { headers: { host } }), "/work/exports", measure)).json();
		expect(await ask(`bytes=${40 * MB}`)).toEqual({ missing: { needed: 180 * MB, free: 150 * MB }, keep: false });
		// Room for the video and its saved copy, but not for keeping its frames too.
		expect(await ask(`bytes=${40 * MB}&saved`)).toEqual({ missing: null, keep: false });
		expect(await ask(`bytes=${10 * MB}&saved`)).toEqual({ missing: null, keep: true });
		// Frames a stopped export left are there already.
		expect(await ask(`bytes=${40 * MB}&saved&kept=${35 * MB}`)).toEqual({ missing: null, keep: true });
		expect(await ask(`bytes=${140 * MB}&saved&kept=${900 * MB}`)).toMatchObject({ keep: false });
		expect([...new Set(asked)]).toEqual([os.homedir(), "/work/exports"]);
		// A phone keeps the video itself: only the copy in the exports folder is written here.
		asked.length = 0;
		expect(await ask(`bytes=${40 * MB}`, "192.168.1.5:3000")).toEqual({ missing: null, keep: true });
		expect(asked).toEqual([]);
		expect((await handleExportRoom(new Request("http://localhost/api/agent/export-room?bytes=x"), "/e", measure)).status).toBe(400);
	});

	test("too little room stops the export with both numbers", async () => {
		const request = (async () => Response.json({ missing: { needed: 1800 * MB, free: 900 * MB } })) as unknown as typeof fetch;
		const error = await checkExportRoom({ bytes: 900 * MB, saved: true, hidden: false, signal, request, quota: noQuota }).catch((error) => error);
		expect(error).toBeInstanceOf(NoExportRoom);
		expect(error.message).toContain("1.8 GB of disk space, and 900 MB is free");
		expect(getExportFailure(error).issue).toEqual({ kind: "noRoom", needed: 1800 * MB, free: 900 * MB });
		const full = await checkExportRoom({ bytes: 900 * MB, saved: true, hidden: false, signal, request, quota: quotaLeft(10 * MB) }).catch((error) => error);
		expect(full.issue).toEqual({ kind: "noRoom", needed: 900 * MB, free: 10 * MB });
	});

	test("what cannot be told does not stop it, a cancel does", async () => {
		const options = { bytes: MB, saved: false, hidden: true, quota: noQuota };
		expect(await checkExportRoom({ ...options, signal, request: (async () => { throw new Error("offline"); }) as unknown as typeof fetch })).toEqual({ keep: true });
		expect(await checkExportRoom({ ...options, signal, request: (async () => Response.json({ missing: null, keep: false })) as unknown as typeof fetch })).toEqual({ keep: false });
		expect(await checkExportRoom({ ...options, signal, request: (async () => Response.json({ missing: null, keep: true })) as unknown as typeof fetch, quota: quotaLeft(1.5 * MB) })).toEqual({ keep: false });
		let asked = "";
		expect(await checkExportRoom({ ...options, signal, kept: 600_000, request: (async (url: string) => { asked = url; return Response.json({ missing: null, keep: true }); }) as unknown as typeof fetch, quota: quotaLeft(1.5 * MB) })).toEqual({ keep: true });
		expect(asked).toContain("&hidden&kept=600000");
		await checkExportRoom({ ...options, signal, request: (async () => new Response("no", { status: 404 })) as unknown as typeof fetch });
		await checkExportRoom({ ...options, signal, request: (async () => Response.json({ missing: null })) as unknown as typeof fetch, quota: async () => { throw new Error("no storage"); } });
		const cancelled = AbortSignal.abort(new Error("cancelled"));
		expect(checkExportRoom({ ...options, signal: cancelled, request: (async () => { throw new Error("aborted"); }) as unknown as typeof fetch })).rejects.toThrow("cancelled");
	});
});

describe("uploads a stopped server left", () => {
	let dir: string;
	beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), "export-parts-")); });
	afterEach(() => fs.rm(dir, { recursive: true, force: true }));

	test("the next save removes them, not a running one or the person's files", async () => {
		const old = `.${crypto.randomUUID()}.part`;
		const fresh = `.${crypto.randomUUID()}.part`;
		for (const name of [old, fresh, "notes.part"]) await fs.writeFile(path.join(dir, name), "x");
		const before = new Date(Date.now() - 2 * 60 * 60_000);
		await fs.utimes(path.join(dir, old), before, before);
		await fs.utimes(path.join(dir, "notes.part"), before, before);
		await saveExport({ dir, name: "clip", format: "mp4", body: new Blob(["video"]).stream() });
		expect((await fs.readdir(dir)).sort()).toEqual([fresh, "clip.mp4", "notes.part"].sort());
	});
});
