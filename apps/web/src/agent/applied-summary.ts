import type { createTranslator } from "@/i18n/translate";

type Translate = ReturnType<typeof createTranslator>;

/**
 * The line under an applied draft's toast: how many changes (and failures), where to see them, and
 * Undo. It says the changes are selected only when they are: a draft for a scene that is not open,
 * or one that only removed things, selects nothing on the open timeline.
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
