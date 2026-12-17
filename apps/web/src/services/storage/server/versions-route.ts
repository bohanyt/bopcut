import { readJsonLimited, TOO_LARGE, tooLargeResponse } from "@/agent/request-body";
import { deleteVersion, isVersionId, isVersionKind, keepVersion, listVersions, openStagedDraft, openVersion, readVersion } from "./versions";

const gone = () => Response.json({ error: "This version is no longer kept" }, { status: 404 });

/**
 * `/api/storage/projects/<id>/versions`: GET lists the earlier versions, or with `?staged=<note>` answers
 * `{project, changes}`: the project from before the draft that staged that note's edit for review, and what the
 * draft changed. POST `{kind, label?}` keeps the stored project as one. `versions/<version>`: GET answers
 * the project as that version holds it, POST the same to go back to (media kept for Undo are put back), and DELETE
 * deletes it.
 */
export async function versionsResponse(req: Request, id: string, versionId?: string): Promise<Response> {
	if (versionId === undefined) {
		const noteId = req.method === "GET" ? new URL(req.url).searchParams.get("staged") : null;
		if (noteId !== null) {
			const draft = await openStagedDraft(id, noteId);
			return draft ? Response.json(draft, { headers: { "Cache-Control": "no-store" } }) : gone();
		}
		if (req.method === "GET") return Response.json({ versions: await listVersions(id) }, { headers: { "Cache-Control": "no-store" } });
		if (req.method === "POST") {
			const read = await readJsonLimited(req, 16 * 1024);
			if (read === TOO_LARGE) return tooLargeResponse();
			const body = read as { kind?: unknown; label?: unknown } | null;
			if (!isVersionKind(body?.kind)) return Response.json({ error: "Send {kind: draft|export|saved|restore, label?}." }, { status: 400 });
			const kept = await keepVersion(id, { kind: body.kind, ...(typeof body.label === "string" && { label: body.label }) });
			return kept ? Response.json(kept) : new Response(null, { status: 404 });
		}
	} else if (isVersionId(versionId)) {
		if (req.method === "GET" || req.method === "POST") {
			const project = await (req.method === "GET" ? readVersion : openVersion)(id, versionId);
			return project ? Response.json(project) : gone();
		}
		if (req.method === "DELETE") return (await deleteVersion(id, versionId)) ? Response.json({ ok: true }) : gone();
	}
	return new Response(null, { status: versionId === undefined || isVersionId(versionId) ? 405 : 404 });
}
