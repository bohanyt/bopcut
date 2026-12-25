// The roll, slip and slide ops: the editor's three edits that fine-tune a cut and never change how long the
// timeline is (timeline/fine-trim.ts), by an amount in seconds or to a spoken word.
import type { DraftContext, OpOf } from "./context";
import { type AgentMatch, orderedTracks, resolveMatch } from "../scene-graph";
import { assertNotStale } from "../stale";
import { clipSpeed } from "@/retime/curve";
import type { TimelineElement } from "@/timeline";
import { type FineTrim, type FineTrimKind, type FineTrimLimit, framesToWord, startFineTrim } from "@/timeline/fine-trim";
import { withHumanFields } from "@/timeline/human-fields";
import { lockedClipError } from "@/timeline/lock";
import { isTransitionPart } from "@/timeline/transition-link";
import type { WordRef } from "@/timeline/word-cuts";
import { TICKS_PER_SECOND } from "@/wasm";

/**
 * `by` moves by seconds: the cut (roll) or the clip (slide) later on the timeline, or a slip later in the
 * recording; less than 0 is earlier. `toWord` goes to where a spoken word starts instead, and `afterWord`
 * to where it ends. Exactly one of the three.
 */
export type FineTrimOp = {
	op: FineTrimKind; match: AgentMatch;
	by?: number; toWord?: WordRef; afterWord?: WordRef;
	/** The clip whose words `toWord` or `afterWord` names, when it is not one of the two at the cut (a voice-over, say). */
	of?: AgentMatch;
	/** A roll: the cut at the clip's start (default) or its end. */
	edge?: "start" | "end";
	/** `false` leaves the video's separated sound where it is. */
	sound?: boolean;
};

const FIELDS: Record<keyof FineTrimOp, true> = { op: true, match: true, by: true, toWord: true, afterWord: true, of: true, edge: true, sound: true };
/** What any op can say (see DraftOp). */
const COMMON = new Set(["onConflict", "take", "force"]);
const TIMING = ["start", "duration", "trimStart"];
const round3 = (value: number) => Math.round(value * 1000) / 1000 + 0;

export function fineTrimOp(ctx: DraftContext, op: OpOf<FineTrimKind>, result: any): void {
	const { fps, base, now, touched, editTracks, find, sceneOf, wordsFor, addresses } = ctx;
	const kind = op.op;
	for (const key of Object.keys(op)) if (!(key in FIELDS) && !COMMON.has(key)) throw new Error(`${kind}: unknown field ${key}`);
	const targets = [op.by, op.toWord, op.afterWord].filter((value) => value !== undefined).length;
	if (targets !== 1) throw new Error(`${kind} needs one of by (seconds), toWord or afterWord`);
	if (op.by !== undefined && (typeof op.by !== "number" || !Number.isFinite(op.by) || op.by === 0)) throw new Error(`${kind}: by must be a number of seconds other than 0`);
	if (op.edge !== undefined && (kind !== "roll" || (op.edge !== "start" && op.edge !== "end"))) throw new Error(kind === "roll" ? "roll: edge must be start or end" : `${kind} has no edge`);
	if (op.sound !== undefined && typeof op.sound !== "boolean") throw new Error(`${kind}: sound must be true or false`);
	if (op.of !== undefined && (kind === "slip" || op.by !== undefined)) throw new Error(kind === "slip" ? "slip: the word is in the clip's own recording (no of)" : `${kind}: of goes with toWord or afterWord`);

	const hit = find(op.match);
	const name = (element: TimelineElement) => element.agentId ?? element.name;
	if (isTransitionPart(hit.element)) throw new Error(`${kind}: that is a transition part; match the clip it belongs to`);
	const tracks = sceneOf(hit.sceneId).tracks;
	const elementOf = (id: string) => orderedTracks(tracks).flatMap((track): TimelineElement[] => track.elements).find((element) => element.id === id);
	const trim = startFineTrim({ tracks, scenes: ctx.list, kind, ref: { trackId: hit.track.id, elementId: hit.element.id }, edge: op.edge, sound: op.sound, space: sceneOf(hit.sceneId).space === "3d", fps });
	if ("refused" in trim) {
		const clip = elementOf(trim.elementId);
		if (trim.refused === "locked" && clip) throw lockedClipError(clip);
		throw new Error(trim.refused === "no-recording" ? `slip: ${name(hit.element)} has no recording to show another part of`
			: kind === "slide" ? `slide: ${name(hit.element)} needs a clip that ends where it starts and one that starts where it ends; set start moves a clip on its own`
			: kind === "roll" ? `roll: no clip ${op.edge === "end" ? "starts where" : "ends where"} ${name(hit.element)} ${op.edge === "end" ? "ends" : "starts"}; set duration or trimStart trims it on its own`
			: `${kind}: ${name(hit.element)} was not found`);
	}

	const frameSeconds = fps.denominator / fps.numerator;
	const frames = framesOf();
	const edited = trim.at(frames);
	const why = (limit: FineTrimLimit | null) => {
		const clip = limit && elementOf(limit.elementId);
		const who = clip ? name(clip) : "a clip";
		return limit?.reason === "recording" ? `${who} has no more recording there`
			: limit?.reason === "transition" ? `the transition needs the rest of ${who}`
			: limit?.reason === "clip" ? `${who} is in the way` : `${who} would be shorter than a frame`;
	};
	if (edited.frames === 0) throw new Error(`${kind}: it cannot move ${frames < 0 ? "earlier" : "later"}: ${why(edited.limit)}`);
	const ids = [...trim.elementIds];
	const changedBy = new Map(orderedTracks(edited.tracks).flatMap((track): TimelineElement[] => track.elements).map((element) => [element.id, element] as const));
	/** Timing the person set that the op takes back, per clip, and what it does not (with whose it is). */
	const taken = new Map<string, string[]>();
	const left: [field: string, clip: string][] = [];
	for (const id of ids) {
		const element = elementOf(id);
		const after = changedBy.get(id);
		if (!element || !after) continue;
		// Keyframes stay on their footage: they move where the recording does.
		const keys = after.trimStart !== element.trimStart ? ["keyframes"] : [];
		const keep = ctx.keep && element.agentId;
		assertNotStale({ base, now, sceneId: hit.sceneId, element, fields: keep ? keys : [...TIMING, ...keys], scenes: ctx.list });
		if (!keep) continue;
		const writes = [after.startTime !== element.startTime && "start", after.duration !== element.duration && "duration", after.trimStart !== element.trimStart && "trimStart"];
		const theirs = [...new Set([...(element.humanFields ?? []), ...ctx.changedByPerson({ sceneId: hit.sceneId, element })])].filter((field) => writes.includes(field as never));
		left.push(...theirs.filter((field) => !op.take?.includes(field)).map((field): [string, string] => [field, name(element)]));
		if (theirs.length) taken.set(id, theirs);
	}
	if (left.length) {
		result.kept = [...new Set(left.map(([field]) => field))].sort();
		throw new Error(`${kind}: the person set ${left.map(([field, clip]) => `${field} of ${clip}`).join(", ")}; take it, or leave the cut as it is`);
	}
	for (const [id, fields] of taken) ctx.release(id, fields);
	editTracks(hit.sceneId, (draft) => {
		draft.overlay = edited.tracks.overlay;
		draft.main = edited.tracks.main;
		draft.audio = edited.tracks.audio;
		for (const track of orderedTracks(draft)) {
			track.elements = (track.elements as TimelineElement[]).map((element) => {
				const fields = taken.get(element.id);
				return fields ? withHumanFields(element, (element.humanFields ?? []).filter((field) => !fields.includes(field))) : element;
			}) as typeof track.elements;
		}
	}, { noRipple: true });
	const seconds = (count: number) => round3(count * frameSeconds);
	result.by = seconds(edited.frames);
	result.frames = edited.frames;
	// It stopped early: how far it can go each way, from where it was.
	if (edited.limit) {
		result.limit = why(edited.limit);
		result.room = { earlier: seconds(-trim.min), later: seconds(trim.max) };
	}
	const refs = ids.map((elementId) => ({ sceneId: hit.sceneId, elementId }));
	touched.push(...refs);
	addresses(result, "elements", refs);

	function framesOf(): number {
		if (op.by !== undefined) {
			// A slip counts in its recording, which a clip at another speed plays faster or slower.
			const onTimeline = kind === "slip" ? clipSpeed(hit.element as TimelineElement).clipAt(op.by * TICKS_PER_SECOND) / TICKS_PER_SECOND : op.by;
			const count = Math.round(onTimeline / frameSeconds);
			if (count === 0) throw new Error(`${kind}: by is less than a frame (${round3(frameSeconds)} s)`);
			return count;
		}
		const of = wordClip(trim as FineTrim);
		const words = wordsFor((of as { mediaId?: unknown }).mediaId);
		if (!words) throw new Error(`${kind}: ${name(of)} needs its media's words (asset.words or a words op)`);
		const found = framesToWord({ trim: trim as FineTrim, of, words, word: (op.toWord ?? op.afterWord) as WordRef, at: op.toWord !== undefined ? "starts" : "ends", fps });
		if (typeof found === "string") throw new Error(`${kind}: ${found} (${name(of)})`);
		if (found.frames === 0) throw new Error(`${kind}: it is at "${found.word.text}" already`);
		result.word = found.word;
		return found.frames;
	}

	/** Whose words: the clip the cut starts (`toWord`) or ends (`afterWord`), a slip's own, or the one named. */
	function wordClip(started: FineTrim): TimelineElement {
		if (op.of !== undefined) {
			// Only its words are read: a locked voice-over can be named too.
			const named = resolveMatch(ctx.list, ctx.rootSceneId, op.of);
			if ("error" in named) throw new Error(`${kind}: of: ${named.error}`);
			if (named.hit.sceneId !== hit.sceneId) throw new Error(`${kind}: of must be on the same timeline`);
			if (started.movingIds.has(named.hit.element.id)) throw new Error("slide: the clip's own words move with it; name a clip that stays, such as the voice-over");
			return named.hit.element;
		}
		if (kind === "slide") throw new Error("slide: of names the clip whose word it goes to, such as the voice-over");
		const id = kind === "roll" && op.afterWord !== undefined ? started.before?.elementId : started.ref.elementId;
		return elementOf(id ?? "") ?? hit.element;
	}
}
