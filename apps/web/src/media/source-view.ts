// Choosing a part of a recording before it goes on the timeline (#1726): the recording plays in the
// preview area, In and Out mark the part, and Add puts only that part on the timeline. While the source
// view is open the timeline's keys work on it: I and O mark, Space, J, K and L play, the arrows step,
// Esc closes it. A 3D model opens here too, to look at it from every side (#1892, model-view.ts).
import { create } from "zustand";
import type { EditorCore } from "@/core";
import type { ClipMediaAsset, MediaAsset } from "@/media/types";
import { isModelFile } from "@/media/media-utils";
import { buildElementFromMedia } from "@/timeline/element-utils";
import { mediaTime, mediaTimeFromSeconds, type MediaTime } from "@/wasm";

/** From this length a + on a recording opens the source view first, to choose a part. */
export const LONG_RECORDING_SECONDS = 5 * 60;

/** Seconds of the source; null when not marked. */
export type SourceMarks = { in: number | null; out: number | null };

type SourceViewState = {
	/** The recording or 3D model open in the source view, or null when the preview shows the timeline. */
	mediaId: string | null;
	marks: SourceMarks;
	/** Whether the view takes focus as it opens; not when it opens beside the text of Find moments. */
	takesFocus: boolean;
	open: (mediaId: string, options?: { focus?: boolean }) => void;
	close: () => void;
	setMarks: (marks: SourceMarks) => void;
	/** Marks In or Out; a mark past the other one clears that one, as in other editors. */
	mark: (side: keyof SourceMarks, seconds: number | null) => void;
};

const NO_MARKS: SourceMarks = { in: null, out: null };

export const useSourceView = create<SourceViewState>()((set) => ({
	mediaId: null,
	marks: NO_MARKS,
	takesFocus: true,
	open: (mediaId, { focus = true } = {}) => set((state) => (state.mediaId === mediaId ? state : { mediaId, marks: NO_MARKS, takesFocus: focus })),
	close: () => set({ mediaId: null, marks: NO_MARKS }),
	setMarks: (marks) => set({ marks }),
	mark: (side, seconds) =>
		set(({ marks }) => {
			const next = { ...marks, [side]: seconds };
			if (seconds !== null && next.in !== null && next.out !== null && next.in >= next.out) {
				next[side === "in" ? "out" : "in"] = null;
			}
			return { marks: next };
		}),
}));

/** Whether `asset` has a larger view of its own in the preview area: a recording to choose a part of, or a 3D model to turn. */
export const opensLarge = (asset: Pick<MediaAsset, "type" | "file">): boolean =>
	asset.type === "video" || asset.type === "audio" || (asset.type === "image" && isModelFile(asset.file));

/** Whether a + on `asset` opens the source view first: a recording of five minutes or more. */
export const opensSourceFirst = (asset: Pick<MediaAsset, "type" | "duration">): boolean =>
	(asset.type === "video" || asset.type === "audio") && (asset.duration ?? 0) >= LONG_RECORDING_SECONDS;

/** The part between the marks, in seconds of the source: from the start without In, to the end without Out. */
export function sourcePart({ duration, marks }: { duration: number; marks: SourceMarks }): { from: number; to: number } {
	const clamp = (seconds: number) => Math.min(duration, Math.max(0, seconds));
	return { from: clamp(marks.in ?? 0), to: clamp(marks.out ?? duration) };
}

/** A clip of `asset` that plays `part` (seconds of the source), starting at `startTime` on the timeline. */
export function partElement({ asset, duration, part, startTime }: {
	asset: Pick<ClipMediaAsset, "id" | "type" | "name">;
	/** The whole recording's length (seconds). */
	duration: number;
	part: { from: number; to: number };
	startTime: MediaTime;
}) {
	const whole = mediaTimeFromSeconds({ seconds: duration });
	const element = buildElementFromMedia({ mediaId: asset.id, mediaType: asset.type, name: asset.name, duration: whole, startTime });
	const trimStart = mediaTimeFromSeconds({ seconds: part.from });
	const length = mediaTimeFromSeconds({ seconds: part.to - part.from });
	return { ...element, trimStart, duration: length, trimEnd: mediaTime({ ticks: Math.max(0, whole - trimStart - length) }) };
}

/**
 * Puts the marked part of `asset` on the timeline at the playhead, placed as the + places a whole file.
 * Returns the part added, or null when the marks leave nothing.
 */
export function addSourcePart(editor: EditorCore, asset: ClipMediaAsset, duration: number): { from: number; to: number } | null {
	const part = sourcePart({ duration, marks: useSourceView.getState().marks });
	if (!(part.to > part.from)) return null;
	editor.timeline.insertElement({
		element: partElement({ asset, duration, part, startTime: editor.playback.getCurrentTime() }),
		placement: { mode: "auto" },
	});
	return part;
}

/** What the open source view does for the editor's keys. */
export type SourceControls = {
	toggle: () => void;
	play: () => void;
	pause: () => void;
	/** Where the recording is (seconds). */
	time: () => number;
	/** Goes to `seconds` of the recording. */
	seek: (seconds: number) => void;
	/** Moves by `seconds` (negative: back). */
	step: (seconds: number) => void;
	/** Seconds of one frame. */
	frame: () => number;
	/** Keys that mean something else in this view; true when it took this one. */
	takes?: (action: SourceViewAction) => boolean;
	/** Plays from `from` and stops at `to` (seconds); not in the view of a 3D model. */
	playRange?: (from: number, to: number) => void;
};

/** Where the open source view is and whether it plays, as its player says it; `failed`: the file cannot play here. */
export const useSourcePlayback = create<{ time: number; playing: boolean; failed: boolean }>()(() => ({ time: 0, playing: false, failed: false }));

let controls: SourceControls | null = null;
/** What to do once the recording being opened has its player. */
let waiting: { mediaId: string; run: (controls: SourceControls) => void } | null = null;

/** The open source view's controls; null as it closes. */
export function registerSourceControls(next: SourceControls | null): void {
	controls = next;
	if (!next || !waiting) return;
	const { mediaId, run } = waiting;
	waiting = null;
	if (useSourceView.getState().mediaId === mediaId) run(next);
}

/** Runs `run` on the player of `mediaId`, opening it in the source view first (focus stays where it is) when it is not there. */
export function onSource(mediaId: string, run: (controls: SourceControls) => void): void {
	const { mediaId: open, open: openSource } = useSourceView.getState();
	if (open === mediaId && controls) {
		run(controls);
		return;
	}
	waiting = { mediaId, run };
	openSource(mediaId, { focus: false });
}

export type SourceViewAction =
	| "toggle-play"
	| "mark-in"
	| "mark-out"
	| "seek-forward"
	| "seek-backward"
	| "frame-step-forward"
	| "frame-step-backward"
	| "jump-forward"
	| "jump-backward"
	| "shuttle-forward"
	| "shuttle-backward"
	| "shuttle-stop"
	| "stop-playback"
	| "goto-start"
	| "close";

/**
 * Runs an editor action on the source view while it is open, so the timeline's keys work there.
 * False when it is closed: the action is the timeline's.
 */
export function sourceViewTakes(action: SourceViewAction, seconds = 1): boolean {
	const { mediaId, mark, close } = useSourceView.getState();
	if (!mediaId || !controls) return false;
	if (controls.takes?.(action)) return true;
	switch (action) {
		case "toggle-play": controls.toggle(); break;
		case "mark-in": mark("in", controls.time()); break;
		case "mark-out": mark("out", controls.time()); break;
		case "seek-forward":
		case "jump-forward": controls.step(seconds); break;
		case "seek-backward":
		case "jump-backward": controls.step(-seconds); break;
		case "frame-step-forward": controls.step(controls.frame()); break;
		case "frame-step-backward": controls.step(-controls.frame()); break;
		// A recording here plays forward only: L plays, J and K stop it.
		case "shuttle-forward": controls.play(); break;
		case "shuttle-backward":
		case "shuttle-stop": controls.pause(); break;
		case "stop-playback": controls.pause(); controls.seek(0); break;
		case "goto-start": controls.seek(0); break;
		case "close": close(); break;
	}
	return true;
}
