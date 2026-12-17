// Server side of the draft file: a draft is applied once. When the editor reports a draft as applied,
// draft.json moves to drafts-applied/, so no other project opened later picks it up again.
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { atomicWrite } from "@/services/storage/server/files";
import { isVersionId, noteDraft } from "@/services/storage/server/versions";
import type { StagedDraft } from "./staged-draft";

/** Test seams: run between the steps, to simulate an agent writing a new draft at that moment. */
export type ConsumeHooks = { beforeClaim?: () => Promise<void>; afterClaim?: () => Promise<void> };

async function readRev(file: string): Promise<unknown> {
	try {
		return (JSON.parse(await fs.readFile(file, "utf8")) as { rev?: unknown })?.rev;
	} catch {
		return undefined;
	}
}

const unique = () => `${Date.now()}-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * Move `draft.json` to `drafts-applied/<rev>-<time>.json` when its rev is the one just applied.
 * A newer draft written meanwhile (another rev) stays in place. Returns where the draft went, or null.
 *
 * The file is claimed first (renamed away, which is atomic) and its rev checked after: checking first and
 * moving after could move a newer draft the agent wrote in between.
 */
export async function consumeAppliedDraft(workspace: string, rev: unknown, hooks: ConsumeHooks = {}): Promise<string | null> {
	if (typeof rev !== "string" || !rev) return null;
	const file = path.join(workspace, "draft.json");
	// Most of the time draft.json still holds that draft; when it does not, nothing needs to move.
	if ((await readRev(file)) !== rev) return null;
	await hooks.beforeClaim?.();
	const dir = path.join(workspace, "drafts-applied");
	await fs.mkdir(dir, { recursive: true });
	const claim = path.join(dir, `.claim-${unique()}.json`);
	try {
		await fs.rename(file, claim);
	} catch {
		return null;
	}
	await hooks.afterClaim?.();
	if ((await readRev(claim)) === rev) {
		const safe = rev.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80) || "draft";
		const target = path.join(dir, `${safe}-${Date.now()}.json`);
		await fs.rename(claim, target);
		return target;
	}
	await putBack(claim, file, dir);
	return null;
}

/**
 * Notes an applied draft on the version kept before it: how many changes it made, and what Reject needs when it
 * staged edits for review (`staged`, as the editor sent it with the result). When that cannot be kept the draft is
 * applied all the same: a rejected edit of it then waits for the agent.
 */
export async function noteAppliedDraft({ applied, projectId, versionBefore, appliedAt, results, resultsTooLarge }: Record<string, unknown>, staged: unknown): Promise<void> {
	if (applied !== true || typeof projectId !== "string" || !/^[\w-]{1,128}$/.test(projectId) || typeof versionBefore !== "string" || !isVersionId(versionBefore)) return;
	const time = typeof appliedAt === "string" ? Date.parse(appliedAt) : Number.NaN;
	await noteDraft(projectId, versionBefore, {
		at: new Date(Number.isNaN(time) ? Date.now() : time).toISOString(),
		// A result too large to store comes without them, only with how many there were.
		changes: typeof resultsTooLarge === "number" ? resultsTooLarge : Array.isArray(results) ? results.filter((result) => result?.ok === true).length : 0,
		staged: isStagedDraft(staged) ? staged : undefined,
	}).catch((error) => console.error(`Could not note a draft with its version (${projectId}):`, error));
}

const isStagedDraft = (value: unknown): value is StagedDraft => {
	const { notes, changes } = (value ?? {}) as { notes?: unknown; changes?: unknown };
	return Array.isArray(notes) && notes.every((id) => typeof id === "string") && typeof changes === "string";
};

/** Where a draft's own result is kept, relative to the workspace (`draft-result.json` holds the latest one). */
export function draftResultFile(rev: string): string {
	return path.join("draft-results", `${safeName(rev)}.json`);
}

/** Where the latest result of a project's drafts is kept, relative to the workspace. */
export function projectResultFile(projectId: string): string {
	return path.join("draft-results", "projects", `${safeName(projectId)}.json`);
}

/**
 * A readable start, and a hash of the whole key: keys that differ only in case or in other characters
 * get their own files, also on file systems that ignore case.
 */
function safeName(key: string): string {
	const hash = createHash("sha256").update(key).digest("hex").slice(0, 16);
	return `${key.replace(/[^\w-]/g, "_").slice(0, 48)}-${hash}`;
}

/** A stored result, or null when there is none. A file that cannot be read for a moment is read again. */
async function readResult(file: string): Promise<Record<string, unknown> | null> {
	for (let attempt = 1; ; attempt++) {
		try {
			const value = JSON.parse(await fs.readFile(file, "utf8"));
			return value && typeof value === "object" ? value : null;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT" || error instanceof SyntaxError) return null;
			if (attempt >= 5) throw error;
			await new Promise((resolve) => setTimeout(resolve, 40 * attempt));
		}
	}
}

/** When a result's draft was queued in the editor (or applied, for older editors and the server). */
const queuedAt = (result: unknown): string | null => {
	const { startedAt, appliedAt } = (result ?? {}) as { startedAt?: unknown; appliedAt?: unknown };
	return typeof startedAt === "string" ? startedAt : typeof appliedAt === "string" ? appliedAt : null;
};

/**
 * Keeps a draft's result: under its rev in `draft-results/`, and as the latest one (`draft-result.json`,
 * and the project's own in `draft-results/projects/`) unless that holds the result of a draft queued
 * later. Drafts of different projects can finish out of order (a closed project's draft reports once its
 * own upload or rollback is done), and a result posted again after a server restart is older too: neither
 * replaces the newer result, and both stay readable by rev.
 */
export function recordDraftResult(workspace: string, result: Record<string, unknown>, hooks: { afterRead?: () => Promise<void> } = {}): Promise<void> {
	// One at a time per workspace (route modules can be separate copies: kept on the process), so a
	// result cannot read the latest one, then write over a later result that landed in between.
	const key = path.resolve(workspace).toLowerCase();
	const queues = (resultStore.__bopcutDraftResults ??= new Map());
	const run = (queues.get(key) ?? Promise.resolve()).then(async () => {
		const text = JSON.stringify(result, null, 1);
		if (typeof result.rev === "string" && result.rev) await atomicWrite(path.join(workspace, draftResultFile(result.rev)), text);
		const latest = [path.join(workspace, "draft-result.json")];
		if (typeof result.projectId === "string" && result.projectId) latest.push(path.join(workspace, projectResultFile(result.projectId)));
		for (const file of latest) {
			const last = await readResult(file);
			await hooks.afterRead?.();
			const [before, now] = [queuedAt(last), queuedAt(result)];
			if (!(before && now && before > now)) await atomicWrite(file, text);
		}
	});
	const settled = run.catch(() => {});
	queues.set(key, settled);
	void settled.then(() => {
		if (queues.get(key) === settled) queues.delete(key);
	});
	return run;
}
const resultStore = globalThis as typeof globalThis & { __bopcutDraftResults?: Map<string, Promise<void>> };

/** The claimed file is a newer draft: back to draft.json, unless the agent already wrote an even newer one. */
async function putBack(claim: string, file: string, dir: string): Promise<void> {
	try {
		// A hard link fails when draft.json exists again, so an even newer draft is never overwritten.
		await fs.link(claim, file);
		await fs.unlink(claim);
		return;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
			// No hard links on this file system: rename back if draft.json is still free.
			const free = await fs.stat(file).then(() => false, () => true);
			if (free) {
				await fs.rename(claim, file);
				return;
			}
		}
	}
	// Superseded by a newer draft, as if the agent had overwritten it: keep it for reference.
	await fs.rename(claim, path.join(dir, `superseded-${unique()}.json`));
}
