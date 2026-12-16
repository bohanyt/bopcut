// Attaching and detaching the person's clips, and what they are told about it.
import { toast } from "sonner";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import type { ElementRef } from "@/timeline";
import { lockedRefs } from "@/timeline/lock";
import { toastLockedClips } from "@/timeline/locked-toast";
import { elementsById } from "./follow";
import { attachMoment, canAttach, clipLabel, withoutUnattachable } from "./targets";

/** One message at a time: the next one takes its place. */
const TOAST = { id: "attach" };

/** Of these clips, those that can be attached and are not locked; a message says which are locked. */
export function ready(editor: EditorCore, elements: readonly ElementRef[]): ElementRef[] {
	const { tracks } = editor.scenes.getActiveScene();
	const clips = withoutUnattachable(elements, tracks);
	const locked = new Set(lockedRefs(tracks, clips).map(({ elementId }) => elementId));
	if (locked.size > 0) toastLockedClips(locked.size);
	return clips.filter(({ elementId }) => !locked.has(elementId));
}

const momentOf = (editor: EditorCore, elements: readonly ElementRef[]) => attachMoment({
	tracks: editor.scenes.getActiveScene().tracks, ids: elements.map(({ elementId }) => elementId), playhead: editor.playback.getCurrentTime(),
});

/** Attaches the clips to another one, as they are seen at the playhead, and says so; false when nothing was attached. */
export function attachClips(editor: EditorCore, { elements, to }: { elements: readonly ElementRef[]; to: string }): boolean {
	const t = getBrowserTranslator();
	const holder = elementsById(editor.scenes.getActiveScene().tracks).get(to);
	if (!holder) return false;
	if (!canAttach(holder)) {
		toast.info(t("attach.noPlace"), TOAST);
		return false;
	}
	const clips = ready(editor, elements);
	if (clips.length === 0) return false;
	const name = clipLabel(holder);
	const { attached, failed } = editor.timeline.attachElements({ elements: clips, to, time: momentOf(editor, clips) });
	if (attached.length === 0) {
		toast.info(t(failed.some(({ why }) => why === "tooSmall") ? "attach.tooSmall" : "attach.loop", { name }), TOAST);
		return false;
	}
	toast.success(attached.length === 1 ? t("attach.toClip", { name }) : t("attach.doneMany", { count: attached.length, name }), {
		...TOAST, description: failed.length > 0 ? t("attach.someLeft", { count: failed.length, name }) : undefined,
	});
	return true;
}

/** Makes a controller in the middle of the clips and attaches them to it; it is selected then. */
export function attachToNewController(editor: EditorCore, elements: readonly ElementRef[]): void {
	const clips = ready(editor, elements);
	if (clips.length > 0) editor.timeline.attachToNewController({ elements: clips, time: momentOf(editor, clips) });
}

/** Lets the attached ones of these clips go, each where it is seen at the playhead. */
export function detachClips(editor: EditorCore, elements: readonly ElementRef[]): void {
	const byId = elementsById(editor.scenes.getActiveScene().tracks);
	const clips = ready(editor, elements.filter(({ elementId }) => byId.get(elementId)?.attachedTo));
	if (clips.length > 0) editor.timeline.detachElements({ elements: clips, time: momentOf(editor, clips) });
}
