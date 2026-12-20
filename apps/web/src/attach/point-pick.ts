// Waiting for a click on the point in a video that a clip will follow.
import { toast } from "sonner";
import { create } from "zustand";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import { useFacePick } from "@/reframe/components/face-pick";
import type { ElementRef, SceneTracks, TimelineElement } from "@/timeline";
import type { MediaTime } from "@/wasm";
import { ready } from "./actions";
import { elementsById, holdersAbove } from "./follow";
import { stopClipPick } from "./pick";
import { isVideo, sharedTime } from "./point-plan";

export interface PointWaiting { clip: ElementRef; sceneId: string; /** It follows a point already, and is put back on it. */ again: boolean }
/** `size` and `turn`: whether the clip will also grow and turn with the thing at the point, as chosen last. */
export const usePointPick = create<{ waiting: PointWaiting | null; size: boolean; turn: boolean }>(() => ({ waiting: null, size: false, turn: false }));
export const stopPointPick = () => { if (usePointPick.getState().waiting) usePointPick.setState({ waiting: null }); };

/** The videos of a scene whose picture can hold the point `clip` follows: shown, there at some time it is, and not carried by it. `again`: those it follows. */
export function pointVideos({ tracks, clip, again = false }: { tracks: SceneTracks; clip: TimelineElement; again?: boolean }): TimelineElement[] {
	const clips = elementsById(tracks);
	return [...tracks.overlay, tracks.main].filter((track) => !("hidden" in track && track.hidden)).flatMap((track) => track.elements as TimelineElement[]).filter((video) => {
		if (!isVideo(video) || video.hidden || video.id === clip.id) return false;
		const { from, to } = sharedTime(clip, video);
		return to > from && (again ? !!clip.attachedTo?.to.includes(video.id) : !holdersAbove(video.id, clips).has(clip.id));
	});
}

/** Waits for a click on the point. Playback stops; a playhead where no video shows with the clip goes to the first moment one does. */
export function startPointPick(editor: EditorCore, ref: ElementRef, { again = false } = {}): void {
	const [clip] = ready(editor, [ref]);
	if (!clip) return;
	const { id: sceneId, tracks } = editor.scenes.getActiveScene();
	const element = elementsById(tracks).get(clip.elementId);
	if (!element) return;
	const spans = pointVideos({ tracks, clip: element, again }).map((video) => sharedTime(element, video));
	if (spans.length === 0) {
		toast.info(getBrowserTranslator()("attach.point.noVideo"), { id: "attach" });
		return;
	}
	editor.playback.pause();
	const now = editor.playback.getCurrentTime();
	if (!spans.some(({ from, to }) => now >= from && now < to)) editor.playback.seek({ time: Math.min(...spans.map(({ from }) => from)) as MediaTime });
	useFacePick.setState({ clip: null });
	stopClipPick();
	const link = element.attachedTo?.offset ? element.attachedTo : undefined;
	usePointPick.setState({ waiting: { clip, sceneId, again }, ...(link && { size: link.size !== undefined, turn: link.turn !== undefined }) });
}
