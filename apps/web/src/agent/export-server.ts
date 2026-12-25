// The server side of agent exports: the result file and saving the video into the workspace's
// exports folder. The result file is the one record of each request (rev): progress, then one final
// answer that nothing replaces, written by whichever editor tab took the request.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { atomicWrite, declaredBodyBytes, renameWithRetry } from "@/services/storage/server/files";
import { keepVersionQuietly } from "@/services/storage/server/versions";
import { EXPORT_FORMAT_VALUES } from "@/export";
import { safeName } from "./export";
import { saveExportProfile } from "./export-profile";
import { exportExtras } from "./export-extras-server";
import { readTextLimited } from "./request-body";
export { readBytesLimited, readJsonLimited, readTextLimited, TOO_LARGE, tooLargeResponse } from "./request-body";

/** The largest export saved (8 GiB). */
export const MAX_EXPORT_BYTES = 8 * 1024 ** 3;
/** A tab that took a request and has not reported for this long is taken to be gone (closed, crashed). */
export const CLAIM_MS = 60_000;

const RESULT_FILE = "export-result.json";
const REV = /^[a-zA-Z0-9_-]{1,100}$/;
/** "waiting": a tab without graphics says why the request waits (no claim, not an answer). */
const STATUSES = new Set(["exporting", "done", "error", "release", "waiting"]);
/** The fields of a final answer the editor sends along with the video. */
const DONE_FIELDS = ["format", "quality", "width", "height", "fps", "duration", "seconds", "sceneId", "includeAudio", "range", "video", "loudness", "gif", "lightMedia", "emptyStart"] as const;

/** Errors of `fs.link` on file systems without hard links (FAT, exFAT, some network drives). */
const NO_HARD_LINKS = new Set(["EPERM", "ENOTSUP", "EOPNOTSUPP", "EXDEV", "ENOSYS", "EINVAL", "EMLINK"]);

class TooLarge extends Error {}

type Result = Record<string, unknown> & { rev: string; status: string };

// One result write at a time (each reads the current answer first).
let queue: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(run: () => Promise<T>): Promise<T> {
	const next = queue.then(run, run);
	queue = next.catch(() => {});
	return next;
}

async function readResult(workspace: string): Promise<Result | null> {
	try {
		const value = JSON.parse(await fs.readFile(path.join(workspace, RESULT_FILE), "utf8"));
		return value && typeof value === "object" && typeof value.rev === "string" ? value : null;
	} catch {
		return null;
	}
}

/** Whether `export-request.json` still asks for this rev (for this project, when it names one). */
async function stillRequested(workspace: string, result: Result): Promise<boolean> {
	try {
		const request = JSON.parse(await fs.readFile(path.join(workspace, "export-request.json"), "utf8"));
		return request?.rev === result.rev && (request.projectId === undefined || request.projectId === result.projectId);
	} catch {
		return false;
	}
}

const sameNote = (current: Result | null, note: Result) => current?.status === "waiting" &&
	(["rev", "projectId", "graphics", "message"] as const).every((key) => current[key] === note[key]);
/** Graphics states from the closest to exporting: a note from another tab replaces a fresh one only if closer. */
const NOTE_RANK: Record<string, number> = { starting: 0, recovering: 1, unavailable: 2 };
const noteRank = (note: Result) => NOTE_RANK[String(note.graphics)] ?? 2;
/**
 * Whether another tab's fresh note on the same request stands: tabs whose notes differ would otherwise
 * rewrite the file at each of their reads. Its own tab updates it, and after a minute unchanged anyone may.
 */
const otherNoteStands = (current: Result | null, note: Result, now: number) =>
	current?.status === "waiting" && current.rev === note.rev && current.projectId === note.projectId && current.tab !== note.tab &&
	now - Date.parse(String(current.updatedAt)) < CLAIM_MS && noteRank(note) >= noteRank(current);
const isFinal = (result: Result | null, rev: string) => result?.rev === rev && (result.status === "done" || result.status === "error");
const liveClaim = (current: Result | null, now: number) =>
	current?.status === "exporting" && now - Date.parse(String(current.updatedAt)) < CLAIM_MS;
const ownsClaim = (current: Result | null, result: Result) =>
	current?.status === "exporting" && current.rev === result.rev && current.tab === result.tab && current.projectId === result.projectId;
const claimRefusal = (current: Result | null, result: Result, now: number) => {
	if (isFinal(current, result.rev)) return "answered";
	if (!liveClaim(current, now) || !ownsClaim(current, result)) return "claimed";
	return null;
};

/**
 * Writes an answer to the result file, unless the request already has its final answer ("answered") or
 * another tab is exporting it ("claimed"; an "exporting" answer from a tab is its claim). A "waiting"
 * note is written only while no tab is exporting anything: it never replaces a claim or an answer, and
 * the next claim replaces it.
 */
export function writeExportResult({ workspace, result, now }: { workspace: string; result: Result; now?: number }): Promise<{ ok: true } | { ok: false; reason: "answered" | "claimed" | "replaced" | "noted" }> {
	return oneAtATime(async () => {
		const current = await readResult(workspace);
		const time = now ?? Date.now();
		if (isFinal(current, result.rev)) return { ok: false, reason: "answered" } as const;
		if (result.status === "release") {
			if (!ownsClaim(current, result)) return { ok: false, reason: "claimed" } as const;
			await fs.rm(path.join(workspace, RESULT_FILE), { force: true });
			return { ok: true } as const;
		}
		const { renew, preflight, ...stored } = result;
		if (result.status === "waiting") {
			if (liveClaim(current, time)) return { ok: false, reason: "claimed" } as const;
			// A note that arrives late for a request since replaced must not hide the newer one's result.
			if (!(await stillRequested(workspace, result))) return { ok: false, reason: "replaced" } as const;
			// Tabs post their note at each read while they wait; the file changes only when the note does.
			if (sameNote(current, result)) return { ok: true } as const;
			if (otherNoteStands(current, result, time)) return { ok: false, reason: "noted" } as const;
		} else if (result.status === "exporting" && renew !== true) {
			if (current?.rev === result.rev && liveClaim(current, time) && !ownsClaim(current, result)) {
				return { ok: false, reason: "claimed" } as const;
			}
		} else if (result.status === "error" && preflight === true) {
			if (liveClaim(current, time)) return { ok: false, reason: "claimed" } as const;
		} else {
			const reason = claimRefusal(current, result, time);
			if (reason) return { ok: false, reason } as const;
		}
		await atomicWrite(path.join(workspace, RESULT_FILE), JSON.stringify({ ...stored, updatedAt: new Date(time).toISOString() }, null, 1));
		return { ok: true } as const;
	});
}

const REFUSALS = {
	answered: "This request already has its answer",
	claimed: "Another editor tab is exporting this request",
	replaced: "A newer export request replaced this one",
	noted: "Another editor tab already says why this request waits",
};
const refused = (reason: keyof typeof REFUSALS) => Response.json({ error: REFUSALS[reason], [reason]: true }, { status: 409 });

/** POST export-result: progress or an error from the editor (see writeExportResult). */
export async function handleExportResult(req: Request, workspace: string): Promise<Response> {
	const text = await readTextLimited(req, 1024 * 1024);
	if (text === null) return Response.json({ error: "Result too large" }, { status: 413 });
	let body: unknown;
	try {
		body = JSON.parse(text);
	} catch {
		return Response.json({ error: "Invalid result" }, { status: 400 });
	}
	const result = body as Result;
	if (!result || typeof result !== "object" || typeof result.rev !== "string" || !REV.test(result.rev) || !STATUSES.has(result.status) || result.status === "done") {
		// "done" is written with the video (POST export-file), never on its own.
		return Response.json({ error: "Invalid result" }, { status: 400 });
	}
	if (typeof result.tab !== "string" || !result.tab || typeof result.projectId !== "string" || !result.projectId) {
		return Response.json({ error: "Invalid export claim" }, { status: 400 });
	}
	const written = await writeExportResult({ workspace, result });
	return written.ok ? Response.json({ ok: true }) : refused(written.reason);
}

/** POST export-file: saves the video, then writes the final answer with it (one request, so neither is lost). */
export async function handleExportFile(req: Request, workspace: string, job?: {
	signal: AbortSignal; temp: string; onUpload(bytes: number): void; beforePublish(file: string, source: string): Promise<void>; finish(result: Result): Promise<void>;
}): Promise<Response> {
	const query = new URL(req.url).searchParams;
	const rev = query.get("rev") ?? "";
	let done: Record<string, unknown> = {};
	try {
		done = JSON.parse(query.get("result") ?? "{}");
	} catch {
		// checked below
	}
	if (!REV.test(rev) || !req.body || !done || typeof done !== "object" || (query.get("result") ?? "").length > 4096) return Response.json({ error: "Invalid export" }, { status: 400 });
	if (Number(req.headers.get("content-length") ?? 0) > MAX_EXPORT_BYTES) return Response.json({ error: "Export too large" }, { status: 413 });
	const identity = { rev, projectId: query.get("projectId") ?? undefined, tab: query.get("tab") ?? undefined, status: "done" };
	if (!job) {
		if (!identity.tab || !identity.projectId) return Response.json({ error: "Invalid export claim" }, { status: 400 });
		const reason = claimRefusal(await readResult(workspace), identity, Date.now());
		if (reason) return refused(reason);
	}
	const saved = await saveExport({ dir: path.join(workspace, "exports"), name: query.get("name") ?? "", format: query.get("format") ?? "", body: req.body, expectedBytes: declaredBodyBytes(req.headers), temp: job?.temp, signal: job?.signal ?? req.signal, beforePublish: job?.beforePublish, onUpload: job?.onUpload });
	if ("error" in saved) return Response.json({ error: saved.error }, { status: saved.status });
	const file = `exports/${saved.file}`;
	const fields = Object.fromEntries(DONE_FIELDS.filter((key) => key in done).map((key) => [key, done[key]]));
	const fileMtimeMs = await fs.stat(path.join(workspace, file)).then((stat) => stat.mtimeMs, () => undefined);
	const extras = await exportExtras({ workspace, file, projectId: identity.projectId, sceneId: done.sceneId, range: done.range, subtitles: done.subtitles, signal: job?.signal ?? req.signal });
	const result: Result = { ...identity, file, bytes: saved.bytes, fileMtimeMs, ...fields, ...extras };
	const profile = () => saveExportProfile(workspace, file, result).catch(() => { /* The export can be reviewed without a known profile. */ });
	if (job) {
		await profile();
		await job.finish({ ...result, updatedAt: new Date().toISOString() });
	} else {
		// The stream may outlast the claim. The terminal write checks ownership again under the result lock.
		let committed = false;
		try {
			const written = await writeExportResult({ workspace, result });
			if (!written.ok) return refused(written.reason);
			committed = true;
		} finally {
			if (!committed) await fs.rm(path.join(workspace, file), { force: true });
		}
		await profile();
	}
	// The timeline of a finished video can be gone back to. A quick look (low quality) is not one.
	if (typeof identity.projectId === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(identity.projectId) && done.quality !== "low") {
		void keepVersionQuietly(identity.projectId, { kind: "export", label: saved.file });
	}
	return Response.json({ file, bytes: saved.bytes });
}

export type SavedExport = { file: string; bytes: number } | { error: string; status: number };

const DISK_FULL = new Set(["ENOSPC", "EDQUOT"]);

/** What a full disk means for the person: how much space is left where exports go, when it can be told. */
async function diskFullError(dir: string): Promise<{ error: string; status: number }> {
	let free = "";
	try {
		const stats = await fs.statfs(dir);
		free = ` (${Math.floor((Number(stats.bavail) * Number(stats.bsize)) / 1024 / 1024)} MB free)`;
	} catch {
		// The message stands without the number.
	}
	return { error: `The disk the exports folder is on is full${free}. Free some space, then export again.`, status: 507 };
}

async function writeExportBody(temp: string, body: ReadableStream<Uint8Array>, maxBytes: number, signal?: AbortSignal, onUpload?: (bytes: number) => void) {
	const reader = body.getReader();
	// Cancel the pending web read directly when the render lease ends.
	const cancel = () => { void reader.cancel(signal?.reason).catch(() => {}); };
	signal?.addEventListener("abort", cancel, { once: true });
	try {
		const file = await fs.open(temp, "wx");
		try {
			let bytes = 0;
			let lastReport = Date.now();
			for (;;) {
				signal?.throwIfAborted();
				const { done, value: chunk } = await reader.read();
				signal?.throwIfAborted();
				if (done) return bytes;
				if (bytes + chunk.byteLength > maxBytes) throw new TooLarge();
				for (let offset = 0; offset < chunk.byteLength;) {
					signal?.throwIfAborted();
					const { bytesWritten } = await file.write(chunk, offset, chunk.byteLength - offset, bytes);
					if (!bytesWritten) throw new Error("Could not write export data.");
					offset += bytesWritten;
					bytes += bytesWritten;
				}
				if (onUpload && Date.now() - lastReport >= 2000) {
					lastReport = Date.now();
					onUpload(bytes);
				}
			}
		} finally {
			await file.close();
		}
	} finally {
		signal?.removeEventListener("abort", cancel);
		cancel();
		reader.releaseLock();
	}
}

const PART = /^\.[0-9a-f-]{36}\.part$/;
/** An upload writes its file all the time: one untouched for this long was left by a server that stopped. */
const PART_LEFT_MS = 60 * 60_000;

/** Removes uploads in `dir` that a stopped server left unfinished. */
async function removeLeftParts(dir: string, now = Date.now()) {
	const parts = (await fs.readdir(dir).catch(() => [])).filter((name) => PART.test(name)).map((name) => path.join(dir, name));
	await Promise.all(parts.map(async (file) => {
		const stat = await fs.lstat(file).catch(() => null);
		if (stat?.isFile() && now - stat.mtimeMs > PART_LEFT_MS) await fs.rm(file, { force: true }).catch(() => {});
	}));
}

/**
 * Streams `body` into `<dir>/<name>.<format>`; if that name is taken, `<name> (2).<format>` and so on (an
 * earlier export is never overwritten, also when two saves of one name run at once). Refuses a body over
 * `maxBytes` and an exports folder that is a link (it could point anywhere). With `expectedBytes` (the
 * request's Content-Length), a body that ends short or runs long is refused and nothing is saved.
 */
export async function saveExport({ dir, name, format, body, expectedBytes, maxBytes = MAX_EXPORT_BYTES, temp = path.join(dir, `.${randomUUID()}.part`), signal, beforePublish, onUpload }: {
	dir: string; name: string; format: string; body: ReadableStream<Uint8Array>; expectedBytes?: number; maxBytes?: number; temp?: string; signal?: AbortSignal;
	beforePublish?: (file: string, source: string) => Promise<void>;
	onUpload?: (bytes: number) => void;
}): Promise<SavedExport> {
	const safe = safeName(name);
	if (!EXPORT_FORMAT_VALUES.some((known) => known === format) || !safe) return { error: "Invalid export", status: 400 };
	await fs.mkdir(dir, { recursive: true });
	const folder = await fs.lstat(dir);
	if (folder.isSymbolicLink() || !folder.isDirectory()) return { error: "The exports folder must be a folder, not a link", status: 403 };
	await removeLeftParts(dir);
	// Each save writes its own new file first; it gets its name only when it is complete.
	try {
		let bytes: number;
		try {
			bytes = await writeExportBody(temp, body, maxBytes, signal, onUpload);
		} catch (error) {
			if (error instanceof TooLarge) return { error: `Export larger than ${maxBytes} bytes`, status: 413 };
			if (DISK_FULL.has((error as NodeJS.ErrnoException).code ?? "")) return await diskFullError(dir);
			throw error;
		}
		if (expectedBytes !== undefined && bytes !== expectedBytes)
			return { error: `The export arrived incomplete: ${bytes} of ${expectedBytes} bytes`, status: 400 };
		let hardLinks = true;
		for (let n = 1; n <= 999; ) {
			signal?.throwIfAborted();
			const file = `${safe}${n > 1 ? ` (${n})` : ""}.${format}`;
			const target = path.join(dir, file);
			try {
				await beforePublish?.(target, temp);
				signal?.throwIfAborted();
				if (hardLinks) {
					// Linked under the name only if it is free.
					await fs.link(temp, target);
				} else {
					// Without hard links: the name is taken (created only if free), then the file moved onto it
					// (retried while something such as a virus scanner briefly holds it).
					await (await fs.open(target, "wx")).close();
					try {
						await renameWithRetry(temp, target);
					} catch (error) {
						await fs.rm(target, { force: true });
						throw error;
					}
				}
				return { file, bytes };
			} catch (error) {
				const code = (error as NodeJS.ErrnoException).code ?? "";
				if (code === "EEXIST") n++;
				else if (hardLinks && NO_HARD_LINKS.has(code)) hardLinks = false;
				else if (DISK_FULL.has(code)) return await diskFullError(dir);
				else throw error;
			}
		}
		return { error: "Too many exports with this name", status: 400 };
	} finally {
		await fs.rm(temp, { force: true });
	}
}
