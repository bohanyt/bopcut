import { expect, spyOn, test } from "bun:test";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { clearProxies, ensureProxySpace, fingerprint, openSession, proxyPath, updateSession } from "./server";
import { acquireProxyWriter } from "./cache-files";
import * as processes from "@/retrieval/process";
import type { ProxyUpdate } from "./mapping";

const ownerRecord = (pid: number, startedAt = Date.now()) => JSON.stringify({ pid, token: "test-owner", startedAt });

test("proxy cache identity follows content across copies and hard links", async () => {
	const dir = await fs.mkdtemp(path.join(tmpdir(), "proxy-fingerprint-"));
	const original = path.join(dir, "one.mp4");
	const link = path.join(dir, "two.mp4");
	const copy = path.join(dir, "three.mp4");
	try {
		const huge = 32 * 1024 * 1024;
		const created = await fs.open(original, "w");
		try { await created.truncate(huge); } finally { await created.close(); }
		await fs.link(original, link);
		await fs.copyFile(original, copy);
		expect((await fingerprint(original)).key).toBe((await fingerprint(link)).key);
		expect((await fingerprint(original)).key).toBe((await fingerprint(copy)).key);
		const file = await fs.open(copy, "r+");
		// This is in sampled region 7, far from the original head, middle and tail blocks.
		try { await file.write(Buffer.from([2]), 0, 1, Math.floor((32 * 1024 * 1024 - 65536) * 7 / 31) + 100); }
		finally { await file.close(); }
		expect((await fingerprint(original)).key).not.toBe((await fingerprint(copy)).key);
	} finally {
		for (const file of [link, copy, original]) await fs.rm(file, { force: true });
		await fs.rmdir(dir);
	}
});


test("evicts the least recently used file and preserves the cache below the disk reserve", async () => {
	const root = await fs.mkdtemp(path.join(tmpdir(), "proxy-space-"));
	const dir = path.join(root, "proxies");
	const names = ["a", "b"].map(character => character.repeat(64) + "-p1-v1.mp4");
	const old = [process.env.BOPENCUT_DATA, process.env.BOPENCUT_PROXY_LIMIT_BYTES, process.env.BOPENCUT_PROXY_FREE_BYTES];
	process.env.BOPENCUT_DATA = root;
	process.env.BOPENCUT_PROXY_LIMIT_BYTES = "100";
	process.env.BOPENCUT_PROXY_FREE_BYTES = "0";
	try {
		await fs.mkdir(dir);
		expect(await acquireProxyWriter(dir)).toBe(true);
		for (const [index, name] of names.entries()) {
			const file = path.join(dir, name);
			await fs.writeFile(file, Buffer.alloc(40));
			await fs.utimes(file, 10 + index, 10 + index);
		}
		expect(await ensureProxySpace(40)).toBe(40);
		expect((await fs.readdir(dir)).filter(name => name.endsWith(".mp4"))).toEqual([names[1]]);
		process.env.BOPENCUT_PROXY_FREE_BYTES = String(Number.MAX_SAFE_INTEGER);
		await expect(ensureProxySpace(0)).rejects.toThrow();
		expect((await fs.readdir(dir)).filter(name => name.endsWith(".mp4"))).toEqual([names[1]]);
	} finally {
		for (const [index, key] of ["BOPENCUT_DATA", "BOPENCUT_PROXY_LIMIT_BYTES", "BOPENCUT_PROXY_FREE_BYTES"].entries()) {
			if (old[index] === undefined) delete process.env[key]; else process.env[key] = old[index];
		}
		for (const name of names) await fs.rm(path.join(dir, name), { force: true });
		await fs.rm(path.join(dir, "writer-1.lock"), { force: true });
		await fs.rmdir(dir);
		await fs.rmdir(root);
	}
});

// First of the tests with tools: working encoders are remembered for five minutes.
test("a busy hardware encoder is not remembered as missing", async () => {
	const f = await fixture(["source"]);
	const tested = Promise.withResolvers<void>();
	let clock: { mockRestore(): void } | undefined;
	const run = spyOn(processes, "runBackgroundProcess").mockImplementation(async (_command, args) => {
		if (args.includes("-encoders")) return toolResult("h264_nvenc");
		if (args.includes("lavfi")) {
			tested.resolve();
			throw Object.assign(new Error("tool exited with code 1"), { stderr: "No free encoding sessions: too many concurrent sessions" });
		}
		return toolResult();
	});
	try {
		const tab = f.tab("busy", ["source"]);
		await tested.promise;
		await sleep(50);
		expect(tab.events.some(event => event.state === "software")).toBe(false);
		const calls = run.mock.calls.length;
		updateSession("busy", { ids: ["source"] }, 1, ["source"]);
		await sleep(50);
		expect(run.mock.calls).toHaveLength(calls);
		const started = Date.now();
		let now = started + 20_000;
		clock = spyOn(Date, "now").mockImplementation(() => now);
		updateSession("busy", { ids: ["source"] }, 2, ["source"]);
		await sleep(50);
		expect(run.mock.calls).toHaveLength(calls);
		// The update in between does not move the retry.
		now = started + 31_000;
		updateSession("busy", { ids: ["source"] }, 3, ["source"]);
		for (let i = 0; i < 50 && run.mock.calls.length === calls; i++) await sleep(10);
		expect(run.mock.calls.length).toBeGreaterThan(calls);
	} finally {
		clock?.mockRestore();
		await f.dispose();
		run.mockRestore();
	}
});

test("a tool that failed is not tried again until a project opens", async () => {
	const f = await fixture(["source", "other"]);
	let cause = new Error("blocked");
	const run = spyOn(processes, "runBackgroundProcess").mockImplementation(async () => { throw cause; });
	try {
		const first = f.tab("first", ["source"]);
		await first.wait(event => event.state === "failed");
		expect(first.events.at(-1)?.error).toBe("blocked");
		expect(run).toHaveBeenCalledTimes(1);
		for (const [index, ids] of [["source", "other"], ["other"], ["source"]].entries()) updateSession("first", { ids }, index + 1, ["source"]);
		await sleep(100);
		expect(run).toHaveBeenCalledTimes(1);
		cause = Object.assign(new Error("tool exited with code 127"), { code: "ENOENT" });
		const second = f.tab("second", ["source"]);
		await second.wait(event => event.state === "missing");
		expect(second.events.at(-1)?.error).toBeUndefined();
		expect(run).toHaveBeenCalledTimes(2);
	} finally { await f.dispose(); run.mockRestore(); }
});

test("reorders pending assets, cleans interrupted jobs and aborts when the tab closes", async () => {
	const root = await fs.mkdtemp(path.join(tmpdir(), "proxy-queue-"));
	const project = path.join(root, "projects", "fixture");
	const dir = path.join(project, "media");
	const meta = path.join(dir, "_metadata");
	const cache = path.join(root, "proxies");
	const interrupted = [".job-12345678-1234-1234-1234-123456789123.mp4", "a".repeat(64) + "-p1-v1.mp4"];
	const previousRoot = process.env.BOPENCUT_DATA;
	const previousReserve = process.env.BOPENCUT_PROXY_FREE_BYTES;
	process.env.BOPENCUT_DATA = root;
	process.env.BOPENCUT_PROXY_FREE_BYTES = "0";
	const started = Promise.withResolvers<string>();
	const firstFinished = Promise.withResolvers<void>();
	const second = Promise.withResolvers<string>();
	const cancelled = Promise.withResolvers<void>();
	const run = spyOn(processes, "runBackgroundProcess").mockImplementation(async (_command, args, signal) => {
		if (args.includes("-encoders")) return { stdout: "h264_nvenc", stderr: "" };
		if (!args.includes("-show_frames")) return { stdout: "", stderr: "" };
		const file = path.basename(args.at(-1)!);
		if (file === "near.mp4") {
			started.resolve(file);
			await firstFinished.promise;
			return { stdout: '{"streams":[],"frames":[]}', stderr: "" };
		}
		second.resolve(file);
		await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
		cancelled.resolve();
		throw signal.reason;
	});
	let close: (() => void) | undefined;
	const ids = ["near", "middle", "far"];
	try {
		await fs.mkdir(meta, { recursive: true });
		await fs.mkdir(cache);
		for (const file of interrupted) await fs.writeFile(path.join(cache, file), "");
		for (const id of ids) {
			await fs.writeFile(path.join(dir, id + ".mp4"), id);
			await fs.writeFile(path.join(meta, id + ".json"), JSON.stringify({ type: "video", diskFile: id + ".mp4" }));
		}
		close = openSession("tab", { project: "fixture", ids, paused: false, software: false, build: true, send() {} });
		expect(await started.promise).toBe("near.mp4");
		expect(await fs.readdir(cache)).toEqual(["writer-1.lock"]);
		updateSession("tab", { ids: ["near", "far", "middle"] }, 1);
		firstFinished.resolve();
		expect(await second.promise).toBe("far.mp4");
		close();
		await cancelled.promise;
	} finally {
		firstFinished.resolve();
		close?.();
		await clearProxies();
		run.mockRestore();
		if (previousRoot === undefined) delete process.env.BOPENCUT_DATA; else process.env.BOPENCUT_DATA = previousRoot;
		if (previousReserve === undefined) delete process.env.BOPENCUT_PROXY_FREE_BYTES; else process.env.BOPENCUT_PROXY_FREE_BYTES = previousReserve;
		for (const id of ids) {
			await fs.rm(path.join(dir, id + ".mp4"), { force: true });
			await fs.rm(path.join(meta, id + ".json"), { force: true });
		}
		for (const file of interrupted) await fs.rm(path.join(cache, file), { force: true });
		await fs.rm(path.join(cache, "writer-1.lock"), { force: true });
		for (const folder of [meta, dir, project, path.dirname(project), cache, root]) {
			await fs.rmdir(folder).catch(() => {});
		}
	}
});

async function fixture(ids: string[], budget = "8000000000", moreProjects: Record<string, string[]> = {}) {
	const root = await fs.mkdtemp(path.join(tmpdir(), "proxy-session-"));
	const cache = path.join(root, "proxies");
	const projects = path.join(root, "projects");
	const media = path.join(projects, "fixture", "media");
	const seeded = Object.entries({ fixture: ids, ...moreProjects });
	const env = { BOPENCUT_DATA: root, BOPENCUT_PROXY_FREE_BYTES: "0", BOPENCUT_PROXY_LIMIT_BYTES: budget };
	const previous = Object.keys(env).map(key => [key, process.env[key]] as const);
	Object.assign(process.env, env);
	await fs.mkdir(cache);
	for (const [name, sources] of seeded) {
		const folder = path.join(projects, name, "media");
		const metadata = path.join(folder, "_metadata");
		await fs.mkdir(metadata, { recursive: true });
		for (const id of sources) {
			await fs.writeFile(path.join(folder, id + ".mp4"), id);
			await fs.writeFile(path.join(metadata, id + ".json"), JSON.stringify({ type: "video", diskFile: id + ".mp4" }));
		}
	}
	const close: (() => void)[] = [];
	return {
		cache, media,
		tab(id: string, ids: string[], paused = false, build = true, options: { retry?: number; project?: string; software?: boolean } = {}) {
			const events: ProxyUpdate[] = [];
			let changed = Promise.withResolvers<void>();
			const end = openSession(id, { project: "fixture", ids, paused, software: false, build, ...options, send(event) {
				events.push(event);
				changed.resolve();
				changed = Promise.withResolvers<void>();
			} });
			close.push(end);
			return { events, end, async wait(predicate: (event: ProxyUpdate) => boolean, since = 0) {
				while (!events.slice(since).some(predicate)) await changed.promise;
			} };
		},
		async dispose() {
			for (const fn of close) fn();
			await clearProxies();
			for (const [key, value] of previous) {
				if (value === undefined) delete process.env[key]; else process.env[key] = value;
			}
			const mediaFolders = seeded.flatMap(([name]) => {
				const project = path.join(projects, name);
				const folder = path.join(project, "media");
				return [path.join(folder, "_metadata"), folder, project];
			});
			for (const dir of [cache, ...mediaFolders]) {
				for (const file of await fs.readdir(dir)) await fs.rm(path.join(dir, file), { force: true });
				await fs.rmdir(dir);
			}
			for (const dir of [projects, root]) await fs.rmdir(dir);
		},
	};
}

const toolResult = (stdout = "") => ({ stdout, stderr: "" });
const noVideo = () => toolResult('{"streams":[],"frames":[]}');
function videoProbe(duration: number, encoded = false) {
	return toolResult(JSON.stringify({
		streams: [{ width: encoded ? 960 : 1920, height: encoded ? 540 : 1080, pix_fmt: "yuv420p", time_base: "1/1", duration }],
		frames: [0, 1, 2].map(best_effort_timestamp => ({ best_effort_timestamp, key_frame: 1, pict_type: "I" })),
	}));
}

test("a session that does not build uses existing proxies and starts no tool", async () => {
	const f = await fixture(["ready", "new"]);
	const run = spyOn(processes, "runBackgroundProcess").mockImplementation(async () => toolResult("h264_nvenc"));
	try {
		const { key, size } = await fingerprint(path.join(f.media, "ready.mp4"));
		const info = { key, size, width: 960, height: 540, source: [0], proxy: [0] };
		await fs.writeFile(path.join(f.cache, key + ".mp4"), "proxy");
		await fs.writeFile(path.join(f.cache, key + ".json"), JSON.stringify(info));
		const manual = f.tab("manual", ["new", "ready"], false, false);
		await manual.wait(event => event.state === "off" && event.done === 2);
		updateSession("manual", { ids: ["ready", "new"] }, 1, ["new"]);
		await sleep(50);
		expect(manual.events.every(event => event.state === "off")).toBe(true);
		expect(manual.events.flatMap(event => event.media ?? []).map(({ id }) => id)).toEqual(["ready"]);
		// A source that is added later and has a proxy is used at once.
		updateSession("manual", { ids: ["new"] }, 2);
		updateSession("manual", { ids: ["new", "ready"] }, 3);
		await manual.wait(event => event.media?.id === "ready" && event.done === 2, 2);
		expect(run).not.toHaveBeenCalled();
		expect((await fs.readdir(f.cache)).sort()).toEqual([key + ".json", key + ".mp4"]);
	} finally { await f.dispose(); run.mockRestore(); }
});

test("the queue reports ready only after a proxy is available", async () => {
	const f = await fixture(["bad-input", "valid-input"]);
	const run = spyOn(processes, "runBackgroundProcess").mockImplementation(async (_command, args) => {
		if (args.includes("-encoders")) return toolResult("h264_nvenc");
		if (args.includes("-show_frames")) {
			const name = path.basename(args.at(-1)!);
			if (name === "bad-input.mp4") throw new Error("Could not read video frames");
			return videoProbe(3, name.startsWith(".job-"));
		}
		if (args.includes("-fs")) await fs.writeFile(args.at(-1)!, "proxy");
		return toolResult();
	});
	try {
		const tab = f.tab("no-proxy", ["bad-input"]);
		await tab.wait(event => event.done === 1);
		expect(tab.events.some(event => event.media)).toBe(false);
		expect(tab.events.at(-1)?.state).toBe("empty");

		const before = tab.events.length;
		updateSession("no-proxy", { ids: ["bad-input", "valid-input"] }, 1);
		await tab.wait(event => event.done === 2 && !event.media, before);
		expect(tab.events.some(event => event.media?.id === "valid-input")).toBe(true);
		expect(tab.events.at(-1)?.state).toBe("ready");
	} finally { await f.dispose(); run.mockRestore(); }
});

test("a picture that is too small for the encoder has no proxy and is no failure", async () => {
	const ids = ["a", "b", "c", "d"];
	const f = await fixture(ids);
	let encodes = 0;
	const run = spyOn(processes, "runBackgroundProcess").mockImplementation(async (_command, args) => {
		if (args.includes("-encoders")) return toolResult("h264_nvenc");
		if (args.includes("-show_frames")) return videoProbe(3);
		if (args.includes("-fs")) {
			encodes++;
			throw Object.assign(new Error("tool exited with code 1"), { stderr: "InitializeEncoder failed: invalid param (8): Frame Dimension less than the minimum supported value." });
		}
		return toolResult();
	});
	try {
		const tab = f.tab("small", ids);
		await tab.wait(event => event.state === "empty" && event.done === 4);
		expect(encodes).toBeGreaterThanOrEqual(4);
		expect(tab.events.some(event => event.state === "failed")).toBe(false);
	} finally { await f.dispose(); run.mockRestore(); }
});

test("preparation stops after three failed sources and says why", async () => {
	const ids = ["a", "b", "c", "d", "e"];
	const f = await fixture(ids);
	const probed: string[] = [];
	const run = spyOn(processes, "runBackgroundProcess").mockImplementation(async (_command, args) => {
		if (args.includes("-encoders")) return toolResult("h264_nvenc");
		if (!args.includes("-show_frames")) return toolResult();
		probed.push(path.basename(args.at(-1)!, ".mp4"));
		throw Object.assign(new Error("tool exited with code 1"), { stderr: "banner\nAccess is denied\n" });
	});
	try {
		const { key, size } = await fingerprint(path.join(f.media, "e.mp4"));
		await fs.writeFile(path.join(f.cache, key + ".mp4"), "proxy");
		await fs.writeFile(path.join(f.cache, key + ".json"), JSON.stringify({ key, size, width: 960, height: 540, source: [0], proxy: [0] }));
		const tab = f.tab("failing", ids);
		await tab.wait(event => event.state === "failed" && event.done === 5);
		expect(tab.events.at(-1)?.error).toBe("tool exited with code 1: Access is denied");
		expect(probed).toEqual(["a", "b", "c"]);
		expect(tab.events.flatMap(event => event.media ?? []).map(({ id }) => id)).toEqual(["e"]);
		updateSession("failing", { ids: [...ids].reverse() }, 1);
		await sleep(50);
		expect(probed).toHaveLength(3);
		// Opening a project goes on with the sources that did not fail yet.
		const again = f.tab("again", ids);
		await again.wait(event => event.done === 5 && event.state !== "failed");
		expect(probed).toEqual(["a", "b", "c", "d"]);
		// Asking to try again also takes the failed ones, which do not stop it a second time.
		const retried = f.tab("retried", ids, false, true, { retry: 1 });
		await retried.wait(event => event.done === 5 && event.state !== "failed");
		expect(probed.slice(4)).toEqual(["a", "b", "c", "d"]);
		const reopened = f.tab("reopened", ids, false, true, { retry: 1 });
		await reopened.wait(event => event.done === 5 && event.state !== "failed");
		expect(probed).toHaveLength(8);
	} finally { await f.dispose(); run.mockRestore(); }
});

test("three failed encodes stop only the session that hit the limit", async () => {
	const ids = ["broken-one", "broken-two", "broken-three", "broken-four"];
	const f = await fixture(ids, undefined, { healthy: ["good"] });
	const run = spyOn(processes, "runBackgroundProcess").mockImplementation(async (_command, args) => {
		if (args.includes("-encoders")) return toolResult("h264_nvenc");
		if (args.includes("-show_frames")) return videoProbe(3, path.basename(args.at(-1)!).startsWith(".job-"));
		if (args.includes("-fs")) {
			const source = path.basename(args[args.indexOf("-i") + 1]);
			if (source !== "good.mp4") throw new Error("Could not encode this clip");
			await fs.writeFile(args.at(-1)!, "proxy");
		}
		return toolResult();
	});
	try {
		const healthy = f.tab("healthy-tab", ["good"], false, true, { project: "healthy" });
		const failing = f.tab("failing-tab", ids);
		await failing.wait(event => event.state === "failed" && event.done === ids.length);
		expect(failing.events.at(-1)?.error).toBe("No working proxy encoder");
		expect(healthy.events.flatMap(event => event.media ?? []).map(({ id }) => id)).toEqual(["good"]);
		expect(healthy.events.at(-1)?.state).toBe("ready");
	} finally { await f.dispose(); run.mockRestore(); }
});

test("enabling software encoding retries a source that failed with hardware only", async () => {
	const ids = ["software-only"];
	const f = await fixture(ids);
	const tried: string[] = [];
	const run = spyOn(processes, "runBackgroundProcess").mockImplementation(async (_command, args) => {
		if (args.includes("-encoders")) return toolResult("h264_nvenc h264_videotoolbox");
		if (args.includes("-show_frames")) return videoProbe(3, path.basename(args.at(-1)!).startsWith(".job-"));
		if (args.includes("-fs")) {
			const encoder = args[args.indexOf("-c:v") + 1];
			tried.push(encoder);
			if (encoder !== "libx264") throw new Error("Hardware encoder rejected the source");
			await fs.writeFile(args.at(-1)!, "proxy");
		}
		return toolResult();
	});
	try {
		const hardware = f.tab("hardware", ids);
		await hardware.wait(event => event.done === 1);
		expect(tried.length).toBeGreaterThan(0);
		expect(tried).not.toContain("libx264");
		expect(hardware.events.some(event => event.media)).toBe(false);
		hardware.end();

		const attempts = tried.length;
		const reopened = f.tab("hardware-reopened", ids);
		await reopened.wait(event => event.done === 1);
		expect(tried).toHaveLength(attempts);
		reopened.end();

		const software = f.tab("software", ids, false, true, { software: true });
		await software.wait(event => event.done === 1);
		expect(tried).toContain("libx264");
		expect(software.events.some(event => event.media?.id === "software-only")).toBe(true);
	} finally { await f.dispose(); run.mockRestore(); }
});

test("a reader does not keep the work of a closed tab running", async () => {
	const f = await fixture(["source"]);
	const started = Promise.withResolvers<void>();
	const stopped = Promise.withResolvers<void>();
	const run = spyOn(processes, "runBackgroundProcess").mockImplementation(async (_command, args, signal) => {
		if (args.includes("-encoders")) return toolResult("h264_nvenc");
		if (!args.includes("-show_frames")) return toolResult();
		started.resolve();
		await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
		stopped.resolve();
		throw signal.reason;
	});
	try {
		f.tab("reader", ["source"], false, false);
		const builder = f.tab("builder", ["source"]);
		await started.promise;
		builder.end();
		await stopped.promise;
	} finally { await f.dispose(); run.mockRestore(); }
});

test("reversed pause and resume updates cannot override the newest sequence", async () => {
	const f = await fixture(["source"]);
	const started = Promise.withResolvers<void>();
	const stopped = Promise.withResolvers<void>();
	let probes = 0;
	const run = spyOn(processes, "runBackgroundProcess").mockImplementation(async (_command, args, signal) => {
		if (args.includes("-encoders")) return toolResult("h264_nvenc");
		if (!args.includes("-show_frames")) return toolResult();
		probes++;
		started.resolve();
		await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
		stopped.resolve();
		throw signal.reason;
	});
	try {
		f.tab("ordered", ["source"], true);
		updateSession("ordered", { paused: false }, 2);
		updateSession("ordered", { paused: true }, 1);
		await started.promise;
		updateSession("ordered", { paused: true }, 4);
		updateSession("ordered", { paused: false }, 3);
		await stopped.promise;
		await sleep(50);
		expect(probes).toBe(1);
	} finally { await f.dispose(); run.mockRestore(); }
});

test("an oversized estimate preserves the cache and yields to the next source", async () => {
	const f = await fixture(["large", "small"], "2500000");
	const preserved = "a".repeat(64) + "-p1-v1";
	const existingVideo = path.join(f.cache, preserved + ".mp4");
	const encoded: string[] = [];
	const run = spyOn(processes, "runBackgroundProcess").mockImplementation(async (_command, args) => {
		if (args.includes("-encoders")) return toolResult("h264_nvenc");
		if (args.includes("-show_frames")) {
			const name = path.basename(args.at(-1)!);
			return videoProbe(name === "large.mp4" ? 90 : 3, name.startsWith(".job-"));
		}
		if (args.includes("-fs")) {
			encoded.push(path.basename(args[args.indexOf("-i") + 1]));
			await fs.writeFile(args.at(-1)!, "proxy");
		}
		return toolResult();
	});
	try {
		await fs.writeFile(existingVideo, Buffer.alloc(100_000));
		await fs.writeFile(path.join(f.cache, preserved + ".json"), "{}");
		const tab = f.tab("sizes", ["large", "small"]);
		await tab.wait(event => event.state === "disk" && event.done === 2);
		expect(await fs.stat(existingVideo)).toBeDefined();
		expect(encoded).toEqual(["small.mp4"]);
		expect(tab.events.some(event => event.media?.id === "small")).toBe(true);

		const beforeReorder = tab.events.length;
		updateSession("sizes", { ids: ["small", "large"] }, 1);
		await tab.wait(event => event.done === 2, beforeReorder);
		expect(tab.events.at(-1)?.state).toBe("disk");

		const beforeRemoval = tab.events.length;
		updateSession("sizes", { ids: ["small"] }, 2);
		await tab.wait(event => event.done === 1 && event.total === 1, beforeRemoval);
		expect(tab.events.at(-1)?.state).toBe("ready");
	} finally { await f.dispose(); run.mockRestore(); }
});

/** Tools that make a proxy of 1 MB from each source of 2 seconds. */
function megabyteProxies() {
	const encoded: string[] = [];
	const run = spyOn(processes, "runBackgroundProcess").mockImplementation(async (_command, args) => {
		if (args.includes("-encoders")) return toolResult("h264_nvenc");
		if (args.includes("-show_frames")) return videoProbe(2, path.basename(args.at(-1)!).startsWith(".job-"));
		if (args.includes("-fs")) {
			encoded.push(path.basename(args[args.indexOf("-i") + 1], ".mp4"));
			await fs.writeFile(args.at(-1)!, Buffer.alloc(1_000_000));
		}
		return toolResult();
	});
	return { encoded, run };
}

test("a project larger than the store keeps the previews nearest to the playhead, and pushes out other projects' first", async () => {
	// Room for three of them.
	const f = await fixture(["near", "second", "third", "far"], "3500000", { other: ["old"] });
	const { run } = megabyteProxies();
	const has = (tab: { events: ProxyUpdate[] }) => {
		const ids = new Set<string>();
		const keys = new Map<string, string>();
		for (const { media, evicted } of tab.events) {
			if (media) { ids.add(media.id); keys.set(media.info.key, media.id); }
			if (evicted) ids.delete(keys.get(evicted)!);
		}
		return [...ids];
	};
	try {
		const other = f.tab("other", ["old"], false, true, { project: "other" });
		await other.wait(event => event.state === "ready");
		other.end();
		const tab = f.tab("long", ["near", "second", "third", "far"]);
		await tab.wait(event => event.state === "disk" && event.done === 4);
		expect(has(tab)).toEqual(["near", "second", "third"]);
		expect(tab.events.some(({ evicted }) => evicted)).toBe(false);
		expect((await fs.readdir(f.cache)).filter(name => name.endsWith(".mp4"))).toHaveLength(3);
		// The playhead is at a new recording: it takes the place of one that is needed later.
		await fs.writeFile(path.join(f.media, "new.mp4"), "new");
		await fs.writeFile(path.join(f.media, "_metadata", "new.json"), JSON.stringify({ type: "video", diskFile: "new.mp4" }));
		const before = tab.events.length;
		updateSession("long", { ids: ["near", "new", "second", "third", "far"] }, 1);
		await tab.wait(event => event.done === 5, before);
		expect(has(tab)).toHaveLength(3);
		expect(has(tab)).toEqual(expect.arrayContaining(["near", "new"]));
	} finally { await f.dispose(); run.mockRestore(); }
});

test("a project does not push out the previews of one that is open in another tab", async () => {
	const f = await fixture(["first", "second"], "2500000", { other: ["elsewhere-1", "elsewhere-2"] });
	const { run } = megabyteProxies();
	try {
		const mine = f.tab("mine", ["first", "second"]);
		await mine.wait(event => event.state === "ready" && event.done === 2);
		const other = f.tab("other", ["elsewhere-1", "elsewhere-2"], false, true, { project: "other" });
		await other.wait(event => event.state === "disk" && event.done === 2);
		expect(mine.events.some(({ evicted }) => evicted)).toBe(false);
	} finally { await f.dispose(); run.mockRestore(); }
});

test.each(["live writer", "permission denied"])("a reader rediscovers copies and claims a free lock on an update (%s)", async (mode) => {
	const f = await fixture(["source"]);
	const lock = path.join(f.cache, "writer-1.lock");
	const holder = mode === "live writer"
		? Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"], { stdout: "ignore", stderr: "ignore" })
		: undefined;
	const time = Date.now();
	const clock = spyOn(Date, "now").mockReturnValue(time);
	const list = spyOn(fs, "readdir");
	const writeFile = fs.writeFile.bind(fs);
	let permission = !holder;
	const writes = spyOn(fs, "writeFile").mockImplementation(async (file, data, options) => {
		if (permission && file === lock) throw Object.assign(new Error("read-only"), { code: "EACCES" });
		return writeFile(file, data, options);
	});
	try {
		if (holder) await fs.writeFile(lock, ownerRecord(holder.pid, time + 120_000));
		const tab = f.tab("reader", ["source"]);
		const readonly = (event: ProxyUpdate) => event.state === "readonly" && !event.media;
		await tab.wait(readonly);
		const { key, size } = await fingerprint(path.join(f.media, "source.mp4"));
		await fs.writeFile(path.join(f.cache, key + ".mp4"), "proxy");
		await fs.writeFile(path.join(f.cache, key + ".json"), JSON.stringify({ key, size }));
		let since = tab.events.length;
		const listings = list.mock.calls.filter(([dir]) => dir === f.cache).length;
		updateSession("reader", {}, 1);
		await tab.wait(readonly, since);
		expect(list.mock.calls.filter(([dir]) => dir === f.cache)).toHaveLength(listings);
		expect(tab.events.some(event => event.media)).toBe(false);
		since = tab.events.length;
		clock.mockReturnValue(time + 60_000);
		expect(tab.events).toHaveLength(since);
		updateSession("reader", {}, 2);
		await tab.wait(event => event.media?.info.key === key, since);
		await tab.wait(readonly, since);
		if (holder) { holder.kill(); await holder.exited; }
		permission = false;
		clock.mockReturnValue(time + 120_000);
		since = tab.events.length;
		updateSession("reader", {}, 3);
		await tab.wait(event => event.state === "ready", since);
		const acquired = path.join(f.cache, holder ? "writer-2.lock" : "writer-1.lock");
		expect(JSON.parse(await fs.readFile(acquired, "utf8")).pid).toBe(process.pid);
	} finally {
		if (holder) { holder.kill(); await holder.exited; }
		writes.mockRestore();
		clock.mockRestore();
		list.mockRestore();
		await f.dispose();
	}
});

test("a pause during the first reader lookup leaves the pass pending for resume", async () => {
	const f = await fixture(["source"]);
	const holder = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"], { stdout: "ignore", stderr: "ignore" });
	const start = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const source = path.join(f.media, "source.mp4");
	const { key, size } = await fingerprint(source);
	const open = fs.open.bind(fs);
	const list = spyOn(fs, "readdir");
	const listings = () => list.mock.calls.filter(([dir]) => dir === f.cache).length;
	const blockFirst = spyOn(fs, "open").mockImplementation(async (file, flags, mode) => {
		if (file === source) {
			start.resolve();
			await release.promise;
		}
		return open(file, flags, mode);
	});
	try {
		await fs.writeFile(path.join(f.cache, "writer-1.lock"), ownerRecord(holder.pid));
		await fs.writeFile(path.join(f.cache, key + ".mp4"), "proxy");
		await fs.writeFile(path.join(f.cache, key + ".json"), JSON.stringify({ key, size }));
		const tab = f.tab("interrupted-reader", ["source"]);
		await start.promise;
		const beforePause = listings();
		updateSession("interrupted-reader", { paused: true }, 1);
		release.resolve();
		// The next listing is after the work loop has observed the pause.
		for (let i = 0; i < 100 && listings() === beforePause; i++) await sleep(1);
		expect(listings()).toBeGreaterThan(beforePause);
		expect(tab.events).toEqual([]);
		updateSession("interrupted-reader", { paused: false }, 2);
		await tab.wait(event => event.state === "readonly" && !event.media && event.done === 1);
		expect(tab.events.some(event => event.media?.info.key === key)).toBe(true);
	} finally {
		release.resolve();
		blockFirst.mockRestore();
		list.mockRestore();
		holder.kill();
		await holder.exited;
		await f.dispose();
	}
});

test("tabs take turns even when the second joins during a job", async () => {
	const f = await fixture(["a1", "a2", "b1", "b2"]);
	const started = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	const probes: string[] = [];
	const run = spyOn(processes, "runBackgroundProcess").mockImplementation(async (_command, args) => {
		if (args.includes("-encoders")) return toolResult("h264_nvenc");
		if (!args.includes("-show_frames")) return toolResult();
		const name = path.basename(args.at(-1)!);
		probes.push(name);
		if (name === "a1.mp4") { started.resolve(); await finish.promise; }
		return noVideo();
	});
	try {
		const a = f.tab("a", ["a1", "a2"]);
		await started.promise;
		const b = f.tab("b", ["b1", "b2"]);
		finish.resolve();
		await Promise.all([a.wait(event => event.state === "empty"), b.wait(event => event.state === "empty")]);
		expect(probes).toEqual(["a1.mp4", "b1.mp4", "a2.mp4", "b2.mp4"]);
	} finally { finish.resolve(); await f.dispose(); run.mockRestore(); }
});

test("a shared encode stays alive after its first tab closes", async () => {
	const f = await fixture(["shared"]);
	const started = Promise.withResolvers<AbortSignal>();
	const finish = Promise.withResolvers<void>();
	let encodes = 0;
	const run = spyOn(processes, "runBackgroundProcess").mockImplementation(async (_command, args, signal) => {
		if (args.includes("-encoders")) return toolResult("h264_nvenc");
		if (args.includes("-show_frames")) return videoProbe(3, path.basename(args.at(-1)!).startsWith(".job-"));
		if (args.includes("-fs")) {
			encodes++;
			started.resolve(signal);
			await finish.promise;
			signal.throwIfAborted();
			await fs.writeFile(args.at(-1)!, "proxy");
		}
		return toolResult();
	});
	try {
		const a = f.tab("a", ["shared"]);
		const signal = await started.promise;
		const b = f.tab("b", ["shared"]);
		a.end();
		await sleep(50);
		expect(signal.aborted).toBe(false);
		finish.resolve();
		await b.wait(event => event.media?.id === "shared");
		expect(encodes).toBe(1);
	} finally { finish.resolve(); await f.dispose(); run.mockRestore(); }
});

test("losing the writer token stops encoding and switches the session to reading", async () => {
	const f = await fixture(["source"]);
	const holder = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"], { stdout: "ignore", stderr: "ignore" });
	const started = Promise.withResolvers<void>();
	const stopped = Promise.withResolvers<void>();
	const run = spyOn(processes, "runBackgroundProcess").mockImplementation(async (_command, args, signal) => {
		if (args.includes("-encoders")) return toolResult("h264_nvenc");
		if (args.includes("-show_frames")) return videoProbe(3);
		if (args.includes("-fs")) {
			await fs.writeFile(args.at(-1)!, "partial");
			started.resolve();
			await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
			stopped.resolve();
			throw signal.reason;
		}
		return toolResult();
	});
	try {
		const tab = f.tab("displaced", ["source"]);
		await started.promise;
		await fs.writeFile(path.join(f.cache, "writer-2.lock"), ownerRecord(holder.pid));
		await stopped.promise;
		await tab.wait(event => event.state === "readonly");
		expect(tab.events.some(event => event.media)).toBe(false);
		expect((await fs.readdir(f.cache)).every(name => name.endsWith(".lock") || name.startsWith(".job-"))).toBe(true);
	} finally {
		holder.kill();
		await holder.exited;
		await f.dispose();
		run.mockRestore();
	}
});

test("full CUDA is verified before publishing and failures fall back to the current encoder", async () => {
	const ids = ["cuda", "bad-pts", "oversized", "unsupported", "same-codec", "rotated", "full-range", "oom", "after-oom"];
	const f = await fixture(ids, "2000000");
	const now = Date.now() + 310_000;
	const clock = spyOn(Date, "now").mockReturnValue(now);
	const attempted: string[] = [];
	let id = "";
	let cuda = false;
	let filterChecks = 0;
	const run = spyOn(processes, "runBackgroundProcess").mockImplementation(async (_command, args) => {
		if (args.includes("-encoders")) return toolResult("h264_nvenc");
		if (args.includes("-filters")) {
			filterChecks++;
			return toolResult(" ... scale_cuda V->V GPU accelerated video resizer");
		}
		if (args.includes("-show_frames")) {
			const file = path.basename(args.at(-1)!, ".mp4");
			const encoded = file.startsWith(".job-");
			if (!encoded) id = file;
			const { streams, frames } = JSON.parse(videoProbe(3, encoded).stdout);
			Object.assign(streams[0], {
				codec_name: id === "unsupported" || id === "same-codec" ? "hevc" : "h264",
				sample_aspect_ratio: "1:1",
				...(id === "full-range" && { color_range: "pc" }),
			});
			if (id === "rotated") {
				if (encoded) Object.assign(streams[0], { width: 540, height: 960 });
				else streams[0].side_data_list = [{ displaymatrix: "0: 0 -65536 0\n1: 65536 0 0\n2: 0 0 1073741824" }];
			}
			if (encoded && cuda && id === "bad-pts") frames[1].best_effort_timestamp = 1.125;
			return toolResult(JSON.stringify({ streams, frames }));
		}
		if (args.includes("-fs")) {
			cuda = args.includes("-hwaccel_output_format");
			attempted.push(id + (cuda ? ":cuda" : ":current"));
			if (cuda && (id === "unsupported" || id === "oom")) {
				throw Object.assign(new Error("encode failed"), {
					stderr: id === "oom" ? "CUDA_ERROR_OUT_OF_MEMORY" : "Device does not support the hevc codec",
				});
			}
			await fs.writeFile(args.at(-1)!, cuda && id === "oversized" ? Buffer.alloc(Number(args[args.indexOf("-fs") + 1])) : "proxy");
		}
		return toolResult();
	});
	try {
		const tab = f.tab("cuda", ids);
		await tab.wait(event => event.state === "ready" && event.done === ids.length);
		expect(filterChecks).toBe(1);
		expect(attempted).toEqual([
			"cuda:cuda", "bad-pts:cuda", "bad-pts:current", "oversized:cuda", "oversized:current",
			"unsupported:cuda", "unsupported:current", "same-codec:current", "rotated:current",
			"full-range:current", "oom:cuda", "oom:current", "after-oom:current",
		]);
		const ready = tab.events.flatMap(event => event.media ?? []);
		expect(ready.map(({ id }) => id)).toEqual(ids);
		for (const { id, info } of ready) {
			const record = JSON.parse(await fs.readFile(path.join(f.cache, info.key + ".json"), "utf8"));
			expect(record.encoding).toBe(id === "cuda" ? "h264_nvenc:scale_cuda" : "h264_nvenc:cuda");
		}
	} finally { await f.dispose(); clock.mockRestore(); run.mockRestore(); }
});

test("a stalled CUDA encode falls back, and closing the session prevents a fallback", async () => {
	const f = await fixture(["stalled", "cancelled"]);
	let now = Date.now() + 620_000;
	const clock = spyOn(Date, "now").mockImplementation(() => now);
	const started = Promise.withResolvers<void>();
	const stopped = Promise.withResolvers<void>();
	const attempts: string[] = [];
	const run = spyOn(processes, "runBackgroundProcess").mockImplementation(async (_command, args, signal) => {
		if (args.includes("-encoders")) return toolResult("h264_nvenc");
		if (args.includes("-filters")) return toolResult(" ... scale_cuda V->V GPU accelerated video resizer");
		if (args.includes("-show_frames")) {
			const encoded = path.basename(args.at(-1)!).startsWith(".job-");
			const { streams, frames } = JSON.parse(videoProbe(3, encoded).stdout);
			return toolResult(JSON.stringify({ streams: [{ ...streams[0], codec_name: "h264" }], frames }));
		}
		if (args.includes("-fs")) {
			const id = path.basename(args[args.indexOf("-i") + 1], ".mp4");
			const cuda = args.includes("-hwaccel_output_format");
			attempts.push(id + (cuda ? ":cuda" : ":current"));
			if (cuda) {
				if (id === "stalled") now += 31_000;
				else started.resolve();
				await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
				if (id === "cancelled") stopped.resolve();
				throw signal.reason;
			}
			await fs.writeFile(args.at(-1)!, "proxy");
		}
		return toolResult();
	});
	try {
		const tab = f.tab("stall", ["stalled"]);
		await tab.wait(event => event.media?.id === "stalled");
		const cancel = f.tab("cancel-cuda", ["cancelled"]);
		await started.promise;
		cancel.end();
		await stopped.promise;
		expect(attempts).toEqual(["stalled:cuda", "stalled:current", "cancelled:cuda"]);
		expect(cancel.events.some(event => event.media)).toBe(false);
	} finally { await f.dispose(); clock.mockRestore(); run.mockRestore(); }
});

test("CUDA is left alone after two sources failed for an unknown reason", async () => {
	const ids = ["unknown-a", "unknown-b", "unknown-c", "unknown-d"];
	const f = await fixture(ids);
	const now = Date.now() + 1_240_000;
	const clock = spyOn(Date, "now").mockImplementation(() => now);
	const attempts: string[] = [];
	const run = spyOn(processes, "runBackgroundProcess").mockImplementation(async (_command, args) => {
		if (args.includes("-encoders")) return toolResult("h264_nvenc");
		if (args.includes("-filters")) return toolResult(" ... scale_cuda V->V GPU accelerated video resizer");
		if (args.includes("-show_frames")) {
			const encoded = path.basename(args.at(-1)!).startsWith(".job-");
			const { streams, frames } = JSON.parse(videoProbe(3, encoded).stdout);
			return toolResult(JSON.stringify({ streams: [{ ...streams[0], codec_name: "h264" }], frames }));
		}
		if (args.includes("-fs")) {
			const cuda = args.includes("-hwaccel_output_format");
			attempts.push(path.basename(args[args.indexOf("-i") + 1], ".mp4") + (cuda ? ":cuda" : ":current"));
			if (cuda) throw Object.assign(new Error("tool exited with code 1"), { stderr: "Error initializing filter 'scale_cuda'" });
			await fs.writeFile(args.at(-1)!, "proxy");
		}
		return toolResult();
	});
	try {
		const tab = f.tab("unknown", ids);
		await tab.wait(event => event.state === "ready" && event.done === 4);
		expect(attempts).toEqual(["unknown-a:cuda", "unknown-a:current", "unknown-b:cuda", "unknown-b:current", "unknown-c:current", "unknown-d:current"]);
	} finally { await f.dispose(); clock.mockRestore(); run.mockRestore(); }
});

/** Tools for a transparent VP9 source (`overlay…`) next to an H.264 one: its probe, and every encode, recorded. */
function alphaTools(failAlpha = false, sourceTag = "alpha_mode") {
	const encodes: string[][] = [];
	const run = spyOn(processes, "runBackgroundProcess").mockImplementation(async (_command, args) => {
		if (args.includes("-encoders")) return toolResult("h264_nvenc");
		if (args.includes("-show_frames")) {
			const name = path.basename(args.at(-1)!);
			const encoded = name.startsWith(".job-");
			const transparent = name.startsWith("overlay") || name.endsWith(".webm");
			// A camera file given an alpha tag by a tool that copied it: H.264 has no alpha plane, so it is still opaque.
			const tagged = name.startsWith("tagged");
			return toolResult(JSON.stringify({
				streams: [{ codec_name: transparent ? "vp9" : "h264", ...(tagged && { tags: { ALPHA_MODE: "1" } }), width: encoded ? 960 : 1920, height: encoded ? 540 : 1080, pix_fmt: "yuv420p", time_base: "1/1", duration: 3,
					// Matroska's AlphaMode reads as alpha_mode; a tag copied from the source as ALPHA_MODE.
					...(transparent && { tags: { [encoded ? "ALPHA_MODE" : sourceTag]: "1" } }) }],
				frames: [0, 1, 2].map(best_effort_timestamp => ({ best_effort_timestamp, key_frame: 1, pict_type: "I" })),
			}));
		}
		if (args.includes("-fs")) {
			encodes.push(args);
			if (failAlpha && args.includes("libvpx-vp9")) throw Object.assign(new Error("tool exited with code 1"), { stderr: "Unknown decoder 'libvpx-vp9'" });
			await fs.writeFile(args.at(-1)!, "proxy");
		}
		return toolResult();
	});
	return { run, encodes };
}

test("a transparent VP9 source gets a VP9 proxy that keeps its alpha, when software encoding is allowed (#1639)", async () => {
	const f = await fixture(["overlay", "camera"]);
	// The source's tag copied from another file, as FFmpeg writes it then.
	const { run, encodes } = alphaTools(false, "ALPHA_MODE");
	try {
		const tab = f.tab("alpha", ["overlay", "camera"], false, true, { software: true });
		await tab.wait(event => event.done === 2 && event.state === "ready");
		const [overlay, camera] = await Promise.all(["overlay", "camera"].map(id => fingerprint(path.join(f.media, id + ".mp4"))));
		const vp9 = encodes.find(args => args.at(-1)!.endsWith(".webm"))!;
		// libvpx decodes the source (FFmpeg's own decoder drops the alpha plane) and encodes every frame as a key frame.
		expect(vp9.indexOf("libvpx-vp9")).toBeLessThan(vp9.indexOf("-i"));
		expect(vp9.slice(vp9.lastIndexOf("-c:v"))).toEqual(expect.arrayContaining(["libvpx-vp9", "-g", "1", "-auto-alt-ref", "0"]));
		expect(vp9[vp9.indexOf("-pix_fmt") + 1]).toBe("yuva420p");
		expect(encodes.find(args => args.at(-1)!.endsWith(".mp4"))).toContain("h264_nvenc");
		expect((await fs.readdir(f.cache)).filter(name => !name.endsWith(".lock")).sort())
			.toEqual([camera.key + ".json", camera.key + ".mp4", overlay.key + ".json", overlay.key + ".webm"].sort());
		expect(tab.events.find(event => event.media?.id === "overlay")?.media?.info).toMatchObject({ key: overlay.key, width: 1920, height: 1080, encoding: "libvpx-vp9" });
		expect(await proxyPath(overlay.key)).toBe(path.join(f.cache, overlay.key + ".webm"));
		expect(await proxyPath(camera.key)).toBe(path.join(f.cache, camera.key + ".mp4"));
	} finally { await f.dispose(); run.mockRestore(); }
});

test("without software encoding a transparent source has no proxy; a failed VP9 proxy does not stop the others (#1639)", async () => {
	const f = await fixture(["overlay-a", "camera", "tagged"]);
	const { run, encodes } = alphaTools();
	try {
		const tab = f.tab("hardware-only", ["overlay-a", "camera", "tagged"]);
		await tab.wait(event => event.done === 3 && event.state === "ready");
		expect(encodes).toHaveLength(2);
		expect(encodes.every(args => args.at(-1)!.endsWith(".mp4"))).toBe(true);
		expect(tab.events.flatMap(event => event.media ?? []).map(({ id }) => id)).toEqual(["camera", "tagged"]);
	} finally { await f.dispose(); run.mockRestore(); }

	const g = await fixture(["overlay-a", "overlay-b", "overlay-c", "overlay-d", "camera"]);
	const failing = alphaTools(true);
	try {
		const tab = g.tab("no-libvpx", ["overlay-a", "overlay-b", "overlay-c", "overlay-d", "camera"], false, true, { software: true });
		await tab.wait(event => event.done === 5 && event.state !== "preparing");
		expect(tab.events.some(event => event.state === "failed")).toBe(false);
		expect(tab.events.flatMap(event => event.media ?? []).map(({ id }) => id)).toEqual(["camera"]);
		// Nothing staged is left behind.
		expect((await fs.readdir(g.cache)).filter(name => name.startsWith(".job-"))).toEqual([]);
	} finally { await g.dispose(); failing.run.mockRestore(); }
});
