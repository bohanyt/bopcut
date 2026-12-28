// A person takes the movement of one of the project's videos for a clip held by hand (Properties, Held by hand):
// `{projectId, mediaId, start?, seconds?}` to `{curve, seconds, loops, most}`, or `{error}`. held-measure.ts measures.
import { measureHeld } from "./held-measure";
import { readJsonLimited, TOO_LARGE } from "./request-body";

const ID = /^[\w-]{1,128}$/;
const within = (value: unknown, least: number, most: number): value is number | undefined => value === undefined || (typeof value === "number" && value >= least && value <= most);

export async function handleHeldPost(req: Request, { filesRoot, measure = measureHeld }: { filesRoot: string; measure?: typeof measureHeld }): Promise<Response> {
	const read = await readJsonLimited(req, 4096);
	const { projectId, mediaId, start, seconds } = (read !== TOO_LARGE && read && typeof read === "object" ? read : {}) as Record<string, unknown>;
	if (typeof projectId !== "string" || !ID.test(projectId) || typeof mediaId !== "string" || !ID.test(mediaId) || !within(start, 0, 86_400) || !within(seconds, 1, 20)) {
		return Response.json({ error: "Pass projectId and mediaId of a video, and if wanted start (the second its movement is taken from) and seconds (1 to 20)." }, { status: 400 });
	}
	try {
		const { curve, seconds: taken, loops, most } = await measure({ projectId, media: mediaId, ...(start !== undefined && { start }), ...(seconds !== undefined && { seconds }) }, filesRoot, req.signal);
		return Response.json({ curve, seconds: taken, loops, most }, { headers: { "Cache-Control": "no-store" } });
	} catch (error) {
		if (req.signal.aborted) return Response.json({ error: "Cancelled." }, { status: 499 });
		return Response.json({ error: error instanceof Error ? error.message : "The movement could not be measured." }, { status: 400 });
	}
}
