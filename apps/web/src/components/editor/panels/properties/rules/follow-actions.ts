// Picking the clip a property follows: by a click in the preview or on the timeline, or from the list in the panel.
import { toast } from "sonner";
import { elementsById } from "@/attach/follow";
import { startClipPick } from "@/attach/pick";
import { clipLabel } from "@/attach/targets";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import { isModelFile } from "@/media/media-utils";
import type { NumberParamDefinition } from "@/params";
import type { TimelineElement } from "@/timeline";
import { lockedRefs } from "@/timeline/lock";
import { toastLockedClips } from "@/timeline/locked-toast";
import { is3dScene } from "@/timeline/scene3d";
import { isTransitionPart } from "@/timeline/transition-link";
import { firstAmount, followables, keepFromNow, ownKeyCount, patchOf, type Standing, startsFromNow, usualOf, withFollowed, wouldCircle } from "./follow-settings";
import type { RuledProperty } from "./rule-settings";

/** A property of a clip, as its field shows it. */
export interface FollowerOf extends RuledProperty {
	trackId: string;
	name: string;
	shown: NumberParamDefinition;
	suffix?: string;
}

/** One message at a time: the next one takes its place. */
const TOAST = { id: "follow" };

/** Whether a clip is a 3D model or stands in a 3D scene, which have settings of their own. */
export const standingIn = (editor: EditorCore) => {
	const assets = editor.media.getAssets();
	const in3dScene = is3dScene(editor.scenes.getActiveScene());
	return (element: TimelineElement): Standing => {
		const asset = element.type === "image" ? assets.find(({ id }) => id === element.mediaId) : undefined;
		return { isModel: !!asset && isModelFile(asset.file), in3dScene };
	};
};

/** Has the property follow the clip `id`, from how both are at the playhead. False when it cannot, and why is said. `done`: how many keyframes of its own that replaced. */
function followClip(editor: EditorCore, of: FollowerOf, id: string, done: (replaced: number) => void): boolean {
	const t = getBrowserTranslator();
	const { tracks } = editor.scenes.getActiveScene();
	const ref = { trackId: of.trackId, elementId: of.element.id };
	// As it is now: something else can have changed it while the person looked for the clip.
	const [element, followed] = [of.element.id, id].map((one) => elementsById(tracks).get(one));
	if (!element || !followed || followed.id === element.id) return false;
	if (lockedRefs(tracks, [ref]).length > 0) {
		toastLockedClips(1);
		return false;
	}
	const now = { ...of, element }, name = clipLabel(followed);
	const property = usualOf(followables(followed, now, standingIn(editor)(followed)), followed, now);
	if (!property || wouldCircle(tracks, now, followed, property)) {
		toast.info(t(property ? "follow.circle" : "follow.noNumbers", { name }), TOAST);
		return false;
	}
	const amount = firstAmount({ of: now, own: of, followed, property, frameHeight: editor.project.getCanvasSize().height });
	const next = withFollowed({ tracks, of: now, followed, property, time: editor.playback.getCurrentTime(), amount });
	editor.timeline.updateElements({ updates: [{ ...ref, patch: patchOf(element, next) }] });
	keepFromNow({ ...now, element: next }, startsFromNow(now, followed, property));
	toast.success(t("follow.now", { property: of.name, name }), TOAST);
	done(ownKeyCount(now));
	return true;
}

/** Waits for the clip to follow. `key`: the property's panel, which lists the clips meanwhile. */
export function startFollowPick(editor: EditorCore, of: FollowerOf, { key, phone, done }: { key: string; phone: boolean; done: (replaced: number) => void }): void {
	startClipPick(editor, {
		elements: [{ trackId: of.trackId, elementId: of.element.id }], property: key,
		hint: phone ? "follow.pickHintPhone" : "follow.pickHint", isSaidInPanel: phone,
		can: (element) => !isTransitionPart(element),
		take: (id) => followClip(editor, of, id, done),
	});
}
