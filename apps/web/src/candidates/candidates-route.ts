// The editor's Candidates tab: GET /api/agent/candidates?projectId= reads the project's candidates, POST
// records the person's {goalId, candidateId, action} (pick, reject or restore) and answers them all.
import { decideCandidate, readCandidates } from "./candidates-server";
import { readJsonLimited, TOO_LARGE } from "@/agent/request-body";

const PROJECT_ID = /^[\w-]{1,128}$/;
const noStore = { "Cache-Control": "no-store" };
const projectOf = (req: Request) => {
	const projectId = new URL(req.url).searchParams.get("projectId") ?? "";
	return PROJECT_ID.test(projectId) ? projectId : null;
};

export async function handleCandidatesGet(req: Request, workspace: string): Promise<Response> {
	const projectId = projectOf(req);
	if (!projectId) return Response.json({ error: "Pass a valid projectId" }, { status: 400 });
	return Response.json(await readCandidates(workspace, projectId), { headers: noStore });
}

export async function handleCandidatesPost(req: Request, workspace: string): Promise<Response> {
	const projectId = projectOf(req);
	if (!projectId) return Response.json({ error: "Pass a valid projectId" }, { status: 400 });
	// Three short fields.
	const read = await readJsonLimited(req, 64 * 1024);
	const body: unknown = read === TOO_LARGE ? null : read;
	try {
		return Response.json(await decideCandidate(workspace, projectId, body), { headers: noStore });
	} catch (error) {
		return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
	}
}
