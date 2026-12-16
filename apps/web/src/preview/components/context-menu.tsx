"use client";

import { localizeErrorDetail } from "@/i18n/error-details";

import { useI18n } from "@/i18n/provider";

import {
	ContextMenuCheckboxItem,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuSeparator,
} from "@/components/ui/context-menu";
import { usePreviewViewport } from "@/preview/components/preview-viewport";
import { useEditor } from "@/editor/use-editor";
import type { PreviewOverlayControl } from "@/preview/overlays";
import { invokeAction } from "@/actions";
import { useActionShortcut } from "@/actions/shortcut-label";
import { attachMenuItems } from "@/attach/components/attach-menu";
import { toast } from "sonner";

/** Save or copy a snapshot of the preview, with a toast when it fails (the context menu and the toolbar's menu). */
export function usePreviewSnapshotActions() {
	const { t } = useI18n();
	const editor = useEditor();
	const copy = async () => {
		const result = await editor.renderer.copySnapshot();
		if (!result.success) {
			toast.error(t("preview.copySnapshotFailed"), {
				description: result.error ? localizeErrorDetail(result.error, t) : t("common.tryAgain"),
			});
		}
	};
	const save = async () => {
		const result = await editor.renderer.saveSnapshot();
		if (!result.success) {
			toast.error(t("preview.saveSnapshotFailed"), {
				description: result.error ? localizeErrorDetail(result.error, t) : t("common.tryAgain"),
			});
		}
	};
	return { copy, save };
}

/** "Attach to…" and "Detach" for the selected clips, read when the menu opens. */
function AttachItems() {
	const clips = useEditor((e) => e.selection.getSelectedElements());
	const tracks = useEditor((e) => e.scenes.getActiveScene().tracks);
	return attachMenuItems({ clips, tracks, inset: true });
}

export function PreviewContextMenu({
	onToggleFullscreen,
	container,
	overlayControls,
	onOverlayVisibilityChange,
}: {
	onToggleFullscreen: () => void;
	container: HTMLElement | null;
	overlayControls: PreviewOverlayControl[];
	onOverlayVisibilityChange: (params: {
		overlayId: string;
		isVisible: boolean;
	}) => void;
}) {
	const { t } = useI18n();
	const viewport = usePreviewViewport();
	// Group and Ungroup are actions (Ctrl+G and Ctrl+Shift+G by default): the hints follow Shortcuts.
	const groupKey = useActionShortcut("group-selected");
	const ungroupKey = useActionShortcut("ungroup-selected");

	const { copy: handleCopySnapshot, save: handleSaveSnapshot } = usePreviewSnapshotActions();

	return (
		<ContextMenuContent className="min-w-56" container={container}>
			<ContextMenuItem onClick={() => invokeAction("group-selected")} inset textRight={groupKey}>
				{t("timeline.group")}
			</ContextMenuItem>
			<ContextMenuItem onClick={() => invokeAction("ungroup-selected")} inset textRight={ungroupKey}>
				{t("timeline.ungroup")}
			</ContextMenuItem>
			<AttachItems />
			<ContextMenuSeparator />
			<ContextMenuItem onClick={viewport.fitToScreen} inset>
				{t("preview.fitToScreen")}
			</ContextMenuItem>
			<ContextMenuSeparator />
			<ContextMenuItem onClick={onToggleFullscreen} inset>
				{t("preview.fullScreenMenu")}
			</ContextMenuItem>
			<ContextMenuItem onClick={handleSaveSnapshot} inset>
				{t("preview.saveSnapshot")}
			</ContextMenuItem>
			<ContextMenuItem onClick={handleCopySnapshot} inset>
				{t("preview.copySnapshot")}
			</ContextMenuItem>
			{overlayControls.length > 0 ? <ContextMenuSeparator /> : null}
			{overlayControls.map((overlayControl) => (
				<ContextMenuCheckboxItem
					key={overlayControl.id}
					checked={overlayControl.isVisible}
					onCheckedChange={(checked) =>
						onOverlayVisibilityChange({
							overlayId: overlayControl.id,
							isVisible: !!checked,
						})
					}
				>
					{t(overlayControl.labelKey)}
				</ContextMenuCheckboxItem>
			))}
		</ContextMenuContent>
	);
}
