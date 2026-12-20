"use client";

import { CameraVideoIcon, Unlink01Icon, VideoReplayIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { ContextMenuItem, ContextMenuRadioGroup, ContextMenuRadioItem, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger } from "@/components/ui/context-menu";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { CompoundElement, ElementRef, TScene } from "@/timeline/types";
import { angleOf, angleTracks, hasNoPicture } from "../angles";
import { openAngles } from "../angles-store";
import { createMulticamFromMedia, createMulticamSelected, mediaForMulticam } from "../create-selected";
import { useLiningUp } from "../line-up-selected";

/** Create multicam clip in the menu of selected recordings. */
export function CreateMulticamMenuItem({ clips, disabled }: { clips: readonly ElementRef[]; disabled?: boolean }) {
	const editor = useEditor();
	const { t } = useI18n();
	const running = useLiningUp((state) => state.running);
	return (
		<ContextMenuItem
			icon={<HugeiconsIcon icon={CameraVideoIcon} />}
			disabled={disabled || running}
			title={t("multicam.createHint")}
			data-create-multicam=""
			onSelect={() => void createMulticamSelected({ editor, clips })}
		>
			{t("multicam.create")}
		</ContextMenuItem>
	);
}

/** Create multicam clip in the menu of files in Media, when they can become one. Rendered while the menu is open. */
export function MediaMulticamItem({ ids }: { ids: readonly string[] }) {
	const editor = useEditor();
	const { t } = useI18n();
	const running = useLiningUp((state) => state.running);
	if (!mediaForMulticam(editor, ids)) return null;
	return (
		<ContextMenuItem
			disabled={running}
			title={t("multicam.createHint")}
			data-create-multicam=""
			onSelect={() => void createMulticamFromMedia({ editor, mediaIds: ids })}
		>
			{t("multicam.create")}
		</ContextMenuItem>
	);
}

/** Which angle the selected pieces show. */
export function AngleMenu({ scene, piece, clips, disabled }: { scene: TScene; piece: CompoundElement; clips: readonly ElementRef[]; disabled?: boolean }) {
	const editor = useEditor();
	const { t } = useI18n();
	const shown = angleOf(scene, piece)?.number;
	return (
		<ContextMenuSub>
			<ContextMenuSubTrigger icon={<HugeiconsIcon icon={VideoReplayIcon} />} disabled={disabled} data-angle-menu="">
				{t("multicam.angleMenu")}
			</ContextMenuSubTrigger>
			<ContextMenuSubContent>
				<ContextMenuRadioGroup value={String(shown)}>
					{angleTracks(scene).map(({ id, name }, index) => {
						const empty = clips.length === 1 && hasNoPicture(scene, { ...piece, angle: id });
						return (
							<ContextMenuRadioItem key={id} value={String(index + 1)} disabled={empty} data-angle={index + 1} onSelect={() => void editor.timeline.setAngle({ elements: clips, number: index + 1 })}>
								<span className="truncate">{t("multicam.angle", { number: index + 1, name })}</span>
								{empty && <span className="text-muted-foreground ml-auto pl-3 text-xs">{t("multicam.noPicture")}</span>}
							</ContextMenuRadioItem>
						);
					})}
				</ContextMenuRadioGroup>
				<ContextMenuSeparator />
				<ContextMenuItem data-show-angles="" onSelect={openAngles}>{t("multicam.showAngles")}</ContextMenuItem>
			</ContextMenuSubContent>
		</ContextMenuSub>
	);
}

/** Turns pieces into the recordings they show, with their sound. */
export function MakeNormalMenuItem({ clips, disabled }: { clips: readonly ElementRef[]; disabled?: boolean }) {
	const editor = useEditor();
	const { t } = useI18n();
	return (
		<ContextMenuItem icon={<HugeiconsIcon icon={Unlink01Icon} />} disabled={disabled} title={t("multicam.makeNormalHint")} data-make-normal="" onSelect={() => void editor.timeline.ungroupCompounds(clips)}>
			{t("multicam.makeNormal")}
		</ContextMenuItem>
	);
}
