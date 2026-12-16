// Create multicam clip (#1816) from the menu of selected recordings: they are lined up by sound, put in one
// clip with an angle per camera, and a notice says what was chosen. Only when one of them could not be lined
// up is the person asked first.
import { toast } from "sonner";
import { create } from "zustand";
import type { EditorCore } from "@/core";
import { localizeErrorDetail } from "@/i18n/error-details";
import type { ElementRef, SceneTracks } from "@/timeline";
import { lockedRefs } from "@/timeline/lock";
import { toastLockedClips } from "@/timeline/locked-toast";
import { MAX_ANGLES } from "./angles";
import { openAngles } from "./angles-store";
import { chooseSound, multicamParts } from "./create";
import { recordingsIn } from "./line-up-clips";
import { canLineUp, compareRecordings, describeNotes, lineUpNotes, openLineUp, type OpenLineUp } from "./line-up-selected";

/** What the dialog about recordings that are not lined up says, and what it does when the person goes on; null: not open. */
export const useNotLinedUp = create<{ question: { notes: string[]; goOn: () => void } | null }>(() => ({ question: null }));

/** Whether a multicam clip can be made of these clips: two or more recordings, one of them a video. */
export const canCreateMulticam = (tracks: SceneTracks, clips: readonly ElementRef[]): boolean =>
	canLineUp(tracks, clips) && recordingsIn(tracks, clips).some(({ clips: own }) => own.some(({ clip }) => clip.type === "video"));

/** Makes the clip of the recordings where `tracks` has them. `notes`: what else the notice says. */
function build({ open, tracks, refs, ranges, notes, toastId }: {
	open: OpenLineUp; tracks: SceneTracks; refs: ElementRef[]; ranges?: ReadonlyMap<string, number>; notes: string[]; toastId?: string | number;
}): void {
	const { editor, t, hasSound } = open;
	try {
		const { compound, angles, sound } = editor.timeline.createMulticam({ tracks, refs, sound: chooseSound(multicamParts(tracks, refs), { hasSound, ranges }) });
		editor.selection.setSelectedElements({ elements: [compound] });
		if (angles.length > 1) openAngles();
		const title = sound.length === 0 ? t("multicam.readySilent", { count: angles.length })
			: angles.length === 1 ? t("multicam.readyOne", { name: sound.join(", ") }) : t("multicam.ready", { count: angles.length, name: sound.join(", ") });
		toast.success(title, { id: toastId, duration: 12_000, action: undefined, description: describeNotes([...notes, ...(angles.length > 1 ? [t("multicam.readyHint")] : [])]) });
	} catch (error) {
		toast.error(t("multicam.failed"), { id: toastId, duration: 10_000, action: undefined, description: localizeErrorDetail(error instanceof Error ? error.message : String(error), t) });
	}
}

/** Lines the selected recordings up and puts them in a multicam clip, in one Undo step. */
export async function createMulticamSelected({ editor, clips, fetchImpl }: { editor: EditorCore; clips: readonly ElementRef[]; fetchImpl?: typeof fetch }): Promise<void> {
	const open = openLineUp(editor, clips);
	if (!open) return;
	const { scene, first, fps, t } = open;
	const recordings = recordingsIn(scene.tracks, clips);
	const locked = lockedRefs(scene.tracks, recordings.flatMap((each) => each.clips.map(({ clip, track }) => ({ trackId: track.id, elementId: clip.id }))));
	if (locked.length > 0) {
		toastLockedClips(locked.length);
		return;
	}
	const count = multicamParts(scene.tracks, clips).angles.length;
	if (count > MAX_ANGLES) {
		toast.info(t("multicam.tooManyAngles", { count, max: MAX_ANGLES }), { duration: 8000 });
		return;
	}
	/** The person decides: the recordings may have been moved by then, so the clip is made of them as they are. */
	const ask = (notes: string[], goOn: () => void) => useNotLinedUp.setState({ question: { notes, goOn } });
	if (!first.anchor || first.others.length === 0) {
		ask(lineUpNotes(first.left.map((each) => ({ ...each, clips: [], by: 0 })), fps, t), () => build({ open, tracks: editor.scenes.getActiveScene().tracks, refs: [...clips], notes: [] }));
		return;
	}
	await compareRecordings({ open, fetchImpl, done: ({ scene: now, lined, recordings: found }, toastId) => {
		const ranges = new Map(found.flatMap(({ id, range }) => (range === undefined ? [] : [[id, range] as const])));
		const refs = [lined.anchor, ...lined.rows].flatMap((row) => row.clips);
		const unsure = lineUpNotes(lined.rows.filter(({ why }) => why), fps, t);
		const sure = lineUpNotes(lined.rows.filter(({ why }) => !why), fps, t);
		if (unsure.length === 0) {
			build({ open, tracks: lined.tracks, refs, ranges, notes: sure, toastId });
			return;
		}
		toast.dismiss(toastId);
		ask(unsure, () => {
			const { tracks } = editor.scenes.getActiveScene();
			// The sure ones go into place too, unless something changed while the question was open.
			const same = tracks === now.tracks;
			build({ open, tracks: same ? lined.tracks : tracks, refs: same ? refs : [...clips], ranges, notes: same ? sure : [] });
		});
	} });
}
