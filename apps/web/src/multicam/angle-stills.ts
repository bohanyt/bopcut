// The stills of the angles beside the preview (#1816): what every camera saw at the playhead. With small
// previews (proxies) of all of them ready they follow the playhead, and are drawn again every second while the
// clip plays. Without those, reading the recordings takes decoders the picture itself needs: then they wait
// for the playhead to rest and stay as they are during playback.
import type { EditorCore } from "@/core";
import { useProxyStore } from "@/services/proxies/client";
import type { CompoundElement, TScene } from "@/timeline";
import { hasPicture, openFineTrimFrames, type Picture, type Shot, sourceTimeAt } from "@/timeline/fine-trim-frames";
import { angleTracks } from "./angles";
import { pieceForAngles, shownTime } from "./choose-angle";

const RESTS_MS = 200;
const PLAYING_MS = 1000;

/** What each angle that was recorded then shows at `time` of the timeline, by the angle's id. */
export function angleShots(scene: TScene, piece: CompoundElement, time: number): Shot<string>[] {
	const inside = piece.trimStart + time - piece.startTime;
	return angleTracks(scene).flatMap(({ id, elements }) => {
		const element = elements.find(({ startTime, duration, hidden }) => !hidden && startTime <= inside && inside < startTime + duration);
		return element && hasPicture(element) ? [{ cell: id, element, time: sourceTimeAt(element, inside - element.startTime), fixed: true }] : [];
	});
}

/** Whether every angle of the clip has a small preview ready. */
export function previewsReady(editor: EditorCore, scene: TScene): boolean {
	const { ready } = useProxyStore.getState();
	const files = new Map(editor.media.getAssets().map(({ id, file }) => [id, file]));
	return angleTracks(scene).every(({ elements }) => elements.every((element) => element.type !== "video" || ready.get(element.mediaId)?.file === files.get(element.mediaId)));
}

/** Draws the stills until the returned function is called, which closes their decoders. */
export function startAngleStills({ editor, height, draw, open = openFineTrimFrames }: {
	editor: EditorCore;
	/** In screen pixels: the pictures are read no larger than they show. */
	height: number;
	draw: (angleId: string, picture: Picture | null) => void;
	open?: typeof openFineTrimFrames<string>;
}): () => void {
	const frames = open({ editor, height, onPicture: ({ cell }, picture) => draw(cell, picture) });
	let timer: ReturnType<typeof setTimeout> | undefined;
	let askedAt = -Infinity;
	let wasPlaying = false;
	const ask = () => {
		timer = undefined;
		const shown = pieceForAngles(editor);
		if (!shown?.here || (editor.playback.getIsPlaying() && !previewsReady(editor, shown.scene))) return;
		askedAt = performance.now();
		frames.request(angleShots(shown.scene, shown.piece, shownTime(editor)));
	};
	const follow = () => {
		const shown = pieceForAngles(editor);
		const quick = !!shown && previewsReady(editor, shown.scene);
		const playing = editor.playback.getIsPlaying();
		if (playing !== wasPlaying || !playing) {
			clearTimeout(timer);
			timer = undefined;
			if (playing && !quick) frames.rest();
			wasPlaying = playing;
		}
		if (!shown?.here) return;
		if (playing) {
			if (quick) timer ??= setTimeout(ask, Math.max(0, askedAt + PLAYING_MS - performance.now()));
		} else if (quick) ask();
		else timer = setTimeout(ask, RESTS_MS);
	};
	const stops = [
		editor.playback.subscribeTime(follow), editor.playback.subscribeState(follow),
		editor.timeline.subscribe(follow), editor.scenes.subscribe(follow), editor.media.subscribe(follow), useProxyStore.subscribe(follow),
	];
	ask();
	return () => {
		for (const stop of stops) stop();
		clearTimeout(timer);
		frames.dispose();
	};
}
