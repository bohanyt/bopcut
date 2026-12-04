import { toast } from "sonner";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import { localizeErrorDetail } from "@/i18n/error-details";

const importCore = () => import("@/core");

/** What the action that needed the editor says when it fails. */
type ActionFailed = "projects.createFailed" | "projects.deleteFailed" | "projects.duplicateFailed" | "projects.renameFailed" | "projects.modeFailed";

/**
 * The editor, loaded the first time the project list needs it: to create a project, or to rename,
 * duplicate, delete one or change its mode. The list itself shows without it, so the home page does
 * not load the editor's code and wasm just to list projects. Null when its code could not be loaded,
 * which `failed` reports.
 */
export async function loadEditor(failed: ActionFailed): Promise<EditorCore | null> {
	try {
		const { EditorCore } = await importCore();
		return EditorCore.getInstance();
	} catch (error) {
		console.error("Failed to load the editor:", error);
		const t = getBrowserTranslator();
		toast.error(t(failed), {
			description: error instanceof Error ? localizeErrorDetail(error.message, t) : t("common.tryAgain"),
		});
		return null;
	}
}

/** Starts loading the editor's code while the person picks an action (a project menu opened). */
export function preloadEditor(): void {
	void importCore().catch(() => {});
}
