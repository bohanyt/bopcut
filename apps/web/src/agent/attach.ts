// `attachTo` on an agent's clip: it follows another clip of its timeline (see attach/follow).
import { type AttachFailure, attachFailure, hasPlace, reattached } from "@/attach/links";
import type { SceneTracks, TimelineElement, TScene } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { orderedTracks } from "./scene-graph";

/**
 * The agent_id (or id) of the clip to follow, or null to follow none. `at` (seconds of the timeline both are
 * on): the moment the clip is where its own settings say, or where it is seen now, and stays; by default the
 * first moment both show.
 */
export type AgentAttachTo = string | null | { agentId: string | null; at?: number };
/** An `attachTo` whose clip is placed; done once all clips it can name are, with their keyframes. */
export type PendingAttachment = { sceneId: string; elementId: string; attachTo: AgentAttachTo; label: string };

const FAILURES: Record<AttachFailure, string> = {
	loop: "that clip follows this one already: one of them would follow itself",
	tooSmall: "that clip is shrunk to nothing then; give a moment at which the layout is right: {\"agentId\":…, \"at\": seconds}",
	noPlace: "only clips with a place in the picture can follow or be followed, not audio or adjustment layers",
};

export function parseAttachTo(value: unknown, label: string): { to: string | null; at?: number } {
	const { agentId, at, ...rest } = value !== null && typeof value === "object" ? value as { agentId?: unknown; at?: unknown } : { agentId: value, at: undefined };
	if ((agentId !== null && (typeof agentId !== "string" || !agentId)) || Object.keys(rest).length > 0) throw new Error(`attachTo names a clip by its agent_id or id, as "title" or {"agentId":"title","at":2.5}, or is null (${label})`);
	if (at !== undefined && !(typeof at === "number" && at >= 0 && Number.isFinite(at))) throw new Error(`attachTo: at must be seconds, 0 or more (${label})`);
	return { to: agentId, ...(at !== undefined && { at }) };
}

const clipsOf = (tracks: SceneTracks) => orderedTracks(tracks).flatMap((track): TimelineElement[] => track.elements);

/** The scenes with each clip attached as asked (or let go), what is followed before what follows it. */
export function attachAgentClips(scenes: TScene[], links: readonly PendingAttachment[]): TScene[] {
	let list = scenes;
	const waiting = links.map(({ attachTo, ...link }) => {
		const { to, at } = parseAttachTo(attachTo, link.label);
		const clips = clipsOf(list.find(({ id }) => id === link.sceneId)!.tracks);
		const holder = to === null ? undefined : clips.find(({ agentId }) => agentId === to) ?? clips.find(({ id }) => id === to);
		if (to !== null && !holder) throw new Error(`attachTo: no clip ${to} on this timeline (${link.label})`);
		return { ...link, at, holder: holder?.id };
	});
	while (waiting.length > 0) {
		// Where a clip is at a moment depends on what it follows itself. In a circle the first one finds out.
		const next = Math.max(0, waiting.findIndex(({ holder }) => !waiting.some(({ elementId }) => elementId === holder)));
		const [{ sceneId, elementId, at, holder, label }] = waiting.splice(next, 1);
		const scene = list.find(({ id }) => id === sceneId)!;
		const { tracks } = scene;
		const space = scene.space === "3d";
		const clips = clipsOf(tracks);
		const clip = clips.find(({ id }) => id === elementId)!;
		const followed = clips.find(({ id }) => id === (holder ?? clip.attachedTo?.to[0]));
		const both = followed && Math.max(clip.startTime, followed.startTime);
		const time = at !== undefined ? Math.round(at * TICKS_PER_SECOND)
			: followed && both! < Math.min(clip.startTime + clip.duration, followed.startTime + followed.duration) ? both! : clip.startTime;
		if (!hasPlace(clip)) throw new Error(`attachTo: ${FAILURES.noPlace} (${label})`);
		const failure = holder && attachFailure({ tracks, id: elementId, to: holder, time, space });
		if (failure) throw new Error(`attachTo: ${FAILURES[failure]} (${label})`);
		const after = reattached({ tracks, ids: [elementId], to: holder, time, space });
		if (after !== tracks) list = list.map((other) => (other === scene ? { ...scene, tracks: after, updatedAt: new Date() } : other));
	}
	return list;
}
