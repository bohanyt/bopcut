// Picking the clip a property follows: by a click in the preview or on the timeline, or from the list in the panel.
import { toast } from "sonner";
import { elementsById } from "@/attach/follow";
import { startClipPick } from "@/attach/pick";
import { clipLabel } from "@/attach/targets";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import { isModelFile } from "@/media/media-utils";
import type { NumberParamDefinition } from "@/params";
import type { ElementRef, TimelineElement } from "@/timeline";
import { lockedRefs } from "@/timeline/lock";
import { toastLockedClips } from "@/timeline/locked-toast";
import { is3dScene } from "@/timeline/scene3d";
import { isTransitionPart } from "@/timeline/transition-link";
import { firstAmount, followables, keepFromNow, ownKeyCount, type Standing, startsFromNow, usualOf, wouldCircle } from "./follow-settings";
import { followedByAll, stepsOf } from "./follow-several";
import { DELAY_EACH, type RuledProperty } from "./rule-settings";
import { followersOf } from "./several";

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

/** A property of one clip or of several, as its field shows it. */
export interface FollowersOf extends Omit<FollowerOf, "element" | "trackId"> {
	refs: readonly ElementRef[];
}

/**
 * Has the property follow the clip `id`, from how both are at the playhead; of several clips, one a little later than
 * the other, and `id` can be one of them. False when it cannot, and why is said. `done`: how many keyframes of their
 * own that replaced.
 */
function followClip(editor: EditorCore, of: FollowersOf, id: string, done: (replaced: number) => void): boolean {
	const t = getBrowserTranslator();
	const { tracks } = editor.scenes.getActiveScene();
	// As they are now: something else can have changed them while the person looked for the clip.
	const byId = elementsById(tracks), followed = byId.get(id);
	const locked = new Set(lockedRefs(tracks, [...of.refs]).map(({ elementId }) => elementId));
	const clips = of.refs.flatMap(({ trackId, elementId }) => { const element = byId.get(elementId); return element && !locked.has(elementId) ? [{ trackId, element }] : []; });
	const followers = clips.filter(({ element }) => element.id !== id);
	if (!followed || followers.length === 0) {
		if (locked.size > 0) toastLockedClips(locked.size);
		return false;
	}
	const own = followers.map(({ element }): RuledProperty => ({ element, paths: of.paths })), [first] = own;
	const name = clipLabel(followed), time = editor.playback.getCurrentTime();
	const property = usualOf(followables(followed, first, standingIn(editor)(followed)), followed, first);
	if (!property || own.some((each) => wouldCircle(tracks, each, followed, property))) {
		toast.info(t(property ? "follow.circle" : "follow.noNumbers", { name }), TOAST);
		return false;
	}
	const amount = firstAmount({ of: first, own: of, followed, property, frameHeight: editor.project.getCanvasSize().height });
	// Those that followed another clip stay as much later as they were.
	const before = followersOf(clips, of);
	const { default: each } = DELAY_EACH;
	const steps = before ? stepsOf(before, time) : { first: clips.length > followers.length ? each : 0, each };
	const updates = followedByAll({ tracks, clips, property: of, followed, there: property, time, amount, steps, ids: before && stepsOf(before, time).ids });
	editor.timeline.updateElements({ updates });
	for (const { elementId, patch } of updates) {
		const follower = own.find(({ element }) => element.id === elementId);
		if (follower) keepFromNow({ ...follower, element: { ...follower.element, ...patch } as TimelineElement }, startsFromNow(follower, followed, property));
	}
	toast.success(t("follow.now", { property: of.name, name }), TOAST);
	done(own.reduce((count, each) => count + ownKeyCount(each), 0));
	return true;
}

/** Waits for the clip to follow. `key`: the property's panel, which lists the clips meanwhile. */
export function startFollowPick(editor: EditorCore, of: FollowersOf, { key, phone, done }: { key: string; phone: boolean; done: (replaced: number) => void }): void {
	startClipPick(editor, {
		elements: of.refs, property: key,
		hint: phone ? "follow.pickHintPhone" : "follow.pickHint", isSaidInPanel: phone,
		can: (element) => !isTransitionPart(element),
		take: (id) => followClip(editor, of, id, done),
	});
}
