"use client";

import { localizeErrorDetail } from "@/i18n/error-details";

import { useI18n } from "@/i18n/provider";
import { AppMenu } from "./app-menu";
import { Button } from "../ui/button";
import { useEffect, useRef, useState } from "react";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { RenameProjectDialog } from "@/project/components/rename-project-dialog";
import { DeleteProjectDialog } from "@/project/components/delete-project-dialog";
import { VersionsDialog } from "@/project/components/versions-dialog";
import { openVersions } from "@/project/versions-dialog-state";
import { useRouter } from "next/navigation";
import { ExportButton } from "./export-button";
import { MixSwitcher } from "./mix-switcher";
import { SaveStatus } from "./save-status";
import { AiIndicator } from "@/agent/components/ai-indicator";
import { SMALL_LOGO_URL } from "@/site/brand";
import { toast } from "sonner";
import { useEditor } from "@/editor/use-editor";
import { CommandIcon, FileExportIcon, Logout05Icon, WorkHistoryIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { ShortcutsDialog } from "@/actions/components/shortcuts-dialog";
import Image from "next/image";
import { ArrowLeft, Copy } from "lucide-react";
import { useOpenTabs } from "@/agent/open-tabs";
import { cn } from "@/utils/ui";
import { FeedbackButton } from "@/components/feedback-button";
import { IconTooltip } from "@/components/ui/icon-tooltip";
import { leaveSheetEntry } from "@/components/editor/phone-sheet";
import { saveProjectFile } from "@/project/project-file";
import { mediaIdsInScenes } from "@/core/managers/media-manager";
import { HandoffDialog } from "./handoff-dialog";

export function EditorHeader() {
	return (
		<header data-editor-header="" className="bg-background relative flex h-[3.4rem] items-center justify-between px-3 pt-0.5">
			<div className="flex min-w-0 items-center sm:gap-1">
				<ProjectDropdown />
				<EditableProjectName />
				<SaveStatus />
				<MixSwitcher />
			</div>
			<nav className="flex shrink-0 items-center sm:gap-2">
				<OpenTabsNote />
				<AiIndicator />
				<ExportButton />
				<FeedbackButton />
				<AppMenu />
			</nav>
		</header>
	);
}

/** Shown while the project is open somewhere else too (another tab, window or device). */
function OpenTabsNote() {
	const { t } = useI18n();
	const count = useOpenTabs((state) => state.count);
	if (count <= 1) return null;
	return (
		<span
			data-open-tabs={count}
			title={t("openTabs.detail")}
			className="text-muted-foreground hidden items-center gap-1 rounded-full border px-2 py-0.5 text-xs sm:inline-flex"
		>
			<Copy className="size-3" aria-hidden="true" />
			{t("openTabs.label", { count })}
		</span>
	);
}

/** Whether leaving the project now stops its export: a project change cancels it (see ProjectManager.advanceSession). */
export function exitStopsExport(state: { isExporting: boolean }): boolean {
	return state.isExporting;
}

/**
 * Asked before Exit while the project's export runs, since leaving stops it: stay (the default), or stop it
 * and leave. An export that ends meanwhile leaves nothing to stop, and the choice says so. Once leaving, the
 * words stay as they were while the dialog fades: the project closing ends the export under them.
 */
export function LeaveWhileExporting({ onStay, onLeave }: { onStay: () => void; onLeave: () => void }) {
	const { t } = useI18n();
	const live = useEditor((e) => e.project.getExportState());
	const [leaving, setLeaving] = useState<{ isExporting: boolean; progress: number } | null>(null);
	const { isExporting, progress } = leaving ?? live;
	return (
		<>
			<DialogHeader>
				<DialogTitle>{t(isExporting ? "editor.leaveExportTitle" : "editor.leaveExportDoneTitle")}</DialogTitle>
			</DialogHeader>
			<DialogBody>
				<p className="text-muted-foreground text-sm">
					{/* Rounded as the export's own progress is, so both say the same number. */}
					{isExporting ? t("editor.leaveExportBody", { percent: Math.round(progress * 100) }) : t("editor.leaveExportDone")}
				</p>
			</DialogBody>
			<DialogFooter>
				<Button variant="outline" onClick={onStay} autoFocus data-leave-export="stay">
					{t(isExporting ? "editor.keepExporting" : "editor.stayInProject")}
				</Button>
				<Button
					variant={isExporting ? "destructive" : "default"} data-leave-export="leave"
					onClick={() => {
						setLeaving({ isExporting, progress });
						onLeave();
					}}
				>
					{t(isExporting ? "editor.stopExportAndLeave" : "editor.exitProject")}
				</Button>
			</DialogFooter>
		</>
	);
}

export function ProjectDropdown() {
	const { t } = useI18n();
	const [openDialog, setOpenDialog] = useState<
		"delete" | "rename" | "shortcuts" | "leave-export" | "handoff" | null
	>(null);
	const [isExiting, setIsExiting] = useState(false);
	const router = useRouter();
	const editor = useEditor();
	const activeProject = useEditor((e) => e.project.getActive());

	// A big project takes a while before the browser shows its download: a toast says it is coming.
	const saveAsFile = async ({ media }: { media: boolean }) => {
		const id = activeProject?.metadata.id;
		if (!id) return;
		if (await saveProjectFile({ id, media, save: () => editor.project.saveCurrentProject() })) {
			const used = mediaIdsInScenes(editor.scenes.getScenes());
			const missing = media ? editor.media.getMissingMedia().filter(({ id }) => used.has(id)).map(({ name }) => name) : [];
			if (missing.length) toast.warning(t("projectFile.started"), { description: t("projectFile.startedMissing", { files: missing.join(", ") }) });
			else toast(t("projectFile.started"), { description: t(media ? "projectFile.startedHint" : "projectFile.startedHintWithoutMedia") });
		} else {
			toast.error(t("projectFile.unsaved"), { description: localizeErrorDetail(editor.save.getLastError(id) ?? "", t) || t("projects.retrySave") });
		}
	};

	// The project list is fetched while the menu is open and the exit saves, not after the project
	// closes: "Exiting project..." then lasts only as long as showing the list.
	const prefetchHome = () => router.prefetch("/");
	// The menu item that opened a dialog is gone when it closes: focus goes back to the menu button.
	const menuTriggerRef = useRef<HTMLButtonElement>(null);

	const handleExit = async () => {
		if (isExiting) return;
		setIsExiting(true);
		prefetchHome();

		try {
			await editor.project.prepareExit();
			editor.project.closeProject();
		} catch (error) {
			console.error("Failed to prepare project exit:", error);
		} finally {
			// The phone's open sheet takes its history entry off before leaving, so Back from the list lands
			// on this editor once, not twice.
			await leaveSheetEntry();
			editor.project.closeProject();
			router.push("/");
		}
	};

	// Exit while the export runs asks first: leaving would stop it with no notice.
	const askExit = () => {
		if (exitStopsExport(editor.project.getExportState())) setOpenDialog("leave-export");
		else void handleExit();
	};

	const handleSaveProjectName = async (newName: string) => {
		if (
			activeProject &&
			newName.trim() &&
			newName !== activeProject.metadata.name
		) {
			try {
				await editor.project.renameProject({
					id: activeProject.metadata.id,
					name: newName.trim(),
				});
			} catch (error) {
				toast.error(t("projects.renameFailed"), {
					description:
						error instanceof Error ? localizeErrorDetail(error.message, t) : t("common.tryAgain"),
				});
			} finally {
				setOpenDialog(null);
			}
		}
	};

	const handleDeleteProject = async () => {
		if (activeProject) {
			try {
				await editor.project.deleteProjects({
					ids: [activeProject.metadata.id],
				});
				await leaveSheetEntry();
				router.push("/");
			} catch (error) {
				toast.error(t("projects.deleteFailed"), {
					description:
						error instanceof Error ? localizeErrorDetail(error.message, t) : t("common.tryAgain"),
				});
			} finally {
				setOpenDialog(null);
			}
		}
	};

	return (
		<>
			<IconTooltip label={t("editor.allProjects")}>
				<Button variant="ghost" size="icon" className="hidden size-8 shrink-0 rounded-sm sm:inline-flex" aria-label={t("editor.allProjects")} disabled={isExiting} onPointerEnter={prefetchHome} onClick={askExit} data-all-projects>
					<ArrowLeft className="size-4" />
				</Button>
			</IconTooltip>
			<DropdownMenu onOpenChange={(open) => { if (open) prefetchHome(); }}>
				<IconTooltip label={t("projects.menu")}>
					<DropdownMenuTrigger asChild>
						<Button ref={menuTriggerRef} variant="ghost" size="icon" className="p-1 rounded-sm size-8 shrink-0" aria-label={t("projects.menu")}>
							<Image
								src={SMALL_LOGO_URL}
								alt=""
								width={32}
								height={32}
								className="size-5"
							/>
						</Button>
					</DropdownMenuTrigger>
				</IconTooltip>
				<DropdownMenuContent align="start" className="min-w-44">
					<DropdownMenuItem
						onClick={askExit}
						disabled={isExiting}
						icon={<HugeiconsIcon icon={Logout05Icon} />}
					>
						{t("editor.exitProject")}
					</DropdownMenuItem>

					<DropdownMenuItem
						onClick={() => openVersions()}
						icon={<HugeiconsIcon icon={WorkHistoryIcon} />}
					>
						{t("versions.open")}
					</DropdownMenuItem>

					<DropdownMenuItem
						onClick={() => void saveAsFile({ media: true })}
						icon={<HugeiconsIcon icon={FileExportIcon} />}
						data-project-file="media"
					>
						{t("projectFile.save")}
					</DropdownMenuItem>

					<DropdownMenuItem
						onClick={() => void saveAsFile({ media: false })}
						data-project-file="no-media"
					>
						{t("projectFile.saveWithoutMedia")}
					</DropdownMenuItem>

					<DropdownMenuItem onClick={() => setOpenDialog("handoff")} data-handoff="open">
						{t("handoff.open")}
					</DropdownMenuItem>

					<DropdownMenuItem
						onClick={() => setOpenDialog("shortcuts")}
						icon={<HugeiconsIcon icon={CommandIcon} />}
					>
						{t("editor.shortcuts")}
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
			<RenameProjectDialog
				isOpen={openDialog === "rename"}
				onOpenChange={(isOpen) => setOpenDialog(isOpen ? "rename" : null)}
				onConfirm={(newName) => handleSaveProjectName(newName)}
				projectName={activeProject?.metadata.name || ""}
			/>
			<DeleteProjectDialog
				isOpen={openDialog === "delete"}
				onOpenChange={(isOpen) => setOpenDialog(isOpen ? "delete" : null)}
				onConfirm={handleDeleteProject}
				projectNames={[activeProject?.metadata.name || ""]}
			/>
			<Dialog open={openDialog === "leave-export"} onOpenChange={(isOpen) => setOpenDialog(isOpen ? "leave-export" : null)}>
				<DialogContent onCloseAutoFocus={(event) => { event.preventDefault(); menuTriggerRef.current?.focus(); }}>
					<LeaveWhileExporting
						onStay={() => setOpenDialog(null)}
						onLeave={() => {
							setOpenDialog(null);
							void handleExit();
						}}
					/>
				</DialogContent>
			</Dialog>
			{openDialog === "handoff" && <HandoffDialog returnFocusTo={menuTriggerRef} onClose={() => setOpenDialog(null)} />}
			<VersionsDialog menu={menuTriggerRef} />
			<ShortcutsDialog
				isOpen={openDialog === "shortcuts"}
				returnFocusTo={menuTriggerRef}
				onOpenChange={(isOpen) => setOpenDialog(isOpen ? "shortcuts" : null)}
			/>
		</>
	);
}

export function EditableProjectName() {
	const { t } = useI18n();
	const editor = useEditor();
	const activeProject = useEditor((e) => e.project.getActive());
	const [isEditing, setIsEditing] = useState(false);
	const inputRef = useRef<HTMLInputElement>(null);
	const originalNameRef = useRef("");

	const projectName = activeProject?.metadata.name || "";
	// A rename from elsewhere (another tab, the project list, an agent) shows here, unless it is being edited.
	useEffect(() => {
		if (!isEditing && inputRef.current) inputRef.current.value = projectName;
	}, [projectName, isEditing]);

	const startEditing = () => {
		if (isEditing) return;
		originalNameRef.current = projectName;
		setIsEditing(true);

		requestAnimationFrame(() => {
			inputRef.current?.select();
		});
	};

	const saveEdit = async () => {
		if (!inputRef.current || !activeProject || !isEditing) return;
		const value = inputRef.current.value;
		const newName = value.trim();
		setIsEditing(false);

		if (value === originalNameRef.current) return;

		if (!newName) {
			inputRef.current.value = originalNameRef.current;
			return;
		}

		if (newName !== originalNameRef.current) {
			try {
				await editor.project.renameProject({
					id: activeProject.metadata.id,
					name: newName,
				});
			} catch (error) {
				toast.error(t("projects.renameFailed"), {
					description:
						error instanceof Error ? localizeErrorDetail(error.message, t) : t("common.tryAgain"),
				});
			}
		}
	};

	const handleKeyDown = (event: React.KeyboardEvent) => {
		if (event.nativeEvent.isComposing) return;
		// From the keyboard, Enter, Space or F2 on the name starts renaming, as a click does.
		if (!isEditing && (event.key === "Enter" || event.key === " " || event.key === "F2")) {
			event.preventDefault();
			startEditing();
			return;
		}
		if (event.key === "Enter") {
			event.preventDefault();
			inputRef.current?.blur();
		} else if (event.key === "Escape") {
			event.preventDefault();
			if (isEditing && inputRef.current) {
				inputRef.current.value = originalNameRef.current;
				inputRef.current.setSelectionRange(0, 0);
			}
			setIsEditing(false);
			inputRef.current?.blur();
		}
	};

	return (
		<input
			ref={inputRef}
			type="text"
			defaultValue={projectName}
			data-project-name=""
			aria-label={t("common.name")}
			readOnly={!isEditing}
			onClick={startEditing}
			onBlur={saveEdit}
			onKeyDown={handleKeyDown}
			style={{ fieldSizing: "content" }}
			className={cn(
				// It gives up its width before the frame button beside it does, which else shrinks by a hair and cuts "9:16".
				"text-[0.9rem] h-8 min-w-0 max-w-full shrink-[99999] px-2 py-1 rounded-sm bg-transparent truncate outline-none cursor-pointer hover:bg-accent hover:text-accent-foreground",
				isEditing && "ring-1 ring-ring cursor-text hover:bg-transparent",
			)}
		/>
	);
}
