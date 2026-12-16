// The pictures of the angles beside the preview (#1816): what every camera saw at the playhead. With a small
// preview (proxy) ready an angle moves while the clip plays (how often: `createTilePace`), and with all of them
// ready they follow the playhead. Without one, reading the recording takes a decoder the picture itself needs:
// then it waits for the playhead to rest and stays as it is during playback.
import type { EditorCore } from "@/core";
import { onPictureShown } from "@/preview/picture-shown";
import { useProxyStore } from "@/services/proxies/client";
import type { CompoundElement, TimelineElement, TScene } from "@/timeline";
import { hasPicture, openFineTrimFrames, type Picture, type Shot, sourceTimeAt } from "@/timeline/fine-trim-frames";
import { angleTracks } from "./angles";
import { pieceForAngles, shownTime } from "./choose-angle";
import { createTilePace } from "./tile-pace";

const RESTS_MS = 200;

/** What each angle that was recorded then shows at `time` of the timeline, by the angle's id. */
export function angleShots(scene: TScene, piece: CompoundElement, time: number): Shot<string>[] {
	const inside = piece.trimStart + time - piece.startTime;
	return angleTracks(scene).flatMap(({ id, elements }) => {
		const element = elements.find(({ startTime, duration, hidden }) => !hidden && startTime <= inside && inside < startTime + duration);
		return element && hasPicture(element) ? [{ cell: id, element, time: sourceTimeAt(element, inside - element.startTime), fixed: true }] : [];
	});
}

/** Whether a clip is read without the recording: a small preview is ready, or it is no video. */
function readsQuickly(editor: EditorCore) {
	const { ready } = useProxyStore.getState();
	const files = new Map(editor.media.getAssets().map(({ id, file }) => [id, file]));
	return (element: TimelineElement) => element.type !== "video" || ready.get(element.mediaId)?.file === files.get(element.mediaId);
}

/** Whether every angle of the clip has a small preview ready. */
export const previewsReady = (editor: EditorCore, scene: TScene): boolean =>
	angleTracks(scene).every(({ elements }) => elements.every(readsQuickly(editor)));

/** Draws the stills until the returned function is called, which closes their decoders. */
export function startAngleStills({ editor, height, phone = false, draw, open = openFineTrimFrames }: {
	editor: EditorCore;
	/** Draws few pictures a second, without the hardware decoders: there may be only the one the picture needs. */
	phone?: boolean;
	/** In screen pixels: the pictures are read no larger than they show. */
	height: number;
	draw: (angleId: string, picture: Picture | null) => void;
	open?: typeof openFineTrimFrames<string>;
}): () => void {
	const frames = open({ editor, height, software: phone, onPicture: ({ cell }, picture) => draw(cell, picture) });
	const pace = createTilePace({ few: phone });
	let timer: ReturnType<typeof setTimeout> | undefined;
	let wasPlaying = false;
	const ask = () => {
		const shown = pieceForAngles(editor);
		if (!shown?.here) return;
		const shots = angleShots(shown.scene, shown.piece, shownTime(editor));
		if (!editor.playback.getIsPlaying()) return frames.request(shots);
		// A compound clip is not drawn during playback either: its last picture stays.
		const quick = readsQuickly(editor);
		const moving = shots.filter(({ element }) => element.type !== "compound" && quick(element));
		if (moving.length > 0) frames.request(moving);
	};
	const move = () => {
		const { numerator, denominator } = editor.project.getActive().settings.fps;
		const frameMs = (1000 * denominator) / numerator / Math.min(1, Math.abs(editor.playback.getRate()));
		// Pictures that are still being read take the time they need: none wait behind them.
		if (pace.shown(performance.now(), frameMs) && !frames.busy) ask();
	};
	const follow = () => {
		const playing = editor.playback.getIsPlaying();
		// From then on `move` asks, after each picture.
		if (playing && wasPlaying) return;
		wasPlaying = playing;
		clearTimeout(timer);
		const shown = pieceForAngles(editor);
		const quick = !!shown && previewsReady(editor, shown.scene);
		if (playing) {
			if (!quick) frames.rest();
		} else if (quick) ask();
		else if (shown?.here) timer = setTimeout(ask, RESTS_MS);
	};
	const stops = [
		onPictureShown(move), editor.playback.subscribeTime(follow), editor.playback.subscribeState(follow),
		editor.timeline.subscribe(follow), editor.scenes.subscribe(follow), editor.media.subscribe(follow), useProxyStore.subscribe(follow),
	];
	ask();
	return () => {
		for (const stop of stops) stop();
		clearTimeout(timer);
		frames.dispose();
	};
}
