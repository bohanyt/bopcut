import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { dataRoot, projectDir, statFile, withProjectLock } from "@/services/storage/server/files";
import { deleteProjectFiles } from "@/services/storage/server/project-delete";
import { projectFile } from "@/services/storage/server/projects";
import { readTextLimited } from "./export-server";
import { launchBrowser, type RunningBrowser } from "./hidden-browser";
import { recordInboxImport, revOf } from "./inbox";
import { fileInside } from "./inside";

/**
 * Bundles made into projects with no editor tab open (#1158), for the MCP `import_bundle` tool and the
 * CLI's `import`. Each bundle waits under a key of its own, so bundles sent back to back never take each
 * other's place. A hidden browser opens /agent/import/<key>, which imports it as the home page's
 * **Import as a project** does (media processed in the browser, saved to the server) under the project ID
 * this server chose for it, and reports when it is done. One import runs at a time, on a browser profile
 * of its own; the others wait.
 */

/** The longest one import may take, its wait for the imports ahead included: the media of a long bundle can be gigabytes. */
export const IMPORT_TIMEOUT_MS = 30 * 60_000;
/** The shortest and longest timeouts an import accepts. */
export const MIN_IMPORT_TIMEOUT_MS = 1000;
export const MAX_IMPORT_TIMEOUT_MS = 86_400_000;
/** A bundle sent inline or read from a file is at most this large. */
export const MAX_BUNDLE_BYTES = 32 * 1024 * 1024;

type Report = { projectId: string; name: string } | { error: string };
type Pending = {
	bundle: Record<string, unknown>;
	/** The new project's ID, chosen here: the page saves under it, and an import stopped halfway deletes it. */
	projectId: string;
	stage(stage: string): void; settle(report: Report): void;
	/** The page answered with its error: it deleted what it saved before it answered. */
	failed?: boolean;
};
// Route modules can be separate copies: the waiting imports are kept on the process.
// `queued` counts the imports in line, the running one included.
const store = globalThis as typeof globalThis & { __bopcutBundleImports?: { pending: Map<string, Pending>; tail: Promise<void>; queued: number } };
const state = (store.__bopcutBundleImports ??= { pending: new Map(), tail: Promise.resolve(), queued: 0 });

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The bundle as an import takes it: a JSON object with a name and a list of assets, or why not. */
export function checkBundle(bundle: unknown): Record<string, unknown> {
	if (!isObject(bundle)) throw new Error("A bundle is a JSON object: {name, width, height, assets, main, audio, overlay} (see AGENT.md, bundle.json).");
	if (typeof bundle.name !== "string" || !bundle.name.trim()) throw new Error("The bundle needs a name.");
	if (!Array.isArray(bundle.assets)) throw new Error("The bundle needs assets: a list, empty when it has no media.");
	for (const key of ["main", "audio", "overlay"] as const) {
		if (bundle[key] !== undefined && !Array.isArray(bundle[key])) throw new Error(`The bundle's ${key} must be a list.`);
	}
	const keyless = bundle.assets.findIndex((asset) => !isObject(asset) || typeof asset.key !== "string" || !asset.key.trim());
	if (keyless >= 0) {
		throw new Error(`The bundle's assets[${keyless}] has no key. Each asset is {key, path, type: video|image|audio|model, name}: key is a short name of your own, and an element shows the asset with asset: "that key".`);
	}
	return bundle;
}

/** A bundle file under the files root (a path relative to it), read and checked, with where it is and its version. */
export async function readBundleFile(filesRoot: string, relative: string): Promise<{ bundle: Record<string, unknown>; file: string; rev: string }> {
	if (!relative.trim() || path.isAbsolute(relative)) throw new Error("Pass path relative to AGENT_FILES_ROOT, for example bundle/part-2.json.");
	const file = await fileInside(filesRoot, ...relative.split(/[\\/]/)).catch(() => null);
	if (!file) throw new Error(`No bundle file at ${relative} under AGENT_FILES_ROOT.`);
	const { size } = await fs.stat(file);
	if (size > MAX_BUNDLE_BYTES) throw new Error(`${relative} is larger than ${MAX_BUNDLE_BYTES / 1024 / 1024} MB.`);
	const bytes = await fs.readFile(file);
	let parsed: unknown;
	try {
		parsed = JSON.parse(bytes.toString("utf8"));
	} catch (error) {
		throw new Error(`${relative} is not valid JSON: ${message(error)}`);
	}
	return { bundle: checkBundle(parsed), file, rev: revOf(bytes) };
}

/** A bundle sent as it is (not a file), checked and at most MAX_BUNDLE_BYTES as JSON. */
export function inlineBundle(value: unknown): Record<string, unknown> {
	const bundle = checkBundle(value);
	if (Buffer.byteLength(JSON.stringify(bundle)) > MAX_BUNDLE_BYTES) throw new Error(`The bundle is larger than ${MAX_BUNDLE_BYTES / 1024 / 1024} MB.`);
	return bundle;
}

/** The bundle an agent asked for: sent as it is, or a file under the files root (then with where it is and its version). */
export type BundleSource = { bundle: Record<string, unknown>; file?: string; rev?: string };
export async function requestedBundle({ bundle, path: relative, filesRoot }: { bundle?: unknown; path?: unknown; filesRoot: string }): Promise<BundleSource> {
	if ((bundle === undefined) === (relative === undefined)) throw new Error("Pass bundle (the bundle itself) or path (a bundle file under AGENT_FILES_ROOT).");
	return relative !== undefined ? readBundleFile(filesRoot, typeof relative === "string" ? relative : "") : { bundle: inlineBundle(bundle) };
}

/**
 * Imports a requested bundle. When it is the workspace's bundle/bundle.json, that version leaves the home
 * page's From the agent tab once it is a project.
 */
export async function importRequested({ source, workspace, ...options }: { source: BundleSource; workspace: string }
	& Omit<Parameters<typeof importBundle>[0], "bundle">): Promise<{ projectId: string; name: string }> {
	const result = await importBundle({ ...options, bundle: source.bundle });
	if (source.file && source.rev) {
		await recordInboxImport(workspace, { file: source.file, rev: source.rev }, result.projectId)
			.catch((error) => console.error("Could not record the bundle import", error));
	}
	return result;
}

/** Waits for the imports ahead of this one, until `deadline`; returns the release for the next. */
async function takeTurn({ signal, stage, deadline, late }: {
	signal?: AbortSignal; stage(text: string): void; deadline: number; late(): Error;
}): Promise<() => void> {
	const ahead = state.tail;
	let pass!: () => void;
	const mine = new Promise<void>((resolve) => { pass = resolve; });
	state.tail = ahead.then(() => mine);
	const before = state.queued++;
	let out = false;
	const leave = () => {
		if (out) return;
		out = true;
		state.queued--;
	};
	let timer: ReturnType<typeof setTimeout> | undefined;
	let abort: (() => void) | undefined;
	try {
		if (before > 0) stage(`waiting for ${before} import${before > 1 ? "s" : ""} ahead`);
		await new Promise<void>((resolve, reject) => {
			abort = () => reject(signal?.reason ?? new Error("The import was cancelled."));
			if (signal?.aborted) return abort();
			signal?.addEventListener("abort", abort, { once: true });
			timer = setTimeout(() => reject(late()), Math.max(0, deadline - Date.now()));
			void ahead.then(resolve);
		});
		// Its turn came as its time ran out, or after it was cancelled: it does not start.
		if (Date.now() >= deadline) throw late();
		signal?.throwIfAborted();
	} catch (error) {
		// Out of the line: the next one goes on once the ones ahead are done.
		leave();
		void ahead.then(pass);
		throw error;
	} finally {
		clearTimeout(timer);
		if (abort) signal?.removeEventListener("abort", abort);
	}
	return () => {
		leave();
		pass();
	};
}

/**
 * Makes `bundle` a new project in a hidden browser and answers with its ID and name. Bundles sent while
 * one imports wait their turn; `timeoutMs` counts that wait too. An import that fails or is stopped
 * leaves no project behind: the page deletes what it saved when it fails, and this deletes the rest.
 */
export async function importBundle({ bundle, origin, launch = launchBrowser, profileRoot = dataRoot(), timeoutMs = IMPORT_TIMEOUT_MS, signal, stage = () => {} }: {
	bundle: Record<string, unknown>; origin: string;
	launch?: (url: string, profile: string) => RunningBrowser;
	profileRoot?: string; timeoutMs?: number; signal?: AbortSignal;
	/** What the import is doing now, for a job's progress. */
	stage?: (text: string) => void;
}): Promise<{ projectId: string; name: string }> {
	checkBundle(bundle);
	const deadline = Date.now() + timeoutMs;
	const limit = timeoutMs >= 60_000 ? `${Math.round(timeoutMs / 60_000)} min` : `${Math.round(timeoutMs / 1000)} s`;
	const late = () => new Error(`The import took longer than ${limit} and was stopped.`);
	const release = await takeTurn({ signal, stage, deadline, late });
	const key = randomUUID();
	const pending: Pending = { bundle, projectId: randomUUID(), stage, settle: () => {} };
	let browser: RunningBrowser | undefined;
	let stopping: Promise<void> | undefined;
	const stop = () => (stopping ??= browser ? browser.stop().catch(() => {}) : Promise.resolve());
	let timer: ReturnType<typeof setTimeout> | undefined;
	let onAbort: (() => void) | undefined;
	try {
		const report = new Promise<Report>((resolve) => {
			pending.settle = resolve;
			state.pending.set(key, pending);
		});
		const timedOut = new Promise<Report>((resolve) => {
			timer = setTimeout(() => resolve({ error: late().message }), Math.max(0, deadline - Date.now()));
		});
		const cancelled = new Promise<Report>((resolve) => {
			onAbort = () => resolve({ error: message(signal?.reason ?? "The import was cancelled.") });
			if (signal?.aborted) onAbort();
			else signal?.addEventListener("abort", onAbort, { once: true });
		});
		const closed = (async (): Promise<Report> => {
			stage("opening the hidden browser");
			const profile = path.join(profileRoot, ".import-browser");
			await fs.mkdir(profile, { recursive: true });
			// Stopped, cancelled or out of time while the profile was made: no browser starts, and the cancel
			// or the timeout answers.
			if (stopping || signal?.aborted || Date.now() >= deadline) return new Promise<Report>(() => {});
			browser = launch(new URL(`/agent/import/${key}`, origin).href, profile);
			const exit = await browser.exited;
			return {
				error: `The hidden browser closed before the import finished${exit && "error" in exit && exit.error ? `: ${exit.error}` : ""}. Import it from the home page's From the agent tab instead.`,
			};
		})().catch((error): Report => ({ error: `The hidden browser could not start: ${message(error)}` }));
		const result = await Promise.race([report, closed, timedOut, cancelled]);
		if ("projectId" in result) return result;
		// Settled once the page can no longer write, under the project's lock (a save that came in first is
		// on disk; one that comes later is refused): a project whose timeline was saved is made, however the
		// wait ended; anything less is deleted, so no media are left without a project. A page that failed
		// deleted its own before it answered; only what it could not delete is left.
		state.pending.delete(key);
		await stop();
		const id = pending.projectId;
		const made = await withProjectLock(id, async () => {
			if (!pending.failed && await statFile(projectFile(id))) return true;
			if (!pending.failed || await fs.stat(projectDir(id)).then(() => true, (error) => error?.code !== "ENOENT")) await deleteProjectFiles(id);
			return false;
		}).catch((cleanup) => {
			throw new Error(`${result.error} What it had saved could not be deleted (${message(cleanup)}); it stays in the data folder as projects/${id}.`);
		});
		if (made) return { projectId: id, name: String(bundle.name) };
		throw new Error(result.error);
	} finally {
		clearTimeout(timer);
		if (onAbort) signal?.removeEventListener("abort", onAbort);
		state.pending.delete(key);
		await stop();
		release();
	}
}

/** GET /api/agent/import/<key>: the bundle the hidden browser imports and the project ID it saves it under. */
export function importedBundleResponse(key: string): Response {
	const pending = state.pending.get(key);
	if (!pending) return Response.json({ error: "No import waits under this key." }, { status: 404 });
	return Response.json({ bundle: pending.bundle, projectId: pending.projectId }, { headers: { "Cache-Control": "no-store" } });
}

/** POST /api/agent/import/<key> `{stage}` | `{projectId}` | `{error}`: the hidden browser's progress and answer. */
export async function importReportResponse(req: Request, key: string): Promise<Response> {
	const pending = state.pending.get(key);
	if (!pending) return Response.json({ error: "No import waits under this key." }, { status: 404 });
	const text = await readTextLimited(req, 64 * 1024);
	let body: unknown = null;
	try { body = text === null ? null : JSON.parse(text); } catch { /* answered below */ }
	if (isObject(body) && typeof body.stage === "string") pending.stage(body.stage.slice(0, 200));
	else if (isObject(body) && body.projectId !== undefined) {
		// Done only as the project this import chose, once its timeline is saved. An answer the import cannot
		// use ends it: waiting would only run into the timeout.
		let saved: boolean;
		try {
			saved = body.projectId === pending.projectId && !!(await statFile(projectFile(pending.projectId)));
		} catch (error) {
			pending.settle({ error: `Could not check the imported project: ${message(error)}` });
			return Response.json({ error: message(error) }, { status: 500 });
		}
		if (!saved) {
			pending.settle({ error: "The hidden browser reported the import done, but its project was not saved." });
			return Response.json({ error: "Send the projectId of this import once its project is saved." }, { status: 400 });
		}
		pending.settle({ projectId: pending.projectId, name: String(pending.bundle.name) });
	} else if (isObject(body) && typeof body.error === "string") {
		pending.failed = true;
		pending.settle({ error: body.error.slice(0, 2000) || "The import failed." });
	} else return Response.json({ error: "Send {stage}, {projectId} or {error}." }, { status: 400 });
	return Response.json({ ok: true });
}

/**
 * POST /api/agent/cli/import `{bundle}` or `{path}` (relative to AGENT_FILES_ROOT), with `timeoutMs`:
 * answers `{projectId, name}` once the bundle is a project.
 */
export async function importRequestResponse(req: Request, { filesRoot, workspace, launch, profileRoot }: {
	filesRoot: string; workspace: string; launch?: (url: string, profile: string) => RunningBrowser; profileRoot?: string;
}): Promise<Response> {
	const text = await readTextLimited(req, MAX_BUNDLE_BYTES + 64 * 1024);
	if (text === null) return Response.json({ error: `The bundle is larger than ${MAX_BUNDLE_BYTES / 1024 / 1024} MB.` }, { status: 413 });
	let body: unknown = null;
	try { body = JSON.parse(text); } catch { /* answered below */ }
	if (!isObject(body) || (body.bundle === undefined) === (body.path === undefined)) {
		return Response.json({ error: "Send {bundle} (the bundle itself) or {path} (a bundle file under AGENT_FILES_ROOT)." }, { status: 400 });
	}
	const { timeoutMs } = body;
	if (timeoutMs !== undefined && (!Number.isInteger(timeoutMs) || (timeoutMs as number) < MIN_IMPORT_TIMEOUT_MS || (timeoutMs as number) > MAX_IMPORT_TIMEOUT_MS)) {
		return Response.json({ error: `Pass timeoutMs from ${MIN_IMPORT_TIMEOUT_MS} to ${MAX_IMPORT_TIMEOUT_MS}.` }, { status: 400 });
	}
	try {
		const source = await requestedBundle({ bundle: body.bundle, path: body.path, filesRoot });
		const result = await importRequested({ source, workspace, origin: new URL(req.url).origin, launch, profileRoot,
			timeoutMs: timeoutMs as number | undefined, signal: req.signal });
		return Response.json(result);
	} catch (error) {
		return Response.json({ error: message(error) }, { status: req.signal.aborted ? 499 : 422 });
	}
}
