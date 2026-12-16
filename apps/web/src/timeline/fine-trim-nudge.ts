import type { Command } from "@/commands";
import type { EditorCore } from "@/core";
import { isSeparatedAudioOf } from "@/timeline/audio-separation";
import { clipBehind, frameTicksOf, rollEdge, touchingCuts } from "@/timeline/cuts";
import type { FineTrim, FineTrimKind, FineTrimResult } from "@/timeline/fine-trim";
import { type FineTrimPlace, refuseFineTrim, showFineTrim, useFineTrimStore } from "@/timeline/fine-trim-store";
import type { ElementRef } from "@/timeline";

/** The edit a held arrow is making: its frames so far, the Undo step they made, and the way it can go no further. */
let holding: { of: string; frames: number; command: Command | null; stopped: -1 | 0 | 1 } | null = null;

/** Where on screen a clip's cut (roll) or the part of it in view (slip, slide) is, for the panel the keys show. */
export function placeOfClip(elementId: string, kind: FineTrimKind): FineTrimPlace {
	const rect = (selector: string) => document.querySelector(selector)?.getBoundingClientRect();
	const view = rect("[data-timeline-tracks]") ?? { left: 0, right: window.innerWidth, top: window.innerHeight / 2 };
	const clip = rect(`[data-timeline-element-id="${CSS.escape(elementId)}"]`);
	if (!clip) return { x: (view.left + view.right) / 2, top: view.top, bottom: view.top };
	const inView = (x: number) => Math.min(view.right, Math.max(view.left, x));
	return { x: kind === "roll" ? inView(clip.left) : (inView(clip.left) + inView(clip.right)) / 2, top: clip.top, bottom: clip.bottom };
}

/**
 * Moves a cut, a clip's content or a clip between its neighbours by whole frames from the keyboard. One
 * Undo step; a held key (`repeat`) grows the step its first press made instead of adding one per repeat.
 * The frames go right on the timeline: for a slip that brings earlier footage in, as dragging it right
 * does. Null when it could not start (the person is told why).
 */
export function nudgeFineTrim({ editor, kind, ref, edge = "start", frames, repeat = false }: {
	editor: EditorCore;
	kind: FineTrimKind;
	ref: ElementRef;
	edge?: "start" | "end";
	frames: number;
	repeat?: boolean;
}): { trim: FineTrim; result: FineTrimResult } | null {
	const of = [kind, ref.elementId, edge].join(" ");
	let asked = kind === "slip" ? -frames : frames;
	const held = repeat && holding?.of === of ? holding : null;
	// Held against a limit (or after a refusal, stopped both ways): nothing to undo and make again.
	if (held && held.stopped !== 0 && held.stopped === Math.sign(asked)) return null;
	holding = null;
	// The held key's step is taken back and made again with these frames added. An edit made since keeps it
	// (it is no longer the last step), and this press starts a step of its own.
	if (held && (held.command === null || editor.command.undoIfLast(held.command))) asked += held.frames;
	const trim = editor.timeline.startFineTrim({ kind, ref, edge });
	if ("refused" in trim) {
		holding = { of, frames: 0, command: null, stopped: Math.sign(asked) as -1 | 1 };
		if (trim.refused === "no-neighbour" || trim.refused === "no-recording") {
			refuseFineTrim({ kind, reason: trim.refused, place: placeOfClip(ref.elementId, kind) });
		}
		return null;
	}
	const { command, ...result } = editor.timeline.commitFineTrim({ trim, frames: asked });
	holding = { of, frames: result.frames, command, stopped: result.limit ? (Math.sign(asked) as -1 | 1) : 0 };
	showFineTrim({ trim, result, place: placeOfClip(trim.ref.elementId, kind), byKeys: true });
	return { trim, result };
}

type KeyTarget = { kind: FineTrimKind; ref: ElementRef; edge: "start" | "end" };

/**
 * What the arrows move: the picked cut, else the selected clip with the tool that is on (for Roll, the cut
 * between two selected clips that touch, or the clip's cut nearest the playhead). Null when nothing is
 * picked or selected, so the arrows step frames as ever; "one-clip" when several clips are selected.
 */
export function fineTrimKeyTarget(editor: EditorCore): KeyTarget | "one-clip" | null {
	const { tool, picked } = useFineTrimStore.getState();
	if (!tool && !picked) return null;
	const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
	const fps = editor.project.getActiveOrNull()?.settings.fps;
	if (!tracks || !fps) return null;
	const frameTicks = frameTicksOf(fps);
	const cutBetween = (trackId: string, one: string, other: string) => {
		const track = [...tracks.overlay, tracks.main, ...tracks.audio].find(({ id }) => id === trackId);
		return track && touchingCuts({ elements: track.elements, frameTicks })
			.find(({ before, after }) => (before.id === one && after.id === other) || (before.id === other && after.id === one));
	};
	const rollAt = (trackId: string, elementId: string): KeyTarget => ({ kind: "roll", ref: { trackId, elementId }, edge: "start" });
	if (picked && cutBetween(picked.trackId, picked.before, picked.after)) return rollAt(picked.trackId, picked.after);
	if (!tool) return null;

	const behind = editor.selection.getSelectedElements().map((ref) => clipBehind({ tracks, ref }));
	const selected = editor.timeline.getElementsWithTracks({ elements: behind.filter((ref, index) => behind.findIndex(({ elementId }) => elementId === ref.elementId) === index) });
	// A video selected with its separated sound is one clip: the sound goes with it.
	const clips = selected.filter(({ element: audio }) => audio.type !== "audio" ||
		!selected.some(({ element: video }) => video.type === "video" && isSeparatedAudioOf({ audio, video })));
	if (clips.length === 0) return null;
	const [first, second] = clips;
	if (tool === "roll" && clips.length === 2 && first.track.id === second.track.id) {
		const cut = cutBetween(first.track.id, first.element.id, second.element.id);
		if (cut) return rollAt(first.track.id, cut.after.id);
	}
	if (clips.length > 1) return "one-clip";
	const ref = { trackId: first.track.id, elementId: first.element.id };
	return { kind: tool, ref, edge: tool === "roll" ? rollEdge({ tracks, ref, time: editor.playback.getCurrentTime(), frameTicks }) : "start" };
}

/** Left and Right move a frame, with Shift ten. */
const ARROW_FRAMES: Readonly<Record<string, number>> = { left: -1, right: 1, "shift+left": -10, "shift+right": 10 };

/** An arrow pressed in the editor: moves the picked cut or the selected clip. False leaves the key to the editor. */
export function nudgeFineTrimWithKey({ editor, key, repeat }: { editor: EditorCore; key: string; repeat: boolean }): boolean {
	const frames = ARROW_FRAMES[key];
	if (frames === undefined) return false;
	const target = fineTrimKeyTarget(editor);
	if (!target) return false;
	const { view, tool } = useFineTrimStore.getState();
	// A drag is under way: the hand has it.
	if (view && !view.byKeys) return true;
	if (target === "one-clip") {
		const first = editor.selection.getSelectedElements()[0];
		if (!repeat) refuseFineTrim({ kind: tool ?? "roll", reason: "one-clip", place: placeOfClip(first.elementId, "slide") });
		return true;
	}
	nudgeFineTrim({ editor, ...target, frames, repeat });
	return true;
}
