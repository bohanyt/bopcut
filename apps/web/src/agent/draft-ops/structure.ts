// Structure ops: delete a clip, group clips into a compound clip, ungroup one.
import type { DraftContext, OpOf } from "./context";
import { cloneTracks } from "../compound-content";
import { agentSpace } from "../elements";
import { orderedTracks } from "../scene-graph";
import { assertNotStale } from "../stale";
import { outOf3dScene, putIn3dScene } from "@/space3d/into-scene";
import { SCENE_CLIP_NAMES } from "@/space3d/scene-clips";
import { isSceneClip } from "@/space3d/scene-roles";
import type { TimelineElement } from "@/timeline";
import { buildCompoundFromElements, isCompoundElement, ungroupCompoundElement } from "@/timeline/compound";

export function deleteOp(ctx: DraftContext, op: OpOf<"delete">, result: any): void {
	const { base, now, editTracks, find } = ctx;
	const hit = find(op.match);
	assertNotStale({ base, now, sceneId: hit.sceneId, element: hit.element, fields: "all", scenes: ctx.list });
	editTracks(hit.sceneId, (tracks) => {
		(orderedTracks(tracks).find((t) => t.id === hit.track.id) as any).elements.splice(hit.index, 1);
	});
	result.element = { sceneId: hit.sceneId, id: hit.element.id };
}

export function groupOp(ctx: DraftContext, op: OpOf<"group">, result: any): void {
	const { base, now, touched, sceneOf, replace, find, address, addresses } = ctx;
	if (!Array.isArray(op.match) || op.match.length === 0) throw new Error("group needs match:[...]");
	const hits = op.match.map(find);
	const hostSceneId = hits[0].sceneId;
	if (hits.some((hit) => hit.sceneId !== hostSceneId)) throw new Error("group: all elements must be in the same scene");
	// Grouping moves clips off their tracks: not ones the user moved to another track (or whose track
	// they changed) since basedOn.
	for (const hit of hits) assertNotStale({ base, now, sceneId: hit.sceneId, element: hit.element, fields: ["track"], scenes: ctx.list });
	const group = { scenes: ctx.list, hostSceneId, name: op.name, elements: hits.map((hit) => ({ trackId: hit.track.id, elementId: hit.element.id })) };
	const built = agentSpace(op.space, op.agent_id ?? op.name ?? "group")
		? putIn3dScene({ ...group, canvas: ctx.canvas, isModel: ctx.isModel, groundUnder: ctx.groundUnder, names: SCENE_CLIP_NAMES })
		: buildCompoundFromElements(group);
	ctx.list = built.scenes;
	if (op.agent_id) {
		const host = sceneOf(hostSceneId);
		const tracks = cloneTracks(host.tracks);
		const track = orderedTracks(tracks).find((t) => t.id === built.compound.trackId) as any;
		track.elements = track.elements.map((e: any) => (e.id === built.compound.elementId ? { ...e, agentId: op.agent_id } : e));
		replace({ ...host, tracks });
	}
	result.agentId = op.agent_id;
	result.sceneId = built.sceneId;
	touched.push({ sceneId: hostSceneId, elementId: built.compound.elementId });
	address(result, "compound", hostSceneId, built.compound.elementId);
	addresses(result, "elements", hits.map((hit) => ({ sceneId: built.sceneId, elementId: hit.element.id })));
	const added = orderedTracks(sceneOf(built.sceneId).tracks).flatMap((track) => track.elements as TimelineElement[]).filter((element) => isSceneClip(element) && !hits.some((hit) => hit.element.id === element.id));
	if (added.length > 0) addresses(result, "added", added.map((element) => ({ sceneId: built.sceneId, elementId: element.id })));
}

export function ungroupOp(ctx: DraftContext, op: OpOf<"ungroup">, result: any): void {
	const { fps, base, now, touched, find, addresses } = ctx;
	const hit = find(op.match);
	if (!isCompoundElement(hit.element)) throw new Error(`ungroup: not a compound clip (${hit.element.agentId ?? hit.element.name})`);
	// Ungrouping can give the content new ids (later ops would see it as new) and drops the content
	// scene with its notes: refused if the user changed the compound or anything in it since basedOn.
	assertNotStale({ base, now, sceneId: hit.sceneId, element: hit.element, fields: "all", scenes: ctx.list });
	const restored = ungroupCompoundElement({ scenes: ctx.list, hostSceneId: hit.sceneId, ref: { trackId: hit.track.id, elementId: hit.element.id }, fps, flat: (scene) => outOf3dScene(scene, ctx) });
	ctx.list = restored.scenes;
	const refs = restored.elements.map((ref) => ({ sceneId: hit.sceneId, elementId: ref.elementId }));
	touched.push(...refs);
	addresses(result, "elements", refs);
}
