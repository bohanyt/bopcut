"use client";

import { localizeErrorDetail } from "@/i18n/error-details";

import { useI18n } from "@/i18n/provider";
import { LanguageSwitch } from "@/i18n/language-switch";
import { Button } from "../ui/button";
import { useRef, useState } from "react";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import Link from "next/link";
import { RenameProjectDialog } from "@/project/components/rename-project-dialog";
import { DeleteProjectDialog } from "@/project/components/delete-project-dialog";
import { useRouter } from "next/navigation";
import { FaGithub } from "react-icons/fa6";
import { ExportButton } from "./export-button";
import { AiIndicator } from "@/agent/components/ai-indicator";
import { ThemeToggle } from "../theme-toggle";
import { DEFAULT_LOGO_URL } from "@/site/brand";
import { SOCIAL_LINKS } from "@/site/social";
import { toast } from "sonner";
import { useEditor } from "@/editor/use-editor";
import { usePanelStore } from "@/editor/panel-store";
import { CommandIcon, Logout05Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { ShortcutsDialog } from "@/actions/components/shortcuts-dialog";
import Image from "next/image";
import { Copy, PanelRight } from "lucide-react";
import { useOpenTabs } from "@/agent/open-tabs";
import { cn } from "@/utils/ui";

export function EditorHeader() {
	return (
		<header className="bg-background flex h-[3.4rem] items-center justify-between px-3 pt-0.5">
			<div className="flex min-w-0 items-center gap-1">
				<ProjectDropdown />
				<EditableProjectName />
			</div>
			<nav className="flex shrink-0 items-center gap-1 sm:gap-2">
				<OpenTabsNote />
				<AiIndicator />
				<PreviewLayoutToggle />
				<ExportButton />
				<LanguageSwitch />
				<ThemeToggle />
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

function PreviewLayoutToggle() {
	const { t } = useI18n();
	const layout = usePanelStore((state) => state.layout);
	const setLayout = usePanelStore((state) => state.setLayout);
	const isExportRunning = useEditor((editor) => editor.renderer.isExportRunning());
	const isPreviewRight = layout === "preview-right";

	// A layout changed now and then: an icon button with its name as a tooltip, not a wide text button.
	return (
		<Button
			variant={isPreviewRight ? "secondary" : "ghost"}
			size="icon"
			// The phone layout has one place for the preview: no layout to switch there.
			className="size-8 max-md:hidden"
			aria-pressed={isPreviewRight}
			aria-label={t("editor.previewRight")}
			disabled={isExportRunning}
			title={isExportRunning ? t("editor.changeLayoutAfterExport") : t("editor.previewRight")}
			onClick={() => setLayout(isPreviewRight ? "classic" : "preview-right")}
		>
			<PanelRight />
		</Button>
	);
}

export function ProjectDropdown() {
	const { t } = useI18n();
	const [openDialog, setOpenDialog] = useState<
		"delete" | "rename" | "shortcuts" | null
	>(null);
	const [isExiting, setIsExiting] = useState(false);
	const router = useRouter();
	const editor = useEditor();
	const activeProject = useEditor((e) => e.project.getActive());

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
			editor.project.closeProject();
			router.push("/");
		}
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
			<DropdownMenu onOpenChange={(open) => { if (open) prefetchHome(); }}>
				<DropdownMenuTrigger asChild>
					<Button ref={menuTriggerRef} variant="ghost" size="icon" className="p-1 rounded-sm size-8 shrink-0" aria-label={t("projects.menu")}>
						<Image
							src={DEFAULT_LOGO_URL}
							alt=""
							width={32}
							height={32}
							className="size-5 rounded-[3px]"
						/>
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="start" className="z-100 min-w-44">
					<DropdownMenuItem
						onClick={handleExit}
						disabled={isExiting}
						icon={<HugeiconsIcon icon={Logout05Icon} />}
					>
						{t("editor.exitProject")}
					</DropdownMenuItem>

					<DropdownMenuItem
						onClick={() => setOpenDialog("shortcuts")}
						icon={<HugeiconsIcon icon={CommandIcon} />}
					>
						{t("editor.shortcuts")}
					</DropdownMenuItem>

					<DropdownMenuSeparator />

					<DropdownMenuItem asChild icon={<FaGithub className="size-4!" />}>
						<Link
							href={`${SOCIAL_LINKS.github}/issues`}
							target="_blank"
							rel="noopener noreferrer"
						>
							{t("editor.reportProblem")}
						</Link>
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
			aria-label={t("common.name")}
			readOnly={!isEditing}
			onClick={startEditing}
			onBlur={saveEdit}
			onKeyDown={handleKeyDown}
			style={{ fieldSizing: "content" }}
			className={cn(
				"text-[0.9rem] h-8 min-w-0 max-w-full px-2 py-1 rounded-sm bg-transparent truncate outline-none cursor-pointer hover:bg-accent hover:text-accent-foreground",
				isEditing && "ring-1 ring-ring cursor-text hover:bg-transparent",
			)}
		/>
	);
}
