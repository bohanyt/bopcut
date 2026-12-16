import type { createTranslator } from "@/i18n/translate";
import type { TScene } from "@/timeline";
import { getReachableScenes } from "./scene-graph";

type Translate = ReturnType<typeof createTranslator>;

/**
 * Whether none of the scenes a draft changed can be seen from the open one: they are neither the open
 * scene nor inside a compound clip on it. A draft for another Mix, or one that changed a Mix while a
 * compound clip of it is open, changes nothing in view.
 */
export function changedOutOfView({ scenes, openSceneId, changedSceneIds }: {
	scenes: TScene[];
	openSceneId: string;
	changedSceneIds: readonly string[];
}): boolean {
	if (changedSceneIds.length === 0) return false;
	const inView = new Set(getReachableScenes(scenes, openSceneId).map((scene) => scene.id));
	return !changedSceneIds.some((id) => inView.has(id));
}

/** The line under the toast of a draft that left the timeline as it was (it only measured, or set what was set already): there is nothing to undo. */
export const unchangedSummary = (failed: number, t: Translate): string => failed ? t("agentToast.unchangedFailed", { failed }) : t("agentToast.unchanged");

/**
 * The line under an applied draft's toast: how many changes (and failures), where to see them, and
 * Undo. It says the changes are selected only when something on the open timeline was; `scene` names
 * where the changes went when none of them is in view.
 */
export function appliedSummary(
	{ count, failed, selected, scene }: { count: number; failed: number; selected: boolean; scene: string | null },
	t: Translate,
): string {
	if (selected) return failed ? t("agentToast.partialSummary", { count, failed }) : t("agentToast.appliedSummary", { count });
	if (scene !== null) {
		return failed
			? t("agentToast.partialSummaryInScene", { count, failed, scene })
			: t("agentToast.appliedSummaryInScene", { count, scene });
	}
	return failed ? t("agentToast.partialSummaryPlain", { count, failed }) : t("agentToast.appliedSummaryPlain", { count });
}
