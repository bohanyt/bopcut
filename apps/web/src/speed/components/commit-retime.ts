import { toast } from "sonner";
import type { EditorCore } from "@/core";
import type { useI18n } from "@/i18n/provider";
import type { ElementRef, RetimeConfig } from "@/timeline/types";

/** Gives a clip its new speed as one Undo step; when there is no room or it is locked, says so and answers false. */
export function commitRetime({ editor, clip, retime, t }: {
	editor: EditorCore;
	clip: ElementRef;
	retime: RetimeConfig | undefined;
	t: ReturnType<typeof useI18n>["t"];
}): boolean {
	const result = editor.timeline.updateElementRetime({ ...clip, retime });
	if (result === "overlap") toast.warning(t("properties.speedOverlap"));
	if (result === "locked") toast.warning(t("properties.speedLocked"));
	return result === undefined;
}
