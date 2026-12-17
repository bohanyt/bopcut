// A property that follows another clip gets its keyframes from that one: the message where a person tries to change them
// here. One shows at a time.
import { toast } from "sonner";
import type { PropertyFollow, SelectedKeyframeRef } from "@/animation/types";
import { getFollow } from "@/animation/rule-edits";
import { clipLabel, pieceAt } from "@/attach/targets";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import type { TimelineElement } from "@/timeline";

/** Of these keyframes of a clip, those that are its own, and what the first of the others follows. */
export function ownKeyframes<K extends Pick<SelectedKeyframeRef, "propertyPath">>({ animations }: Pick<TimelineElement, "animations">, keyframes: readonly K[]): { own: K[]; held: PropertyFollow | undefined } {
	const followed = ({ propertyPath }: K) => getFollow({ animations, propertyPath });
	return { own: keyframes.filter((keyframe) => !followed(keyframe)), held: keyframes.map(followed).find(Boolean) };
}

/** Selects the clips with these ids in the open scene, where they are still there. */
export function selectClips(editor: EditorCore, ids: readonly string[]): void {
	const { overlay, main, audio } = editor.scenes.getActiveScene().tracks;
	const elements = [...overlay, main, ...audio].flatMap((track) => track.elements.filter(({ id }) => ids.includes(id)).map(({ id }) => ({ trackId: track.id, elementId: id })));
	if (elements.length > 0) editor.selection.setSelectedElements({ elements });
}

/** Says which clip the keyframes come from, with a button that selects it. */
export function toastFollows(editor: EditorCore, { to }: PropertyFollow): void {
	const clip = pieceAt(to, editor.scenes.getActiveScene().tracks, editor.playback.getCurrentTime());
	if (!clip) return;
	const t = getBrowserTranslator(), name = clipLabel(clip);
	toast.info(t("follow.changeThere", { name }), { id: "follows", action: { label: t("follow.select", { name }), onClick: () => selectClips(editor, [clip.id]) } });
}
