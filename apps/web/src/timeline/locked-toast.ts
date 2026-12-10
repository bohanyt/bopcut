// The message for an edit that leaves locked clips as they are. One shows at a time: a refusal repeated
// replaces it instead of stacking copies.
import { toast } from "sonner";
import { getBrowserTranslator } from "@/i18n/browser";

export const LOCKED_CLIPS_TOAST_ID = "locked-clips";

/** Says that `count` locked clips stay as they are. */
export function toastLockedClips(count: number): void {
	toast.info(getBrowserTranslator()("timeline.lockedClips", { count }), { id: LOCKED_CLIPS_TOAST_ID });
}
