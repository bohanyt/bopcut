// A project's script in the agent workspace (`scripts/<projectId>.txt`): read by the editor's Script
// panel while it is open, written by an agent or pasted in the panel.
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { readTextLimited } from "@/agent/export-server";
import { atomicWrite } from "@/services/storage/server/files";
import { duplicateCodesError } from "./script-lines";

export const MAX_SCRIPT_BYTES = 256 * 1024;
const PROJECT_ID = /^[a-zA-Z0-9-]{1,128}$/;

/** Where a project's script lives in the agent workspace: `scripts/<projectId>.txt` (or `.md`). */
export const scriptFile = (workspace: string, projectId: string, extension: ".txt" | ".md" = ".txt") => path.join(workspace, "scripts", `${projectId}${extension}`);

/** The project's script file that exists: the `.txt`, else the `.md` the playbook writes; null when neither does. */
async function existingScript(workspace: string, projectId: string): Promise<string | null> {
	for (const extension of [".txt", ".md"] as const) {
		const file = scriptFile(workspace, projectId, extension);
		try {
			await fs.access(file);
			return file;
		} catch {
			// try the next
		}
	}
	return null;
}

/** The project's script text, or null when it has none (or it is too large to be a script). */
export async function readProjectScript(workspace: string, projectId: string): Promise<string | null> {
	const file = await existingScript(workspace, projectId);
	if (!file) return null;
	try {
		const stat = await fs.stat(file);
		return stat.size > MAX_SCRIPT_BYTES ? null : await fs.readFile(file, "utf8");
	} catch {
		return null;
	}
}

const tag = (text: string | null) => `"${createHash("sha1").update(text === null ? "\0none" : `t${text}`).digest("hex").slice(0, 20)}"`;

function projectIdOf(req: Request): string | null {
	const id = new URL(req.url).searchParams.get("projectId") ?? "";
	return PROJECT_ID.test(id) ? id : null;
}

/** The script as stored now (null when there is none); throws when the file cannot be read. */
async function currentScript(workspace: string, projectId: string): Promise<string | null> {
	try {
		const file = await existingScript(workspace, projectId);
		return file ? await fs.readFile(file, "utf8") : null;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw error;
	}
}

/** `{text}` (null when the project has no script yet), with an ETag: an unchanged script answers 304. */
export async function handleScriptGet(req: Request, workspace: string): Promise<Response> {
	const projectId = projectIdOf(req);
	if (!projectId) return Response.json({ error: "Pass a valid projectId" }, { status: 400 });
	let text: string | null;
	try {
		text = await currentScript(workspace, projectId);
	} catch {
		return Response.json({ error: "The script could not be read" }, { status: 500 });
	}
	const etag = tag(text);
	const headers = { ETag: etag, "Cache-Control": "no-cache", "Cross-Origin-Resource-Policy": "same-origin" };
	if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
	return Response.json({ text }, { headers });
}

/**
 * Saves `text` as the project's script: the file that already holds it keeps it (an agent's `.md`);
 * a new script is a `.txt`. Shared by the Script panel and MCP `set_script`.
 */
export async function writeProjectScript(workspace: string, projectId: string, text: string): Promise<{ file: string; updatedAt: string }> {
	if (!PROJECT_ID.test(projectId)) throw new Error("Pass a valid projectId");
	const file = (await existingScript(workspace, projectId)) ?? scriptFile(workspace, projectId);
	await fs.mkdir(path.dirname(file), { recursive: true });
	await atomicWrite(file, text);
	return { file, updatedAt: (await fs.stat(file)).mtime.toISOString() };
}

/**
 * Saves the request body (plain text) as the project's script. The caller has checked the origin.
 * With `If-Match` (the panel's edit started from that version), a script changed since then (the AI
 * rewrote it) is not overwritten: 412 with the current `{text}` and its ETag.
 */
export async function handleScriptPut(req: Request, workspace: string): Promise<Response> {
	const projectId = projectIdOf(req);
	if (!projectId) return Response.json({ error: "Pass a valid projectId" }, { status: 400 });
	const text = await readTextLimited(req, MAX_SCRIPT_BYTES);
	if (text === null) return Response.json({ error: "The script is too long" }, { status: 413 });
	const duplicates = duplicateCodesError(text);
	if (duplicates) return Response.json({ error: duplicates }, { status: 422 });
	const base = req.headers.get("if-match");
	if (base) {
		let current: string | null;
		try {
			current = await currentScript(workspace, projectId);
		} catch {
			return Response.json({ error: "The script could not be read" }, { status: 500 });
		}
		if (tag(current) !== base) return Response.json({ error: "The script changed since this edit started", text: current }, { status: 412, headers: { ETag: tag(current) } });
	}
	await writeProjectScript(workspace, projectId, text);
	return Response.json({ ok: true }, { headers: { ETag: tag(text) } });
}
