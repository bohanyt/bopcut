// `attachTo` on an agent's clip: it follows another clip of its timeline (see attach/follow). `place` puts it on a
// point of that clip, or of the frame, first (see place).
import { type AttachFailure, attachFailure, hasPlace, reattached, withClips } from "@/attach/links";
import { withoutPoint } from "@/attach/point-plan";
import type { SceneTracks, TimelineElement, TScene } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { type AgentPlace, parsePlace, placeClip, placedAt, type Placed, type PlaceFacts, placeMoment } from "./place";
import { orderedTracks } from "./scene-graph";

/**
 * The agent_id (or id) of the clip to follow, or null to follow none. `at` (seconds of the timeline both are
 * on): the moment the clip is where its own settings say, or where it is seen now, and stays; by default the
 * first moment both show.
 */
export type AgentAttachTo = string | null | { agentId: string | null; at?: number };
/** An `attachTo` or a `place` whose clip is on its track; done once all clips it can name are, with their keyframes. */
export type PendingAttachment = { sceneId: string; elementId: string; attachTo?: AgentAttachTo; place?: AgentPlace; label: string };
/** Where a clip with a `place` landed. */
export type PlacedClip = { elementId: string; placed: Placed; warnings: string[] };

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

/** What `attachTo` and `place` of one clip ask for together. */
export function parseLink({ attachTo, place: given, label }: Pick<PendingAttachment, "attachTo" | "place" | "label">): { to?: string | null; at?: number; place?: ReturnType<typeof parsePlace> } {
	const attach: { to?: string | null; at?: number } = attachTo === undefined ? {} : parseAttachTo(attachTo, label), place = given === undefined ? undefined : parsePlace(given, label);
	if (place?.on === undefined) return { ...attach, ...(place && { place, at: place.at ?? attach.at }) };
	if (attach.to !== undefined && attach.to !== place.on) throw new Error(`place: on: ${JSON.stringify(place.on)} makes it follow that clip, so leave attachTo out (${label})`);
	return { to: place.on, at: place.at ?? attach.at, place };
}

/** The scenes with each clip placed and attached as asked (or let go), what is followed before what follows it. */
export function attachAgentClips(scenes: TScene[], links: readonly PendingAttachment[], facts?: PlaceFacts, onPlaced?: (placed: PlacedClip) => void): TScene[] {
	let list = scenes;
	const waiting = links.map(({ attachTo, place: given, ...link }) => {
		const { to = null, at, place } = parseLink({ attachTo, place: given, label: link.label });
		const clips = clipsOf(list.find(({ id }) => id === link.sceneId)!.tracks);
		const holder = to === null ? undefined : clips.find(({ agentId }) => agentId === to) ?? clips.find(({ id }) => id === to);
		if (to !== null && !holder) throw new Error(`${place?.on === undefined ? "attachTo" : "place"}: no clip ${to} on this timeline (${link.label})`);
		// Put somewhere in the frame, it goes on following what it did.
		const stays = place && attachTo === undefined && place.on === undefined ? clips.find(({ id }) => id === link.elementId)?.attachedTo?.to : undefined;
		return { ...link, at, place, holders: holder ? [holder.id] : stays ?? [], stays };
	});
	while (waiting.length > 0) {
		// Where a clip is at a moment depends on what it follows itself. In a circle the first one finds out.
		const next = Math.max(0, waiting.findIndex(({ holders }) => !waiting.some(({ elementId }) => holders.includes(elementId))));
		const [{ sceneId, elementId, at, place, holders, stays, label }] = waiting.splice(next, 1);
		const scene = list.find(({ id }) => id === sceneId)!;
		const { tracks } = scene;
		const space = scene.space === "3d";
		const clips = clipsOf(tracks);
		const clip = clips.find(({ id }) => id === elementId)!;
		const named = holders.flatMap((id) => clips.find((each) => each.id === id) ?? []);
		// Of a clip that was split, the piece it follows at that moment.
		const moment = place && placeMoment({ clip, holders: named, at, label });
		const followed = moment ? moment.holder : named[0] ?? clips.find(({ id }) => id === clip.attachedTo?.to[0]);
		const holder = holders.length > 0 ? followed?.id ?? holders[0] : undefined;
		const both = followed && Math.max(clip.startTime, followed.startTime);
		const time = moment ? moment.time : at !== undefined ? Math.round(at * TICKS_PER_SECOND)
			: followed && both! < Math.min(clip.startTime + clip.duration, followed.startTime + followed.duration) ? both! : clip.startTime;
		if (!hasPlace(clip)) throw new Error(`attachTo: ${FAILURES.noPlace} (${label})`);
		const failure = holder && attachFailure({ tracks, id: elementId, to: holder, time, space });
		if (failure) throw new Error(`attachTo: ${FAILURES[failure]} (${label})`);
		let after = tracks;
		if (place && moment) {
			if (!facts) throw new Error(`place does not work here (${label})`);
			const free = clip.attachedTo?.offset ? withoutPoint({ tracks, id: elementId, time, space }) : reattached({ tracks, ids: [elementId], time, space });
			const about = { id: elementId, holder: followed, place, time, space, facts };
			try {
				after = placeClip({ ...about, tracks: free });
				if (holder) after = reattached({ tracks: after, ids: [elementId], to: holder, time, space });
				if (stays && stays.length > 1) after = withClips(after, (element) => (element.id === elementId && element.attachedTo ? { ...element, attachedTo: { ...element.attachedTo, to: stays } } : element));
				onPlaced?.({ elementId, ...placedAt({ ...about, tracks: after, together: moment.together }) });
			} catch (error) {
				const why = error instanceof Error ? error.message : String(error);
				throw new Error(`${why.startsWith("place: ") ? "" : "place: "}${why}${why.includes(`(${label})`) ? "" : ` (${label})`}`);
			}
		} else after = reattached({ tracks, ids: [elementId], to: holder, time, space });
		if (after !== tracks) list = list.map((other) => (other === scene ? { ...scene, tracks: after, updatedAt: new Date() } : other));
	}
	return list;
}
