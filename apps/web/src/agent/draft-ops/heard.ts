// What is said on the timeline as the draft has it so far, and `when`: a clip that starts as some words are said, so an
// agent names the word and never has to work out its second.
import type { DraftContext } from "./context";
import type { DraftTrackRef } from "../draft";
import type { AgentElement } from "../elements";
import { findSaid } from "../acting/said";
import { audibleClips, type AudibleClip } from "../packed-transcript";
import { orderedTracks } from "../scene-graph";
import { heardWords } from "@/subtitles/stored-words";
import type { TimelineElement } from "@/timeline";

/** The clips heard on the root timeline with their words: a clip's own, else what the script says a take of it says (`guessed`). */
export function heardClips(ctx: DraftContext): { clips: AudibleClip[]; guessed: Set<string> } {
	const guessed = new Set<string>();
	const media = [...new Set(ctx.list.flatMap(({ tracks }) => orderedTracks(tracks).flatMap((track): TimelineElement[] => track.elements).flatMap((element) => ("mediaId" in element && element.mediaId ? [element.mediaId] : []))))].map((id) => {
		// An empty list is a recording that was listened to, with no speech in it.
		const own = ctx.wordsFor(id), script = own ? undefined : ctx.scriptWordsOf?.(id);
		if (script) guessed.add(id);
		return { id, name: id, hasAudio: ctx.hasSound(id), words: script ? [...script] : own };
	});
	return { clips: audibleClips(ctx.sceneOf(ctx.rootSceneId), ctx.list, media), guessed };
}

/** What shows for less than this is not seen. */
const SHORTEST = 1;
const NAMED = 60;
const round = (seconds: number) => Math.round(seconds * 1000) / 1000;

/** The second at which `when` is said, and until when; the answer names other places it is said at. */
export function saidOnTimeline(ctx: DraftContext, when: unknown, result: any): { start: number; end: number } {
	if (typeof when !== "string" || !when.trim()) throw new Error('when is the words said there, for example "she pressed it again"');
	const words = heardWords(heardClips(ctx).clips, true);
	if (!words) throw new Error("when: no words are known on this timeline: get_words first, or give start in seconds");
	const found = findSaid(when, words);
	if (!found) {
		const said = words.slice(0, NAMED).map(({ text, start }) => `${start.toFixed(1)} ${text}`).join(" · ");
		throw new Error(`when: "${when}" is not said here. Said: ${said}${words.length > NAMED ? " …" : ""}`);
	}
	const { start } = words[found.first], end = words[found.last].end;
	result.said = { from: round(start), to: round(end) };
	const again = findSaid(when, words.slice(found.last + 1));
	if (again) result.warnings = [...(result.warnings ?? []), `"${when}" is said again at ${words[found.last + 1 + again.first].start.toFixed(1)} s: if you meant that one, give more of its words or start`];
	return { start, end };
}

/** The element with the time its `when` names; without a duration it lasts as long as the words, a file as long as it is. */
export function atSaid(ctx: DraftContext, element: AgentElement, track: DraftTrackRef | undefined, result: any): AgentElement {
	const { when, ...rest } = element;
	if (rest.start !== undefined) throw new Error(`when gives the start: leave start out (${rest.agent_id ?? rest.name})`);
	if (track?.compound !== undefined) throw new Error("when is for the timeline itself, not inside a compound: give start");
	const { start, end } = saidOnTimeline(ctx, when, result);
	// Media are found by the element as it was given.
	const type = typeof rest.asset === "object" ? rest.asset.type : rest.mediaId ? ctx.mediaFor(element)?.type : undefined;
	const ownLength = type === "audio" || type === "video";
	return { ...rest, start, ...(rest.duration === undefined && !ownLength && { duration: round(Math.max(SHORTEST, end - start)) }) } as AgentElement;
}
