import { isForeignOrigin, refusedResponse } from "@/agent/origin";
import { readTextLimited } from "@/agent/request-body";
import { readDefaultPreset, writeDefaultPreset } from "@/text/preset-files";

const MAX_BODY_BYTES = 4 * 1024;

/** The preset new text and subtitles take (#6): `{ preset }`, null when none is set. */
// Left out of the proxy with the other agent routes (proxy.ts): each handler makes its check first.
export async function GET(request: Request) {
	const refused = refusedResponse(request);
	if (refused) return refused;
	try {
		return Response.json({ preset: await readDefaultPreset() }, { headers: { "Cache-Control": "no-store" } });
	} catch (error) {
		return Response.json({ error: error instanceof Error ? error.message : "Could not read the default preset" }, { status: 500 });
	}
}

/** Sets the default by preset name, `{ name }`, or none with `{ name: null }`. */
export async function PUT(request: Request) {
	const refused = refusedResponse(request);
	if (refused) return refused;
	if (isForeignOrigin(request))
		return Response.json({ error: "Requests must come from the editor itself" }, { status: 403 });
	if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json"))
		return Response.json({ error: "The default preset must be sent as application/json" }, { status: 415 });
	let name: unknown;
	try {
		const text = await readTextLimited(request, MAX_BODY_BYTES);
		if (text === null) return Response.json({ error: "Request too large" }, { status: 413 });
		({ name } = JSON.parse(text) as { name?: unknown });
	} catch {
		return Response.json({ error: "Invalid request" }, { status: 400 });
	}
	if (name !== null && (typeof name !== "string" || !name.trim()))
		return Response.json({ error: "Invalid preset name" }, { status: 400 });
	try {
		return Response.json({ preset: await writeDefaultPreset(name === null ? null : name.trim()) });
	} catch (error) {
		const message = error instanceof Error ? error.message : "Could not set the default preset";
		return Response.json({ error: message }, { status: message.startsWith("No preset named") ? 404 : 500 });
	}
}
