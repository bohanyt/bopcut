// MCP tools on the timeline's small changes (src/sync/ops.ts): read the stored timeline with the number
// of its last event, apply ops based on it, and read what changed since a number. Ops apply to the
// stored project at once and reach every open editor tab live; they need live sync on the server.
import { liveSyncEnabled, eventsAfter, postOps, syncSnapshot } from "@/sync/op-log-server";
import type { TimelineOp } from "@/sync/ops";
import type { TScene } from "@/timeline/types";
import { heldShort } from "@/rendering/held";
import { curveNamed, readParams, withCurves } from "./held-field";

export const MAX_MCP_OPS = 500;

type Answer = { value: Record<string, unknown>; isError?: boolean };
const error = (message: string): Answer => ({ value: { error: message }, isError: true });
const strings = (value: unknown) => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : null);

/** Scenes as an agent reads them: ids, tracks with their group, and the elements asked for. */
function view(scenes: TScene[], { sceneId, trackIds, elementIds }: { sceneId?: string; trackIds: string[] | null; elementIds: string[] | null }) {
	return scenes
		.filter((scene) => !sceneId || scene.id === sceneId)
		.map((scene) => ({
			id: scene.id, name: scene.name, isMain: scene.isMain, ...(scene.kind && { kind: scene.kind }), ...(scene.space && { space: scene.space }),
			tracks: (["overlay", "main", "audio"] as const).flatMap((group) => (group === "main" ? [scene.tracks.main] : scene.tracks[group]).map((track) => ({ group, track })))
				.filter(({ track }) => !trackIds || trackIds.includes(track.id))
				.map(({ group, track }) => {
					const { elements, ...rest } = track;
					return { ...rest, group, elements: (elementIds ? elements.filter((element) => elementIds.includes(element.id)) : elements).map((element) => ({ ...element, params: readParams(element.params) })) };
				})
				.filter((track) => !elementIds || track.elements.length),
		}));
}

export async function readTimeline(args: Record<string, unknown>, projectId: string): Promise<Answer> {
	const snapshot = await syncSnapshot(projectId);
	if (!snapshot) return error("No such project.");
	return {
		value: {
			seq: snapshot.seq,
			liveSync: liveSyncEnabled(),
			scenes: view(snapshot.scenes, {
				sceneId: typeof args.sceneId === "string" ? args.sceneId : undefined,
				trackIds: strings(args.trackIds),
				elementIds: strings(args.elementIds),
			}),
		},
	};
}

export async function applyTimelineOps(args: Record<string, unknown>, projectId: string): Promise<Answer> {
	if (!liveSyncEnabled()) return error("Live sync is off on this editor's server (BOPENCUT_LIVE_SYNC=1). Use submit_draft instead.");
	const ops = args.ops;
	if (!Array.isArray(ops) || !ops.length || ops.length > MAX_MCP_OPS || ops.some((op) => typeof (op as { op?: unknown })?.op !== "string")) {
		return error(`Pass ops: 1 to ${MAX_MCP_OPS} timeline ops, each with an "op" (see read_timeline for ids and current values).`);
	}
	// A hand-held movement by the name read_timeline shows it by.
	const stored = JSON.stringify(ops).includes("held.curve") ? await syncSnapshot(projectId) : null;
	let named = ops as TimelineOp[];
	try {
		named = withCurves(named, curveNamed(() => stored?.scenes ?? []));
	} catch (wrong) {
		return error((wrong as Error).message);
	}
	const result = await postOps(projectId, { tab: "agent", ops: named, actor: "agent", force: args.force === true });
	if (!result) return error("No such project.");
	return { value: { seq: result.seq, applied: ops.length - result.refused.length, refused: result.refused } };
}

export async function readChanges(args: Record<string, unknown>, projectId: string): Promise<Answer> {
	const after = typeof args.after === "number" && Number.isInteger(args.after) && args.after >= 0 ? args.after : null;
	if (after === null) return error("Pass after: the seq of the timeline you read (read_timeline).");
	const events = await eventsAfter(projectId, after);
	if (events === null) return { value: { reload: true, message: "Too old: read the timeline again with read_timeline." } };
	return { value: { events: withCurves(events, heldShort) } };
}
