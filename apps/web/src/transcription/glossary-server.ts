// A project's glossary in the agent workspace (`glossary/<projectId>.txt`): written in the Captions
// panel, by MCP `set_glossary`, or by an agent directly. Read when words are heard (hosted-words-server.ts).
import { promises as fs } from "node:fs";
import path from "node:path";
import { readTextLimited } from "@/agent/export-server";
import { atomicWrite } from "@/services/storage/server/files";
import { MAX_GLOSSARY_BYTES, parseGlossary } from "./glossary";

const PROJECT_ID = /^[a-zA-Z0-9_-]{1,128}$/;

/** Where a project's glossary lives in the agent workspace. */
export const glossaryFile = (workspace: string, projectId: string) => path.join(workspace, "glossary", `${projectId}.txt`);

/** The project's glossary text, or null when it has none (or it is too large to be one). */
export async function readGlossary(workspace: string, projectId: string): Promise<string | null> {
	if (!PROJECT_ID.test(projectId)) return null;
	try {
		const file = glossaryFile(workspace, projectId);
		const stat = await fs.stat(file);
		return stat.size > MAX_GLOSSARY_BYTES ? null : await fs.readFile(file, "utf8");
	} catch {
		return null;
	}
}

/** What a saved glossary holds, as the panel and MCP report it. */
export function glossarySummary(text: string | null) {
	const { terms, fixes, keywords, problems } = parseGlossary(text);
	return { terms: terms.length, fixes: fixes.length, keywords: keywords.length, problems };
}

/** Saves the glossary; an empty text removes it. Throws for a bad project ID or a text over the limit. */
export async function writeGlossary(workspace: string, projectId: string, text: string): Promise<void> {
	if (!PROJECT_ID.test(projectId)) throw new Error("Pass a valid projectId");
	if (Buffer.byteLength(text, "utf8") > MAX_GLOSSARY_BYTES) throw new Error(`The glossary is too long: at most ${MAX_GLOSSARY_BYTES / 1024} KB.`);
	const file = glossaryFile(workspace, projectId);
	if (!text.trim()) {
		await fs.rm(file, { force: true });
		return;
	}
	await fs.mkdir(path.dirname(file), { recursive: true });
	await atomicWrite(file, text);
}

function projectIdOf(req: Request): string | null {
	const id = new URL(req.url).searchParams.get("projectId") ?? "";
	return PROJECT_ID.test(id) ? id : null;
}

/** GET `?projectId=`: `{text}` (null when the project has no glossary) and what it holds. */
export async function handleGlossaryGet(req: Request, workspace: string): Promise<Response> {
	const projectId = projectIdOf(req);
	if (!projectId) return Response.json({ error: "Pass a valid projectId" }, { status: 400 });
	const text = await readGlossary(workspace, projectId);
	return Response.json({ text, ...glossarySummary(text) }, { headers: { "Cache-Control": "no-store" } });
}

/** POST `?projectId=` with the glossary as plain text (empty removes it). The caller has checked the origin. */
export async function handleGlossaryPost(req: Request, workspace: string): Promise<Response> {
	const projectId = projectIdOf(req);
	if (!projectId) return Response.json({ error: "Pass a valid projectId" }, { status: 400 });
	const text = await readTextLimited(req, MAX_GLOSSARY_BYTES);
	if (text === null) return Response.json({ error: `The glossary is too long: at most ${MAX_GLOSSARY_BYTES / 1024} KB.` }, { status: 413 });
	await writeGlossary(workspace, projectId, text);
	return Response.json({ ok: true, ...glossarySummary(text) }, { headers: { "Cache-Control": "no-store" } });
}
