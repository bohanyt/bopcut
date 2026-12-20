// The words-per-caption op: captions already on the timeline are made again with another count of words, from the
// times their words keep (see subtitles/rechunk), as the caption menu does it.
import type { DraftContext, OpOf } from "./context";
import { type AgentMatch, orderedTracks } from "../scene-graph";
import { rechunkTrack } from "@/subtitles/rechunk";
import { getTextMeasurementContext } from "@/text/measure-element";
import type { TextElement, TimelineElement } from "@/timeline";
import { isLockedElement } from "@/timeline/lock";

/** At most `count` words each. `match`: the captions to make again; `track`: all of one track, by name or id; without either, every caption of the timeline. */
export type WordsPerCaptionOp = { op: "words-per-caption"; count: number; match?: AgentMatch | string | (AgentMatch | string)[]; track?: string };

const FIELDS: Record<keyof WordsPerCaptionOp, true> = { op: true, count: true, match: true, track: true };
const COMMON = new Set(["onConflict", "take", "force"]);
const MOST = 20;
const isCaption = (element: TimelineElement): element is TextElement => element.type === "text" && !!element.caption;

export function wordsPerCaptionOp(ctx: DraftContext, op: OpOf<"words-per-caption">, result: any): void {
	const { rootSceneId, canvas, sceneOf, touched } = ctx;
	const unknown = Object.keys(op).filter((key) => !(key in FIELDS) && !COMMON.has(key));
	if (unknown.length) throw new Error(`words-per-caption: unknown field${unknown.length > 1 ? "s" : ""} ${unknown.join(", ")}; it takes count, and match or track`);
	if (!Number.isInteger(op.count) || op.count < 1 || op.count > MOST) throw new Error(`words-per-caption needs count: a whole number of words from 1 to ${MOST}`);
	if (op.match !== undefined && op.track !== undefined) throw new Error("words-per-caption takes match (captions) or track (all of its captions), not both");

	const tracks = orderedTracks(sceneOf(rootSceneId).tracks);
	const chosen = new Map<string, TextElement[]>();
	if (op.match !== undefined) {
		const list = Array.isArray(op.match) ? op.match : [op.match];
		if (!list.length || list.some((each) => !each)) throw new Error("words-per-caption: match names captions by agentId or id");
		for (const each of list) {
			const { element, sceneId, track } = ctx.find(typeof each === "string" ? { agentId: each, id: each } : each);
			if (!isCaption(element)) throw new Error(`words-per-caption: ${element.agentId ?? element.name} is not a caption`);
			if (sceneId !== rootSceneId) throw new Error(`words-per-caption: ${element.agentId ?? element.name} is inside a compound clip; pass captions of the timeline itself`);
			chosen.set(track.id, [...(chosen.get(track.id) ?? []).filter(({ id }) => id !== element.id), element]);
		}
	} else {
		const named = op.track === undefined ? tracks : tracks.filter(({ id, name }) => id === op.track || name === op.track);
		if (!named.length) throw new Error(`words-per-caption: no track ${op.track}`);
		for (const track of named) {
			const captions = track.elements.filter((element: TimelineElement): element is TextElement => isCaption(element) && !isLockedElement(track, element));
			if (captions.length) chosen.set(track.id, captions);
		}
	}
	if (!chosen.size) throw new Error("words-per-caption: there are no captions here that can change (a locked one stays as it is)");

	const taken = new Set(ctx.list.flatMap((scene) => orderedTracks(scene.tracks).flatMap((track) => track.elements.flatMap(({ agentId }: TimelineElement) => agentId ?? []))));
	let from = 0, to = 0, kept = 0, guessed = 0;
	for (const [trackId, captions] of chosen) {
		const scene = sceneOf(rootSceneId);
		const made = rechunkTrack({
			tracks: scene.tracks, trackId, captions, wordsPerCue: op.count, canvasHeight: canvas.height, ctx: getTextMeasurementContext(),
			// The first piece of a caption keeps its name; the others get it with a number, as no name is on two clips.
			nameOf: ({ agentId }) => {
				if (!agentId) return undefined;
				let n = 2;
				while (taken.has(`${agentId}-${n}`)) n++;
				taken.add(`${agentId}-${n}`);
				return `${agentId}-${n}`;
			},
		});
		if (made.removed.length) ctx.replace({ ...scene, tracks: made.tracks, updatedAt: new Date() });
		from += made.removed.length;
		to += made.added.length;
		kept += made.kept;
		guessed += made.guessed;
		touched.push(...made.added.map(({ id }) => ({ sceneId: rootSceneId, elementId: id })));
	}
	if (!from) throw new Error("words-per-caption: none of these captions can be made again: they have keyframes, or show none of their words");
	result.from = from;
	result.to = to;
	if (kept) result.kept = kept;
	if (guessed) result.guessedTimes = guessed;
}
