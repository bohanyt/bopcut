// What an agent left in the workspace that the person has not opened yet, for the home page:
// the bundle (bundle/bundle.json) until it is imported, and the drafts (the queue in drafts/, and draft.json)
// until an editor answers them.
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { atomicWrite } from "@/services/storage/server/files";
import { queuedDrafts } from "./draft-queue";
import { draftResultFile } from "./draft-store";
import { readTextLimited } from "./export-server";
import { BUNDLE_REV_HEADER, type Inbox, type InboxBundle, type InboxDraft } from "./inbox-types";

const IMPORTED_FILE = "bundle-imported.json";

const bundleFile = (workspace: string) => path.join(workspace, "bundle", "bundle.json");
/** A bundle's version: the SHA-256 of its file. */
export const revOf = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === "ENOENT";
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function readFile(file: string): Promise<{ bytes: Buffer; modifiedAt: string } | null> {
	try {
		const [bytes, stat] = await Promise.all([fs.readFile(file), fs.stat(file)]);
		return { bytes, modifiedAt: stat.mtime.toISOString() };
	} catch (error) {
		if (missing(error)) return null;
		throw error;
	}
}

async function importedRev(workspace: string): Promise<string | null> {
	try {
		const record = JSON.parse(await fs.readFile(path.join(workspace, IMPORTED_FILE), "utf8")) as { rev?: unknown };
		return typeof record?.rev === "string" ? record.rev : null;
	} catch {
		return null;
	}
}

const count = (list: unknown) => (Array.isArray(list) ? list.length : 0);
const size = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? n : null);

async function readBundle(workspace: string): Promise<InboxBundle | null> {
	const file = await readFile(bundleFile(workspace));
	if (!file) return null;
	const rev = revOf(file.bytes);
	if ((await importedRev(workspace)) === rev) return null;
	let bundle: Record<string, unknown>;
	try {
		bundle = JSON.parse(file.bytes.toString("utf8"));
		if (!bundle || typeof bundle !== "object" || Array.isArray(bundle)) throw new Error("it is not a JSON object");
	} catch (error) {
		return { rev, modifiedAt: file.modifiedAt, error: `bundle/bundle.json cannot be read: ${message(error)}` };
	}
	const overlay = Array.isArray(bundle.overlay) ? bundle.overlay : [];
	return {
		rev, modifiedAt: file.modifiedAt,
		name: typeof bundle.name === "string" && bundle.name.trim() ? bundle.name : "bundle",
		assets: count(bundle.assets),
		items: count(bundle.main) + count(bundle.audio) + overlay.reduce((sum: number, track) => sum + count((track as { elements?: unknown })?.elements), 0),
		width: size(bundle.width), height: size(bundle.height),
	};
}

async function readDraft(workspace: string, name = "draft.json"): Promise<InboxDraft | null> {
	const file = await readFile(path.join(workspace, name));
	if (!file) return null;
	let draft: Record<string, unknown>;
	try {
		draft = JSON.parse(file.bytes.toString("utf8"));
		if (!draft || typeof draft !== "object" || Array.isArray(draft)) throw new Error("it is not a JSON object");
	} catch (error) {
		return { modifiedAt: file.modifiedAt, error: `${path.basename(name)} cannot be read: ${message(error)}` };
	}
	// The editor skips a draft without a rev.
	if (typeof draft.rev !== "string" || !draft.rev) return { modifiedAt: file.modifiedAt, error: "draft.json has no rev, so no editor applies it." };
	// Answered already (an editor posted its result, but the file was not moved aside).
	const answered = async (name: string) => (await fs.readFile(path.join(workspace, name), "utf8").then(JSON.parse).catch(() => null))?.rev === draft.rev;
	if ((await answered("draft-result.json")) || (await answered(draftResultFile(draft.rev)))) return null;
	return {
		modifiedAt: file.modifiedAt, rev: draft.rev,
		projectId: typeof draft.projectId === "string" && draft.projectId ? draft.projectId : null,
		label: typeof draft.label === "string" && draft.label.trim() ? draft.label : null,
		ops: count(draft.ops),
	};
}

export async function readInbox(workspace: string): Promise<Inbox> {
	const [bundle, ...drafts] = await Promise.all([
		readBundle(workspace).catch((error): InboxBundle => ({ rev: "", modifiedAt: "", error: message(error) })),
		...[undefined, ...(await queuedDrafts(workspace)).map(({ file }) => file)].map((name) =>
			readDraft(workspace, name).catch((error): InboxDraft => ({ modifiedAt: "", error: message(error) }))),
	]);
	return { bundle, drafts: drafts.filter((draft) => draft !== null).sort((a, b) => a.modifiedAt < b.modifiedAt ? -1 : a.modifiedAt > b.modifiedAt ? 1 : 0) };
}

/** GET /api/agent/bundle: bundle.json as it is, with the version it is. */
export async function bundleResponse(workspace: string): Promise<Response> {
	const file = await readFile(bundleFile(workspace));
	if (!file) return Response.json({ error: "No bundle: write bundle/bundle.json in the agent workspace first." }, { status: 404 });
	return new Response(new Uint8Array(file.bytes), {
		headers: { "Content-Type": "application/json", "Cache-Control": "no-store", [BUNDLE_REV_HEADER]: revOf(file.bytes) },
	});
}

/** POST /api/agent/bundle-imported `{rev, projectId}`: that version of the bundle is a project now, and leaves the home page. */
export async function markBundleImported(req: Request, workspace: string): Promise<Response> {
	const text = await readTextLimited(req, 4096);
	let body: { rev?: unknown; projectId?: unknown } | null = null;
	try {
		body = text === null ? null : JSON.parse(text);
	} catch {
		// handled below
	}
	if (typeof body?.rev !== "string" || !/^[0-9a-f]{64}$/.test(body.rev) || typeof body.projectId !== "string" || !/^[\w-]{1,128}$/.test(body.projectId)) {
		return Response.json({ error: "Send {rev, projectId}: the bundle's rev and the new project's id." }, { status: 400 });
	}
	await recordBundleImport(workspace, body.rev, body.projectId);
	return Response.json({ ok: true });
}

async function recordBundleImport(workspace: string, rev: string, projectId: string) {
	const record = { rev, projectId, importedAt: new Date().toISOString() };
	await atomicWrite(path.join(workspace, IMPORTED_FILE), JSON.stringify(record, null, 1));
}

/**
 * An agent imported a bundle file (import_bundle, the CLI's import): when it is bundle/bundle.json, that
 * version leaves the home page as after its button. Only while the file still holds it: a newer version
 * written since (and maybe imported from the home page meanwhile) stays as it is.
 */
export async function recordInboxImport(workspace: string, { file, rev }: { file: string; rev: string }, projectId: string) {
	const inbox = await fs.realpath(bundleFile(workspace)).catch(() => null);
	if (!inbox || path.relative(inbox, file) !== "") return;
	const current = await readFile(inbox);
	if (current && revOf(current.bytes) === rev) await recordBundleImport(workspace, rev, projectId);
}
