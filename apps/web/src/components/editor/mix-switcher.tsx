"use client";

import { useMemo, useState } from "react";
import { Check, ChevronDown, CopyPlus, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ProjectSettings } from "@/components/editor/panels/assets/views/settings";
import { CopyMixCommand } from "@/commands/scene";
import { useEditor } from "@/editor/use-editor";
import { localizeErrorDetail } from "@/i18n/error-details";
import { useI18n } from "@/i18n/provider";
import type { TCanvasSize } from "@/project/types";
import { getUserScenes } from "@/timeline/compound";
import { mixCanvas } from "@/timeline/mixes";
import { canDeleteScene } from "@/timeline/scenes";
import type { TScene } from "@/timeline/types";
import { dimensionToAspectRatio } from "@/utils/geometry";
import { cn } from "@/utils/ui";

/** "16:9", or the size itself when the ratio has no short form (1279 × 720). */
export function aspectLabel(canvas: TCanvasSize): string {
	const ratio = dimensionToAspectRatio(canvas);
	return ratio.split(":").some((part) => Number(part) > 50) ? `${canvas.width} × ${canvas.height}` : ratio;
}

/** A new scene name from `base`: "Short (copy)", then "Short (copy) 2" while taken. */
export function copyName(base: string, scenes: TScene[]): string {
	const taken = new Set(scenes.map(({ name }) => name));
	if (!taken.has(base)) return base;
	let number = 2;
	while (taken.has(`${base} ${number}`)) number += 1;
	return `${base} ${number}`;
}

/**
 * The one place for a project's frame and scenes, beside the project name: the open scene's aspect
 * ratio (and its name, once there are several) opens the Mixes (the project's scenes, each one cut of
 * the same media) to switch, duplicate with its frame, rename or delete, then the project's settings:
 * frame rate, the open scene's frame, background and mode.
 */
export function MixSwitcher() {
	const { t } = useI18n();
	const editor = useEditor();
	const scenes = useEditor((e) => e.scenes.getScenes());
	const open = useEditor((e) => e.project.getActiveMix());
	const projectCanvas = useEditor((e) => e.project.getActiveOrNull()?.settings.canvasSize ?? null);
	const mixes = useMemo(() => getUserScenes({ scenes }), [scenes]);
	const [menuOpen, setMenuOpen] = useState(false);
	const [renaming, setRenaming] = useState<string | null>(null);
	const [confirmDelete, setConfirmDelete] = useState(false);
	if (!open || !projectCanvas) return null;
	const several = mixes.length > 1;
	// The main scene, or one a compound clip uses, cannot go: the reason shows on the button.
	const deletable = canDeleteScene({ scene: open, scenes });

	const switchTo = (sceneId: string) => {
		if (sceneId === open.id) return;
		void editor.scenes.switchToScene({ sceneId }).catch((error) => console.error("Failed to switch scene:", error));
	};
	const duplicate = async () => {
		const command = new CopyMixCommand(open.id, copyName(t("mixes.copyName", { name: open.name }), scenes));
		editor.command.execute({ command });
		const id = command.getMixId();
		if (!id) return;
		await editor.scenes.switchToScene({ sceneId: id }).catch((error) => console.error("Failed to switch scene:", error));
		toast.success(t("mixes.copied", { name: editor.scenes.getActiveSceneOrNull()?.name ?? "" }), { description: t("mixes.copiedDetail") });
	};
	const rename = (sceneId: string, name: string) => {
		setRenaming(null);
		const trimmed = name.trim();
		const current = scenes.find(({ id }) => id === sceneId);
		if (!trimmed || !current || trimmed === current.name) return;
		void editor.scenes.renameScene({ sceneId, name: trimmed }).catch((error) => console.error("Failed to rename scene:", error));
	};
	const remove = async () => {
		setConfirmDelete(false);
		try {
			await editor.scenes.deleteScenes({ sceneIds: [open.id] });
		} catch (error) {
			console.error("Failed to delete scene:", error);
			toast.error(error instanceof Error && error.message ? localizeErrorDetail(error.message, t) : t("timeline.sceneDeleteFailed"));
		}
	};

	return (
		<>
			<Popover open={menuOpen} onOpenChange={(next) => { setMenuOpen(next); if (!next) setRenaming(null); }}>
				<PopoverTrigger asChild>
					<Button variant="ghost" size="sm" className="h-8 min-w-0 shrink gap-1 px-2" aria-label={t("mixes.menu")} data-mix-switcher>
						{several && <span className="hidden max-w-[10rem] truncate sm:inline">{open.name}</span>}
						<span className="text-muted-foreground text-xs tabular-nums">{aspectLabel(mixCanvas(open, projectCanvas))}</span>
						<ChevronDown className="size-3.5 opacity-60" />
					</Button>
				</PopoverTrigger>
				<PopoverContent
					align="start"
					className="flex max-h-(--radix-popover-content-available-height) w-80 max-w-[calc(100vw-1rem)] flex-col overflow-y-auto p-0"
					data-mix-menu
					// Escape while renaming leaves the name as it was and keeps the menu open.
					onEscapeKeyDown={(event) => {
						if (renaming === null) return;
						event.preventDefault();
						setRenaming(null);
					}}
				>
					<div role="group" aria-label={t("timeline.scenes")} className="flex flex-col gap-0.5 p-2">
						<p className="text-muted-foreground px-2 pb-1 text-xs font-medium">{t("timeline.scenes")}</p>
						{mixes.map((mix) =>
							renaming === mix.id ? (
								<input
									key={mix.id}
									autoFocus
									defaultValue={mix.name}
									aria-label={t("common.rename")}
									data-mix-name
									className="border-input bg-background h-8 rounded-sm border px-2 text-sm"
									onFocus={(event) => event.currentTarget.select()}
									onBlur={(event) => rename(mix.id, event.currentTarget.value)}
									onKeyDown={(event) => {
										if (event.key === "Enter") rename(mix.id, event.currentTarget.value);
									}}
								/>
							) : (
								<button
									key={mix.id}
									type="button"
									data-mix={mix.id}
									aria-current={mix.id === open.id ? "true" : undefined}
									onClick={() => switchTo(mix.id)}
									className={cn(
										"hover:bg-accent focus-visible:bg-accent flex h-8 items-center gap-2 rounded-sm px-2 text-left text-sm outline-none",
										mix.id === open.id && "font-medium",
									)}
								>
									<Check className={cn("size-4 shrink-0", mix.id !== open.id && "invisible")} />
									<span className="min-w-0 flex-1 truncate">{mix.name}</span>
									<span className="text-muted-foreground text-xs tabular-nums">{aspectLabel(mixCanvas(mix, projectCanvas))}</span>
								</button>
							),
						)}
						<div className="flex flex-wrap gap-1 pt-1">
							<Button variant="ghost" size="sm" data-mix-copy onClick={() => void duplicate()}>
								<CopyPlus />
								{t("mixes.copy")}
							</Button>
							<Button variant="ghost" size="sm" data-mix-rename onClick={() => setRenaming(open.id)}>
								<Pencil />
								{t("common.rename")}
							</Button>
							<Button
								variant="ghost"
								size="sm"
								data-mix-delete
								disabled={!deletable.canDelete}
								title={deletable.reason ? localizeErrorDetail(deletable.reason, t) : undefined}
								onClick={() => setConfirmDelete(true)}
							>
								<Trash2 />
								{t("common.delete")}
							</Button>
						</div>
					</div>
					<div className="border-t">
						<ProjectSettings />
					</div>
				</PopoverContent>
			</Popover>
			{/* Outside the menu: a press in the dialog would otherwise close the menu and the dialog with it. */}
			<Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>{t("mixes.deleteTitle", { name: open.name })}</DialogTitle>
						<DialogDescription>{t("timeline.deleteOneSceneConfirm")}</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<Button variant="outline" onClick={() => setConfirmDelete(false)}>
							{t("common.cancel")}
						</Button>
						<Button variant="destructive" data-mix-delete-confirm onClick={() => void remove()}>
							{t("common.delete")}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
}
