import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ownedJobName } from "@/agent/job-scratch";
import { RetrievalError } from "@/retrieval/server-errors";
import {
	CONVERT_RESERVE_BYTES, convertScratch, convertSpaceProblem, diskFilled, type FreeSpace, freeSpace, isDiskFull, notEnoughSpace, recoverConvertScratch,
} from "./convert-disk";

const MIB = 1024 * 1024;
/** Drives by folder: each folder's drive and its free bytes. */
const drives = (spaces: Record<string, { drive: string; free: number } | null>): FreeSpace => async (dir) => spaces[dir] ?? null;

describe("room for a conversion (#1609)", () => {
	test("the file must fit on the scratch drive with 2 GiB to spare; the data drive keeps the reserve too, counted once on one drive", async () => {
		const size = 3000 * MIB;
		const one = (free: number) => drives({ scratch: { drive: "C", free }, data: { drive: "C", free } });
		expect(await convertSpaceProblem({ size, scratchRoot: "scratch", data: "data", measure: one(size + CONVERT_RESERVE_BYTES) })).toBeNull();
		expect(await convertSpaceProblem({ size, scratchRoot: "scratch", data: "data", measure: one(size + CONVERT_RESERVE_BYTES - 1) }))
			.toBe(notEnoughSpace(size + CONVERT_RESERVE_BYTES - 1, size + CONVERT_RESERVE_BYTES));
		expect(notEnoughSpace(4000 * MIB, 5048 * MIB)).toBe("Not enough free disk space to convert this file: 5048 MB needed, 4000 MB free. Free some space, then import again.");

		// Two drives: a full data drive is said even when the scratch drive has room.
		const two = drives({ scratch: { drive: "C", free: 100_000 * MIB }, data: { drive: "D", free: 1000 * MIB } });
		expect(await convertSpaceProblem({ size, scratchRoot: "scratch", data: "data", measure: two })).toBe(notEnoughSpace(1000 * MIB, CONVERT_RESERVE_BYTES));
		// A drive that cannot be measured is not checked.
		expect(await convertSpaceProblem({ size, scratchRoot: "scratch", data: "data", measure: drives({}) })).toBeNull();
	});

	test("the free space of a folder not made yet is that of its drive", async () => {
		const space = await freeSpace(path.join(os.tmpdir(), `not-made-${randomUUID()}`, "deeper"));
		expect(space?.free).toBeGreaterThan(0);
		expect(space?.drive).toBe((await freeSpace(os.tmpdir()))?.drive);
	});

	test("a full disk is known from Node's error and from FFmpeg's", () => {
		expect(isDiskFull(Object.assign(new Error("write failed"), { code: "ENOSPC" }))).toBe(true);
		expect(isDiskFull(Object.assign(new Error("quota"), { code: "EDQUOT" }))).toBe(true);
		expect(isDiskFull(new RetrievalError("ffmpeg failed: [out#0/webm] Error writing trailer: No space left on device"))).toBe(true);
		expect(isDiskFull(new RetrievalError("ffmpeg failed: Invalid data found when processing input"))).toBe(false);
		expect(isDiskFull(Object.assign(new Error("gone"), { code: "ENOENT" }))).toBe(false);
		expect(diskFilled(512 * MIB)).toBe("The disk filled up while the file was converted (512 MB free). Free some space, then import again.");
		expect(diskFilled(null)).toBe("The disk filled up while the file was converted. Free some space, then import again.");
	});
});

describe("the scratch of conversions (#1609)", () => {
	test("each conversion gets its own folder; one left by a server that is gone is removed, one of a running server stays", async () => {
		const legacyDir = await fs.mkdtemp(path.join(os.tmpdir(), "convert-legacy-test-"));
		const root = await fs.mkdtemp(path.join(os.tmpdir(), "convert-scratch-test-"));
		try {
			// A process that has ended: its folder was left by a crash.
			const ended = spawnSync(process.execPath, ["-e", ""]).pid!;
			const owned = (id: string, pid: number) => ownedJobName(id).replace(/\.\d+$/, `.${pid}`);
			const crashed = path.join(root, owned(`convert-${randomUUID()}`, ended));
			const running = path.join(root, owned(`gif-${randomUUID()}`, process.ppid));
			const other = path.join(root, "kept-by-someone-else");
			for (const dir of [crashed, running, other]) await fs.mkdir(dir);
			await fs.writeFile(path.join(crashed, "in"), "half a recording");

			// Older unnamed folders: one untouched for two days goes, a fresh one and any other folder stay.
			const stale = path.join(legacyDir, "oc-convert-Ab12Cd");
			const fresh = path.join(legacyDir, "oc-gif-Zx98Yw");
			const unrelated = path.join(legacyDir, "oc-other-Ab12Cd");
			for (const dir of [stale, fresh, unrelated]) await fs.mkdir(dir);
			const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60_000);
			await fs.utimes(stale, twoDaysAgo, twoDaysAgo);
			await fs.utimes(unrelated, twoDaysAgo, twoDaysAgo);

			await recoverConvertScratch(root, { legacyDir });
			expect(existsSync(stale)).toBe(false);
			expect(existsSync(fresh)).toBe(true);
			expect(existsSync(unrelated)).toBe(true);
			const made = await convertScratch("gif", root);
			expect(path.dirname(made)).toBe(root);
			expect(path.basename(made)).toMatch(new RegExp(`^gif-[a-f0-9-]{36}\\.[a-f0-9]{16}\\.${process.pid}$`));
			expect(existsSync(crashed)).toBe(false);
			expect(existsSync(running)).toBe(true);
			expect(existsSync(other)).toBe(true);
			expect(await convertScratch("convert", root)).not.toBe(made);
		} finally {
			await fs.rm(root, { recursive: true, force: true });
			await fs.rm(legacyDir, { recursive: true, force: true });
		}
	});
});
