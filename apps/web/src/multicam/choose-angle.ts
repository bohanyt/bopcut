// Choosing an angle by the preview (#1816): a press on it, or its number on the keyboard. The angle shows from
// the playhead to the next cut, or on the whole piece; playing or not makes no difference.
import { toast } from "sonner";
import type { Command } from "@/commands";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import { frameTicksOf } from "@/timeline/cuts";
import { toastLockedClips } from "@/timeline/locked-toast";
import { TICKS_PER_SECOND } from "@/wasm";
import { angleOf, angleTracks } from "./angles";
import { useAngles } from "./angles-store";
import { choiceEnd, hasPictureAt, nearestPiece, pieceAt } from "./switch";

const NOTE_ID = "angle-note";
/** While playing, a choice this soon after a cut corrects it: a slip of the finger leaves no flash of the wrong camera. */
const CORRECTS_WITHIN = 0.25 * TICKS_PER_SECOND;
let lastCut: { command: Command; time: number } | null = null;

type Shown = NonNullable<ReturnType<typeof pieceAt>>;

/** The playhead, and at the end of the timeline the last frame, which is what shows there. */
export const shownTime = (editor: EditorCore): number => Math.min(editor.playback.getCurrentTime(), editor.timeline.getLastFrameTime());

/**
 * The multicam piece the angles are of: the one under the playhead (`here`), else the nearest. Null on a
 * timeline without one.
 */
export function pieceForAngles(editor: EditorCore): (Shown & { here: boolean }) | null {
	const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
	if (!tracks) return null;
	const at = { tracks, scenes: editor.scenes.getScenes(), time: shownTime(editor) };
	const here = pieceAt(at);
	if (here) return { ...here, here: true };
	const near = nearestPiece(at);
	return near && { ...near, here: false };
}

/** Whether the angles are there to choose from: open, on a timeline that has a multicam clip. */
export const anglesShow = (editor: EditorCore): boolean => useAngles.getState().open && pieceForAngles(editor) !== null;

/** Shows angle `number` from the playhead on, or on the whole piece under it. */
export function chooseAngle(editor: EditorCore, number: number, { whole = useAngles.getState().whole }: { whole?: boolean } = {}): void {
	const at = (time: number): Shown | null => pieceAt({ tracks: editor.scenes.getActiveScene().tracks, scenes: editor.scenes.getScenes(), time });
	let time = shownTime(editor);
	let shown = at(time);
	const angle = shown && angleTracks(shown.scene)[number - 1];
	if (!shown || !angle || angleOf(shown.scene, shown.piece)!.number === number) return;
	if (shown.locked) return toastLockedClips(1);
	const t = getBrowserTranslator();
	const { name } = angle;
	if (!hasPictureAt(shown.scene, shown.piece, number, time)) {
		toast.info(t("multicam.notRecorded", { name }), { id: NOTE_ID });
		return;
	}
	const cut = lastCut;
	lastCut = null;
	useAngles.setState({ said: t("multicam.angle", { number, name }) });
	if (!whole && cut && editor.playback.getIsPlaying() && time >= cut.time && time - cut.time <= CORRECTS_WITHIN && editor.command.undoIfLast(cut.command)) {
		time = cut.time;
		shown = at(time);
		if (!shown) return;
	}
	const { piece, ref, scene } = shown;
	const { fps } = editor.project.getActive().settings;
	const frame = frameTicksOf(fps);
	const from = whole ? piece.startTime : Math.max(piece.startTime, Math.round(Math.floor(time / frame + 1e-6) * frame));
	const to = whole ? piece.startTime + piece.duration : choiceEnd({ tracks: editor.scenes.getActiveScene().tracks, scene, trackId: ref.trackId, piece, fps });
	const done = editor.timeline.switchAngles({ sceneId: scene.id, trackId: ref.trackId, cuts: [{ time: from, number }], to, whole });
	if (!done) return;
	if (!whole) lastCut = { command: done.command, time: from };
	const [ended] = done.ended;
	if (ended) toast.info(t("multicam.ended", { name, back: angleTracks(scene)[ended.back - 1].name }), { id: NOTE_ID });
}

/**
 * A key pressed in the editor: 1 to 9 choose an angle while the angles are there, with Alt on the whole piece.
 * A held key chooses once. False leaves the key to the editor.
 */
export function chooseAngleWithKey({ editor, key, repeat }: { editor: EditorCore; key: string; repeat: boolean }): boolean {
	const [, alt, digit] = /^(alt\+)?([1-9])$/.exec(key) ?? [];
	if (!digit || !useAngles.getState().open) return false;
	const shown = pieceForAngles(editor);
	if (!shown || Number(digit) > angleTracks(shown.scene).length) return false;
	if (!repeat) chooseAngle(editor, Number(digit), alt ? { whole: true } : {});
	return true;
}
