// The template op puts a ready-made design on the timeline, filled in; `fields` and `template` of a set op change one later.
import type { DraftContext, OpOf } from "./context";
import { checkAgentDuration, createAgentTrack, secs } from "../elements";
import { saidOnTimeline } from "./heard";
import { mergeHumanFields } from "../human-conflicts";
import { type ElementHit, orderedTracks, resolveCompoundTarget } from "../scene-graph";
import { assertNotStale, StaleError } from "../stale";
import { findTrackByName } from "../track-names";
import { buildTemplate } from "@/templates/build";
import { buildOwnTemplate } from "@/templates/build-own";
import { BUILT_IN_TEMPLATES } from "@/templates/built-in";
import { templateDefinition } from "@/templates/catalog";
import { fitToFrame } from "@/templates/fit-frame";
import { renewedTemplate } from "@/templates/renew";
import { fillTemplate, notedAs, readTemplateFields, templateFacts } from "@/templates/fields";
import { MOST_LETTERS } from "@/templates/letters";
import { freeLayerOnTop } from "@/templates/track";
import type { TemplateField } from "@/templates/types";
import type { SceneTracks, TimelineElement, TimelineTrack, TScene } from "@/timeline";
import { isLockedElement, lockedClipError } from "@/timeline/lock";
import { canPlaceTimeSpansOnTrack } from "@/timeline/placement/overlap";
import { generateUUID } from "@/utils/id";

const FIELDS = ["template", "start", "when", "duration", "fields", "agent_id", "name", "track"];
const ANY_OP = ["op", "onConflict", "take", "force"];

function valuesOf(fields: unknown): Record<string, unknown> {
	if (fields === undefined) return {};
	if (!fields || typeof fields !== "object" || Array.isArray(fields)) throw new Error('fields is an object of values by field id, for example {"title":"Sari Wulandari"}');
	return fields as Record<string, unknown>;
}

/** Said, not refused: a long text still shows, over more lines or smaller, and one that is too long past the edge. */
function longTexts(fields: readonly TemplateField[], values: Record<string, unknown>): string[] {
	return fields.flatMap(({ id, fits }) => {
		const length = typeof values[id] === "string" ? [...values[id]].length : 0;
		if (!fits || length <= fits) return [];
		const most = fits * MOST_LETTERS;
		return [length > most ? `${id} is ${length} characters, too long: it gets very small or runs out of the frame; keep it under about ${most}, or ${fits} for full size` : `${id} is ${length} characters, about ${fits} fit at full size: it will wrap or shrink`];
	});
}

/** A picture is a media file of the project, and its id is nothing else: as a text it would be shown to the viewer. */
function checkPictures(ctx: DraftContext, scene: TScene, values: Record<string, unknown>): void {
	for (const { field: { id }, kind } of readTemplateFields(scene)) {
		const value = values[id];
		if (typeof value !== "string" || !value) continue;
		const type = ctx.mediaType(value);
		if (kind !== "picture" && type) throw new Error(`field "${id}" is a ${kind}, not a picture`);
		if (kind === "picture" && type !== "image") throw new Error(`field "${id}" takes a picture: ${type ? `${value} is ${type} media` : `no media of the project has the id ${JSON.stringify(value.slice(0, 80))}`}; give a file as {"path": …, "name": …}, or the media id of a picture`);
	}
}

/** The track the op names, made when there is none; without a name a free layer on top of the pictures. */
function trackFor(tracks: SceneTracks, track: OpOf<"template">["track"], clip: TimelineElement): TimelineTrack {
	const found = track ? findTrackByName(orderedTracks(tracks), track.name, "video") : freeLayerOnTop(tracks.overlay, clip);
	if (found?.locked) throw new Error(`locked: track ${found.name} is locked in the editor; ask the person to unlock it`);
	if (found) {
		if (!canPlaceTimeSpansOnTrack({ track: found, timeSpans: [clip] })) throw new Error(`template: the clip would overlap another clip on ${found.name}; give another start or track, or leave track out`);
		return found;
	}
	const added = createAgentTrack("video", track?.name ?? "Templates") as (typeof tracks.overlay)[number];
	tracks.overlay.splice(Math.max(0, Math.min(track?.index ?? 0, tracks.overlay.length)), 0, added);
	return added;
}

export function templateOp(ctx: DraftContext, op: OpOf<"template">, result: any): void {
	const unknown = Object.keys(op).filter((key) => !FIELDS.includes(key) && !ANY_OP.includes(key));
	const own = typeof op.template === "string" ? ctx.templateOf?.(op.template) : undefined;
	if (typeof own === "string") throw new Error(own);
	const definition = own ? undefined : templateDefinition(op.template);
	if (unknown.length) {
		const meant = unknown.filter((key) => (own?.file ?? definition)!.fields.some(({ id }) => id === key));
		throw new Error(`template: unknown field${unknown.length > 1 ? "s" : ""} ${unknown.join(", ")}${meant.length ? ` (what is filled in goes in fields: {"${meant[0]}": …})` : ""}; template takes ${FIELDS.join(", ")}`);
	}
	const start = op.when === undefined ? op.start : saidOnTimeline(ctx, op.when, result).start;
	if (op.when !== undefined && op.start !== undefined) throw new Error("template: when gives the start: leave start out");
	if (typeof start !== "number" || !(start >= 0 && Number.isFinite(start))) throw new Error("template: start must be 0 or more, or when: the words said there");
	if (op.name !== undefined && (typeof op.name !== "string" || !op.name.trim())) throw new Error("template: name must be text that is not empty");
	if (op.track !== undefined && typeof op.track?.name !== "string") throw new Error("template: track needs {name}");
	checkAgentDuration({ agent_id: op.agent_id, name: op.name ?? op.template, duration: op.duration });
	const target = op.track?.compound === undefined ? { sceneId: ctx.rootSceneId } : resolveCompoundTarget(ctx.list, ctx.rootSceneId, op.track.compound);
	if ("error" in target) throw new Error(target.error);

	const values = valuesOf(op.fields);
	const given = { frame: ctx.canvas, values, duration: op.duration, agentId: op.agent_id };
	const { scene, element } = definition ? buildTemplate({ definition, locale: "en", ...given }) : buildOwnTemplate({ ...own!, ...given });
	checkPictures(ctx, scene, values);
	const name = op.name?.trim() ?? element.name;
	const clip = { ...element, id: generateUUID(), name, startTime: secs(start), ...(op.agent_id && { agentId: op.agent_id }) };
	ctx.list = [...ctx.list, { ...scene, name }];
	result.track = ctx.editTracks(target.sceneId, (tracks) => {
		const track = trackFor(tracks, op.track, clip);
		(track.elements as TimelineElement[]).push(clip);
		return track.name;
	});
	result.agentId = op.agent_id;
	result.sceneId = scene.id;
	const warnings = [...longTexts(scene.template?.fields ?? [], values), ...readTemplateFields(scene).filter(({ field, kind, value }) => kind === "text" && value && values[field.id] === undefined)
		.map(({ field, value }) => `${field.id} (${field.name}) is not filled in: the video shows ${JSON.stringify(value)}; give it a text, or "" to leave it out`)];
	if (warnings.length) result.warnings = warnings;
	ctx.touched.push({ sceneId: target.sceneId, elementId: clip.id });
	ctx.address(result, "element", target.sceneId, clip.id);
}

/**
 * The `template` of a set op. "fit" lays it out for the frame of the timeline. "update" makes it again from its design
 * as that is now, with what was filled in; not while the person changed something else inside, which that would undo.
 * Neither is done with something locked inside.
 */
export function renewTemplate(ctx: DraftContext, { element }: ElementHit, how: unknown, result: any): void {
	const label = element.agentId ?? element.name;
	const scene = element.type === "compound" ? ctx.sceneOf(element.sceneId) : undefined;
	if (!scene?.template) throw new Error(`set: template is for templates (${label})`);
	const { template: { from, fields }, tracks } = scene;
	if (how !== "fit" && how !== "update") throw new Error(`set: template is "fit" or "update" (${label})`);
	const inside = orderedTracks(tracks).flatMap((track) => (track.elements as TimelineElement[]).map((clip) => ({ track, clip })));
	const locked = inside.find(({ track, clip }) => isLockedElement(track, clip));
	if (locked) throw lockedClipError(locked.clip);
	if (how === "fit") return ctx.replace(fitToFrame(scene, ctx.canvas));
	const own = from && ctx.templateOf?.(from.id);
	if (typeof own === "string") throw new Error(own);
	const design = own ?? BUILT_IN_TEMPLATES.find(({ id }) => id === from?.id);
	if (!from || !design) throw new Error(`set: there is no template any more that ${label} could be updated from`);
	if (from.hash === ("file" in design ? design.hash : String(design.version))) {
		result.warnings = [`${label} has the newest version of ${from.id} already`];
		return;
	}
	const undoes = (what: string) => new Error(`set: ${what} inside ${label}, which an update would undo; the person can update it in its Template tab`);
	for (const { clip } of inside) {
		const filled = new Set(fields.flatMap(({ set }) => set.filter((target) => target.element === clip.id).map(({ param }) => notedAs(clip, param))));
		const theirs = [...(clip.humanFields ?? []), ...ctx.changedByPerson({ sceneId: scene.id, element: clip })].find((field) => !filled.has(field));
		if (theirs) throw undoes(`the person changed ${theirs} of ${clip.agentId ?? clip.name}`);
		// What the agent placed is named after its clip.
		if (element.agentId && !clip.agentId) throw undoes(`the person added ${clip.name}`);
	}
	const left = new Set(inside.map(({ clip }) => clip.id));
	const wasThere = [...(ctx.base?.keys() ?? [])].some((key) => key.startsWith(`${scene.id}:`) && !left.has(key.slice(scene.id.length + 1)));
	if (wasThere || fields.some(({ set }) => set.some((target) => !left.has(target.element)))) throw undoes("a clip was deleted");
	ctx.replace(renewedTemplate({ scene, design, locale: "en", agentId: element.agentId, keep: true }));
}

/** A field sent as a param would be stored on the clip and change nothing in the picture. */
export function refuseFieldsAsParams(ctx: DraftContext, element: TimelineElement, params: unknown): void {
	const scene = element.type === "compound" && params ? ctx.list.find(({ id }) => id === element.sceneId) : undefined;
	const field = scene?.template?.fields.find(({ id }) => Object.hasOwn(params as object, id));
	if (field) throw new Error(`set: ${field.id} is filled in with fields: {"${field.id}": …} (${element.agentId ?? element.name})`);
}

/**
 * The `fields` of a set op: fills in a template on the timeline. What the person filled in stays with
 * `onConflict: "keep"` (named in `kept` as `fields.<id>`, unless `take` names it), and is stale without it.
 */
export function fillTemplateFields(ctx: DraftContext, hit: ElementHit, fields: unknown, { take, kept }: { take: ReadonlySet<string>; kept: Set<string> }, result: any): void {
	const label = hit.element.agentId ?? hit.element.name;
	const { element } = hit;
	const scene = element.type === "compound" ? ctx.sceneOf(element.sceneId) : undefined;
	if (!scene?.template) throw new Error(`set: fields are for templates (${label})`);
	const values = valuesOf(fields);
	checkPictures(ctx, scene, values);
	const fill = (wanted: Record<string, unknown>) => {
		try {
			return fillTemplate(scene, wanted);
		} catch (error) {
			throw new Error(`set: ${error instanceof Error ? error.message : String(error)} (${label})`);
		}
	};
	const clips = new Map(orderedTracks(scene.tracks).flatMap((track) => (track.elements as TimelineElement[]).map((clip) => [clip.id, { clip, track }] as const)));
	/** Of a field: the clips inside it changes, each with the property as the person's changes are recorded. */
	const setBy = (id: string) => (scene.template?.fields.find((field) => field.id === id)?.set ?? []).flatMap(({ element: clipId, param }) => {
		const found = clips.get(clipId);
		if (!found) return [];
		return [{ ...found, path: notedAs(found.clip, param) }];
	});
	/** Whether the person filled this in since: theirs to keep. Without `keep` the op is stale. */
	const isTheirs = (id: string) => setBy(id).some(({ clip, track, path }) => {
		if (isLockedElement(track, clip)) throw lockedClipError(clip);
		if (ctx.keep && clip.agentId && path !== "unmanaged") return [...(clip.humanFields ?? []), ...ctx.changedByPerson({ sceneId: scene.id, element: clip })].includes(path);
		try {
			assertNotStale({ base: ctx.base, now: ctx.now, sceneId: scene.id, element: clip, fields: [path], scenes: ctx.list });
		} catch (error) {
			const key = `fields.${id}`;
			throw error instanceof StaleError ? new StaleError([key], { [key]: templateFacts(scene)?.fields[id] }) : error;
		}
		return false;
	});
	const wanted: Record<string, unknown> = {};
	/** Per clip, what the op takes back from the person, also when it stays the same. */
	const taken = new Map<string, Set<string>>();
	for (const [id, value] of Object.entries(values)) {
		const takes = take.has(`fields.${id}`);
		if (fill({ [id]: value }) === scene && !takes) continue;
		const theirs = isTheirs(id);
		if (theirs && !takes) {
			kept.add(`fields.${id}`);
			continue;
		}
		wanted[id] = value;
		if (theirs) for (const { clip, path } of setBy(id)) {
			taken.set(clip.id, new Set([...(taken.get(clip.id) ?? []), path]));
			ctx.release(clip.id, [path]);
		}
	}
	const filled = fill(wanted);
	const long = longTexts(scene.template.fields, wanted);
	if (long.length) result.warnings = long;
	if (filled === scene && taken.size === 0) return;
	// What the agent changes or takes back is the person's no longer.
	const settle = <T extends TimelineTrack>(track: T): T => ({ ...track, elements: track.elements.map((clip) => {
		const before = clips.get(clip.id)?.clip;
		const back = taken.get(clip.id);
		return before && (before !== clip || back) ? mergeHumanFields({ before, candidate: clip, keep: ctx.keep, take: back ?? new Set() }).element : clip;
	}) }) as T;
	const { overlay, main, audio } = filled.tracks;
	ctx.replace({ ...filled, tracks: { overlay: overlay.map(settle), main: settle(main), audio: audio.map(settle) } });
}
