import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { outputLimit, resetOutputBudget, trimAgentOutputs } from "./output-budget";

let workspace = "";
afterEach(async () => {
	resetOutputBudget();
	if (workspace) await rm(workspace, { recursive: true, force: true });
});

/** A file of `bytes` bytes, or a folder of such files, written `age` seconds ago. */
async function put(file: string, sizes: number[], age: number) {
	const full = path.join(workspace, file);
	const when = new Date(Date.now() - age * 1000);
	if (sizes.length === 1 && path.extname(file)) {
		await mkdir(path.dirname(full), { recursive: true });
		await writeFile(full, Buffer.alloc(sizes[0]));
	} else {
		await mkdir(full, { recursive: true });
		for (const [index, bytes] of sizes.entries()) await writeFile(path.join(full, `${index}.jpg`), Buffer.alloc(bytes));
	}
	await utimes(full, when, when);
}
const list = async (folder: string) => (await readdir(path.join(workspace, folder)).catch(() => [] as string[])).sort();

test("the oldest agent pictures go until the rest fits the budget; the new one, staging and other folders stay", async () => {
	workspace = await mkdtemp(path.join(tmpdir(), "output-budget-"));
	await put("frames/old", [200, 200], 400);
	await put("frames/mid", [300], 300);
	await put("views/range.png", [200], 200);
	await put("frames/.staging/attempt", [5000], 500);
	await put("exports/final.mp4", [9000], 600);
	await put("reviews/review-1", [100], 0);
	// 1000 bytes of pictures over a 650-byte budget: the oldest folder goes, 600 bytes stay.
	expect(await trimAgentOutputs(workspace, "reviews/review-1", 650)).toEqual(["frames/old"]);
	expect(await list("frames")).toEqual([".staging", "mid"]);
	expect(await list("exports")).toEqual(["final.mp4"]);
	// The next publish is measured on its own: 900 bytes, so the next oldest goes.
	await put("views/next.png", [300], 0);
	expect(await trimAgentOutputs(workspace, "views/next.png", 650)).toEqual(["frames/mid"]);
	// What was just published stays even when it alone is over the budget.
	await put("views/huge.png", [2000], 0);
	expect((await trimAgentOutputs(workspace, "views/huge.png", 650)).sort()).toEqual(["reviews/review-1", "views/next.png", "views/range.png"]);
	expect(await list("views")).toEqual(["huge.png"]);
	// A budget of 0 keeps everything.
	await put("frames/kept", [100], 900);
	expect(await trimAgentOutputs(workspace, "frames/kept", 0)).toEqual([]);
	expect(await list("frames")).toEqual([".staging", "kept"]);
});

test("the budget comes from BOPENCUT_AGENT_OUTPUT_LIMIT_BYTES, 2 GB unless set to a whole number of bytes", () => {
	expect(outputLimit(undefined)).toBe(2_000_000_000);
	expect(outputLimit("")).toBe(2_000_000_000);
	expect(outputLimit("lots")).toBe(2_000_000_000);
	expect(outputLimit("-1")).toBe(2_000_000_000);
	expect(outputLimit("0")).toBe(0);
	expect(outputLimit("500000000")).toBe(500_000_000);
});
