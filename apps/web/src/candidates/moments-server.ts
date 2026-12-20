// A recording's moments on disk, in the candidates file of its project (#1725).
import { createHash } from "node:crypto";
import { readReviewableProject } from "@/agent/transcript-view-server";
import { tellProjectTabs } from "@/agent/wake-server";
import { type CandidateDecision, MAX_DECISIONS } from "./candidates";
import { changeCandidates, readCandidates } from "./candidates-server";
import { decideOn, type Judged, keepIn, MAX_MOMENTS, MAX_PROPOSED, type Moment, type MomentAction, type MomentItem, momentsGoal, MEDIA_ID, parseMoment, proposeInto } from "./moments";

const idOf = (mediaId: string, by: Moment["by"]) => ({ start, end }: { start: number; end: number }) =>
	createHash("sha256").update(`${mediaId}\n${by}\n${start}\n${end}`).digest("hex").slice(0, 12);

/** A recording of the project by its media ID or its name, as `read_transcript` finds it. */
async function recording(projectId: string, name: string, signal: AbortSignal): Promise<{ id: string; name: string; duration: number }> {
	const { media } = await readReviewableProject(projectId, signal, { timeline: false, includeStaged: false });
	const exact = media.find(({ id }) => id === name);
	const matches = exact ? [exact] : media.filter((asset) => asset.name === name);
	if (matches.length !== 1) throw new Error(matches.length
		? `More than one media file has this name. Use a media ID: ${matches.map(({ id }) => id).join(", ")}.` : "No project media matches this name or media ID.");
	const [{ id, name: found, type, duration }] = matches;
	if (type !== undefined && type !== "video" && type !== "audio") throw new Error("Moments are passages of a video or a sound.");
	return { id, name: found, duration: duration ?? Infinity };
}

/** The agent's moments in a recording, shown to the person at once when the project is open. */
export async function proposeMoments(workspace: string, projectId: string, body: { media?: unknown; items?: unknown }, signal: AbortSignal): Promise<{ media: string; moments: Judged[] }> {
	if (typeof body.media !== "string" || !body.media.trim()) throw new Error("Pass media: the name or ID of a recording in the project.");
	if (!Array.isArray(body.items) || !body.items.length || body.items.length > MAX_PROPOSED) throw new Error(`Pass items: 1 to ${MAX_PROPOSED} moments.`);
	const { id: mediaId, duration } = await recording(projectId, body.media, signal);
	const items: MomentItem[] = body.items.map((value, index) => {
		const item = parseMoment(value, duration);
		if ("error" in item) throw new Error(`items[${index}]: ${item.error}`);
		return item;
	});
	let answer: Judged[] = [];
	await changeCandidates(workspace, projectId, (stored) => {
		const before = stored.recordings.find((each) => each.mediaId === mediaId);
		const next = proposeInto(before?.moments ?? [], items, idOf(mediaId, "agent"));
		answer = next.answer;
		return { ...stored, recordings: [...stored.recordings.filter((each) => each !== before), { mediaId, proposedAt: new Date().toISOString(), moments: next.moments }] };
	});
	tellProjectTabs(projectId, "candidates", { mediaId });
	return { media: mediaId, moments: answer };
}

/** What the person did with a moment, or a passage they keep. */
export async function decideMoment(workspace: string, projectId: string, body: Record<string, unknown>) {
	const { mediaId, momentId, action, start, end } = body;
	if (typeof mediaId !== "string" || !MEDIA_ID.test(mediaId)) throw new Error("Pass mediaId.");
	return changeCandidates(workspace, projectId, (stored) => {
		const before = stored.recordings.find((each) => each.mediaId === mediaId) ?? { mediaId, proposedAt: "", moments: [] };
		let moments: Moment[] | null;
		let decisions = stored.decisions;
		if (action === "keep") {
			const item = parseMoment(body, Infinity);
			if ("error" in item) throw new Error(item.error);
			moments = keepIn(before.moments, item, idOf(mediaId, "person")(item));
			if (moments.length > MAX_MOMENTS) throw new Error(`At most ${MAX_MOMENTS} moments are kept in a recording.`);
		} else if (typeof momentId === "string" && (action === "pick" || action === "reject" || action === "restore" || action === "remove")) {
			moments = decideOn(before.moments, momentId, action as Exclude<MomentAction, "keep">);
			if (action !== "remove") {
				const decision: CandidateDecision = { at: new Date().toISOString(), goalId: momentsGoal(mediaId), candidateId: momentId, action,
					// What was really added: the person can have moved the ends.
					...(action === "pick" && typeof start === "number" && typeof end === "number" && end > start && { start, end }) };
				decisions = [...decisions, decision].slice(-MAX_DECISIONS);
			}
		} else throw new Error("Pass momentId and action: pick, reject, restore or remove; or action keep with start, end and title.");
		if (!moments) throw new Error("No such moment (the agent may have proposed new ones).");
		return { ...stored, decisions, recordings: [...stored.recordings.filter((each) => each.mediaId !== mediaId), { ...before, moments }] };
	});
}

/** The moments of one recording for the agent, short: what waits, what the person kept, added (with the edges used) and rejected. */
export async function listMoments(workspace: string, projectId: string, media: string, signal: AbortSignal) {
	const { id: mediaId, name } = await recording(projectId, media, signal);
	const { recordings, decisions } = await readCandidates(workspace, projectId);
	const goalId = momentsGoal(mediaId);
	return {
		media: mediaId, name,
		moments: (recordings.find((each) => each.mediaId === mediaId)?.moments ?? []).map(({ id, start, end, title, by, state }) => {
			const used = state === "added" ? decisions.findLast((each) => each.goalId === goalId && each.candidateId === id && each.action === "pick") : undefined;
			return { id, start, end, title, state: state ?? (by === "person" ? "kept" : "waiting"), ...(used?.start !== undefined && { used: { start: used.start, end: used.end } }) };
		}),
	};
}
