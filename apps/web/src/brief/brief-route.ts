// The editor's Brief tab: GET /api/agent/brief?projectId= reads the Brief, POST saves the person's
// {goal, sources, base, baseGoal}, merged with what the agent added since base (see brief-store-server.ts).
import { readTextLimited } from "@/agent/export-server";
import { BriefFullError, readBrief, savePersonBrief } from "./brief-store-server";

const PROJECT_ID = /^[\w-]{1,128}$/;
/** Documents pasted as sources make a Brief large; anything past this is not a Brief. */
export const MAX_BRIEF_BYTES = 4 * 1024 * 1024;

const noStore = { "Cache-Control": "no-store" };
const projectOf = (req: Request) => {
	const projectId = new URL(req.url).searchParams.get("projectId") ?? "";
	return PROJECT_ID.test(projectId) ? projectId : null;
};

export async function handleBriefGet(req: Request, workspace: string): Promise<Response> {
	const projectId = projectOf(req);
	if (!projectId) return Response.json({ error: "Pass a valid projectId" }, { status: 400 });
	return Response.json(await readBrief(workspace, projectId), { headers: noStore });
}

export async function handleBriefPost(req: Request, workspace: string): Promise<Response> {
	const projectId = projectOf(req);
	if (!projectId) return Response.json({ error: "Pass a valid projectId" }, { status: 400 });
	const text = await readTextLimited(req, MAX_BRIEF_BYTES);
	if (text === null) return Response.json({ error: "The brief is too large" }, { status: 413 });
	let body: { goal?: unknown; sources?: unknown; base?: unknown; baseGoal?: unknown } | null;
	try {
		body = JSON.parse(text);
	} catch {
		body = null;
	}
	if (!body || typeof body !== "object" || Array.isArray(body)) return Response.json({ error: "Send the brief as JSON" }, { status: 400 });
	const saved = await savePersonBrief(workspace, projectId, { goal: body.goal, sources: body.sources, base: body.base, baseGoal: body.baseGoal })
		.catch((error: unknown) => { if (error instanceof BriefFullError) return error; throw error; });
	if (saved instanceof BriefFullError) return Response.json({ error: saved.message }, { status: 413, headers: noStore });
	return Response.json(saved, { headers: noStore });
}
