// A passage of a recording put on the timeline (#1725): at the end of Main, one Undo step, whole frames, and the
// rest of the recording kept as trim handles.
import { InsertElementCommand } from "@/commands/timeline";
import type { EditorCore } from "@/core";
import { endOfTrack } from "@/media/put-on-timeline";
import { partElement } from "@/media/source-view";
import type { ClipMediaAsset } from "@/media/types";
import type { SourceWord } from "@/media/words";
import { fitSpan, wordInside } from "@/timeline/word-cuts";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

/**
 * Adds `from` to `to` (seconds) of `asset` after the last clip on Main; a sound, on an audio track after everything.
 * "mainLocked" when it would go on a locked Main, "none" without an open timeline or an empty part.
 */
export function addPassage({ editor, asset, duration, words, from, to }: {
	editor: EditorCore; asset: ClipMediaAsset; duration: number; words: SourceWord[]; from: number; to: number;
}): "added" | "mainLocked" | "none" {
	const scene = editor.scenes.getActiveSceneOrNull();
	if (!scene || !(to > from)) return "none";
	const { main, overlay, audio } = scene.tracks;
	const sound = asset.type === "audio";
	if (main.locked && !sound) return "mainLocked";
	const startTime = (sound ? Math.max(...[main, ...overlay, ...audio].map(endOfTrack)) : endOfTrack(main)) as MediaTime;
	const element = partElement({ asset, duration, part: { from, to }, startTime });
	const { fps } = editor.project.getActive().settings;
	const fitted = fitSpan(element, words, fps, from, to, duration);
	// An end marked inside a word is kept as it was marked, on the nearest frame.
	const frame = (TICKS_PER_SECOND * fps.denominator) / fps.numerator;
	const length = wordInside(words, to) ? (Math.max(frame, Math.round(element.duration / frame) * frame)) : fitted.duration;
	const whole = Math.round(duration * TICKS_PER_SECOND);
	const clip = { ...element, trimStart: fitted.trimStart, duration: Math.round(length) as MediaTime, trimEnd: Math.max(0, whole - fitted.trimStart - Math.round(length)) as MediaTime };
	editor.command.execute({
		command: new InsertElementCommand({ element: clip, placement: sound ? { mode: "auto" } : { mode: "explicit", trackId: main.id } }),
	});
	return "added";
}
