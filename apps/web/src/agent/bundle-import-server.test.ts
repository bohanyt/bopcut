import { afterAll, beforeAll, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { MAX_BUNDLE_BYTES, importBundle, importedBundleResponse, importReportResponse, importRequestResponse, inlineBundle, readBundleFile } from "./bundle-import-server";
import type { RunningBrowser } from "./hidden-browser";

let root: string;
let data: string | undefined;
beforeAll(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "bundle-import-"));
	// Projects are saved and deleted under the data folder.
	data = process.env.BOPENCUT_DATA;
	process.env.BOPENCUT_DATA = root;
});
afterAll(async () => {
	if (data === undefined) delete process.env.BOPENCUT_DATA;
	else process.env.BOPENCUT_DATA = data;
	await fs.rm(root, { recursive: true, force: true });
});

const bundle = (name: string) => ({ name, width: 1080, height: 1920, assets: [], main: [], audio: [], overlay: [] });
const origin = "http://127.0.0.1:3000";
const folder = (id: string) => path.join(root, "projects", id);
const exists = (file: string) => fs.stat(file).then(() => true, () => false);
type Page = {
	url: string; profile: string; key: string; bundle: Record<string, unknown>; projectId: string; stopped: boolean;
	send(body: object): Promise<Response>; close(): void;
	/** Saves media (a file in the project's media folder), as the page does first. */
	saveMedia(): Promise<void>;
	/** Saves the timeline and answers with the project, as the page does at the end. */
	finish(): Promise<Response>;
};

/** A hidden browser that reads its bundle and project ID as the import page does; `act` answers for it. */
function browsers(act: (page: Page) => void | Promise<void> = (page) => void page.finish()) {
	const pages: Page[] = [];
	const launch = (url: string, profile: string): RunningBrowser => {
		let close!: () => void;
		const exited = new Promise<void>((resolve) => { close = resolve; });
		const key = new URL(url).pathname.split("/").at(-1)!;
		const page: Page = {
			url, profile, key, bundle: {}, projectId: "", stopped: false, close,
			send: (body) => importReportResponse(new Request(`${origin}/api/agent/import/${key}`, { method: "POST", body: JSON.stringify(body) }), key),
			saveMedia: async () => {
				await fs.mkdir(path.join(folder(page.projectId), "media"), { recursive: true });
				await fs.writeFile(path.join(folder(page.projectId), "media", "a.bin"), "x");
			},
			finish: async () => {
				await fs.mkdir(folder(page.projectId), { recursive: true });
				await fs.writeFile(path.join(folder(page.projectId), "project.json"), JSON.stringify({ metadata: { id: page.projectId } }));
				return page.send({ projectId: page.projectId });
			},
		};
		pages.push(page);
		void (async () => {
			await Promise.resolve();
			const answer = await importedBundleResponse(key).json();
			page.bundle = answer.bundle;
			page.projectId = answer.projectId;
			await act(page);
		})();
		return { exited, stop: async () => { page.stopped = true; close(); } };
	};
	return { pages, launch };
}

test("a bundle becomes a project in a hidden browser of its own, under the ID the server chose, and the browser closes", async () => {
	const stages: string[] = [];
	const { pages, launch } = browsers(async (page) => {
		await page.send({ stage: "Saving media 1 of 1" });
		await page.finish();
	});
	const result = await importBundle({ bundle: bundle("Part 1"), origin, launch, profileRoot: root, stage: (stage) => stages.push(stage) });
	expect(pages).toHaveLength(1);
	expect(pages[0].projectId).toMatch(/^[0-9a-f-]{36}$/);
	expect(result).toEqual({ projectId: pages[0].projectId, name: "Part 1" });
	expect(pages[0].url).toMatch(/^http:\/\/127\.0\.0\.1:3000\/agent\/import\/[0-9a-f-]{36}$/);
	expect(pages[0].profile).toBe(path.join(root, ".import-browser"));
	expect(pages[0].bundle).toMatchObject({ name: "Part 1" });
	expect(stages).toEqual(["opening the hidden browser", "Saving media 1 of 1"]);
	expect(pages[0].stopped).toBe(true);
	expect(await exists(path.join(folder(result.projectId), "project.json"))).toBe(true);
	// Done: its bundle is no longer served.
	expect(importedBundleResponse(pages[0].key).status).toBe(404);
});

test("bundles sent back to back wait their turn and each is imported as itself", async () => {
	const release: (() => void)[] = [];
	const { pages, launch } = browsers(async (page) => {
		await new Promise<void>((resolve) => release.push(resolve));
		await page.finish();
	});
	const waiting: string[] = [];
	const first = importBundle({ bundle: bundle("Part 1"), origin, launch, profileRoot: root });
	// Sent while the first one runs: that one counts as ahead.
	await new Promise((resolve) => setTimeout(resolve, 20));
	const second = importBundle({ bundle: bundle("Part 2"), origin, launch, profileRoot: root, stage: (stage) => waiting.push(stage) });
	await new Promise((resolve) => setTimeout(resolve, 20));
	// One hidden browser at a time.
	expect(pages.map((page) => page.bundle.name)).toEqual(["Part 1"]);
	expect(waiting[0]).toBe("waiting for 1 import ahead");
	release.shift()!();
	expect(await first).toEqual({ projectId: pages[0].projectId, name: "Part 1" });
	await new Promise((resolve) => setTimeout(resolve, 20));
	release.shift()!();
	expect(await second).toEqual({ projectId: pages[1].projectId, name: "Part 2" });
	expect(pages.map((page) => [page.bundle.name, page.stopped])).toEqual([["Part 1", true], ["Part 2", true]]);
	expect(pages[0].key).not.toBe(pages[1].key);
	expect(pages[0].projectId).not.toBe(pages[1].projectId);
});

test("a failed import, a browser that closes, a wrong answer, a timeout and a cancel each say why, and the next import still runs", async () => {
	const failed = browsers((page) => void page.send({ error: "Failed to read asset: media/a.mp4" }));
	await expect(importBundle({ bundle: bundle("Bad"), origin, launch: failed.launch, profileRoot: root })).rejects.toThrow("Failed to read asset");
	// The page cleaned up after itself: nothing more is written for it.
	expect(await exists(path.join(root, "migrated", `${failed.pages[0].projectId}.json`))).toBe(false);
	const closed = browsers((page) => page.close());
	await expect(importBundle({ bundle: bundle("Closed"), origin, launch: closed.launch, profileRoot: root })).rejects.toThrow("closed before the import finished");
	// Done as another project, or before its timeline was saved: not done.
	const other = browsers(async (page) => {
		await fs.mkdir(folder("existing-1"), { recursive: true });
		await fs.writeFile(path.join(folder("existing-1"), "project.json"), "{}");
		expect((await page.send({ projectId: "existing-1" })).status).toBe(400);
	});
	await expect(importBundle({ bundle: bundle("Other"), origin, launch: other.launch, profileRoot: root })).rejects.toThrow("its project was not saved");
	expect(await exists(folder("existing-1"))).toBe(true);
	const unsaved = browsers(async (page) => { expect((await page.send({ projectId: page.projectId })).status).toBe(400); });
	await expect(importBundle({ bundle: bundle("Unsaved"), origin, launch: unsaved.launch, profileRoot: root })).rejects.toThrow("its project was not saved");
	const silent = browsers(() => {});
	await expect(importBundle({ bundle: bundle("Slow"), origin, launch: silent.launch, profileRoot: root, timeoutMs: 30 })).rejects.toThrow("took longer than 0 s");
	expect(silent.pages[0].stopped).toBe(true);
	// Cancelled while it waits for another import: it leaves the line, and the one after it runs.
	let finish = () => {};
	const held = browsers(async (page) => {
		await new Promise<void>((resolve) => { finish = resolve; });
		await page.finish();
	});
	const running = importBundle({ bundle: bundle("Held"), origin, launch: held.launch, profileRoot: root });
	const cancel = new AbortController();
	const cancelled = importBundle({ bundle: bundle("Cancelled"), origin, launch: held.launch, profileRoot: root, signal: cancel.signal });
	cancel.abort(new Error("Cancelled by the MCP client."));
	await expect(cancelled).rejects.toThrow("Cancelled by the MCP client.");
	// The timeout counts the wait: one that cannot start in time is stopped in the line.
	const hurried = importBundle({ bundle: bundle("Hurried"), origin, launch: held.launch, profileRoot: root, timeoutMs: 30 });
	await expect(hurried).rejects.toThrow("took longer than 0 s");
	const after = browsers();
	const next = importBundle({ bundle: bundle("Next"), origin, launch: after.launch, profileRoot: root });
	await new Promise((resolve) => setTimeout(resolve, 20));
	finish();
	expect(await running).toMatchObject({ name: "Held" });
	expect(await next).toMatchObject({ name: "Next" });
	expect(held.pages.map((page) => page.bundle.name)).toEqual(["Held"]);
});

test("an import stopped halfway deletes what its page saved, and only that", async () => {
	// Cancelled after the page saved media: the half-made project goes.
	let saved = () => {};
	const ready = new Promise<void>((resolve) => { saved = resolve; });
	const halfway = browsers(async (page) => {
		await page.saveMedia();
		saved();
	});
	const cancel = new AbortController();
	const running = importBundle({ bundle: bundle("Half"), origin, launch: halfway.launch, profileRoot: root, signal: cancel.signal });
	await ready;
	expect(await exists(folder(halfway.pages[0].projectId))).toBe(true);
	cancel.abort(new Error("Cancelled by the MCP client."));
	await expect(running).rejects.toThrow("Cancelled by the MCP client.");
	expect(await exists(folder(halfway.pages[0].projectId))).toBe(false);
	// A page that failed but could not delete what it saved: the rest goes.
	const stuck = browsers(async (page) => {
		await page.saveMedia();
		await page.send({ error: "Cleanup failed" });
	});
	await expect(importBundle({ bundle: bundle("Stuck"), origin, launch: stuck.launch, profileRoot: root })).rejects.toThrow("Cleanup failed");
	expect(await exists(folder(stuck.pages[0].projectId))).toBe(false);
	// Its timeline saved before the cancel won: the project is made, so it is kept and answered.
	let wrote = () => {};
	const written = new Promise<void>((resolve) => { wrote = resolve; });
	const late = browsers(async (page) => {
		await page.saveMedia();
		await fs.writeFile(path.join(folder(page.projectId), "project.json"), "{}");
		wrote();
	});
	const stopLate = new AbortController();
	const lateRun = importBundle({ bundle: bundle("Late"), origin, launch: late.launch, profileRoot: root, signal: stopLate.signal });
	await written;
	stopLate.abort(new Error("Cancelled by the MCP client."));
	expect(await lateRun).toEqual({ projectId: late.pages[0].projectId, name: "Late" });
	expect(await exists(path.join(folder(late.pages[0].projectId), "project.json"))).toBe(true);
	// A finished import keeps its project, and other projects are never touched.
	await fs.mkdir(folder("kept-1"), { recursive: true });
	const whole = browsers();
	const done = await importBundle({ bundle: bundle("Whole"), origin, launch: whole.launch, profileRoot: root });
	expect(await exists(folder(done.projectId))).toBe(true);
	expect(await exists(folder("kept-1"))).toBe(true);
});

test("a bundle file is read from under AGENT_FILES_ROOT and checked", async () => {
	await fs.mkdir(path.join(root, "bundle"), { recursive: true });
	await fs.writeFile(path.join(root, "bundle", "part-2.json"), JSON.stringify(bundle("Part 2")));
	await fs.writeFile(path.join(root, "bundle", "broken.json"), "{");
	await fs.writeFile(path.join(root, "bundle", "no-assets.json"), JSON.stringify({ name: "x" }));
	expect(await readBundleFile(root, "bundle/part-2.json")).toMatchObject({ bundle: { name: "Part 2" }, file: await fs.realpath(path.join(root, "bundle", "part-2.json")) });
	await expect(readBundleFile(root, "../outside.json")).rejects.toThrow("No bundle file");
	await expect(readBundleFile(root, path.join(root, "bundle", "part-2.json"))).rejects.toThrow("relative to AGENT_FILES_ROOT");
	await expect(readBundleFile(root, "bundle/broken.json")).rejects.toThrow("not valid JSON");
	await expect(readBundleFile(root, "bundle/no-assets.json")).rejects.toThrow("needs assets");
	// A bundle sent as it is has the same size limit as a file.
	expect(() => inlineBundle({ ...bundle("x"), name: "x".repeat(MAX_BUNDLE_BYTES) })).toThrow("larger than 32 MB");
});

test("the CLI's import takes the bundle or its path and answers with the project", async () => {
	const { pages, launch } = browsers();
	const request = (body: unknown) => importRequestResponse(new Request(`${origin}/api/agent/cli/import`, { method: "POST", body: JSON.stringify(body) }),
		{ filesRoot: root, workspace: root, launch, profileRoot: root });
	expect(await (await request({ path: "bundle/part-2.json" })).json()).toEqual({ projectId: pages[0].projectId, name: "Part 2" });
	expect(await exists(path.join(root, "bundle-imported.json"))).toBe(false);
	expect(await (await request({ bundle: bundle("Inline") })).json()).toEqual({ projectId: pages[1].projectId, name: "Inline" });
	expect((await request({})).status).toBe(400);
	expect((await request({ bundle: bundle("x"), path: "bundle/part-2.json" })).status).toBe(400);
	expect((await request({ bundle: bundle("x"), timeoutMs: 500 })).status).toBe(400);
	expect(await (await request({ bundle: { name: "x" } })).json()).toEqual({ error: "The bundle needs assets: a list, empty when it has no media." });
	// The workspace's bundle/bundle.json, once imported, leaves the home page as after its button: that version.
	const inbox = JSON.stringify(bundle("Inbox"));
	await fs.writeFile(path.join(root, "bundle", "bundle.json"), inbox);
	const { projectId } = await (await request({ path: "bundle/bundle.json" })).json();
	expect(projectId).toBe(pages[2].projectId);
	expect(JSON.parse(await fs.readFile(path.join(root, "bundle-imported.json"), "utf8")))
		.toMatchObject({ rev: createHash("sha256").update(inbox).digest("hex"), projectId });
	// A newer version written while it imported stays offered: the record is left as it was.
	const record = await fs.readFile(path.join(root, "bundle-imported.json"), "utf8");
	const slow = browsers(async (page) => {
		await fs.writeFile(path.join(root, "bundle", "bundle.json"), JSON.stringify(bundle("Newer")));
		await page.finish();
	});
	const newer = (body: unknown) => importRequestResponse(new Request(`${origin}/api/agent/cli/import`, { method: "POST", body: JSON.stringify(body) }),
		{ filesRoot: root, workspace: root, launch: slow.launch, profileRoot: root });
	expect((await newer({ path: "bundle/bundle.json" })).status).toBe(200);
	expect(await fs.readFile(path.join(root, "bundle-imported.json"), "utf8")).toBe(record);
});
