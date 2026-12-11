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
 * "Saved" and "Saving" take the same room, so the header beside it does not shift on every edit, and
 * "Saving" shows only once a save takes longer than SAVING_SHOWS_AFTER_MS (a CSS delay, not a timer):
 * quick saves read as a steady "Saved". A failure shows at once, and so does the first save after the
 * project opens (the label appears then, with nothing to wait from).
 */
export function SaveStatus() {
	const editor = useEditor();
	const subscribe = useCallback((listener: () => void) => editor.save.subscribe(listener), [editor]);
	const status = useSyncExternalStore<Status>(
		subscribe,
		() => saveStatusOf(editor.save.getCurrent()),
		() => "hidden",
	);
	// Its own snapshot: a later failure for another reason changes the reason, not the status.
	const error = useSyncExternalStore(subscribe, () => editor.save.getCurrent()?.lastError ?? null, () => null);
	return <SaveStatusView status={status} error={error} />;
}

/** The status as it shows; SaveStatus feeds it from the save manager. */
export function SaveStatusView({ status, error }: { status: Status; error: string | null }) {
	const { t } = useI18n();
	if (status === "hidden") return null;
	const label = t(LABELS[status]);
	if (status === "failed") {
		return (
			<span
				data-save-status={status}
				title={error ? t("storage.notOnDisk", { error: localizeErrorDetail(error, t) }) : label}
				className="text-destructive inline-flex shrink-0 items-center gap-1 px-1 text-xs whitespace-nowrap"
			>
				<TriangleAlert className="size-3.5" aria-hidden="true" />
				<span className="sr-only sm:not-sr-only">{label}</span>
			</span>
		);
	}
	// Both layers in one grid cell: the cell is as wide as the longer one. While saving, hiding "Saved"
	// and showing "Saving" wait; going back to "Saved" does not.
	const layer = (shown: boolean) => cn("col-start-1 row-start-1 inline-flex items-center gap-1", shown ? "visible" : "invisible");
	const wait = status === "saving" ? { transition: `visibility 0s linear ${SAVING_SHOWS_AFTER_MS}ms` } : undefined;
	return (
		<span
			data-save-status={status}
			title={label}
			className="text-muted-foreground inline-grid shrink-0 px-1 text-xs whitespace-nowrap"
		>
			<span className={layer(status === "saved")} style={wait} data-save-layer="saved" aria-hidden={status !== "saved"}>
				<Check className="size-3.5" aria-hidden="true" />
				<span className="sr-only sm:not-sr-only">{t(LABELS.saved)}</span>
			</span>
			<span className={layer(status === "saving")} style={wait} data-save-layer="saving" aria-hidden={status !== "saving"}>
				<span className="mx-1 size-1.5 rounded-full bg-current" aria-hidden="true" />
				<span className="sr-only sm:not-sr-only">{t(LABELS.saving)}</span>
			</span>
		</span>
	);
}

/** A save quicker than this never shows "Saving": the label stays "Saved". */
export const SAVING_SHOWS_AFTER_MS = 400;
