import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { dataRoot, projectDir, withProjectLock } from "@/services/storage/server/files";
import { deleteProjectFiles } from "@/services/storage/server/project-delete";
import { readTextLimited } from "./export-server";
import { launchBrowser, type RunningBrowser } from "./hidden-browser";
import { fileInside } from "./inside";

/**
 * Bundles made into projects with no editor tab open (#1158), for the MCP `import_bundle` tool and the
 * CLI's `import`. Each bundle waits under a key of its own, so bundles sent back to back never take each
 * other's place. A hidden browser opens /agent/import/<key>, which imports it as the home page's
 * **Import as a project** does (media processed in the browser, saved to the server) and reports the
 * new project's ID. One import runs at a time, on a browser profile of its own; the others wait.
 */

/** The longest one import may take: the media of a long bundle can be gigabytes. */
export const IMPORT_TIMEOUT_MS = 30 * 60_000;
/** A bundle sent inline or read from a file is at most this large. */
export const MAX_BUNDLE_BYTES = 32 * 1024 * 1024;

type Report = { projectId: string; name: string } | { error: string };
type Pending = {
	bundle: Record<string, unknown>; stage(stage: string): void; settle(report: Report): void;
	/** The new project's ID, reported before the page saves anything, so an import stopped halfway is deleted. */
	creating?: string;
	/** The page answered with its error: it deleted what it saved before it answered. */
	failed?: boolean;
};
// Route modules can be separate copies: the waiting imports are kept on the process.
const store = globalThis as typeof globalThis & { __bopcutBundleImports?: { pending: Map<string, Pending>; tail: Promise<void>; waiting: number } };
const state = (store.__bopcutBundleImports ??= { pending: new Map(), tail: Promise.resolve(), waiting: 0 });

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const isProjectId = (value: unknown): value is string => typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value);

/** The bundle as an import takes it: a JSON object with a name and a list of assets, or why not. */
export function checkBundle(bundle: unknown): Record<string, unknown> {
	if (!isObject(bundle)) throw new Error("A bundle is a JSON object: {name, width, height, assets, main, audio, overlay} (see AGENT.md, bundle.json).");
	if (typeof bundle.name !== "string" || !bundle.name.trim()) throw new Error("The bundle needs a name.");
	if (!Array.isArray(bundle.assets)) throw new Error("The bundle needs assets: a list, empty when it has no media.");
	for (const key of ["main", "audio", "overlay"] as const) {
		if (bundle[key] !== undefined && !Array.isArray(bundle[key])) throw new Error(`The bundle's ${key} must be a list.`);
	}
	return bundle;
}

/** A bundle file under the files root (a path relative to it), read and checked. */
export async function readBundleFile(filesRoot: string, relative: string): Promise<Record<string, unknown>> {
	if (!relative.trim() || path.isAbsolute(relative)) throw new Error("Pass path relative to AGENT_FILES_ROOT, for example bundle/part-2.json.");
	const file = await fileInside(filesRoot, ...relative.split(/[\\/]/)).catch(() => null);
	if (!file) throw new Error(`No bundle file at ${relative} under AGENT_FILES_ROOT.`);
	const { size } = await fs.stat(file);
	if (size > MAX_BUNDLE_BYTES) throw new Error(`${relative} is larger than ${MAX_BUNDLE_BYTES / 1024 / 1024} MB.`);
	let parsed: unknown;
	try {
		parsed = JSON.parse(await fs.readFile(file, "utf8"));
	} catch (error) {
		throw new Error(`${relative} is not valid JSON: ${message(error)}`);
	}
	return checkBundle(parsed);
}

/** Waits for the imports ahead of this one; returns the release for the next. */
async function takeTurn(signal: AbortSignal | undefined, stage: (text: string) => void): Promise<() => void> {
	const ahead = state.tail;
	let release!: () => void;
	const mine = new Promise<void>((resolve) => { release = resolve; });
	state.tail = ahead.then(() => mine);
	state.waiting++;
	try {
		if (state.waiting > 1) stage(`waiting for ${state.waiting - 1} import${state.waiting > 2 ? "s" : ""} ahead`);
		await new Promise<void>((resolve, reject) => {
			const abort = () => reject(signal?.reason ?? new Error("The import was cancelled."));
			if (signal?.aborted) return abort();
			signal?.addEventListener("abort", abort, { once: true });
			void ahead.then(() => {
				signal?.removeEventListener("abort", abort);
				resolve();
			});
		});
	} catch (error) {
		// Out of the line: the next one goes on once the ones ahead are done.
		void ahead.then(release);
		throw error;
	} finally {
		state.waiting--;
	}
	return release;
}

/**
 * Makes `bundle` a new project in a hidden browser and answers with its ID and name. Bundles sent while
 * one imports wait their turn. A failed import leaves no project behind (the page deletes what it saved).
 */
export async function importBundle({ bundle, origin, launch = launchBrowser, profileRoot = dataRoot(), timeoutMs = IMPORT_TIMEOUT_MS, signal, stage = () => {} }: {
	bundle: Record<string, unknown>; origin: string;
	launch?: (url: string, profile: string) => RunningBrowser;
	profileRoot?: string; timeoutMs?: number; signal?: AbortSignal;
	/** What the import is doing now, for a job's progress. */
	stage?: (text: string) => void;
}): Promise<{ projectId: string; name: string }> {
	checkBundle(bundle);
	const release = await takeTurn(signal, stage);
	const key = randomUUID();
	let browser: RunningBrowser | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let onAbort: (() => void) | undefined;
	let pending: Pending | undefined;
	let imported = false;
	try {
		const report = new Promise<Report>((resolve) => {
			pending = { bundle, stage, settle: resolve };
			state.pending.set(key, pending);
		});
		stage("opening the hidden browser");
		const profile = path.join(profileRoot, ".import-browser");
		await fs.mkdir(profile, { recursive: true });
		browser = launch(new URL(`/agent/import/${key}`, origin).href, profile);
		const closed = browser.exited.then((exit) => ({
			error: `The hidden browser closed before the import finished${exit && "error" in exit && exit.error ? `: ${exit.error}` : ""}. Import it from the home page's From the agent tab instead.`,
		}));
		const late = new Promise<Report>((resolve) => {
			timer = setTimeout(() => resolve({ error: `The import took longer than ${Math.round(timeoutMs / 60_000)} min and was stopped. What it had saved is deleted.` }), timeoutMs);
		});
		const cancelled = new Promise<Report>((resolve) => {
			onAbort = () => resolve({ error: message(signal?.reason ?? "The import was cancelled.") });
			if (signal?.aborted) onAbort();
			else signal?.addEventListener("abort", onAbort, { once: true });
		});
		const result = await Promise.race([report, closed, late, cancelled]);
		if ("error" in result) throw new Error(result.error);
		imported = true;
		return result;
	} finally {
		clearTimeout(timer);
		if (onAbort) signal?.removeEventListener("abort", onAbort);
		state.pending.delete(key);
		await browser?.stop().catch(() => {});
		// Stopped halfway (cancelled, timed out, closed): what the page saved goes, so no media are left
		// without a project. A page that failed deleted its own first; only what it could not delete is left.
		const half = imported ? undefined : pending?.creating;
		const left = half && (!pending?.failed || await fs.stat(projectDir(half)).then(() => true, () => false));
		if (half && left) {
			await withProjectLock(half, () => deleteProjectFiles(half)).catch((error) => {
				console.error(`Could not delete the unfinished import ${half}:`, error);
			});
		}
		release();
	}
}

/** GET /api/agent/import/<key>: the bundle the hidden browser imports, while its import waits for it. */
export function importedBundleResponse(key: string): Response {
	const pending = state.pending.get(key);
	if (!pending) return Response.json({ error: "No import waits under this key." }, { status: 404 });
	return Response.json(pending.bundle, { headers: { "Cache-Control": "no-store" } });
}

/**
 * POST /api/agent/import/<key> `{creating}` | `{stage}` | `{projectId, name}` | `{error}`: the new project's ID before
 * anything is saved, then the hidden browser's progress and answer.
 */
export async function importReportResponse(req: Request, key: string): Promise<Response> {
	const pending = state.pending.get(key);
	if (!pending) return Response.json({ error: "No import waits under this key." }, { status: 404 });
	const text = await readTextLimited(req, 64 * 1024);
	let body: unknown = null;
	try { body = text === null ? null : JSON.parse(text); } catch { /* answered below */ }
	if (isObject(body) && body.creating !== undefined) {
		// Only a project that does not exist yet: an import stopped halfway deletes it.
		const fresh = isProjectId(body.creating) && !pending.creating
			&& await fs.stat(projectDir(body.creating)).then(() => false, (error) => error?.code === "ENOENT");
		if (!fresh) {
			pending.settle({ error: "The hidden browser reported a project that is not a new one." });
			return Response.json({ error: "Send the ID of a new project, once." }, { status: 400 });
		}
		pending.creating = body.creating as string;
	} else if (isObject(body) && typeof body.stage === "string") pending.stage(body.stage.slice(0, 200));
	else if (isObject(body) && body.projectId !== undefined) {
		// An answer the import cannot use ends it: waiting would only run into the timeout.
		if (!isProjectId(body.projectId) || (pending.creating !== undefined && body.projectId !== pending.creating)) {
			pending.settle({ error: "The hidden browser answered without a valid project ID." });
			return Response.json({ error: "Send a valid projectId." }, { status: 400 });
		}
		pending.settle({ projectId: body.projectId, name: typeof body.name === "string" ? body.name : String(pending.bundle.name) });
	} else if (isObject(body) && typeof body.error === "string") {
		pending.failed = true;
		pending.settle({ error: body.error.slice(0, 2000) || "The import failed." });
	} else return Response.json({ error: "Send {creating}, {stage}, {projectId, name} or {error}." }, { status: 400 });
	return Response.json({ ok: true });
}

/**
 * POST /api/agent/cli/import `{bundle}` or `{path}` (relative to AGENT_FILES_ROOT), with `timeoutMs`:
 * answers `{projectId, name}` once the bundle is a project.
 */
export async function importRequestResponse(req: Request, { filesRoot, launch, profileRoot }: {
	filesRoot: string; launch?: (url: string, profile: string) => RunningBrowser; profileRoot?: string;
}): Promise<Response> {
	const text = await readTextLimited(req, MAX_BUNDLE_BYTES + 64 * 1024);
	if (text === null) return Response.json({ error: `The bundle is larger than ${MAX_BUNDLE_BYTES / 1024 / 1024} MB.` }, { status: 413 });
	let body: unknown = null;
	try { body = JSON.parse(text); } catch { /* answered below */ }
	if (!isObject(body) || (body.bundle === undefined) === (body.path === undefined)) {
		return Response.json({ error: "Send {bundle} (the bundle itself) or {path} (a bundle file under AGENT_FILES_ROOT)." }, { status: 400 });
	}
	const { timeoutMs } = body;
	if (timeoutMs !== undefined && (!Number.isInteger(timeoutMs) || (timeoutMs as number) < 1000 || (timeoutMs as number) > 86_400_000)) {
		return Response.json({ error: "Pass timeoutMs from 1000 to 86400000." }, { status: 400 });
	}
	try {
		const bundle = body.path !== undefined
			? await readBundleFile(filesRoot, typeof body.path === "string" ? body.path : "")
			: checkBundle(body.bundle);
		const result = await importBundle({ bundle, origin: new URL(req.url).origin, launch, profileRoot, timeoutMs: timeoutMs as number | undefined, signal: req.signal });
		return Response.json(result);
	} catch (error) {
		return Response.json({ error: message(error) }, { status: req.signal.aborted ? 499 : 422 });
	}
}
