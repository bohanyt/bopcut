// The captions op: captions made from the words the timeline's clips have, as Make captions in the Captions panel does
// it, so an agent does not write out every caption with its words.
import type { DraftContext, OpOf } from "./context";
import { heardClips } from "./heard";
import { captionStyle, type AgentCaption } from "../captions";
import { type AgentMatch, orderedTracks, resolveMatch } from "../scene-graph";
import type { ParamValues } from "@/params";
import { buildSubtitleTextElement, styleSubtitleTextElement } from "@/subtitles/build-subtitle-text-element";
import { inOrder } from "@/subtitles/cue-order";
import { highlightCueKeywords } from "@/subtitles/glossary-captions";
import type { GlossaryUse } from "@/subtitles/load-glossary";
import { heardWords, markGuessed, withoutWords, wordAt } from "@/subtitles/stored-words";
import { linkCuesToSpeakers } from "@/subtitles/voice-link";
import { getTextMeasurementContext } from "@/text/measure-element";
import type { TextStylePreset } from "@/text/presets";
import { STARTER_PRESETS } from "@/text/starter-presets";
import type { TimelineElement } from "@/timeline";
import { DEFAULT_WORDS_PER_CAPTION } from "@/transcription/caption-defaults";
import { fixWords } from "@/transcription/glossary";
import { wordsToCues } from "@/transcription/service-captions";
import { TICKS_PER_SECOND } from "@/wasm";

/**
 * At most `count` words each, of the clips of `match` (without it, everything heard), on the text track named `track`.
 * `preset`, `style` and `highlight` as in a caption's own; without a preset, the person's default text preset, and with
 * neither that nor a `style`, a starter one: Bold in a tall frame, Keyword in another. `params`
 * go on every caption after it is placed (a position, a size).
 */
export type CaptionsOp = {
	op: "captions"; count?: number; match?: AgentMatch | string | (AgentMatch | string)[]; track?: string;
	preset?: string; style?: ParamValues; highlight?: AgentCaption["highlight"]; params?: ParamValues;
};

/** What the editor reads before the op runs: the preset its captions take (null: none) and the project's glossary. */
export type CaptionsPrep = { preset: TextStylePreset | null; glossary: GlossaryUse };

const FIELDS: Record<keyof CaptionsOp, true> = { op: true, count: true, match: true, track: true, preset: true, style: true, highlight: true, params: true };
const COMMON = new Set(["onConflict", "take", "force"]);
const MOST = 20;
const NAMED = 5;
const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "").split(/\s+/).filter(Boolean);
const record = (value: unknown) => value === undefined || (typeof value === "object" && value !== null && !Array.isArray(value));

export function captionsOp(ctx: DraftContext, op: OpOf<"captions">, result: any): void {
	const { rootSceneId, canvas, sceneOf } = ctx;
	const unknown = Object.keys(op).filter((key) => !(key in FIELDS) && !COMMON.has(key));
	if (unknown.length) throw new Error(`captions: unknown field${unknown.length > 1 ? "s" : ""} ${unknown.join(", ")}; it takes count, match, track, preset, style, highlight and params`);
	const { count = DEFAULT_WORDS_PER_CAPTION, track: trackName = "Captions" } = op;
	if (!Number.isInteger(count) || count < 1 || count > MOST) throw new Error(`captions: count is a whole number of words from 1 to ${MOST}`);
	if (typeof trackName !== "string" || !trackName.trim()) throw new Error("captions: track is the name of the text track they go on");
	if (!record(op.style) || !record(op.highlight) || !record(op.params)) throw new Error("captions: style, highlight and params are objects, as in an add");
	const prep = ctx.captionsOf?.(op);
	if (typeof prep === "string") throw new Error(prep);
	if (op.preset && !prep?.preset) throw new Error(`Text preset has not been loaded: ${op.preset}`);

	// What is heard, and its words: the clip's own, else what the script says a take of it says.
	const root = sceneOf(rootSceneId);
	const { clips: all, guessed } = heardClips(ctx);
	let clips = all;
	const nameOf = (element: TimelineElement) => element.agentId ?? element.name;
	if (op.match !== undefined) {
		const list = Array.isArray(op.match) ? op.match : [op.match];
		if (!list.length || list.some((each) => !each)) throw new Error("captions: match names the clips that speak, by agentId or id");
		const chosen = new Set(list.map((each) => {
			// The voice itself does not change, so it may be locked.
			const found = resolveMatch(ctx.list, rootSceneId, typeof each === "string" ? { agentId: each, id: each } : each);
			if ("error" in found) throw new Error(`captions: ${found.error}`);
			const { element, sceneId } = found.hit;
			if (sceneId !== rootSceneId) throw new Error(`captions: ${nameOf(element)} is inside a compound clip; leave match out to caption everything heard`);
			const heard = clips.find((clip) => clip.element.id === element.id);
			if (!heard) throw new Error(`captions: ${nameOf(element)} is not heard here (no sound, or muted)`);
			if (!heard.asset?.words) throw new Error(`captions: ${nameOf(element)} has no words with their times; get its words first, or give them with a words op`);
			return element.id;
		}));
		clips = clips.filter(({ element }) => chosen.has(element.id));
	}
	if (!clips.length) throw new Error("captions: nothing is heard here: a video plays its sound only when it was added with sourceAudio: true, on a track that is not muted");
	const heard = heardWords(clips, true);
	if (!heard) throw new Error("captions: no clip heard here has words with their times; get their words first, or give them with words ops");

	// Each caption is of one clip, the one whose word is said then, and follows it when that is on the timeline itself.
	const own = new Set(orderedTracks(root.tracks).flatMap((track) => track.elements.map(({ id }: TimelineElement) => id)));
	const { fixes, keywords } = prep?.glossary ?? { fixes: [], keywords: [] };
	const said = fixes.length ? fixWords(heard, fixes).words : heard;
	const spoken = linkCuesToSpeakers(markGuessed(wordsToCues(said, { wordsPerCue: count }), heard, guessed), (second) => wordAt(heard, second).clip)
		.map((cue) => ({ ...cue, captionOf: cue.captionOf !== undefined && own.has(cue.captionOf) ? cue.captionOf : undefined }));
	const cues = inOrder(highlightCueKeywords({ cues: spoken, keywords })).map(({ caption }) => caption);

	const shown = orderedTracks(root.tracks).flatMap((track) => (track.type !== "text" || track.hidden ? [] : track.elements.map((element) => ({ element, track: track.name })))).flatMap(({ element, track }) => (element.type === "text" && element.caption
		? [{ element, track, start: element.startTime / TICKS_PER_SECOND, end: (element.startTime + element.duration) / TICKS_PER_SECOND, words: new Set(plain(String(element.params.content ?? ""))) }] : []));
	if (!cues.length) throw new Error("captions: the words of these clips are empty");
	const there = cues.flatMap((cue) => {
		const saying = plain(cue.text);
		return (saying.length && shown.find(({ start, end, words }) => start < cue.startTime + cue.duration && end > cue.startTime && saying.every((word) => words.has(word)))) || [];
	});
	if (there.length * 2 > cues.length) throw new Error(`captions: these words have captions already (${nameOf(there[0].element)} and others); words-per-caption makes them shorter, {op: "set", match: {track: ${JSON.stringify(there[0].track)}}, params} moves or restyles them all`);

	const style = captionStyle({ style: op.style, highlight: op.highlight });
	// Nobody chose a look: one that reads on any picture, not plain white letters. A style of any kind, {} too, is a choice.
	const look = prep?.preset ?? (op.style === undefined ? STARTER_PRESETS.find(({ name }) => name === (canvas.height > canvas.width ? "Bold" : "Keyword")) : undefined);
	const preset = Object.keys(style).length ? { ...look, name: look?.name ?? "Style", style: { ...look?.style, ...style } } : look;
	const taken = new Set(ctx.list.flatMap((scene) => orderedTracks(scene.tracks).flatMap((track) => track.elements.flatMap(({ agentId }: TimelineElement) => agentId ?? []))));
	const measuring = getTextMeasurementContext() as CanvasRenderingContext2D;
	// Captions that start together go on a track each: clips on one track cannot overlap.
	const ends: number[] = [];
	const warnings = new Set<string>();
	let number = 0, guesses = 0;
	cues.forEach((cue, index) => {
		const built = buildSubtitleTextElement({ index, caption: cue, canvasSize: canvas, ctx: measuring });
		const { params, caption, name } = preset ? styleSubtitleTextElement({ element: built, preset, canvasSize: canvas, ctx: measuring }) : built;
		do number++; while (taken.has(`cap-${number}`));
		let lane = ends.findIndex((end) => end <= cue.startTime + 1e-6);
		if (lane < 0) lane = ends.length;
		ends[lane] = cue.startTime + cue.duration;
		const added: { warnings?: string[] } = {};
		ctx.add({ name: lane ? `${trackName} ${lane + 1}` : trackName, type: "text" }, {
			agent_id: `cap-${number}`, name, start: cue.startTime, duration: cue.duration, captionOf: cue.captionOf,
			params: { ...params, ...op.params }, caption: { text: cue.text, words: caption?.words },
		}, added);
		for (const warning of added.warnings ?? []) warnings.add(warning);
		if (caption?.approximate) guesses++;
	});

	result.captions = cues.length;
	result.track = trackName;
	if (!op.preset && look) result.preset = look.name;
	result.seconds = [cues[0].startTime, Math.round((cues[cues.length - 1].startTime + cues[cues.length - 1].duration) * 1000) / 1000];
	if (guesses) result.guessedTimes = guesses;
	if (warnings.size) result.warnings = [...(result.warnings ?? []), ...[...warnings].slice(0, NAMED)];
	// A voice whose words nobody got would be missing without a word about it.
	const silent = [...new Set(withoutWords(clips).map(nameOf))];
	if (silent.length) result.withoutWords = silent.length > NAMED ? [...silent.slice(0, NAMED), `and ${silent.length - NAMED} more`] : silent;
}
