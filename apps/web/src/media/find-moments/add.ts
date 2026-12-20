// A passage of a recording put on the timeline (#1725): at the end of Main, one Undo step, whole frames, and the
// rest of the recording kept as trim handles.
import { BatchCommand } from "@/commands";
import { InsertElementCommand } from "@/commands/timeline";
import type { EditorCore } from "@/core";
import { endOfTrack } from "@/media/put-on-timeline";
import { partElement } from "@/media/source-view";
import type { ClipMediaAsset } from "@/media/types";
import type { SourceWord } from "@/media/words";
import { fitSpan, wordInside } from "@/timeline/word-cuts";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

type Recording = { editor: EditorCore; asset: ClipMediaAsset; duration: number; words: SourceWord[] };
type Passage = { from: number; to: number };

/**
 * Adds `from` to `to` (seconds) of `asset` after the last clip on Main; a sound, on an audio track after everything.
 * "mainLocked" when it would go on a locked Main, "none" without an open timeline or an empty part.
 */
export const addPassage = ({ from, to, ...recording }: Recording & Passage): "added" | "mainLocked" | "none" => addPassages({ ...recording, parts: [{ from, to }] });

/** Several passages one after another in the order of the recording, as one Undo step. What two share plays once. */
export function addPassages({ editor, asset, duration, words, parts }: Recording & { parts: Passage[] }): "added" | "mainLocked" | "none" {
	const scene = editor.scenes.getActiveSceneOrNull();
	if (!scene) return "none";
	const { main, overlay, audio } = scene.tracks;
	const sound = asset.type === "audio";
	if (main.locked && !sound) return "mainLocked";
	let startTime = sound ? Math.max(...[main, ...overlay, ...audio].map(endOfTrack)) : endOfTrack(main);
	const commands: InsertElementCommand[] = [];
	for (const { from, to } of playedOnce(parts)) {
		const clip = passageClip({ editor, asset, duration, words, from, to }, startTime as MediaTime);
		commands.push(new InsertElementCommand({ element: clip, placement: sound ? { mode: "auto" } : { mode: "explicit", trackId: main.id } }));
		startTime += clip.duration;
	}
	if (!commands.length) return "none";
	editor.command.execute({ command: commands.length === 1 ? commands[0] : new BatchCommand(commands) });
	return "added";
}

/** The passages in the order of the recording, without what the one before already plays. */
export function playedOnce(parts: readonly Passage[]): Passage[] {
	const once: Passage[] = [];
	let played = 0;
	for (const part of [...parts].sort((a, b) => a.from - b.from)) {
		const from = Math.max(part.from, played);
		if (!(part.to > from)) continue;
		played = part.to;
		once.push({ from, to: part.to });
	}
	return once;
}

function passageClip({ editor, asset, duration, words, from, to }: Recording & Passage, startTime: MediaTime) {
	const element = partElement({ asset, duration, part: { from, to }, startTime });
	const { fps } = editor.project.getActive().settings;
	const fitted = fitSpan(element, words, fps, from, to, duration);
	// An end marked inside a word is kept as it was marked, on the nearest frame.
	const frame = (TICKS_PER_SECOND * fps.denominator) / fps.numerator;
	const length = wordInside(words, to) ? (Math.max(frame, Math.round(element.duration / frame) * frame)) : fitted.duration;
	const whole = Math.round(duration * TICKS_PER_SECOND);
	return { ...element, trimStart: fitted.trimStart, duration: Math.round(length) as MediaTime, trimEnd: Math.max(0, whole - fitted.trimStart - Math.round(length)) as MediaTime };
}
