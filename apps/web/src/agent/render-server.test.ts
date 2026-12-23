import { expect, spyOn, test } from "bun:test";
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import { mkdtemp, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { isCliRenderRunning, isWorkerStage, MAX_PAGE_ERROR_BYTES, MAX_RENDER_QUEUE, MAX_RENDER_REQUEST_BYTES, renderPresence, renderRequest, renderWorker, startRender } from "./render-server";
import { profileDirectory, recordOutput, recoverRenderJobs } from "./render-output";
import { MAX_RANGE_PNG } from "./range-view";
import { addWakeTab, handlePreviewUse, previewInUse, resetWake } from "./wake-server";
import { MAX_FRAME_UPLOAD_BYTES } from "./frames-server";

const url = "http://127.0.0.1/api/agent/cli/render";
const tokenHeader = "x-bopencut-render-token";
const runInAnotherProcess = (code: string, ...args: string[]) =>
	promisify(execFile)(process.execPath, ["-e", code, ...args], { cwd: path.join(import.meta.dir, "../.."), timeout: 5000 });
const begin = (signal?: AbortSignal, timeoutMs = 10_000) => new Request(url, {
	signal, method: "POST", body: JSON.stringify({ command: "export", request: {}, timeoutMs }),
});
const visible = (project = "project") => new Request(url, { headers: {
	"x-bopencut-project": project, "x-bopencut-render-tab": "visible", "x-bopencut-ready": "1",
} });

test("a range view bypasses the visible editor and accepts one bounded PNG from its hidden worker", async () => {
	const workspace = await mkdtemp(path.join(tmpdir(), "agent-range-render-"));
	const beginView = (to: number) => new Request(url, {
		method: "POST", body: JSON.stringify({ command: "view", request: { from: 1, to, rows: 2 }, timeoutMs: 10_000 }),
	});
	let reader: ReadableStreamDefaultReader<string> | undefined;
	try {
		expect((await startRender(beginView(150), workspace, async () => "project")).status).toBe(400);
		renderPresence(visible());
		const response = await startRender(beginView(3), workspace, async () => "project", { profileRoot: workspace });
		reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
		const next = async () => JSON.parse((await reader!.read()).value!);
		expect(await next()).toEqual({ stage: "waiting for a tab" });
		const offer = await next();
		const key = new URL(offer.launch).pathname.split("/").at(-1);
		expect(await (await renderRequest(visible(), "frames", workspace)).json()).toBeNull();
		expect(await (await renderRequest(visible(), "export", workspace)).json()).toBeNull();
		const claim = await renderWorker(new Request(`${url}?key=${key}`), workspace);
		const { rev } = await claim.json();
		expect(claim.headers.get("x-bopencut-render-kind")).toBe("view");
		expect(await next()).toEqual({ stage: "loading project" });
		const headers = { [tokenHeader]: claim.headers.get(tokenHeader)! };
		const watch = renderWorker(new Request(`${url}?action=watch`, { headers }), workspace);
		const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==", "base64");
		const upload = (size: number) => renderWorker(new Request(`${url}?action=view-file`, {
			method: "POST", headers: { ...headers, "Content-Type": "image/png", "Content-Length": String(size) },
			body: new Blob([png], { type: "image/png" }),
		}), workspace);
		expect((await upload(MAX_RANGE_PNG + 1)).status).toBe(400);
		const result = upload(png.length);
		expect(await next()).toEqual({ stage: "saving range picture" });
		const file = `views/${rev}.png`;
		expect((await next()).result).toMatchObject({ file, from: 1, to: 3, rows: 2, bytes: png.length });
		expect((await result).ok).toBe(true);
		expect(await readFile(path.join(workspace, file))).toEqual(png);
		expect(await reader.read()).toMatchObject({ done: true });
		expect((await watch).ok).toBe(true);
	} finally {
		await reader?.cancel();
		await rm(workspace, { recursive: true, force: true });
	}
});

test("a render that has nothing to report still sends something, running or in the queue, so its connection is not given up", async () => {
	const workspace = await mkdtemp(path.join(tmpdir(), "agent-render-alive-"));
	const readers: ReadableStreamDefaultReader<string>[] = [];
	try {
		for (const first of ["waiting for a tab", "waiting in the render queue (1 ahead; the running render is waiting for a tab)"]) {
			const response = await startRender(begin(), workspace, async () => "project", { profileRoot: workspace, grace: 60_000, seen: 60_000, keepAlive: 10 });
			const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
			readers.push(reader);
			const next = async () => JSON.parse((await reader.read()).value!);
			expect(await next()).toEqual({ stage: first });
			expect([await next(), await next()]).toEqual([{}, {}]);
		}
	} finally {
		for (const reader of readers.reverse()) await reader.cancel();
		await rm(workspace, { recursive: true, force: true });
	}
});

test("a hidden browser that goes down while it draws an export is started again, once", async () => {
	const workspace = await mkdtemp(path.join(tmpdir(), "agent-render-again-"));
	let reader: ReadableStreamDefaultReader<string> | undefined;
	try {
		const response = await startRender(begin(), workspace, async () => "project", { profileRoot: workspace, grace: 0, seen: 0 });
		reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
		const events: Record<string, unknown>[] = [];
		/** Reads until an event with `field`. */
		const until = async (field: string) => {
			for (;;) {
				const found = events.findIndex((event) => field in event);
				if (found >= 0) return events.splice(0, found + 1).at(-1)!;
				const { value, done } = await reader!.read();
				if (done) throw new Error(`The render ended before ${field}`);
				events.push(...value.split("\n").filter(Boolean).map((line) => JSON.parse(line)));
			}
		};
		/** The hidden page takes the job and draws; returns what ends its browser. */
		const draw = async (launch: string, frame: number) => {
			const claim = await renderWorker(new Request(`${url}?key=${new URL(launch).pathname.split("/").at(-1)}`), workspace);
			const { rev } = await claim.json();
			const headers = { [tokenHeader]: claim.headers.get(tokenHeader)! };
			const browser = new AbortController();
			void renderWorker(new Request(`${url}?action=watch`, { headers, signal: browser.signal }), workspace);
			const send = () => renderWorker(new Request(`${url}?action=export-result`, {
				method: "POST", headers, body: JSON.stringify({ rev, projectId: "project", status: "exporting", progress: 0.4, frame }),
			}), workspace);
			expect((await send()).ok).toBe(true);
			return { end: () => browser.abort(), send };
		};
		const heard: unknown[] = [];
		const tab = (name: string) => ({ projectId: "other", wake: () => {}, send: (event: string, data: unknown) => { if (event === "hidden-export") heard.push(`${name} ${data}`); } });
		addWakeTab(workspace, tab("early"));
		const first = await until("launch") as { launch: string; profile: string };
		addWakeTab(workspace, tab("late"));
		expect(heard).toEqual(["early true", "late true"]);
		const one = await draw(first.launch, 400);
		// A preview that draws on this computer makes the export pause; a phone's does not.
		const draws = (address: string) => handlePreviewUse(new Request(`${address}/api/agent/preview-use`, { method: "POST" }));
		draws("http://192.168.1.5:3000");
		expect(await (await one.send()).json()).toEqual({ ok: true });
		expect(draws("http://127.0.0.1:3000").status).toBe(204);
		expect(await (await one.send()).json()).toEqual({ ok: true, previewInUse: true });
		expect(previewInUse(Date.now() + 5000)).toBe(false);
		one.end();
		const second = await until("launch") as { launch: string; profile: string };
		expect(second.launch).not.toBe(first.launch);
		expect(second.profile).toBe(first.profile);
		// The page that went down has no say any more, and its address no longer works.
		expect((await one.send()).status).toBe(409);
		expect((await renderWorker(new Request(`${url}?key=${new URL(first.launch).pathname.split("/").at(-1)}`), workspace)).status).toBe(404);
		const two = await draw(second.launch, 420);
		two.end();
		expect((await until("result")).result).toMatchObject({ error: expect.stringContaining("lost its render connection twice") });
		while (!(await reader.read()).done);
		expect(heard.slice(2)).toEqual(["early false", "late false"]);
	} finally {
		resetWake();
		await reader?.cancel();
		await rm(workspace, { recursive: true, force: true });
	}
});

test("the stages a render worker may report, by kind: the loudness passes with or without their percent (#1445)", () => {
	for (const stage of ["measuring loudness", "measuring loudness 0%", "measuring loudness 40%", "checking loudness after the limiter",
		"checking loudness after the limiter 7%", "checking loudness after the limiter 100%", "checking loudness again after the limiter 3%",
		"mixing audio", "checking video 3/12", "continuing from 62% (0% read)", "continuing from 7% (100% read)"]) {
		expect(isWorkerStage("export", stage)).toBe(true);
	}
	for (const stage of ["measuring loudness 101%", "measuring loudness 040%", "measuring loudness -1%", "measuring loudness 4.5%",
		"measuring loudness40%", "checking loudness 7%", "rendering frame 1/2", "continuing from 100% (0% read)", "continuing from 62%", 40, undefined]) {
		expect(isWorkerStage("export", stage)).toBe(false);
	}
	expect(isWorkerStage("frames", "rendering frame 1/2")).toBe(true);
	expect(isWorkerStage("frames", "measuring loudness 40%")).toBe(false);
	expect(isWorkerStage("frames", "mixing range audio")).toBe(false);
	expect(isWorkerStage("view", "mixing range audio")).toBe(true);
});

test.each(["completes", "stalls"] as const)("a server render %s according to stage changes", async (outcome) => {
	const workspace = await mkdtemp(path.join(tmpdir(), "agent-render-deadline-"));
	let reader: ReadableStreamDefaultReader<string> | undefined;
	try {
		const response = await startRender(begin(undefined, 350), workspace, async () => "project", { claim: 3000 });
		reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
		const claim = await renderRequest(visible(), "export", workspace);
		const { rev, projectId } = await claim.json();
		const headers = { [tokenHeader]: claim.headers.get(tokenHeader)! };
		const watching = renderWorker(new Request(`${url}?action=watch`, { headers }), workspace);
		const progress = (progress: number) => renderWorker(new Request(`${url}?action=export-result`, {
			method: "POST", headers, body: JSON.stringify({ rev, projectId, status: "exporting", progress }),
		}), workspace);
		expect(JSON.parse((await reader.read()).value!)).toEqual({ stage: "waiting for a tab" });
		if (outcome === "completes") {
			for (let step = 1; step <= 12; step++) {
				await Bun.sleep(120);
				expect((await progress(step / 100)).ok).toBe(true);
			}
			const query = new URLSearchParams({ action: "export-file", rev, projectId, name: "Long", format: "mp4" });
			expect((await renderWorker(new Request(`${url}?${query}`, { method: "POST", headers, body: "video" }), workspace)).ok).toBe(true);
		} else {
			expect((await progress(0.42)).ok).toBe(true);
			let repeats = 0;
			for (; repeats < 10; repeats++) {
				await Bun.sleep(75);
				renderPresence(visible());
				if (!(await progress(0.42)).ok) break;
			}
			expect(repeats).toBeGreaterThan(0);
			expect(repeats).toBeLessThan(10);
		}
		let result;
		for (;;) {
			const event = await reader.read();
			if (event.done) break;
			result = JSON.parse(event.value).result ?? result;
		}
		if (outcome === "completes") expect(result).toMatchObject({ rev, projectId, status: "done", file: "exports/Long.mp4" });
		else expect(result).toMatchObject({ rev, projectId, error: "Timed out after 0.35 s without progress while encoding 42%. Increase --timeout and retry." });
		expect((await watching).ok).toBe(true);
		expect(await readdir(path.join(workspace, ".render-jobs"))).toEqual([]);
		const next = await startRender(begin(), workspace, async () => "project");
		expect(next.ok).toBe(true);
		await next.body!.cancel();
	} finally {
		await reader?.cancel();
		await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
	}
});

for (const owner of ["visible", "hidden"] as const) {
	test(`${owner} owns its only render, with legacy results preserved until publication`, async () => {
		const workspace = await mkdtemp(path.join(tmpdir(), "agent-render-"));
		const resultPath = path.join(workspace, "export-result.json");
		let reader: ReadableStreamDefaultReader<string> | undefined;
		try {
			await writeFile(resultPath, '{"rev":"legacy","status":"done"}');
			const scratch = path.join(workspace, ".render-jobs");
			await mkdir(path.join(scratch, "cli-01234567-0000-0000-0000-012345678901"), { recursive: true });
			const response = await startRender(begin(), workspace, async () => "project", { grace: 80, seen: 80, profileRoot: workspace });
			reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
			const next = async () => JSON.parse((await reader!.read()).value!);
			expect(await next()).toEqual({ stage: "waiting for a tab" });
			expect(await readdir(scratch)).toHaveLength(1);
			expect(await readdir(scratch)).not.toContain("cli-01234567-0000-0000-0000-012345678901");
			// A second render waits in the queue instead of failing; it leaves the queue when its client goes.
			const queued = new AbortController();
			const second = await startRender(begin(queued.signal), workspace, async () => "project");
			const secondReader = second.body!.pipeThrough(new TextDecoderStream()).getReader();
			expect(JSON.parse((await secondReader.read()).value!).stage).toMatch(/^waiting in the render queue \(1 ahead/);
			queued.abort();
			await secondReader.cancel();
			let claim: Response;
			if (owner === "hidden") {
				const offer = await next();
				const key = new URL(offer.launch).pathname.split("/").at(-1);
				expect(await (await renderRequest(visible(), "export", workspace)).json()).toBeNull();
				const request = new Request(`${url}?key=${key}`);
				claim = await renderWorker(request, workspace);
				expect((await renderWorker(request, workspace)).status).toBe(404);
				expect(await next()).toEqual({ stage: "loading project" });
				expect(await (await renderRequest(visible(), "export", workspace)).json()).toBeNull();
			} else {
				expect((await renderWorker(new Request(`${url}?key=normal-visit`), workspace)).status).toBe(404);
				expect(await (await renderRequest(visible("different"), "export", workspace)).json()).toBeNull();
				claim = await renderRequest(visible(), "export", workspace);
			}
			const token = claim.headers.get(tokenHeader)!;
			const request = await claim.json();
			expect(request).toMatchObject({ projectId: "project", format: "mp4" });
			const post = (action: string, body: object, sequence?: number) => renderWorker(new Request(`${url}?action=${action}`, {
				method: "POST", headers: { [tokenHeader]: token, ...(sequence && { "x-bopencut-render-stage-sequence": String(sequence) }) }, body: JSON.stringify(body),
			}), workspace);
			for (const action of ["draft", "applied", "sync", "selection", "edits", "retrieve", "gif"]) {
				expect((await post(action, {})).status).toBe(403);
			}
			await post("stage", { stage: "measuring loudness 40%" });
			expect(await next()).toEqual({ stage: "measuring loudness 40%" });
			await post("export-result", { rev: request.rev, projectId: "project", status: "exporting", progress: 0.42 });
			expect(await next()).toEqual({ stage: "encoding 42%" });
			for (const frame of [4201, 4202]) {
				await post("export-result", { rev: request.rev, projectId: "project", status: "exporting", progress: 0.42, frame });
				expect(await next()).toEqual({ stage: `encoding 42% (frame ${frame})` });
			}
			await post("stage", { stage: "finalizing video" }, 5);
			expect(await next()).toEqual({ stage: "finalizing video" });
			await post("stage", { stage: "starting encoding" }, 2);
			await post("export-result", { rev: request.rev, projectId: "project", status: "exporting", progress: 0.43, frame: 4300 }, 4);
			expect(JSON.parse(await readFile(resultPath, "utf8"))).toEqual({ rev: "legacy", status: "done" });
			const query = new URLSearchParams({ action: "export-file", rev: request.rev, projectId: "project", name: "Final", format: "mp4", result: '{"format":"mp4","fps":30}' });
			const saved = renderWorker(new Request(`${url}?${query}`, {
				method: "POST", headers: { [tokenHeader]: token }, body: "video",
			}), workspace);
			expect(await next()).toEqual({ stage: "uploading video" });
			expect(await next()).toEqual({ stage: "saving video" });
			const { result } = await next();
			expect(await (await saved).json()).toEqual({ file: "exports/Final.mp4", bytes: 5 });
			expect(result).toMatchObject({ rev: request.rev, projectId: "project", status: "done", fps: 30 });
			expect(JSON.parse(await readFile(resultPath, "utf8"))).toEqual({ rev: "legacy", status: "done" });
			expect(await readFile(path.join(workspace, result.file), "utf8")).toBe("video");
			expect(await reader.read()).toMatchObject({ done: true });
		} finally {
			await reader?.cancel();
			await rm(workspace, { recursive: true, force: true });
		}
	}, 10000);
}

test("a stopped CLI connection during publication aborts the upload and preserves the last result", async () => {
	const workspace = await mkdtemp(path.join(tmpdir(), "agent-render-stop-"));
	const controller = new AbortController();
	try {
		const resultPath = path.join(workspace, "export-result.json");
		await writeFile(resultPath, '{"rev":"legacy","status":"done"}');
		const stream = await startRender(begin(controller.signal), workspace, async () => "project");
		const reader = stream.body!.getReader();
		await reader.read();
		const claim = await renderRequest(visible(), "export", workspace);
		const { rev } = await claim.json();
		const query = new URLSearchParams({ action: "export-file", rev, projectId: "project", name: "Incomplete", format: "mp4" });
		const stalled = Promise.withResolvers<void>();
		const end = Promise.withResolvers<void>();
		let cancelled = false;
		const upload = renderWorker(new Request(`${url}?${query}`, {
			method: "POST", headers: { [tokenHeader]: claim.headers.get(tokenHeader)! },
			body: new ReadableStream({
				start: (body) => body.enqueue(new Uint8Array(1024)),
				pull: () => {
					stalled.resolve();
					return end.promise;
				},
				cancel: () => {
					cancelled = true;
					end.resolve();
				},
			}, { highWaterMark: 0 }),
		}), workspace);
		expect(JSON.parse(new TextDecoder().decode((await reader.read()).value))).toEqual({ stage: "uploading video" });
		await stalled.promise;
		controller.abort();
		expect((await upload).ok).toBe(false);
		expect(cancelled).toBe(true);
		expect(await reader.read()).toMatchObject({ done: true });
		expect(JSON.parse(await readFile(resultPath, "utf8"))).toEqual({ rev: "legacy", status: "done" });
		expect(await readdir(path.join(workspace, "exports")).catch(() => [])).toEqual([]);
	} finally {
		controller.abort();
		await rm(workspace, { recursive: true, force: true });
	}
});

test("an upload that keeps writing bytes can finish past the stall interval", async () => {
	const workspace = await mkdtemp(path.join(tmpdir(), "agent-render-upload-"));
	let reader: ReadableStreamDefaultReader<string> | undefined;
	try {
		const response = await startRender(begin(undefined, 3000), workspace, async () => "project");
		reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
		const next = async () => JSON.parse((await reader!.read()).value!);
		expect(await next()).toEqual({ stage: "waiting for a tab" });
		const claim = await renderRequest(visible(), "export", workspace);
		const { rev, projectId } = await claim.json();
		const query = new URLSearchParams({ action: "export-file", rev, projectId, name: "Slow", format: "mp4" });
		let chunks = 0;
		let cancelled = false;
		const upload = renderWorker(new Request(`${url}?${query}`, {
			method: "POST", headers: { [tokenHeader]: claim.headers.get(tokenHeader)! },
			body: new ReadableStream({
				async pull(stream) {
					await Bun.sleep(2150);
					if (cancelled) return;
					stream.enqueue(new Uint8Array(1024));
					if (++chunks === 2) stream.close();
				},
				cancel() { cancelled = true; },
			}, { highWaterMark: 0 }),
		}), workspace);
		expect(await next()).toEqual({ stage: "uploading video" });
		expect(await next()).toEqual({ stage: "uploading video (1024 bytes)" });
		expect(await next()).toEqual({ stage: "uploading video (2048 bytes)" });
		expect(await next()).toEqual({ stage: "saving video" });
		expect((await next()).result).toMatchObject({ status: "done", bytes: 2048 });
		expect((await upload).ok).toBe(true);
		expect(await reader.read()).toMatchObject({ done: true });
	} finally {
		await reader?.cancel();
		await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
	}
}, 8000);

test("pending legacy frame requests retain both files during a CLI render", async () => {
	const workspace = await mkdtemp(path.join(tmpdir(), "agent-render-legacy-"));
	const controller = new AbortController();
	try {
		const reqFile = path.join(workspace, "frames-request.json");
		const resFile = path.join(workspace, "frames-result.json");
		const legacy = { rev: "legacy", times: [0] };
		const refusal = { rev: "legacy", files: [], missingMedia: [{ name: "clip" }] };
		await writeFile(reqFile, JSON.stringify(legacy));
		await writeFile(resFile, JSON.stringify(refusal));
		const response = await startRender(new Request(url, {
			method: "POST", signal: controller.signal,
			body: JSON.stringify({ command: "frames", request: { times: [0] }, timeoutMs: 10000 }),
		}), workspace, async () => "project");
		expect(response.ok).toBe(true);
		const claim = await renderRequest(visible(), "frames", workspace);
		const { rev } = await claim.json();
		await renderWorker(new Request(`${url}?action=frames-result`, {
			method: "POST", headers: { [tokenHeader]: claim.headers.get(tokenHeader)! },
			body: JSON.stringify({ rev, projectId: "project", files: [] }),
		}), workspace);
		await response.text();
		expect(JSON.parse(await readFile(reqFile, "utf8"))).toEqual(legacy);
		expect(JSON.parse(await readFile(resFile, "utf8"))).toEqual(refusal);
	} finally {
		controller.abort();
		await rm(workspace, { recursive: true, force: true });
	}
});

test.each(["finished", "unfinished"] as const)("frames wait for an edit in the project's tab: %s in time", async (edit) => {
	const workspace = await mkdtemp(path.join(tmpdir(), "agent-render-edit-"));
	const controller = new AbortController();
	let reader: ReadableStreamDefaultReader<string> | undefined;
	// The tab cannot take the frames: a field is being typed in there.
	const editing = () => new Request(url, { headers: {
		"x-bopencut-project": "project", "x-bopencut-render-tab": "visible", "x-bopencut-ready": "0", "x-bopencut-editing": "1",
	} });
	try {
		renderPresence(visible());
		const response = await startRender(new Request(url, {
			method: "POST", signal: controller.signal,
			body: JSON.stringify({ command: "frames", request: { times: [0] }, timeoutMs: 10_000 }),
		}), workspace, async () => "project", { grace: 30, seen: 30, editWait: edit === "finished" ? 5000 : 60, profileRoot: workspace });
		reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
		const next = async () => JSON.parse((await reader!.read()).value!);
		expect(await next()).toEqual({ stage: "waiting for a tab" });
		// Another project's tab does not hold these frames up.
		await renderRequest(new Request(url, { headers: { "x-bopencut-project": "other", "x-bopencut-render-tab": "other", "x-bopencut-ready": "0", "x-bopencut-editing": "1" } }), "frames", workspace);
		expect(await (await renderRequest(editing(), "frames", workspace)).json()).toBeNull();
		expect(await next()).toEqual({ stage: "waiting for an edit in the editor to finish" });
		// Said again (the tab reads on every wake-up): the wait does not start over.
		await renderRequest(editing(), "frames", workspace);
		let claim: Response;
		if (edit === "finished") {
			// Past the usual wait for a tab: the frames are still the tab's to take when the edit ends.
			await new Promise((resolve) => setTimeout(resolve, 90));
			claim = await renderRequest(visible(), "frames", workspace);
		} else {
			const key = new URL((await next()).launch).pathname.split("/").at(-1);
			// The tab is too late: the hidden browser draws the saved project.
			expect(await (await renderRequest(visible(), "frames", workspace)).json()).toBeNull();
			claim = await renderWorker(new Request(`${url}?key=${key}`), workspace);
			expect(await next()).toEqual({ stage: "loading project" });
		}
		const { rev } = await claim.json();
		await renderWorker(new Request(`${url}?action=frames-result`, {
			method: "POST", headers: { [tokenHeader]: claim.headers.get(tokenHeader)! },
			body: JSON.stringify({ rev, projectId: "project", files: [] }),
		}), workspace);
		const { result } = await next();
		expect(result.rev).toBe(rev);
		if (edit === "finished") {
			expect(result.editInProgress).toBeUndefined();
			expect(result.warning).toBeUndefined();
		} else {
			expect(result.editInProgress).toBe(true);
			expect(result.warning).toContain("unfinished edit");
		}
		// The stream ends once the render slot is free: the next test's render does not wait behind this one.
		expect(await reader.read()).toMatchObject({ done: true });
	} finally {
		await reader?.cancel();
		controller.abort();
		await rm(workspace, { recursive: true, force: true });
	}
}, 3000);

test("an export asked for during an unfinished edit waits for it, then says that it left the edit out", async () => {
	const workspace = await mkdtemp(path.join(tmpdir(), "agent-render-edit-export-"));
	const controller = new AbortController();
	let reader: ReadableStreamDefaultReader<string> | undefined;
	try {
		renderPresence(visible());
		const response = await startRender(begin(controller.signal), workspace, async () => "project", { grace: 30, seen: 30, editWait: 60, profileRoot: workspace });
		reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
		const next = async () => JSON.parse((await reader!.read()).value!);
		expect(await next()).toEqual({ stage: "waiting for a tab" });
		// The tab reads the export with an edit in progress: it does not take it.
		expect(await (await renderRequest(new Request(url, { headers: {
			"x-bopencut-project": "project", "x-bopencut-render-tab": "visible", "x-bopencut-ready": "0", "x-bopencut-editing": "1",
		} }), "export", workspace)).json()).toBeNull();
		expect(await next()).toEqual({ stage: "waiting for an edit in the editor to finish" });
		const key = new URL((await next()).launch).pathname.split("/").at(-1);
		const claim = await renderWorker(new Request(`${url}?key=${key}`), workspace);
		const { rev, projectId } = await claim.json();
		const query = new URLSearchParams({ action: "export-file", rev, projectId, name: "Cut", format: "mp4" });
		expect((await renderWorker(new Request(`${url}?${query}`, {
			method: "POST", headers: { [tokenHeader]: claim.headers.get(tokenHeader)! }, body: "video",
		}), workspace)).ok).toBe(true);
		let result;
		for (;;) {
			const event = await reader.read();
			if (event.done) break;
			result = JSON.parse(event.value).result ?? result;
		}
		expect(result).toMatchObject({ rev, status: "done", file: "exports/Cut.mp4", editInProgress: true });
		expect(result.warning).toContain("this export was asked for. It shows the saved project");
	} finally {
		await reader?.cancel();
		controller.abort();
		await rm(workspace, { recursive: true, force: true });
	}
}, 3000);

test.each(["unready", "disconnected", "expired"] as const)("the hidden worker takes over from a %s visible tab", async (state) => {
	const workspace = await mkdtemp(path.join(tmpdir(), "agent-render-handoff-"));
	const controller = new AbortController();
	const disconnect = new AbortController();
	let tick: ReturnType<typeof setInterval> | undefined;
	let stream: ReadableStreamDefaultReader<Uint8Array> | undefined;
	try {
		renderPresence(visible());
		const response = await startRender(begin(controller.signal), workspace, async () => "project", { grace: 40, seen: 40, claim: 40, profileRoot: workspace });
		expect(response.ok).toBe(true);
		stream = response.body!.getReader();
		await stream.read();
		if (state === "unready") {
			tick = setInterval(() => renderPresence(visible()), 5);
		} else {
			const claim = await renderRequest(visible(), "export", workspace);
			if (state === "disconnected") {
				const watching = renderWorker(new Request(`${url}?action=watch`, {
					signal: disconnect.signal, headers: { [tokenHeader]: claim.headers.get(tokenHeader)! },
				}), workspace);
				disconnect.abort();
				await watching;
			}
		}
		expect(JSON.parse(new TextDecoder().decode((await stream.read()).value)).launch).toContain("/agent/render/");
	} finally {
		clearInterval(tick);
		await stream?.cancel();
		controller.abort();
		await rm(workspace, { recursive: true, force: true });
	}
}, 1500);

test("a failed result publication removes the promoted export", async () => {
	const workspace = await mkdtemp(path.join(tmpdir(), "agent-render-publish-"));
	const controller = new AbortController();
	const renameFile = fs.rename;
	const failedRename = spyOn(fs, "rename").mockImplementation(async (from, to) => {
		if (typeof to === "string" && to.endsWith("export-result.json")) throw new Error("Could not publish result");
		await renameFile(from, to);
	});
	try {
		const response = await startRender(begin(controller.signal), workspace, async () => "project");
		const claim = await renderRequest(visible(), "export", workspace);
		const { rev } = await claim.json();
		const query = new URLSearchParams({ action: "export-file", rev, projectId: "project", name: "Uncommitted", format: "mp4" });
		const uploaded = await renderWorker(new Request(`${url}?${query}`, {
			method: "POST", headers: { [tokenHeader]: claim.headers.get(tokenHeader)! }, body: "video",
		}), workspace);
		expect(uploaded.ok).toBe(false);
		expect(await readdir(path.join(workspace, "exports"))).toEqual([]);
		await response.body!.cancel();
	} finally {
		failedRename.mockRestore();
		controller.abort();
		await rm(workspace, { recursive: true, force: true });
	}
});

test("a second server's recovery preserves an active render and its promoted output", async () => {
	const workspace = await mkdtemp(path.join(tmpdir(), "agent-render-shared-"));
	const renameFile = fs.rename;
	const duringPublish = spyOn(fs, "rename").mockImplementation(async (from, to) => {
		if (typeof to === "string" && to.endsWith("export-result.json")) {
			await runInAnotherProcess(
				'import { recoverRenderJobs } from "./src/agent/render-output"; await recoverRenderJobs(process.argv[1]);',
				workspace,
			);
		}
		await renameFile(from, to);
	});
	let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
	try {
		const response = await startRender(begin(), workspace, async () => "project", { profileRoot: workspace });
		expect(response.ok).toBe(true);
		reader = response.body!.getReader();
		const claim = await renderRequest(visible(), "export", workspace);
		const { rev } = await claim.json();
		const query = new URLSearchParams({ action: "export-file", rev, projectId: "project", name: "Active", format: "mp4" });
		const uploaded = await renderWorker(new Request(`${url}?${query}`, {
			method: "POST", headers: { [tokenHeader]: claim.headers.get(tokenHeader)! }, body: "video",
		}), workspace);
		expect(await uploaded.json()).toEqual({ file: "exports/Active.mp4", bytes: 5 });
		expect(await readFile(path.join(workspace, "exports", "Active.mp4"), "utf8")).toBe("video");
		while (!(await reader.read()).done) { /* Wait for server cleanup. */ }
		expect(await readdir(path.join(workspace, ".render-jobs"))).toEqual([]);
	} finally {
		duringPublish.mockRestore();
		await reader?.cancel();
		await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
	}
}, 10000);

test.each(["retry", "cancel"] as const)("a promoted frame survives failed result publication until %s", async (outcome) => {
	const workspace = await mkdtemp(path.join(tmpdir(), "agent-render-frame-retry-"));
	const controller = new AbortController();
	const renameFile = fs.rename;
	const failedRename = spyOn(fs, "rename").mockImplementation(async (from, to) => {
		if (typeof to === "string" && to.endsWith("frames-result.json")) throw new Error("Could not publish result");
		await renameFile(from, to);
	});
	let response: Response | undefined;
	try {
		response = await startRender(new Request(url, {
			method: "POST", signal: controller.signal,
			body: JSON.stringify({ command: "frames", request: { times: [0] }, timeoutMs: 10000 }),
		}), workspace, async () => "project", { grace: 0, seen: 0, profileRoot: workspace });
		const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
		await reader.read();
		const { launch } = JSON.parse((await reader.read()).value!);
		const key = new URL(launch).pathname.split("/").at(-1);
		const claim = await renderWorker(new Request(`${url}?key=${key}`), workspace);
		const { rev, projectId } = await claim.json();
		const headers = { [tokenHeader]: claim.headers.get(tokenHeader)! };
		const watching = renderWorker(new Request(`${url}?action=watch`, { headers }), workspace);
		const post = (action: string, body: BodyInit) => renderWorker(new Request(`${url}?action=${action}`, {
			method: "POST", headers, body,
		}), workspace);
		expect((await post("stage", JSON.stringify({ stage: "graphics adapter: driver details" }))).ok).toBe(true);
		expect((await post("stage", JSON.stringify({ stage: "graphics adapter: unknown" }))).ok).toBe(true);
		expect(JSON.parse((await reader.read()).value!)).toEqual({ stage: "loading project" });
		expect(JSON.parse((await reader.read()).value!)).toEqual({ stage: "graphics adapter: unknown" });
		// An export's stage is not one a frames render goes through: it is not passed on.
		await post("stage", JSON.stringify({ stage: "measuring loudness 40%" }));
		await post("stage", JSON.stringify({ stage: "rendering frame 1/1" }));
		expect(JSON.parse((await reader.read()).value!)).toEqual({ stage: "rendering frame 1/1" });
		const form = new FormData();
		form.set("rev", rev);
		form.set("time", "0");
		form.set("image", outcome === "retry" ? new File(["jpeg"], "0.png", { type: "image/png" }) : new File(["jpeg"], "0.jpg", { type: "image/jpeg" }));
		const frame = await post("frame", form);
		expect(frame.status).toBe(200);
		const { file } = await frame.json();
		expect(path.extname(file)).toBe(outcome === "retry" ? ".png" : ".jpg");
		const result = { rev, projectId, files: [file] };
		const resultBody = JSON.stringify(result);
		const rejected = await post("frames-result", resultBody);
		expect(rejected.status).toBe(500);
		expect(await rejected.json()).toEqual({ error: "Could not publish result" });
		expect(await readFile(path.join(workspace, file), "utf8")).toBe("jpeg");
		if (outcome === "retry") {
			failedRename.mockRestore();
			expect((await post("frames-result", resultBody)).ok).toBe(true);
			expect(JSON.parse((await reader.read()).value!)).toEqual({ stage: "saving" });
			expect(JSON.parse((await reader.read()).value!)).toEqual({ result });
			expect(await reader.read()).toMatchObject({ done: true });
			expect(await readFile(path.join(workspace, file), "utf8")).toBe("jpeg");
		} else {
			controller.abort();
			expect(JSON.parse((await reader.read()).value!)).toEqual({ stage: "saving" });
			expect(await reader.read()).toMatchObject({ done: true });
			expect(await readdir(path.join(workspace, "frames"))).toEqual([]);
		}
		await watching;
		expect(await readdir(path.join(workspace, ".render-jobs"))).toEqual([]);
	} finally {
		failedRename.mockRestore();
		controller.abort();
		await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
	}
});

test("a hidden claim without a watch reports a registration timeout and releases the render slot", async () => {
	const workspace = await mkdtemp(path.join(tmpdir(), "agent-render-watch-timeout-"));
	const controller = new AbortController();
	const watchdog = setTimeout(() => controller.abort(), 1000);
	try {
		const options = { grace: 0, seen: 0, watchRegistration: 40, profileRoot: workspace };
		const response = await startRender(begin(controller.signal), workspace, async () => "project", options);
		expect(response.ok).toBe(true);
		const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
		await reader.read();
		const { launch } = JSON.parse((await reader.read()).value!);
		const key = new URL(launch).pathname.split("/").at(-1);
		const claim = await renderWorker(new Request(`${url}?key=${key}`), workspace);
		expect(claim.ok).toBe(true);
		const { rev, projectId } = await claim.json();
		expect(JSON.parse((await reader.read()).value!)).toEqual({ stage: "loading project" });
		const terminal = await reader.read();
		expect(terminal.done).toBe(false);
		expect(JSON.parse(terminal.value!)).toEqual({ result: {
			rev, projectId, error: "The hidden browser did not register its render connection. If graphics could not start, retry with BOPENCUT_RENDER_GPU=low-power.",
		} });
		expect(await reader.read()).toMatchObject({ done: true });
		expect(await readdir(path.join(workspace, ".render-jobs"))).toEqual([]);
		const next = await startRender(begin(), workspace, async () => "project", options);
		expect(next.ok).toBe(true);
		await next.body!.cancel();
	} finally {
		clearTimeout(watchdog);
		controller.abort();
		await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
	}
});

test("a render page that fails while its code loads fails the job at once with its error", async () => {
	const workspace = await mkdtemp(path.join(tmpdir(), "agent-render-page-error-"));
	const controller = new AbortController();
	const watchdog = setTimeout(() => controller.abort(), 2000);
	try {
		const options = { grace: 0, seen: 0, profileRoot: workspace };
		const response = await startRender(begin(controller.signal), workspace, async () => "project", options);
		const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
		await reader.read();
		const { launch } = JSON.parse((await reader.read()).value!);
		const key = new URL(launch).pathname.split("/").at(-1);
		const pageError = (forKey: string, error: unknown) => renderWorker(new Request(`${url}?key=${forKey}&action=page-error`, {
			method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ error }),
		}), workspace);
		// Only the page that was launched for this job can fail it.
		expect((await pageError("another-key", "x")).status).toBe(404);
		expect((await pageError(key!, "Cannot access 'TracksSnapshotCommand' before initialization")).ok).toBe(true);
		const terminal = JSON.parse((await reader.read()).value!);
		expect(terminal.result).toMatchObject({
			status: "error", tab: "hidden",
			error: "The hidden browser could not start the render page: Cannot access 'TracksSnapshotCommand' before initialization. Open the editor once and retry.",
		});
		expect(await reader.read()).toMatchObject({ done: true });
		const next = await startRender(begin(), workspace, async () => "project", options);
		expect(next.ok).toBe(true);
		await next.body!.cancel();
	} finally {
		clearTimeout(watchdog);
		controller.abort();
		await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
	}
});

test("after a page claims its job, a load-error report from it is not taken: the page reports failures itself", async () => {
	const workspace = await mkdtemp(path.join(tmpdir(), "agent-render-page-error-late-"));
	const controller = new AbortController();
	try {
		const options = { grace: 0, seen: 0, watchRegistration: 5000, profileRoot: workspace };
		const response = await startRender(begin(controller.signal), workspace, async () => "project", options);
		const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
		await reader.read();
		const { launch } = JSON.parse((await reader.read()).value!);
		const key = new URL(launch).pathname.split("/").at(-1);
		expect((await renderWorker(new Request(`${url}?key=${key}`), workspace)).ok).toBe(true);
		const late = await renderWorker(new Request(`${url}?key=${key}&action=page-error`, { method: "POST", body: JSON.stringify({ error: "x" }) }), workspace);
		expect(late.status).not.toBe(200);
		await reader.cancel();
	} finally {
		controller.abort();
		await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
	}
});

test("recovery rolls back a promoted file only when it is owned and uncommitted", async () => {
	const workspace = await mkdtemp(path.join(tmpdir(), "agent-render-recovery-"));
	try {
		await recoverRenderJobs(workspace); // An earlier job already completed its startup scan.
		const output = path.join(workspace, "exports");
		await mkdir(output);
		const revs = ["abandoned", "completed", "existing"].map((_, index) => `cli-01234567-0000-0000-0000-01234567890${index}`);
		const { stdout } = await runInAnotherProcess(
			'import { renderJobDir } from "./src/agent/render-output"; console.log(JSON.stringify(process.argv.slice(2).map(rev => renderJobDir(process.argv[1], rev))));',
			workspace, ...revs,
		);
		const jobDirs: string[] = JSON.parse(stdout);
		for (const [index, name] of ["abandoned", "completed", "existing"].entries()) {
			const rev = revs[index];
			const scratch = jobDirs[index];
			await mkdir(scratch, { recursive: true });
			const source = path.join(scratch, "render.part");
			await writeFile(source, "render");
			const target = path.join(output, `${name}.mp4`);
			await recordOutput(workspace, scratch, target, source);
			if (name === "existing") await writeFile(target, "legacy");
			else await rename(source, target);
			if (name === "completed") await writeFile(path.join(scratch, "export-result.json"), JSON.stringify({ rev, status: "done", file: `exports/${name}.mp4` }));
		}
		await recoverRenderJobs(workspace);
		expect((await readdir(output)).sort()).toEqual(["completed.mp4", "existing.mp4"]);
		expect(await readdir(path.join(workspace, ".render-jobs"))).toEqual([]);
	} finally {
		await rm(workspace, { recursive: true, force: true });
	}
});

test("the profile falls back to the writable workspace when its usual path is inaccessible", async () => {
	const workspace = await mkdtemp(path.join(tmpdir(), "agent-render-profile-"));
	const data = path.join(workspace, "data");
	await mkdir(path.join(data, ".render-browser"), { recursive: true });
	const write = fs.writeFile;
	const deny = spyOn(fs, "writeFile").mockImplementation(async (file, ...args) => {
		if (typeof file === "string" && file.startsWith(data)) throw new Error("File creation denied");
		await write(file, ...args);
	});
	try {
		expect(await profileDirectory(workspace, data)).toBe(path.join(workspace, ".render-browser"));
	} finally {
		deny.mockRestore();
		await rm(workspace, { recursive: true, force: true });
	}
});

test("recovery retains the output and journal while the canonical result is unreadable", async () => {
	const workspace = await mkdtemp(path.join(tmpdir(), "agent-render-unreadable-"));
	const scratch = path.join(workspace, ".render-jobs", "cli-01234567-0000-0000-0000-012345678901");
	const file = path.join(workspace, "exports", "Protected.mp4");
	const resultFile = path.join(scratch, "export-result.json");
	try {
		await mkdir(path.dirname(file), { recursive: true });
		await writeFile(file, "video");
		await recordOutput(workspace, scratch, file, file);
		await mkdir(resultFile); // The result path exists but cannot be read as JSON.
		await expect(recoverRenderJobs(workspace)).rejects.toThrow();
		expect(await readFile(file, "utf8")).toBe("video");
		expect(await readdir(scratch)).toContain("output.json");
	} finally {
		await rm(workspace, { recursive: true, force: true });
	}
});

test("cancelling a job also cancels a stalled result body", async () => {
	const workspace = await mkdtemp(path.join(tmpdir(), "agent-render-stalled-"));
	const controller = new AbortController();
	try {
		const response = await startRender(begin(controller.signal), workspace, async () => "project");
		const claim = await renderRequest(visible(), "export", workspace);
		let cancelled = false;
		const posting = renderWorker(new Request(`${url}?action=export-result`, {
			method: "POST", headers: { [tokenHeader]: claim.headers.get(tokenHeader)! },
			body: new ReadableStream({ cancel() { cancelled = true; } }),
		}), workspace);
		controller.abort();
		expect((await posting).ok).toBe(false);
		await response.text();
		expect(cancelled).toBe(true);
	} finally {
		controller.abort();
		await rm(workspace, { recursive: true, force: true });
	}
}, 1500);

/** A body of `count` chunks of 1 MiB of spaces, sent without a length: its limit is checked while it is read. */
const mebibytes = (count: number) => {
	let sent = 0;
	return new ReadableStream<Uint8Array>({
		pull(controller) {
			if (sent++ === count) controller.close();
			else controller.enqueue(new Uint8Array(1024 * 1024).fill(32));
		},
	});
};

test("a render request or a worker message past its limit is refused with 413, and the render goes on", async () => {
	const workspace = await mkdtemp(path.join(tmpdir(), "agent-render-limits-"));
	const controller = new AbortController();
	const frames = (body: BodyInit, signal?: AbortSignal) => new Request(url, { method: "POST", signal, body });
	try {
		// A render request has 1 MiB at most; the refused one leaves the slot free.
		expect((await startRender(frames(mebibytes(2)), workspace, async () => "project")).status).toBe(413);
		const response = await startRender(frames(JSON.stringify({ command: "frames", request: { times: [0] }, timeoutMs: 10_000 }), controller.signal),
			workspace, async () => "project");
		expect(response.ok).toBe(true);
		// The same limit for a render that would wait in the queue.
		expect((await startRender(frames(mebibytes(2)), workspace, async () => "project")).status).toBe(413);
		const claim = await renderRequest(visible(), "frames", workspace);
		const { rev } = await claim.json();
		const post = (action: string, body: BodyInit, headers: Record<string, string> = {}) => renderWorker(new Request(`${url}?action=${action}`, {
			method: "POST", headers: { [tokenHeader]: claim.headers.get(tokenHeader)!, ...headers }, body,
		}), workspace);
		// A message has 4 MiB at most.
		expect((await post("stage", mebibytes(5))).status).toBe(413);
		expect((await post("stage", JSON.stringify({ stage: "rendering frame 1/1" }))).ok).toBe(true);
		// A frame may be larger than a message, up to the frame upload limit.
		const form = () => {
			const data = new FormData();
			data.set("rev", rev);
			data.set("time", "0");
			data.set("image", new File([new Uint8Array(5 * 1024 * 1024)], "0.jpg", { type: "image/jpeg" }));
			return data;
		};
		expect((await post("frame", form())).ok).toBe(true);
		const tooLarge = new Request(url, { method: "POST", body: form() });
		const refused = await post("frame", tooLarge.body!, {
			"Content-Type": tooLarge.headers.get("content-type")!, "Content-Length": String(MAX_FRAME_UPLOAD_BYTES + 1),
		});
		expect(refused.status).toBe(413);
		expect(await refused.json()).toEqual({ error: "The frame is too large" });
		expect((await post("frames-result", mebibytes(5))).status).toBe(413);
		expect((await post("frames-result", JSON.stringify({ rev, projectId: "project", files: [] }))).ok).toBe(true);
		const lines = (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
		expect(lines.at(-1).result).toMatchObject({ rev, files: [] });
	} finally {
		controller.abort();
		await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
	}
});

/** Until the render slot is free again after a test cancelled its renders: the next test must not find one running. */
async function slotFree() {
	for (let waited = 0; isCliRenderRunning() && waited < 5000; waited += 20) await Bun.sleep(20);
	expect(isCliRenderRunning()).toBe(false);
}

test("a render request past its limit takes neither the render slot nor a place in the queue", async () => {
	const workspace = await mkdtemp(path.join(tmpdir(), "agent-render-refused-"));
	const readers: ReadableStreamDefaultReader<string>[] = [];
	const start = (body: BodyInit) => startRender(new Request(url, { method: "POST", body }), workspace, async () => "project", { grace: 60_000, seen: 60_000 });
	const stage = async () => {
		const response = await start(await begin().text());
		expect(response.ok).toBe(true);
		const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
		readers.push(reader);
		return JSON.parse((await reader.read()).value!).stage;
	};
	const refuse = async () => {
		const refused = await start(" ".repeat(MAX_RENDER_REQUEST_BYTES + 1));
		expect(refused.status).toBe(413);
		expect(await refused.json()).toEqual({ error: "The render request is too large." });
	};
	try {
		await refuse();
		expect(await stage()).toBe("waiting for a tab");
		await refuse();
		expect(await stage()).toStartWith("waiting in the render queue (1 ahead;");
		await refuse();
		expect(await stage()).toStartWith("waiting in the render queue (2 ahead;");
	} finally {
		for (const reader of readers.reverse()) await reader.cancel().catch(() => {});
		await slotFree();
		await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
	}
});

test("a render page's load error past its limit still fails the job, with the generic message", async () => {
	const workspace = await mkdtemp(path.join(tmpdir(), "agent-render-page-error-large-"));
	const controller = new AbortController();
	const watchdog = setTimeout(() => controller.abort(), 2000);
	try {
		const response = await startRender(begin(controller.signal), workspace, async () => "project", { grace: 0, seen: 0, profileRoot: workspace });
		const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
		await reader.read();
		const { launch } = JSON.parse((await reader.read()).value!);
		const key = new URL(launch).pathname.split("/").at(-1);
		const body = JSON.stringify({ error: "x".repeat(MAX_PAGE_ERROR_BYTES) });
		expect((await renderWorker(new Request(`${url}?key=${key}&action=page-error`, { method: "POST", body }), workspace)).ok).toBe(true);
		const { result } = JSON.parse((await reader.read()).value!);
		expect(result).toMatchObject({ status: "error", tab: "hidden" });
		expect(result.error).not.toContain("xxx");
		expect(result.error).toStartWith("The hidden browser could not start the render page");
	} finally {
		clearTimeout(watchdog);
		controller.abort();
		// Its job lets go of the render slot a moment after its answer ends; the next test needs it free.
		await slotFree();
		await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
	}
});

test("renders queue behind the running one and start in turn; a full queue is refused", async () => {
	// A render left over from an earlier test would run ahead of the first one here.
	await slotFree();
	const workspace = await mkdtemp(path.join(tmpdir(), "agent-render-queue-"));
	const readers: ReadableStreamDefaultReader<string>[] = [];
	const open = async (signal?: AbortSignal) => {
		const response = await startRender(begin(signal), workspace, async () => "project", { grace: 60_000, seen: 60_000 });
		expect(response.ok).toBe(true);
		const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
		readers.push(reader);
		return async () => JSON.parse((await reader.read()).value!);
	};
	try {
		const first = new AbortController();
		const running = await open(first.signal);
		expect(await running()).toEqual({ stage: "waiting for a tab" });
		const second = await open();
		expect((await second()).stage).toBe("waiting in the render queue (1 ahead; the running render is waiting for a tab)");
		const third = await open();
		expect((await third()).stage).toBe("waiting in the render queue (2 ahead; the running render is waiting for a tab)");
		for (let index = 2; index < MAX_RENDER_QUEUE; index++) await open();
		expect((await startRender(begin(), workspace, async () => "project")).status).toBe(409);

		// The running render ends: the second starts as a render of its own, and the third moves up.
		first.abort();
		expect(await second()).toEqual({ stage: "waiting for a tab" });
		expect((await third()).stage).toBe("waiting in the render queue (1 ahead; the running render is waiting for a tab)");
	} finally {
		for (const reader of readers) await reader.cancel().catch(() => {});
		await slotFree();
		await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
	}
});
