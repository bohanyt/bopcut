import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { atomicWrite, readJson } from "@/services/storage/server/files";
import { CLAIM_MS, handleExportFile } from "./export-server";
import { parseExportRequest } from "./export";
import { parseFrameInput } from "./render-input";
import { MAX_RANGE_PNG, parseRangeInput } from "./range-view";
import { isReviewRunning } from "./review-activity";
import { editInProgressWarning, isDrawing, renderTimeoutMessage, startingAgain, waitingForEdit, waitingForGraphics, waitingForRender } from "./render-timeout";
import { isRenderAdapterStage, renderGpuWorkaround } from "./render-gpu";
import { isForeignOrigin } from "./origin";
import { profileDirectory, recordOutput, recoverRenderJobs, removeRenderJob, renderJobDir, rollbackOutput } from "./render-output";
import { enterForeground } from "@/services/jobs/job-gate";
import { trimAgentOutputsLater } from "./output-budget";
import { hasWakeStream, hiddenExport, isTabOpening, previewInUse, wakeTabs } from "./wake-server";
import { frameExtension, MAX_FRAME_UPLOAD_BYTES } from "./frames-server";
import { TOO_LARGE, tooLargeResponse } from "./request-body";

type Kind = "export" | "frames" | "view";
const json = Response.json;
const tabHeader = "x-bopencut-render-tab";
const tokenHeader = "x-bopencut-render-token";
const presence = new Map<string, number>();
const presenceMs = 6000;
/**
 * How long frames wait for a tab that has an unfinished edit before the hidden browser draws the saved
 * project instead: long enough to finish typing a caption, short enough for an agent to wait.
 */
const EDIT_WAIT_MS = 10_000;

type Job = {
	kind: Kind; rev: string; projectId: string; token: string; launchKey: string;
	request: Record<string, unknown>; scratch: string; signal: AbortSignal;
	owner?: string; offered: boolean; finishing: boolean;
	framesPromoted: boolean;
	/** Its first frames are drawn: a hidden browser that goes down from here on is started again, once. */
	drawing: boolean;
	startedAgain: boolean;
	/** An editor tab said it has an unfinished edit: the frames wait for it a little longer. */
	editing: boolean;
	waitForEdit(): void;
	lease: AbortController;
	writes: Set<Promise<Response>>;
	send(event: object): void; finish(result: object, signal: AbortSignal): Promise<void>;
	reportStage(stage: string, sequence?: number): void;
	heartbeat(): void; abandon(token: string): void;
	awaitWatch(): void; watchRegistered(): void;
};

let active: Job | undefined;
let reserved = false;
export const isCliRenderRunning = () => reserved;

/** How many CLI renders may wait for the one that runs. */
export const MAX_RENDER_QUEUE = 8;
type Waiting = { grant(): void; update(stage: string): void };
/** Renders that wait for the running one, first come first served. */
const queue: Waiting[] = [];
let runningStage: string | undefined;
/** Tells every waiting render its place and what the running one does, so its own timeout keeps counting progress. */
function announceQueue() {
	queue.forEach((waiting, index) => waiting.update(
		`waiting in the render queue (${index + 1} ahead${runningStage ? `; the running render is ${runningStage}` : ""})`));
}
/** Ends the running render's hold: the next waiting render starts, or the slot is free. */
function release() {
	runningStage = undefined;
	const next = queue.shift();
	if (!next) {
		reserved = false;
		return;
	}
	// The next render announces the new places when it reports its first stage.
	next.grant();
}
const exportStages = new Set(["mixing audio", "starting encoding", "finalizing video", "making the GIF"]);
/** Whether a stage the render worker reports is one a render of this kind goes through (see `exportStageText`). */
export function isWorkerStage(kind: Kind, stage: unknown): stage is string {
	if (typeof stage !== "string") return false;
	if (kind === "export") {
		return exportStages.has(stage) || /^continuing from \d{1,2}% \((100|[1-9]?\d)% read\)$/.test(stage) || /^checking video \d{1,12}\/\d{1,12}$/.test(stage)
			|| /^(measuring loudness|checking loudness( again)? after the limiter)( (100|[1-9]?\d)%)?$/.test(stage);
	}
	return /^rendering frame \d{1,3}\/\d{1,3}$/.test(stage) || (kind === "view" && stage === "mixing range audio");
}
/** A CLI render request (its command and options) has at most this many bytes. */
export const MAX_RENDER_REQUEST_BYTES = 1024 * 1024;
/** A render worker's message (a stage, an error, a result) has at most this many bytes. */
export const MAX_RENDER_MESSAGE_BYTES = 4 * 1024 * 1024;
/** A render page's load error has at most this many bytes: the message kept from it is 2000 characters. */
export const MAX_PAGE_ERROR_BYTES = 64 * 1024;
/**
 * Reads a request's body with `read`, cut off as it passes `max` bytes (TOO_LARGE then): `req.json()`
 * and `req.formData()` would hold a body of any size in memory first. `signal` stops the read.
 */
async function readBody<T>(req: Request, signal: AbortSignal, max: number, read: (body: Response) => Promise<T>): Promise<T | typeof TOO_LARGE> {
	if (Number(req.headers.get("content-length") ?? 0) > max) return TOO_LARGE;
	let size = 0;
	const bounded = req.body?.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
		transform(chunk, stream) {
			size += chunk.byteLength;
			if (size > max) stream.error(new Error("Request too large"));
			else stream.enqueue(chunk);
		},
	}), { signal });
	try {
		return await read(new Response(bounded, { headers: req.headers }));
	} catch (error) {
		if (size > max) return TOO_LARGE;
		throw error;
	}
}
class BodyTooLarge extends Error {}

/**
 * How long after the editor's server starts a tab may still be connecting again (a restart drops every
 * stream; browsers retry after a few seconds). Until then, "no tab has it open" is not known yet.
 */
export const PRESENCE_SETTLE_MS = 15_000;
export const isPresenceSettled = (uptimeMs = process.uptime() * 1000) => uptimeMs >= PRESENCE_SETTLE_MS;

/**
 * Whether an editor tab of the project is open: it holds its wake stream open, has just opened the
 * project, or asked for agent requests in the last few seconds (a tab without the stream asks every 2 s).
 */
export const isProjectOpen = (projectId: string) =>
	hasWakeStream(projectId) || isTabOpening(projectId) || Date.now() - (presence.get(projectId) ?? -Infinity) < presenceMs;

/** What each copy of this module knows: the server gives every route its own, and renders run in the agents' one. */
type Use = { open(projectId: string): boolean; busy(): boolean };
const uses: Set<Use> = ((globalThis as { __bopcutProjectUse?: Set<Use> }).__bopcutProjectUse ??= new Set());
uses.add({ open: (projectId) => isProjectOpen(projectId) || active?.projectId === projectId, busy: () => reserved || isReviewRunning() });
/** Whether something reads the project's media now: a tab, one that only shows it too, or the hidden page that renders it. */
export const isProjectInUse = (projectId: string) => hasWakeStream(projectId, { viewers: true }) || [...uses].some((use) => use.open(projectId));
/** Whether it is known which projects are in use: not while a render starts or waits, nor while tabs connect again after a restart. */
export const isUseKnown = () => isPresenceSettled() && ![...uses].some((use) => use.busy());

export function renderPresence(req: Request) {
	const job = active;
	const projectId = req.headers.get("x-bopencut-project");
	if (projectId && /^[\w-]{1,128}$/.test(projectId)) {
		const now = Date.now();
		for (const [id, seen] of presence) if (now - seen >= presenceMs) presence.delete(id);
		presence.set(projectId, now);
		if (job?.projectId === projectId && job.owner && job.owner === req.headers.get(tabHeader)) job.heartbeat();
	}
	return projectId;
}

export async function renderRequest(req: Request, kind: Exclude<Kind, "view">, workspace: string) {
	const job = active;
	const projectId = renderPresence(req);
	const tab = req.headers.get(tabHeader);
	// The project's tab cannot take the render yet: someone is typing in a field or dragging there.
	if (job?.kind === kind && tab && projectId === job.projectId && req.headers.get("x-bopencut-editing") === "1") job.waitForEdit();
	if (job?.kind === kind && tab && projectId === job.projectId && !job.offered && !job.signal.aborted && !job.lease.signal.aborted &&
		req.headers.get("x-bopencut-ready") === "1" && (!job.owner || job.owner === tab)) {
		job.owner = tab;
		// The tab has it now, edit included: nothing to warn about, also if the job moves on later.
		job.editing = false;
		job.heartbeat();
		return json(job.request, { headers: { [tokenHeader]: job.token, "Cache-Control": "no-store" } });
	}
	const request = await readJson(path.join(workspace, `${kind}-request.json`)).catch(() => null);
	return json(request, { headers: { "Cache-Control": "no-store" } });
}

/** A render's answer is never silent for longer than this: `fetch` gives up on an answer after 5 silent minutes. */
const KEEP_ALIVE_MS = 60_000;
type RenderOptions = { keepAlive?: number; grace?: number; seen?: number; editWait?: number; claim?: number; watchRegistration?: number; profileRoot?: string };

/**
 * Starts a CLI render, or puts it in the queue behind the one that runs: the queued render's stream
 * reports its place until its turn comes, then carries the render as if it had started then.
 */
export async function startRender(req: Request, workspace: string, resolveProject: () => Promise<string>, options: RenderOptions = {}) {
	if (isReviewRunning()) return json({ error: "An export review is running." }, { status: 409 });
	if (!reserved) {
		reserved = true;
		return beginRender(req, workspace, resolveProject, options);
	}
	if (queue.length >= MAX_RENDER_QUEUE) return json({ error: `The render queue is full (${MAX_RENDER_QUEUE} waiting). Retry later.` }, { status: 409 });
	let body: string;
	try {
		const text = await readBody(req, AbortSignal.any([req.signal, AbortSignal.timeout(10_000)]), MAX_RENDER_REQUEST_BYTES, (read) => read.text());
		if (text === TOO_LARGE) return tooLargeResponse("The render request is too large.");
		body = text;
	} catch {
		return json({ error: "Invalid render request." }, { status: 400 });
	}
	let output!: ReadableStreamDefaultController<Uint8Array>;
	let done = false;
	/** The render this one became once its turn came: it ends with this request, so it does not hold the slot for nobody. */
	let turned: ReadableStreamDefaultReader<Uint8Array> | undefined;
	const send = (event: object) => {
		if (!done) output.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n"));
	};
	const keepAlive = setInterval(() => send({}), options.keepAlive ?? KEEP_ALIVE_MS);
	const finish = () => {
		clearInterval(keepAlive);
		if (done) return;
		done = true;
		const index = queue.indexOf(waiting);
		if (index >= 0) {
			queue.splice(index, 1);
			announceQueue();
		}
		try { output.close(); } catch { /* Client disconnected. */ }
		void turned?.cancel().catch(() => {});
	};
	let last: string | undefined;
	const waiting: Waiting = {
		update(stage) {
			if (stage === last) return;
			last = stage;
			send({ stage });
		},
		async grant() {
			// The render itself keeps it alive from here on.
			clearInterval(keepAlive);
			if (done || req.signal.aborted) {
				done = true;
				release();
				return;
			}
			const started = await beginRender(new Request(req.url, { method: "POST", headers: req.headers, body, signal: req.signal }),
				workspace, resolveProject, options);
			if (!started.ok || !started.body) {
				const answer = await started.json().catch(() => null);
				send({ result: { error: answer?.error ?? "The render did not start." } });
				finish();
				return;
			}
			const reader = started.body.getReader();
			turned = reader;
			// Gone while it started.
			if (done) void reader.cancel().catch(() => {});
			try {
				for (;;) {
					const { value, done: ended } = await reader.read();
					if (ended || done) break;
					output.enqueue(value);
				}
			} catch { /* The render closed its stream. */ }
			finish();
		},
	};
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			output = controller;
			queue.push(waiting);
			announceQueue();
			req.signal.addEventListener("abort", finish, { once: true });
		},
		cancel: finish,
	});
	return new Response(stream, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" } });
}

/** Runs a render that holds the slot (`reserved`); the slot passes on when it ends. */
async function beginRender(req: Request, workspace: string, resolveProject: () => Promise<string>,
	{ grace = 2500, seen = presenceMs, editWait = EDIT_WAIT_MS, claim = CLAIM_MS, watchRegistration = 5000, profileRoot, keepAlive = KEEP_ALIVE_MS }: RenderOptions) {
	let running = false;
	try {
		const handshake = AbortSignal.any([req.signal, AbortSignal.timeout(10_000)]);
		const message = await readBody(req, handshake, MAX_RENDER_REQUEST_BYTES, (read) => read.json());
		if (message === TOO_LARGE) return tooLargeResponse("The render request is too large.");
		const { command: kind, request: options, timeoutMs } = message;
		if ((kind !== "export" && kind !== "frames" && kind !== "view") || !options || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 86400000) {
			throw new Error("Invalid render request.");
		}
		const projectId = await resolveProject();
		const rev = `cli-${randomUUID()}`;
		const parsed = kind === "export" ? parseExportRequest({ ...options, rev, projectId })
			: kind === "view" ? parseRangeInput(options) : parseFrameInput(options);
		if (!parsed || typeof parsed === "string") throw new Error(parsed ?? "Invalid export.");
		if (options.state !== undefined || options.compare !== undefined) throw new Error("For historical or comparison frames, open the editor.");
		const request = { ...parsed, rev, projectId };
		await recoverRenderJobs(workspace);
		const scratch = renderJobDir(workspace, rev);
		try {
			await atomicWrite(path.join(scratch, `${kind}-request.json`), JSON.stringify(request));
		} catch (error) {
			await removeRenderJob(workspace, scratch).catch(console.error);
			throw error;
		}
		const controller = new AbortController();
		const writes = new Set<Promise<Response>>();
		let closed = false;
		let handoff: ReturnType<typeof setTimeout>;
		let alive: ReturnType<typeof setInterval>;
		let expiry: ReturnType<typeof setTimeout>;
		let registration: ReturnType<typeof setTimeout>;
		let deadline: ReturnType<typeof setTimeout>;
		let stage: string;
		let stageSequence = 0;
		let stream: ReadableStreamDefaultController<Uint8Array>;
		let cleanup: Promise<void> | undefined;
		// An export holds a job slot while it runs, so background work waits for it (services/jobs/job-gate).
		let leaveForeground: (() => void) | undefined;
		const close = () => {
			if (closed) return cleanup;
			closed = true;
			controller.abort();
			clearInterval(alive);
			clearTimeout(handoff);
			clearTimeout(expiry);
			clearTimeout(registration);
			clearTimeout(deadline);
			req.signal.removeEventListener("abort", close);
			cleanup = Promise.allSettled(writes).then(() => removeRenderJob(workspace, scratch)).catch(console.error).finally(() => {
				active = undefined;
				release();
				leaveForeground?.();
				if (kind === "export") hiddenExport(false);
				try { stream.close(); } catch { /* Client disconnected. */ }
			});
			return cleanup;
		};
		const offer = async () => {
			if (job.owner || closed || job.offered) return;
			job.offered = true;
			try {
				const profile = await profileDirectory(workspace, profileRoot);
				job.send({ launch: new URL(`/agent/render/${job.launchKey}`, req.url).href, profile });
				if (kind === "export") hiddenExport(true);
			} catch {
				job.send({ result: { rev, projectId, error: "Could not prepare a writable browser profile. Open the editor once and retry." } });
				close();
			}
		};
		const job: Job = {
			kind, projectId, rev, request, scratch, writes, signal: controller.signal,
			token: randomUUID(), launchKey: randomUUID(), offered: false, finishing: false, lease: new AbortController(),
			framesPromoted: false,
			drawing: false,
			startedAgain: false,
			editing: false,
			waitForEdit() {
				if (closed || job.owner || job.offered || job.editing) return;
				job.editing = true;
				clearTimeout(handoff);
				handoff = setTimeout(() => void offer(), editWait);
				job.reportStage(waitingForEdit);
			},
			send(event) {
				if (!closed) stream.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n"));
			},
			reportStage(next, sequence) {
				if (closed) return;
				// The worker can start a later phase before an earlier report arrives.
				if (sequence !== undefined) {
					if (!Number.isSafeInteger(sequence) || sequence <= stageSequence) return;
					stageSequence = sequence;
				}
				if (next === stage) return;
				stage = next;
				job.drawing ||= isDrawing(next);
				runningStage = next;
				announceQueue();
				clearTimeout(deadline);
				deadline = setTimeout(() => {
					job.send({ result: { rev, projectId, error: renderTimeoutMessage(timeoutMs, stage) } });
					close();
				}, timeoutMs);
				job.send({ stage });
			},
			async finish(result, signal) {
				// The tab never got to it: the hidden browser drew the saved project, without the edit.
				const answer = job.editing && job.owner === "hidden" && !("error" in result)
					? { ...result, editInProgress: true, warning: editInProgressWarning(kind === "export" ? "export" : "frames") } : result;
				await atomicWrite(path.join(scratch, `${kind}-result.json`), JSON.stringify(answer, null, 1), signal);
				job.send({ result: answer });
				close();
			},
			awaitWatch() {
				registration = setTimeout(() => {
					job.send({ result: { rev, projectId, error: `The hidden browser did not register its render connection. ${renderGpuWorkaround}` } });
					close();
				}, watchRegistration);
			},
			watchRegistered() {
				clearTimeout(registration);
			},
			heartbeat() {
				clearTimeout(expiry);
				const token = job.token;
				expiry = setTimeout(() => job.abandon(token), claim);
			},
			abandon(token) {
				if (closed || job.lease.signal.aborted || !job.owner || token !== job.token) return;
				// The new browser goes on after the frames this one kept (export/kept-frames.ts).
				const startAgain = kind === "export" && job.owner === "hidden" && job.drawing && !job.startedAgain;
				if (job.owner === "hidden" && !startAgain) {
					const error = `The hidden browser lost its render connection${job.startedAgain ? " twice" : ""} before delivering a result.${job.drawing && kind === "export" ? " The same export again goes on where this one stopped." : ""}`;
					job.send({ result: { rev, projectId, error: stage === waitingForGraphics ? `${error} ${renderGpuWorkaround}` : error } });
					close();
					return;
				}
				clearTimeout(expiry);
				clearTimeout(handoff);
				job.lease.abort();
				job.token = randomUUID();
				if (startAgain) {
					job.startedAgain = true;
					job.offered = false;
					job.launchKey = randomUUID();
					job.reportStage(startingAgain);
				}
				// Keep the old owner fenced out until all of its writes have stopped.
				void Promise.allSettled(writes).then(async () => {
					if (closed) return;
					await rollbackOutput(workspace, scratch);
					job.framesPromoted = false;
					await fs.rm(path.join(scratch, "frames"), { recursive: true, force: true, maxRetries: 3 });
					job.owner = undefined;
					job.lease = new AbortController();
					stageSequence = 0;
					await offer();
				}).catch(() => close());
			},
		};
		active = job;
		if (kind === "export") leaveForeground = enterForeground();
		const body = new ReadableStream<Uint8Array>({
			start(output) {
				stream = output;
				job.reportStage(waitingForRender);
				alive = setInterval(() => job.send({}), keepAlive);
				const recentlySeen = isProjectOpen(projectId);
				handoff = setTimeout(() => void offer(), kind === "view" ? 0 : recentlySeen ? seen : grace);
				// An open tab of the project takes it at once instead of on its next read.
				if (kind !== "view") wakeTabs(kind, projectId);
				req.signal.addEventListener("abort", close, { once: true });
				if (req.signal.aborted) close();
			},
			cancel: close,
		});
		running = true;
		return new Response(body, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" } });
	} catch (error) {
		return json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
	} finally {
		if (!running) release();
	}
}

export async function renderWorker(req: Request, workspace: string) {
	const url = new URL(req.url);
	if (!["localhost", "127.0.0.1"].includes(url.hostname) || isForeignOrigin(req) || req.headers.get("sec-fetch-site") === "cross-site") return json(null, { status: 403 });
	const job = active;
	if (!job || job.signal.aborted) return json(null, { status: 404 });
	const leaseSignal = AbortSignal.any([job.signal, job.lease.signal]);
	if (req.method === "GET" && url.searchParams.get("action") === "watch" && req.headers.get(tokenHeader) === job.token) {
		return new Promise<Response>((resolve) => {
			const token = job.token;
			const disconnect = () => { job.abandon(token); close(); };
			const close = () => {
				req.signal.removeEventListener("abort", disconnect);
				leaseSignal.removeEventListener("abort", close);
				resolve(json(null));
			};
			leaseSignal.addEventListener("abort", close, { once: true });
			req.signal.addEventListener("abort", disconnect, { once: true });
			if (req.signal.aborted) disconnect();
			else if (job.owner === "hidden") job.watchRegistered();
		});
	}
	// The hidden page failed before it asked for its job (an error while its code loaded): fail the
	// job with that error now, instead of waiting until the render times out.
	if (req.method === "POST" && url.searchParams.get("action") === "page-error") {
		if (!job.offered || job.owner || job.finishing || url.searchParams.get("key") !== job.launchKey) return json(null, { status: 404 });
		// A body past the limit still fails the job, with the generic message.
		const text = await readBody(req, AbortSignal.any([req.signal, AbortSignal.timeout(5000)]), MAX_PAGE_ERROR_BYTES, (read) => read.text()).catch(() => "");
		let message = "";
		try {
			const parsed = JSON.parse(text === TOO_LARGE ? "" : text) as { error?: unknown };
			if (typeof parsed?.error === "string") message = parsed.error.slice(0, 2000);
		} catch {
			// No readable message: the generic one below.
		}
		job.finishing = true;
		const error = `The hidden browser could not start the render page: ${message || "an error stopped its code from loading"}. Open the editor once and retry.`;
		await job.finish({ rev: job.rev, projectId: job.projectId, error, ...(job.kind === "frames" ? { files: [] } : {
			status: "error", tab: "hidden", updatedAt: new Date().toISOString(),
		}) }, job.signal);
		return json({ ok: true });
	}
	if (req.method === "GET") {
		if (!job.offered || job.owner || url.searchParams.get("key") !== job.launchKey) return json(null, { status: 404 });
		job.owner = "hidden";
		job.awaitWatch();
		job.reportStage("loading project");
		return json(job.request, { headers: { [tokenHeader]: job.token, "x-bopencut-render-kind": job.kind, "Cache-Control": "no-store" } });
	}
	if (req.headers.get(tokenHeader) !== job.token || !job.owner || job.finishing || leaseSignal.aborted) return json(null, { status: 409 });
	const write = publish(job, req, url, workspace, leaseSignal);
	job.writes.add(write);
	try { return await write; }
	finally { job.writes.delete(write); }
}

async function publish(job: Job, req: Request, url: URL, workspace: string, signal: AbortSignal) {
	const action = url.searchParams.get("action");
	const read = async <T>(how: (body: Response) => Promise<T>, max = MAX_RENDER_MESSAGE_BYTES, refusal = "The render message is too large") => {
		const value = await readBody(req, signal, max, how);
		if (value === TOO_LARGE) throw new BodyTooLarge(refusal);
		return value;
	};
	const message = () => read((body) => body.json());
	const sequence = req.headers.get("x-bopencut-render-stage-sequence");
	const reportStage = (stage: string) => job.reportStage(stage, sequence === null ? undefined : Number(sequence));
	try {
		if (action === "failure" && job.owner === "hidden") {
			const { error } = await message();
			if (job.finishing) return json(null, { status: 409 });
			await finish({ rev: job.rev, projectId: job.projectId, error, ...(job.kind === "frames" ? { files: [] } : {
				status: "error", tab: job.owner, updatedAt: new Date().toISOString(),
			}) });
			return json({ ok: true });
		}
		if (action === "stage") {
			const { stage } = await message();
			signal.throwIfAborted();
			if (job.finishing) return json(null, { status: 409 });
			const startup = job.owner === "hidden" && (
				stage === "loading media" || stage === waitingForGraphics || isRenderAdapterStage(stage)
			);
			if (startup || isWorkerStage(job.kind, stage)) reportStage(stage);
			return json({ ok: true });
		}
		if (job.kind === "export" && action === "export-result") {
			const result = await message();
			signal.throwIfAborted();
			if (job.finishing || result.rev !== job.rev || result.projectId !== job.projectId) return json(null, { status: 409 });
			if (result.status === "exporting") {
				if (job.owner !== "hidden") job.heartbeat();
				const percent = Math.round(Number(result.progress) * 100);
				if (percent >= 0 && percent <= 100) {
					const frame = Number.isSafeInteger(result.frame) && result.frame > 0 ? ` (frame ${result.frame})` : "";
					reportStage(`encoding ${percent}%${frame}`);
				}
			} else if (result.status === "release" && job.owner !== "hidden") {
				job.abandon(job.token);
			} else if (result.status === "error") {
				await finish({ ...result, updatedAt: new Date().toISOString() });
			}
			return json({ ok: true, ...(job.owner === "hidden" && previewInUse() && { previewInUse: true }) });
		}
		if (job.kind === "export" && action === "export-file" && url.searchParams.get("rev") === job.rev && url.searchParams.get("projectId") === job.projectId) {
			job.finishing = true;
			reportStage("uploading video");
			try {
				await fs.mkdir(job.scratch, { recursive: true });
				return await handleExportFile(req, workspace, {
					signal, temp: path.join(job.scratch, "video.part"),
					onUpload: (bytes) => job.reportStage(`uploading video (${bytes} bytes)`),
					beforePublish: (target, source) => {
						job.reportStage("saving video");
						return recordOutput(workspace, job.scratch, target, source);
					},
					finish: (result) => job.finish(result, signal),
				});
			} catch (error) {
				await rollbackOutput(workspace, job.scratch);
				throw error;
			} finally {
				job.finishing = false;
			}
		}
		if (job.kind === "frames" && action === "frame") {
			const form = await read((upload) => upload.formData(), MAX_FRAME_UPLOAD_BYTES, "The frame is too large");
			if (job.finishing || job.framesPromoted) return json(null, { status: 409 });
			const time = form.get("time"), image = form.get("image");
			const crop = form.get("crop");
			const extension = frameExtension(image);
			if (form.get("rev") !== job.rev || typeof time !== "string" || !/^(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(time) ||
				!(image instanceof File) || !extension || form.has("variant")) return json({ error: "Invalid frame" }, { status: 400 });
			if (crop !== null && (frameExtension(crop) !== extension || !job.request.noteId)) return json({ error: "Invalid crop" }, { status: 400 });
			signal.throwIfAborted();
			if (job.owner !== "hidden") job.heartbeat();
			reportStage("saving");
			await atomicWrite(path.join(job.scratch, "frames", `${time}.${extension}`), new Uint8Array(await image.arrayBuffer()), signal);
			if (crop instanceof File) {
				await atomicWrite(path.join(job.scratch, "frames", `${time}-crop.${extension}`), new Uint8Array(await crop.arrayBuffer()), signal);
				return json({ file: `frames/${job.rev}/${time}.${extension}`, crop: `frames/${job.rev}/${time}-crop.${extension}` });
			}
			return json({ file: `frames/${job.rev}/${time}.${extension}` });
		}
		if (job.kind === "frames" && action === "frames-result") {
			const result = await message();
			if (result.rev !== job.rev || result.projectId !== job.projectId) return json(null, { status: 409 });
			if (job.finishing) return json(null, { status: 409 });
			signal.throwIfAborted();
			job.finishing = true;
			try {
				if (result.files?.length && !job.framesPromoted) {
					const frames = path.join(workspace, "frames");
					await fs.mkdir(frames, { recursive: true });
					if (!(await fs.lstat(frames)).isDirectory()) throw new Error("The frames folder must be a directory.");
					const source = path.join(job.scratch, "frames");
					const target = path.join(frames, job.rev);
					await recordOutput(workspace, job.scratch, target, source);
					signal.throwIfAborted();
					await fs.rename(source, target);
					job.framesPromoted = true;
					trimAgentOutputsLater(workspace, `frames/${job.rev}`);
				}
				await job.finish(result, signal);
			} finally {
				job.finishing = false;
			}
			return json({ ok: true });
		}
		if (job.kind === "view" && action === "view-file" && job.owner === "hidden") {
			const length = req.headers.get("content-length");
			const size = length === null ? MAX_RANGE_PNG : Number(length);
			if (!req.body || !Number.isSafeInteger(size) || size < 8 || size > MAX_RANGE_PNG || req.headers.get("content-type") !== "image/png") {
				return json({ error: "Invalid PNG size or type." }, { status: 400 });
			}
			job.finishing = true;
			try {
				reportStage("saving range picture");
				let received = 0;
				const bounded = req.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
					transform(chunk, stream) {
						received += chunk.byteLength;
						if (received > size) stream.error(new Error("The PNG upload exceeds its size limit."));
						else stream.enqueue(chunk);
					},
				}), { signal });
				const bytes = new Uint8Array(await new Response(bounded).arrayBuffer());
				if ((length !== null && bytes.length !== size) || ![137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => bytes[i] === byte)) {
					return json({ error: "Invalid PNG." }, { status: 400 });
				}
				const views = path.join(workspace, "views");
				await fs.mkdir(views, { recursive: true });
				if (!(await fs.lstat(views)).isDirectory()) throw new Error("The views folder must be a directory.");
				const source = path.join(job.scratch, "view.png");
				const target = path.join(views, `${job.rev}.png`);
				await atomicWrite(source, bytes, signal);
				await recordOutput(workspace, job.scratch, target, source);
				signal.throwIfAborted();
				await fs.rename(source, target);
				trimAgentOutputsLater(workspace, `views/${job.rev}.png`);
				await job.finish({ rev: job.rev, projectId: job.projectId, file: `views/${job.rev}.png`, bytes: bytes.length, ...parseRangeInput(job.request) }, signal);
				return json({ ok: true });
			} catch (error) {
				await rollbackOutput(workspace, job.scratch);
				throw error;
			} finally {
				job.finishing = false;
			}
		}
		return json({ error: "This action does not belong to the render job." }, { status: 403 });
	} catch (error) {
		if (error instanceof BodyTooLarge) return tooLargeResponse(error.message);
		return json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
	}

	async function finish(result: object) {
		signal.throwIfAborted();
		job.finishing = true;
		try { await job.finish(result, signal); }
		catch (error) { job.finishing = false; throw error; }
	}
}
