import { isForeignOrigin, refusedResponse } from "@/agent/origin";
import { readJsonLimited, TOO_LARGE, tooLargeResponse } from "@/agent/request-body";
import { TEMPLATE_EXTENSION, TEMPLATE_LIMITS } from "@/templates/file";
import { deleteOwnTemplate, listOwnTemplates, readOwnTemplate, renameOwnTemplate, saveOwnTemplate } from "@/templates/template-files";

const answer = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const none = () => answer({ error: "No template with that id" }, 404);
const failed = (error: unknown) => answer({ error: error instanceof Error ? error.message : "The template could not be read" }, 400);

/** Why a change is refused, or null: only the editor's own pages and programs on this machine make one. */
function refusedChange(request: Request, json = true): Response | null {
	const refused = refusedResponse(request);
	if (refused) return refused;
	if (isForeignOrigin(request)) return answer({ error: "Requests must come from the editor itself" }, 403);
	if (json && !(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return answer({ error: "Templates must be sent as application/json" }, 415);
	return null;
}

/**
 * The person's own templates, without their content. `?id=` gives one whole, without its pictures; with `&strip=`
 * as well only those, as a WebP, and with `&download` the file as it is, to pass on.
 */
// Left out of the proxy with the other agent routes (proxy.ts): each handler makes its check first.
export async function GET(request: Request) {
	const refused = refusedResponse(request);
	if (refused) return refused;
	const { searchParams } = new URL(request.url);
	const id = searchParams.get("id");
	if (id === null) return answer(await listOwnTemplates());
	try {
		const found = await readOwnTemplate(id);
		if (!found) return none();
		if (searchParams.has("download")) {
			return new Response(JSON.stringify(found.file), { headers: {
				"Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
				"Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`${id}${TEMPLATE_EXTENSION}`)}`,
			} });
		}
		const { strip, ...file } = found.file;
		if (!searchParams.has("strip")) return answer({ file, hash: found.hash });
		if (!strip) return none();
		return new Response(Buffer.from(strip.slice(strip.indexOf(",") + 1), "base64"), {
			// The address has the number the list gives them, which changes with them.
			headers: { "Content-Type": "image/webp", "Cache-Control": "private, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" },
		});
	} catch (error) {
		return failed(error);
	}
}

/** Saves `{ file, replace? }`: a new template, or in place of the one with the file's id. Answers with its head. */
export async function POST(request: Request) {
	const refused = refusedChange(request);
	if (refused) return refused;
	const body = await readJsonLimited(request, TEMPLATE_LIMITS.bytes);
	if (body === TOO_LARGE) return tooLargeResponse("The template is larger than 8 MB");
	const { file, replace } = (body ?? {}) as { file?: unknown; replace?: unknown };
	try {
		const head = await saveOwnTemplate(file, { replace: replace === true });
		return head ? answer(head) : none();
	} catch (error) {
		return failed(error);
	}
}

/** Renames `{ id, name }`. */
export async function PATCH(request: Request) {
	const refused = refusedChange(request);
	if (refused) return refused;
	const body = await readJsonLimited(request, 4096);
	const { id, name } = (body === TOO_LARGE ? {} : (body ?? {})) as { id?: unknown; name?: unknown };
	if (typeof id !== "string" || typeof name !== "string") return answer({ error: "id and name are required" }, 400);
	try {
		const head = await renameOwnTemplate(id, name);
		return head ? answer(head) : none();
	} catch (error) {
		return failed(error);
	}
}

/** Deletes `?id=` and answers with `{ file }`, which a POST brings back. */
export async function DELETE(request: Request) {
	const refused = refusedChange(request, false);
	if (refused) return refused;
	try {
		const deleted = await deleteOwnTemplate(new URL(request.url).searchParams.get("id") ?? "");
		return deleted ? answer(deleted) : none();
	} catch (error) {
		return failed(error);
	}
}
