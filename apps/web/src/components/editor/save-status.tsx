"use client";

import { useCallback, useSyncExternalStore } from "react";
import { Check, TriangleAlert } from "lucide-react";
import { saveStatusOf, type SaveStatus as Status } from "@/core/managers/save-manager";
import { useEditor } from "@/editor/use-editor";
import { localizeErrorDetail } from "@/i18n/error-details";
import { useI18n } from "@/i18n/provider";
import { cn } from "@/utils/ui";

const LABELS = {
	saved: "storage.statusSaved",
	saving: "storage.statusSaving",
	failed: "storage.statusFailed",
} as const;

/**
 * Whether the open project is on disk. It follows the save manager's own notifications (an edit that
 * is not saved yet, a write starting or ending), with no timer. On a phone only its mark shows.
 */
export function SaveStatus() {
	const { t } = useI18n();
	const editor = useEditor();
	const subscribe = useCallback((listener: () => void) => editor.save.subscribe(listener), [editor]);
	const status = useSyncExternalStore<Status>(
		subscribe,
		() => saveStatusOf(editor.save.getCurrent()),
		() => "hidden",
	);
	// Its own snapshot: a later failure for another reason changes the reason, not the status.
	const error = useSyncExternalStore(subscribe, () => editor.save.getCurrent()?.lastError ?? null, () => null);
	if (status === "hidden") return null;
	const label = t(LABELS[status]);
	return (
		<span
			data-save-status={status}
			title={status === "failed" && error ? t("storage.notOnDisk", { error: localizeErrorDetail(error, t) }) : label}
			className={cn(
				"inline-flex shrink-0 items-center gap-1 px-1 text-xs whitespace-nowrap",
				status === "failed" ? "text-destructive" : "text-muted-foreground",
			)}
		>
			{status === "failed" && <TriangleAlert className="size-3.5" aria-hidden="true" />}
			{status === "saved" && <Check className="size-3.5" aria-hidden="true" />}
			{status === "saving" && <span className="mx-1 size-1.5 rounded-full bg-current" aria-hidden="true" />}
			<span className="sr-only sm:not-sr-only">{label}</span>
		</span>
	);
}
