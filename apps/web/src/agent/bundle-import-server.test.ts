import { afterAll, beforeAll, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { importBundle, importedBundleResponse, importReportResponse, importRequestResponse, readBundleFile } from "./bundle-import-server";
import type { RunningBrowser } from "./hidden-browser";

let root: string;
beforeAll(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), "bundle-import-")); });
afterAll(async () => { await fs.rm(root, { recursive: true, force: true }); });

const bundle = (name: string) => ({ name, width: 1080, height: 1920, assets: [], main: [], audio: [], overlay: [] });
const origin = "http://127.0.0.1:3000";
/** The project ID the page answers for its bundle (an ID has no spaces). */
const id = (page: { bundle: Record<string, unknown> }) => `p-${String(page.bundle.name).replace(/\s+/g, "-")}`;
type Page = { url: string; profile: string; key: string; bundle: Record<string, unknown>; stopped: boolean; send(body: object): Promise<Response>; close(): void };

/** A hidden browser that reads its bundle as the import page does; `act` answers for it. */
function browsers(act: (page: Page) => void | Promise<void> = (page) => void page.send({ projectId: id(page), name: page.bundle.name })) {
	const pages: Page[] = [];
	const launch = (url: string, profile: string): RunningBrowser => {
		let close!: () => void;
		const exited = new Promise<void>((resolve) => { close = resolve; });
		const key = new URL(url).pathname.split("/").at(-1)!;
		const page: Page = {
			url, profile, key, bundle: {}, stopped: false, close,
			send: (body) => importReportResponse(new Request(`${origin}/api/agent/import/${key}`, { method: "POST", body: JSON.stringify(body) }), key),
		};
		pages.push(page);
		void (async () => {
			await Promise.resolve();
			page.bundle = await importedBundleResponse(key).json();
			await act(page);
		})();
		return { exited, stop: async () => { page.stopped = true; close(); } };
	};
	return { pages, launch };
}

test("a bundle becomes a project in a hidden browser of its own, which reports its progress and closes", async () => {
	const stages: string[] = [];
	const { pages, launch } = browsers(async (page) => {
		await page.send({ stage: "Saving media 1 of 1" });
		await page.send({ projectId: "p1", name: "Part 1" });
	});
	const result = await importBundle({ bundle: bundle("Part 1"), origin, launch, profileRoot: root, stage: (stage) => stages.push(stage) });
	expect(result).toEqual({ projectId: "p1", name: "Part 1" });
	expect(pages).toHaveLength(1);
	expect(pages[0].url).toMatch(/^http:\/\/127\.0\.0\.1:3000\/agent\/import\/[0-9a-f-]{36}$/);
	expect(pages[0].profile).toBe(path.join(root, ".import-browser"));
	expect(pages[0].bundle).toMatchObject({ name: "Part 1" });
	expect(stages).toEqual(["opening the hidden browser", "Saving media 1 of 1"]);
	expect(pages[0].stopped).toBe(true);
	// Done: its bundle is no longer served.
	expect(importedBundleResponse(pages[0].key).status).toBe(404);
});

test("bundles sent back to back wait their turn and each is imported as itself", async () => {
	const release: (() => void)[] = [];
	const { pages, launch } = browsers(async (page) => {
		await new Promise<void>((resolve) => release.push(resolve));
		await page.send({ projectId: id(page), name: page.bundle.name });
	});
	const waiting: string[] = [];
	const first = importBundle({ bundle: bundle("Part 1"), origin, launch, profileRoot: root });
	const second = importBundle({ bundle: bundle("Part 2"), origin, launch, profileRoot: root, stage: (stage) => waiting.push(stage) });
	await new Promise((resolve) => setTimeout(resolve, 20));
	// One hidden browser at a time.
	expect(pages.map((page) => page.bundle.name)).toEqual(["Part 1"]);
	expect(waiting[0]).toBe("waiting for 1 import ahead");
	release.shift()!();
	expect(await first).toEqual({ projectId: "p-Part-1", name: "Part 1" });
	await new Promise((resolve) => setTimeout(resolve, 20));
	release.shift()!();
	expect(await second).toEqual({ projectId: "p-Part-2", name: "Part 2" });
	expect(pages.map((page) => [page.bundle.name, page.stopped])).toEqual([["Part 1", true], ["Part 2", true]]);
	expect(pages[0].key).not.toBe(pages[1].key);
});

test("a failed import, a browser that closes, a timeout and a cancel each say why, and the next import still runs", async () => {
	const failed = browsers((page) => void page.send({ error: "Failed to read asset: media/a.mp4" }));
	await expect(importBundle({ bundle: bundle("Bad"), origin, launch: failed.launch, profileRoot: root })).rejects.toThrow("Failed to read asset");
	const closed = browsers((page) => page.close());
	await expect(importBundle({ bundle: bundle("Closed"), origin, launch: closed.launch, profileRoot: root })).rejects.toThrow("closed before the import finished");
	const invalid = browsers((page) => void page.send({ projectId: "not an id" }));
	await expect(importBundle({ bundle: bundle("Invalid"), origin, launch: invalid.launch, profileRoot: root })).rejects.toThrow("without a valid project ID");
	const silent = browsers(() => {});
	await expect(importBundle({ bundle: bundle("Slow"), origin, launch: silent.launch, profileRoot: root, timeoutMs: 30 })).rejects.toThrow("took longer");
	expect(silent.pages[0].stopped).toBe(true);
	// Cancelled while it waits for another import: it leaves the line, and the one after it runs.
	let finish = () => {};
	const held = browsers(async (page) => {
		await new Promise<void>((resolve) => { finish = resolve; });
		await page.send({ projectId: "p-held", name: "Held" });
	});
	const running = importBundle({ bundle: bundle("Held"), origin, launch: held.launch, profileRoot: root });
	const cancel = new AbortController();
	const cancelled = importBundle({ bundle: bundle("Cancelled"), origin, launch: held.launch, profileRoot: root, signal: cancel.signal });
	cancel.abort(new Error("Cancelled by the MCP client."));
	await expect(cancelled).rejects.toThrow("Cancelled by the MCP client.");
	const after = browsers();
	const next = importBundle({ bundle: bundle("Next"), origin, launch: after.launch, profileRoot: root });
	await new Promise((resolve) => setTimeout(resolve, 20));
	finish();
	expect(await running).toMatchObject({ projectId: "p-held" });
	expect(await next).toMatchObject({ projectId: "p-Next" });
	expect(held.pages.map((page) => page.bundle.name)).toEqual(["Held"]);
});

test("a bundle file is read from under AGENT_FILES_ROOT and checked", async () => {
	await fs.mkdir(path.join(root, "bundle"), { recursive: true });
	await fs.writeFile(path.join(root, "bundle", "part-2.json"), JSON.stringify(bundle("Part 2")));
	await fs.writeFile(path.join(root, "bundle", "broken.json"), "{");
	await fs.writeFile(path.join(root, "bundle", "no-assets.json"), JSON.stringify({ name: "x" }));
	expect(await readBundleFile(root, "bundle/part-2.json")).toMatchObject({ name: "Part 2" });
	await expect(readBundleFile(root, "../outside.json")).rejects.toThrow("No bundle file");
	await expect(readBundleFile(root, path.join(root, "bundle", "part-2.json"))).rejects.toThrow("relative to AGENT_FILES_ROOT");
	await expect(readBundleFile(root, "bundle/broken.json")).rejects.toThrow("not valid JSON");
	await expect(readBundleFile(root, "bundle/no-assets.json")).rejects.toThrow("needs assets");
});

test("the CLI's import takes the bundle or its path and answers with the project", async () => {
	const { launch } = browsers();
	const request = (body: unknown) => importRequestResponse(new Request(`${origin}/api/agent/cli/import`, { method: "POST", body: JSON.stringify(body) }),
		{ filesRoot: root, launch, profileRoot: root });
	expect(await (await request({ path: "bundle/part-2.json" })).json()).toEqual({ projectId: "p-Part-2", name: "Part 2" });
	expect(await (await request({ bundle: bundle("Inline") })).json()).toEqual({ projectId: "p-Inline", name: "Inline" });
	expect((await request({})).status).toBe(400);
	expect((await request({ bundle: bundle("x"), path: "bundle/part-2.json" })).status).toBe(400);
	expect(await (await request({ bundle: { name: "x" } })).json()).toEqual({ error: "The bundle needs assets: a list, empty when it has no media." });
});

test("an import stopped halfway deletes what its page saved; the project it reports must be a new one", async () => {
	const data = process.env.BOPENCUT_DATA;
	process.env.BOPENCUT_DATA = root;
	const folder = (id: string) => path.join(root, "projects", id);
	const exists = (file: string) => fs.stat(file).then(() => true, () => false);
	try {
		// Cancelled after the page saved media: the half-made project goes.
		let saved = () => {};
		const ready = new Promise<void>((resolve) => { saved = resolve; });
		const halfway = browsers(async (page) => {
			expect((await page.send({ creating: "half-1" })).status).toBe(200);
			await fs.mkdir(path.join(folder("half-1"), "media"), { recursive: true });
			await fs.writeFile(path.join(folder("half-1"), "media", "a.bin"), "x");
			saved();
		});
		const cancel = new AbortController();
		const running = importBundle({ bundle: bundle("Half"), origin, launch: halfway.launch, profileRoot: root, signal: cancel.signal });
		await ready;
		cancel.abort(new Error("Cancelled by the MCP client."));
		await expect(running).rejects.toThrow("Cancelled by the MCP client.");
		expect(await exists(folder("half-1"))).toBe(false);
		// A page that failed deleted what it saved; what it could not delete goes, and nothing more is written.
		const failed = browsers(async (page) => {
			await page.send({ creating: "failed-1" });
			await page.send({ error: "Failed to read asset: media/a.mp4" });
		});
		await expect(importBundle({ bundle: bundle("Failed"), origin, launch: failed.launch, profileRoot: root })).rejects.toThrow("Failed to read asset");
		expect(await exists(path.join(root, "migrated", "failed-1.json"))).toBe(false);
		const stuck = browsers(async (page) => {
			await page.send({ creating: "stuck-1" });
			await fs.mkdir(path.join(folder("stuck-1"), "media"), { recursive: true });
			await page.send({ error: "Cleanup failed" });
		});
		await expect(importBundle({ bundle: bundle("Stuck"), origin, launch: stuck.launch, profileRoot: root })).rejects.toThrow("Cleanup failed");
		expect(await exists(folder("stuck-1"))).toBe(false);
		// A finished import keeps its project.
		const whole = browsers(async (page) => {
			await page.send({ creating: "whole-1" });
			await fs.mkdir(path.join(folder("whole-1"), "media"), { recursive: true });
			await page.send({ projectId: "whole-1", name: "Whole" });
		});
		expect(await importBundle({ bundle: bundle("Whole"), origin, launch: whole.launch, profileRoot: root })).toEqual({ projectId: "whole-1", name: "Whole" });
		expect(await exists(folder("whole-1"))).toBe(true);
		// A project that exists cannot be reported as the new one, nor answered for another, so it is never deleted.
		const existing = browsers((page) => void page.send({ creating: "whole-1" }));
		await expect(importBundle({ bundle: bundle("Again"), origin, launch: existing.launch, profileRoot: root })).rejects.toThrow("not a new one");
		const other = browsers(async (page) => {
			await page.send({ creating: "fresh-2" });
			await page.send({ projectId: "whole-1", name: "Whole" });
		});
		await expect(importBundle({ bundle: bundle("Other"), origin, launch: other.launch, profileRoot: root })).rejects.toThrow("without a valid project ID");
		expect(await exists(folder("whole-1"))).toBe(true);
	} finally {
		if (data === undefined) delete process.env.BOPENCUT_DATA;
		else process.env.BOPENCUT_DATA = data;
	}
});
