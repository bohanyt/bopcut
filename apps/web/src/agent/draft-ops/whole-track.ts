// `match: {track: "Captions"}` in a set, animate or delete: every clip of that track, so captions are moved or restyled in
// one op instead of one for each. Each clip runs as an op of its own; if one clip cannot take it, none does.
import type { AgentMatch } from "../scene-graph";
import { orderedTracks } from "../scene-graph";
import type { DraftOp } from "../draft";
import type { TimelineElement } from "@/timeline";
import type { DraftContext, OpOf } from "./context";

type TrackOp = OpOf<"set"> | OpOf<"animate"> | OpOf<"delete">;

/** What is each clip's own: the same for all would put them on top of each other or make them all alike. */
const OWN = ["start", "duration", "trimStart", "name", "caption", "cut", "startAtWord", "endAfterWord", "attachTo", "place", "angle", "fields"];

/** The op as one for a whole track, when its match names one. */
export function wholeTrack(op: DraftOp): (TrackOp & { match: AgentMatch & { track: string } }) | undefined {
	if (op.op !== "set" && op.op !== "animate" && op.op !== "delete") return undefined;
	const match = op.match as AgentMatch | undefined;
	return match?.track !== undefined && match.id === undefined && match.agentId === undefined ? op as never : undefined;
}

export function wholeTrackOp(ctx: DraftContext, op: TrackOp & { match: AgentMatch & { track: string } }, result: any): void {
	const { track: name, sceneId = ctx.rootSceneId, ...rest } = op.match;
	if (typeof name !== "string" || !name.trim()) throw new Error("match: track is a track's name");
	if (Object.keys(rest).length) throw new Error(`match: track goes alone or with sceneId, not with ${Object.keys(rest).join(", ")}`);
	const own = OWN.filter((field) => field in op);
	if (own.length) throw new Error(`${own.join(", ")} ${own.length > 1 ? "are" : "is"} for one clip, not for a whole track: match it by agentId`);
	const tracks = orderedTracks(ctx.sceneOf(sceneId).tracks);
	const found = tracks.filter((track) => track.name === name || track.id === name);
	if (!found.length) throw new Error(`no track is named ${JSON.stringify(name)}; there are ${tracks.map((track) => track.name).join(", ")}`);
	const ids = found.flatMap((track): TimelineElement[] => track.elements).map(({ id }) => id);
	if (!ids.length) throw new Error(`track ${name} has no clips`);
	const kept = new Set<string>();
	const warnings = new Set<string>();
	for (const id of ids) {
		const each: { kept?: string[]; warnings?: string[] } = {};
		ctx.run({ ...op, match: { id, sceneId } } as DraftOp, each);
		for (const field of each.kept ?? []) kept.add(field);
		for (const warning of each.warnings ?? []) warnings.add(warning);
	}
	result.clips = ids.length;
	if (kept.size) result.kept = [...kept].sort();
	if (warnings.size) result.warnings = [...(result.warnings ?? []), ...[...warnings].slice(0, 3)];
}
