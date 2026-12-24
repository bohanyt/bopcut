"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { create } from "zustand";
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
import { MAX_UNDO_STEPS } from "@/core/managers/commands";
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

/**
 * Whether the frame menu beside the project name is open: empty Properties opens it with Change frame (#1737).
 * `returnTo`: where focus goes when it closes, for a menu opened from somewhere else than its own button.
 */
export const useMixMenu = create<{ open: boolean; returnTo: HTMLElement | null }>(() => ({ open: false, returnTo: null }));

/**
 * The menu's close: opened by Change frame, focus goes back there, not to the header. On a phone that
 * button is in the Properties sheet, which focus outside it would close.
 */
export function returnMixMenuFocus(event: Event): void {
	const { returnTo } = useMixMenu.getState();
	if (!returnTo) return;
	event.preventDefault();
	useMixMenu.setState({ returnTo: null });
	if (returnTo.isConnected) returnTo.focus();
}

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

/** What a rename typed in the scene menu does: nothing (empty or the same name), refused (another scene has that name), or rename. */
export function renameOutcome({ sceneId, typed, scenes }: { sceneId: string; typed: string; scenes: TScene[] }):
	| { kind: "keep" }
	| { kind: "taken"; name: string }
	| { kind: "rename"; name: string } {
	const name = typed.trim();
	const current = scenes.find(({ id }) => id === sceneId);
	if (!name || !current || name === current.name) return { kind: "keep" };
	// Names pick scenes (the agent's ops, the delete question): two scenes never share one.
	if (scenes.some((scene) => scene.id !== sceneId && scene.name === name)) return { kind: "taken", name };
	return { kind: "rename", name };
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
	const menuOpen = useMixMenu((state) => state.open);
	// Opened from its own button, it gives focus back to that button.
	const setMenuOpen = (open: boolean) => useMixMenu.setState(open ? { open, returnTo: null } : { open });
	// Closed with the editor: the next one starts with it shut.
	useEffect(() => () => useMixMenu.setState({ open: false, returnTo: null }), []);
	const activeSceneId = useEditor((e) => e.scenes.getActiveSceneOrNull()?.id ?? null);
	const [renaming, setRenaming] = useState<string | null>(null);
	// The first of Enter, Escape or leaving the field ends a rename; the others do nothing.
	const renameEnded = useRef(false);
	const renameField = useRef<HTMLInputElement>(null);
	const renameButton = useRef<HTMLButtonElement>(null);
	const trigger = useRef<HTMLButtonElement>(null);
	// The scene the delete question names: the one deleted, even if another opens meanwhile. Its name
	// stays while the question fades out.
	const [confirmDelete, setConfirmDelete] = useState<{ id: string; name: string } | null>(null);
	const deleteName = useRef("");
	const reasonId = useId();
	if (!open || !projectCanvas) return null;
	const several = mixes.length > 1;
	const ratio = aspectLabel(mixCanvas(open, projectCanvas));
	// Why the open scene cannot go, shown under the buttons (a disabled button shows no tooltip on a phone
	// or to the keyboard). Inside a compound clip the open scene is not the one being edited.
	const allowed = canDeleteScene({ scene: open, scenes });
	const deleteBlocked = activeSceneId !== open.id
		? t("mixes.leaveCompound")
		: allowed.canDelete ? null : localizeErrorDetail(allowed.reason ?? "", t);

	const startRename = () => {
		renameEnded.current = false;
		setRenaming(open.id);
	};
	/** Ends the rename: `typed` is committed unless it is null (Escape); focus goes back to Rename after a key. */
	const endRename = (sceneId: string, typed: string | null, { refocus }: { refocus: boolean }) => {
		if (renameEnded.current) return;
		renameEnded.current = true;
		setRenaming(null);
		// Moving focus blurs the field, which ends nothing now.
		if (refocus) renameButton.current?.focus();
		if (typed === null) return;
		const outcome = renameOutcome({ sceneId, typed, scenes });
		if (outcome.kind === "taken") toast.error(t("mixes.nameTaken", { name: outcome.name }));
		if (outcome.kind !== "rename") return;
		void editor.scenes.renameScene({ sceneId, name: outcome.name }).catch((error) => console.error("Failed to rename scene:", error));
	};
	// Switching or duplicating closes the menu, as a menu does (shortcuts wait while one is open).
	const switchTo = (sceneId: string) => {
		setMenuOpen(false);
		if (sceneId === open.id) return;
		void editor.scenes.switchToScene({ sceneId }).catch((error) => console.error("Failed to switch scene:", error));
	};
	const duplicate = async () => {
		setMenuOpen(false);
		const command = new CopyMixCommand(open.id, copyName(t("mixes.copyName", { name: open.name }), scenes));
		editor.command.execute({ command });
		const id = command.getMixId();
		if (!id) return;
		await editor.scenes.switchToScene({ sceneId: id }).catch((error) => console.error("Failed to switch scene:", error));
		toast.success(t("mixes.copied", { name: editor.scenes.getActiveSceneOrNull()?.name ?? "" }), { description: t("mixes.copiedDetail") });
	};
	const remove = async (sceneId: string) => {
		setConfirmDelete(null);
		try {
			await editor.scenes.deleteScenes({ sceneIds: [sceneId] });
		} catch (error) {
			console.error("Failed to delete scene:", error);
			toast.error(error instanceof Error && error.message ? localizeErrorDetail(error.message, t) : t("timeline.sceneDeleteFailed"));
		}
	};

	return (
		<>
			<Popover
				open={menuOpen}
				onOpenChange={(next) => {
					setMenuOpen(next);
					// A press outside the menu while renaming keeps what was typed, as leaving the field does.
					if (!next && renaming !== null) endRename(renaming, renameField.current?.value ?? null, { refocus: false });
				}}
			>
				<PopoverTrigger asChild>
					<Button
						ref={trigger}
						variant="ghost"
						size="sm"
						className="h-8 min-w-0 shrink gap-1 px-1 sm:px-2"
						aria-label={`${t("mixes.menu")}: ${open.name}, ${ratio}`}
						data-mix-switcher
					>
						{several && <span className="hidden max-w-[10rem] truncate sm:inline">{open.name}</span>}
						<span className="text-muted-foreground min-w-0 truncate text-xs tabular-nums">{ratio}</span>
						<ChevronDown className="size-3.5 shrink-0 opacity-60 max-[359px]:hidden" />
					</Button>
				</PopoverTrigger>
				<PopoverContent
					align="start"
					className="flex max-h-(--radix-popover-content-available-height) w-80 max-w-[calc(100vw-1rem)] flex-col overflow-y-auto p-0"
					data-mix-menu
					onCloseAutoFocus={returnMixMenuFocus}
					// Escape while renaming leaves the name as it was and keeps the menu open.
					onEscapeKeyDown={(event) => {
						if (renaming === null) return;
						event.preventDefault();
						endRename(renaming, null, { refocus: true });
					}}
				>
					<div role="group" aria-label={t("timeline.scenes")} className="flex flex-col gap-0.5 p-2">
						<p className="text-muted-foreground px-2 pb-1 text-xs font-medium">{t("timeline.scenes")}</p>
						{mixes.map((mix) =>
							renaming === mix.id ? (
								<input
									key={mix.id}
									ref={renameField}
									autoFocus
									defaultValue={mix.name}
									aria-label={t("common.rename")}
									data-mix-name
									className="border-input bg-background h-8 rounded-sm border px-2 text-sm"
									onFocus={(event) => event.currentTarget.select()}
									onBlur={(event) => endRename(mix.id, event.currentTarget.value, { refocus: false })}
									onKeyDown={(event) => {
										if (event.key !== "Enter") return;
										// Else the same key press goes on to the Rename button focus moves to, and opens a rename again.
										event.preventDefault();
										endRename(mix.id, event.currentTarget.value, { refocus: true });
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
							<Button ref={renameButton} variant="ghost" size="sm" data-mix-rename onClick={startRename}>
								<Pencil />
								{t("common.rename")}
							</Button>
							{/* The main scene never goes: no Delete there. */}
							{!open.isMain && (
								<Button
									variant="ghost"
									size="sm"
									data-mix-delete
									disabled={!!deleteBlocked}
									aria-describedby={deleteBlocked ? reasonId : undefined}
									onClick={() => {
										// The menu closes first: the question stands alone, and focus comes back to the menu's button.
										setMenuOpen(false);
										deleteName.current = open.name;
										setConfirmDelete({ id: open.id, name: open.name });
									}}
								>
									<Trash2 />
									{t("common.delete")}
								</Button>
							)}
						</div>
						{!open.isMain && deleteBlocked && (
							<p id={reasonId} className="text-muted-foreground px-2 text-xs" data-mix-delete-reason>
								{deleteBlocked}
							</p>
						)}
					</div>
					<div className="border-t">
						<ProjectSettings />
					</div>
				</PopoverContent>
			</Popover>
			{/* Outside the menu, which closes as the question opens. */}
			<Dialog open={!!confirmDelete} onOpenChange={(next) => { if (!next) setConfirmDelete(null); }}>
				<DialogContent
					onCloseAutoFocus={(event) => {
						event.preventDefault();
						trigger.current?.focus();
					}}
				>
					<DialogHeader>
						<DialogTitle>{t("mixes.deleteTitle", { name: confirmDelete?.name ?? deleteName.current })}</DialogTitle>
						<DialogDescription>{t("timeline.deleteOneSceneConfirm", { count: MAX_UNDO_STEPS })}</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<Button variant="outline" onClick={() => setConfirmDelete(null)}>
							{t("common.cancel")}
						</Button>
						<Button variant="destructive" data-mix-delete-confirm onClick={() => confirmDelete && void remove(confirmDelete.id)}>
							{t("common.delete")}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
}
