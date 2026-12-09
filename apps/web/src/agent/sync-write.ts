import path from "node:path";
import { atomicWrite } from "@/services/storage/server/files";

/**
 * Stores a snapshot the editor tab posted (`sync/<projectId>.json` and `project.json`) as the tab sent it:
 * compact, and not serialized a second time (#670). False when the text is not a JSON object; nothing is
 * written then.
 */
export async function writeSyncSnapshot(workspace: string, text: string): Promise<boolean> {
	let body: unknown;
	try {
		body = JSON.parse(text);
	} catch {
		return false;
	}
	if (!body || typeof body !== "object" || Array.isArray(body)) return false;
	const safe = String((body as { projectId?: unknown }).projectId ?? "tanpa-id").replace(/[^a-zA-Z0-9-]/g, "");
	await atomicWrite(path.join(workspace, "sync", `${safe}.json`), text);
	await atomicWrite(path.join(workspace, "project.json"), text);
	return true;
}
