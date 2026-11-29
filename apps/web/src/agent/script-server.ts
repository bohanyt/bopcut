// A project's script in the agent workspace (`scripts/<projectId>.txt`): read by the editor's Script
// panel while it is open, written by an agent or pasted in the panel.
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { readTextLimited } from "@/agent/export-server";
import { atomicWrite } from "@/services/storage/server/files";

export const MAX_SCRIPT_BYTES = 256 * 1024;
const PROJECT_ID = /^[a-zA-Z0-9-]{1,128}$/;

/** Where a project's script lives in the agent workspace. */
export const scriptFile = (workspace: string, projectId: string) => path.join(workspace, "scripts", `${projectId}.txt`);

const tag = (text: string | null) => `"${createHash("sha1").update(text === null ? "\0none" : `t${text}`).digest("hex").slice(0, 20)}"`;

function projectIdOf(req: Request): string | null {
	const id = new URL(req.url).searchParams.get("projectId") ?? "";
	return PROJECT_ID.test(id) ? id : null;
}

/** `{text}` (null when the project has no script yet), with an ETag: an unchanged script answers 304. */
export async function handleScriptGet(req: Request, workspace: string): Promise<Response> {
	const projectId = projectIdOf(req);
	if (!projectId) return Response.json({ error: "Pass a valid projectId" }, { status: 400 });
	let text: string | null = null;
	try {
		text = await fs.readFile(scriptFile(workspace, projectId), "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") return Response.json({ error: "The script could not be read" }, { status: 500 });
	}
	const etag = tag(text);
	const headers = { ETag: etag, "Cache-Control": "no-cache", "Cross-Origin-Resource-Policy": "same-origin" };
	if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
	return Response.json({ text }, { headers });
}

/** Saves the request body (plain text) as the project's script. The caller has checked the origin. */
export async function handleScriptPut(req: Request, workspace: string): Promise<Response> {
	const projectId = projectIdOf(req);
	if (!projectId) return Response.json({ error: "Pass a valid projectId" }, { status: 400 });
	const text = await readTextLimited(req, MAX_SCRIPT_BYTES);
	if (text === null) return Response.json({ error: "The script is too long" }, { status: 413 });
	const file = scriptFile(workspace, projectId);
	await fs.mkdir(path.dirname(file), { recursive: true });
	await atomicWrite(file, text);
	return Response.json({ ok: true }, { headers: { ETag: tag(text) } });
}
