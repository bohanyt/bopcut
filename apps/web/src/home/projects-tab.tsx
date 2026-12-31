"use client";

import { localizeErrorDetail } from "@/i18n/error-details";

import { useI18n } from "@/i18n/provider";
import type { MessageKey } from "@/i18n/translate";
import { ProjectThumbnail } from "@/project/components/project-thumbnail";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { KeyboardEvent, MouseEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { projectList, useProjectList } from "@/project/project-list";
import { formatProjectDuration } from "@/project/duration-label";
import { loadEditor, preloadEditor } from "./load-editor";
import { revealNewProject, useProjectsStore } from "./projects-store";
import type {
	TProjectMetadata,
	TProjectSortKey,
	TProjectSortOption,
} from "@/project/types";
import { formatDate, formatDateTime } from "@/utils/date";
import { HugeiconsIcon } from "@hugeicons/react";
import {
	Calendar04Icon,
	GridViewIcon,
	LeftToRightListDashIcon,
	PlusSignIcon,
	Search01Icon,
	Video01Icon,
	MoreHorizontalIcon,
	Delete02Icon,
	Copy01Icon,
	Edit03Icon,
	ArrowDown02Icon,
	InformationCircleIcon,
	Target02Icon,
	Archive02Icon,
	ArchiveArrowUpIcon,
	FileImportIcon,
} from "@hugeicons/core-free-icons";
import { OcVideoIcon } from "@/components/icons";
import { Label } from "@/components/ui/label";
import {
	ContextMenu,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuSeparator,
	ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { DeleteProjectDialog } from "@/project/components/delete-project-dialog";
import { ProjectInfoDialog } from "@/project/components/project-info-dialog";
import { RenameProjectDialog } from "@/project/components/rename-project-dialog";
import { ProjectModeDialog, projectModeLabel } from "@/project/components/project-mode-dialog";
import { newFrameSize, type NewFrame } from "@/project/new-frame";
import { openProjectFile } from "@/project/project-file";
import type { ProjectMode } from "@/project/types";
import { cn } from "@/utils/ui";
import { IconTooltip } from "@/components/ui/icon-tooltip";

const VIEW_MODE_OPTIONS = [
	{ mode: "grid" as const, icon: GridViewIcon, label: "projects.gridView" as const },
	{ mode: "list" as const, icon: LeftToRightListDashIcon, label: "projects.listView" as const },
];

/** The Projects tab of the home page, below its header (see ProjectsViewModes, ProjectsSearchBar and NewProjectButton). */
export function ProjectsTab() {
	const { searchQuery, sortKey, sortOrder, viewMode, showArchived, modeFilter } = useProjectsStore();
	const sortOption: TProjectSortOption = `${sortKey}-${sortOrder}`;

	const isListed = useProjectList((list) => list.isListed());
	const listError = useProjectList((list) => list.getError());
	const projectsToDisplay = useProjectList((list) =>
		list.getFilteredAndSorted({ searchQuery, sortOption, archived: showArchived, mode: modeFilter }),
	);
	// A read can find a selected project deleted, archived or restored elsewhere (#1164): it leaves the
	// selection, so an action never reaches a project this view no longer holds (the search hides none).
	const inView = useProjectList((list) => list.isListed()
		? list.getProjects().filter((project) => list.isArchived({ id: project.id }) === showArchived && (modeFilter === "all" || project.mode === modeFilter)).map(({ id }) => id)
		: null);
	useEffect(() => {
		if (!inView) return;
		const { selectedProjectIds, lastSelectedProjectId } = useProjectsStore.getState();
		const held = new Set(inView);
		// The Shift-click range starts at the last one picked: it goes too.
		const last = lastSelectedProjectId !== null && !held.has(lastSelectedProjectId) ? null : lastSelectedProjectId;
		if (last !== lastSelectedProjectId || selectedProjectIds.some((id) => !held.has(id))) {
			useProjectsStore.setState({ selectedProjectIds: selectedProjectIds.filter((id) => held.has(id)), lastSelectedProjectId: last });
		}
	}, [inView]);

	return (
		<>
			<ProjectsToolbar projectIds={projectsToDisplay.map((p) => p.id)} />
			<main className="mx-auto px-4 pt-2 pb-6 flex flex-col gap-4">
				<DamagedProjects archived={showArchived} />
				{!isListed ? (
					<ProjectsSkeleton viewMode={viewMode} />
				) : listError && projectsToDisplay.length === 0 ? (
					<ProjectListError detail={listError} />
				) : projectsToDisplay.length === 0 ? (
					showArchived ? <NoArchivedProjects /> : <EmptyState />
				) : (
					<div
						className={
							viewMode === "grid"
								? "xs:grid-cols-2 grid grid-cols-1 gap-6 sm:grid-cols-3 lg:grid-cols-4 px-4"
								: "flex flex-col"
						}
					>
						{projectsToDisplay.map((project) => (
							<ProjectItem
								key={project.id}
								project={project}
								allProjectIds={projectsToDisplay.map((p) => p.id)}
							/>
						))}
					</div>
				)}
			</main>
		</>
	);
}

/** Grid or list, in the home page's header (wide screens; the toolbar has them on small ones). */
export function ProjectsViewModes() {
	const { t } = useI18n();
	const { viewMode, isHydrated, setViewMode } = useProjectsStore();

	return (
		<div className="hidden md:flex items-center rounded-md border p-1 px-1.5 h-10">
			{VIEW_MODE_OPTIONS.map(({ mode, icon, label }) => (
				<Button
					key={mode}
					variant="ghost"
					size="icon"
					className={cn(
						"rounded-sm hover:bg-background",
						isHydrated && viewMode === mode && "!bg-accent",
					)}
					onClick={() => setViewMode({ viewMode: mode })}
					aria-label={t(label)}
					aria-pressed={isHydrated && viewMode === mode}
				>
					<HugeiconsIcon icon={icon} className="size-4" />
				</Button>
			))}
		</div>
	);
}

const SORT_LABELS = {
	createdAt: "projects.created",
	updatedAt: "projects.modified",
	name: "common.name",
	duration: "projects.duration",
} as const satisfies Record<TProjectSortKey, MessageKey>;

export function ProjectsToolbar({ projectIds }: { projectIds: string[] }) {
	const { t } = useI18n();
	const {
		selectedProjectIds,
		sortKey,
		sortOrder,
		setSortOrder,
		setSelectedProjects,
		clearSelectedProjects,
		viewMode,
		setViewMode,
		isHydrated,
	} = useProjectsStore();

	const selectedProjectCount = selectedProjectIds.length;
	const isAllSelected =
		projectIds.length > 0 && selectedProjectCount === projectIds.length;
	const hasSomeSelected =
		selectedProjectCount > 0 && selectedProjectCount < projectIds.length;

	const handleSelectAll = ({ checked }: { checked: boolean }) => {
		if (checked) {
			setSelectedProjects({ projectIds });
			return;
		}
		clearSelectedProjects();
	};

	return (
		<div className="sticky top-16 z-10 flex items-center justify-between px-6 h-14 pt-2 bg-background">
			<div className="flex items-center gap-2">
				<Label
					className="flex items-center gap-3 cursor-pointer px-2"
					htmlFor="select-all-projects"
				>
					<Checkbox
						className="size-5"
						id="select-all-projects"
						aria-label={t("projects.selectAll")}
						checked={
							isAllSelected ? true : hasSomeSelected ? "indeterminate" : false
						}
						onCheckedChange={(checked) =>
							handleSelectAll({ checked: checked === true })
						}
					/>
					<span className="text-muted-foreground hidden md:block">
						{t("projects.selectAll")}
					</span>
				</Label>

				<div className="h-4 w-px bg-border/50" />

				<SortDropdown>
					<Button variant="text" className="text-muted-foreground pl-2">
						{t(SORT_LABELS[sortKey])}
					</Button>
				</SortDropdown>
				<Button
					variant="text"
					className="text-muted-foreground"
					onClick={() =>
						setSortOrder({
							sortOrder: sortOrder === "asc" ? "desc" : "asc",
						})
					}
					aria-label={t(sortOrder === "asc" ? "projects.sortAsc" : "projects.sortDesc")}
				>
					<HugeiconsIcon
						icon={ArrowDown02Icon}
						className={sortOrder === "asc" ? "rotate-180" : ""}
					/>
				</Button>

				<ArchivedToggle />
				<ModeFilter />

				<div className="h-4 w-px bg-border/50 block md:hidden" />

				<div className="flex md:hidden items-center gap-4">
					{VIEW_MODE_OPTIONS.map(({ mode, icon, label }) => (
						<Button
							key={mode}
							variant="text"
							onClick={() => setViewMode({ viewMode: mode })}
							aria-label={t(label)}
							aria-pressed={isHydrated && viewMode === mode}
						>
							<HugeiconsIcon
								icon={icon}
								className={cn(
									viewMode === mode ? "text-primary" : "text-muted-foreground",
								)}
							/>
						</Button>
					))}
				</div>
			</div>
			{selectedProjectCount > 0 ? <ProjectActions /> : null}
		</div>
	);
}

/** Switches the list between the projects and the archived ones; shown once something is archived. */
function ArchivedToggle() {
	const { t } = useI18n();
	const { showArchived, setShowArchived } = useProjectsStore();
	const count = useProjectList((list) => list.getArchivedCount());
	if (!showArchived && count === 0) return null;
	return (
		<>
			<div className="h-4 w-px bg-border/50" />
			<Button
				variant="text"
				className="text-muted-foreground gap-1.5"
				aria-pressed={showArchived}
				onClick={() => setShowArchived({ showArchived: !showArchived })}
			>
				<HugeiconsIcon icon={Archive02Icon} className="size-4" />
				{showArchived ? t("projects.allProjects") : t("projects.archivedCount", { count })}
			</Button>
		</>
	);
}

/** Narrows the list to one mode; shown once a project has a mode. */
function ModeFilter() {
	const { t } = useI18n();
	const { modeFilter, setModeFilter } = useProjectsStore();
	const modes = useProjectList((list) => {
		const used = new Set(list.getProjects().flatMap(({ mode }) => (mode ? [mode] : [])));
		return (["editing", "creating", "generating"] as const).filter((mode) => used.has(mode)).join(",");
	});
	if (!modes && modeFilter === "all") return null;
	const options: ("all" | ProjectMode)[] = ["all", ...(modes ? (modes.split(",") as ProjectMode[]) : [])];
	return (
		<>
			<div className="h-4 w-px bg-border/50" />
			<div role="group" aria-label={t("projectMode.filter")} className="flex items-center gap-1">
				{options.map((option) => (
					<Button
						key={option}
						variant="text"
						className={cn("px-2", modeFilter === option ? "text-foreground" : "text-muted-foreground")}
						aria-pressed={modeFilter === option}
						onClick={() => setModeFilter({ modeFilter: option })}
					>
						{t(option === "all" ? "projectMode.all" : projectModeLabel(option))}
					</Button>
				))}
			</div>
		</>
	);
}

/** Asks what a new project is for, then opens it. */
function useCreateProject() {
	const { t } = useI18n();
	const router = useRouter();
	const [isChoosing, setIsChoosing] = useState(false);
	const create = async (mode: ProjectMode | null, frame: NewFrame) => {
		setIsChoosing(false);
		try {
			const editor = await loadEditor("projects.createFailed");
			if (!editor) return;
			const name = t("projects.newProject");
			// Named after its first media until the person names it (#1736).
			const projectId = await editor.project.createNewProject({ name, mode: mode ?? undefined, autoNamed: true, canvasSize: newFrameSize(frame) ?? undefined });
			revealNewProject({ name, mode: mode ?? undefined });
			router.push(`/editor/${projectId}`);
		} catch (error) {
			toast.error(t("projects.createFailed"), {
				description: error instanceof Error ? localizeErrorDetail(error.message, t) : t("common.tryAgain"),
			});
		}
	};
	const dialog = (
		<ProjectModeDialog isOpen={isChoosing} onOpenChange={setIsChoosing} purpose="new" onChoose={(mode, frame) => void create(mode, frame)} />
	);
	const start = () => {
		preloadEditor();
		setIsChoosing(true);
	};
	return { start, dialog };
}

function NoArchivedProjects() {
	const { t } = useI18n();
	return (
		<div className="text-muted-foreground flex flex-col items-center gap-2 py-16 text-center text-sm">
			<HugeiconsIcon icon={Archive02Icon} className="size-10" />
			<p>{t("projects.noArchived")}</p>
		</div>
	);
}

export function ProjectsSearchBar({
	className,
	collapsed,
}: {
	className?: string;
	collapsed?: boolean;
}) {
	const { t } = useI18n();
	const { searchQuery, setSearchQuery } = useProjectsStore();

	return (
		<>
			{collapsed ? (
				<div className="block md:hidden">
					<Button
						size="icon"
						variant="outline"
						className="size-10.5 rounded-full"
					>
						<HugeiconsIcon icon={Search01Icon} />
					</Button>
				</div>
			) : (
				<div className={cn("relative", className)}>
					<HugeiconsIcon
						icon={Search01Icon}
						className="text-muted-foreground pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2"
						aria-hidden="true"
					/>
					<Input
						placeholder={t("projects.search")}
						aria-label={t("projects.searchLabel")}
						value={searchQuery}
						onChange={(event) => setSearchQuery({ query: event.target.value })}
						size="lg"
						className="pl-9"
					/>
				</div>
			)}
		</>
	);
}

const PROJECT_ACTIONS = [
	{
		id: "duplicate",
		label: "common.duplicate",
		icon: Copy01Icon,
		variant: "outline" as const,
	},
	{
		id: "delete",
		label: "common.delete",
		icon: Delete02Icon,
		variant: "destructive-foreground" as const,
	},
] as const;

export async function deleteProjects({ ids }: { ids: string[] }) {
	await (await loadEditor("projects.deleteFailed"))?.project.deleteProjects({ ids });
}

async function duplicateProjects({ ids }: { ids: string[] }) {
	await (await loadEditor("projects.duplicateFailed"))?.project.duplicateProjects({ ids });
}

async function renameProject({ id, name }: { id: string; name: string }) {
	await (await loadEditor("projects.renameFailed"))?.project.renameProject({ id, name });
}

async function setProjectMode({ id, mode }: { id: string; mode: ProjectMode | null }) {
	await (await loadEditor("projects.modeFailed"))?.project.setProjectMode({ id, mode });
}

function ProjectActions() {
	const { t } = useI18n();
	const {
		selectedProjectIds,
		clearSelectedProjects,
		removeProjectFromSelection,
		showArchived,
	} = useProjectsStore();
	const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
	// Projects are picked for an action: the editor that runs it starts loading.
	useEffect(preloadEditor, []);

	const savedProjects = useProjectList((list) => list.getProjects());
	const selectedProjectNames = savedProjects
		.filter((project) => selectedProjectIds.includes(project.id))
		.map((project) => project.name);

	const handleDuplicate = async () => {
		await duplicateProjects({ ids: selectedProjectIds });
		clearSelectedProjects();
	};

	const handleDeleteClick = () => {
		setIsDeleteDialogOpen(true);
	};

	const handleDeleteConfirm = async () => {
		const ids = selectedProjectIds;
		await deleteProjects({ ids });
		for (const id of ids) {
			removeProjectFromSelection({ projectId: id });
		}
		setIsDeleteDialogOpen(false);
	};

	const handleArchive = async () => {
		if (await projectList.setArchived({ ids: selectedProjectIds, archived: !showArchived })) clearSelectedProjects();
	};

	const actionHandlers: Record<string, () => void> = {
		archive: () => void handleArchive(),
		duplicate: handleDuplicate,
		delete: handleDeleteClick,
	};
	const actions = [
		showArchived
			? { id: "archive", label: "projects.restore" as const, icon: ArchiveArrowUpIcon, variant: "outline" as const }
			: { id: "archive", label: "projects.archive" as const, icon: Archive02Icon, variant: "outline" as const },
		...PROJECT_ACTIONS,
	];

	return (
		<>
			<div className="flex items-center gap-2.5 px-3">
				<div className="hidden sm:flex items-center gap-2.5">
					{actions.map((action) => (
						<Button
							key={action.id}
							size="icon"
							variant={action.variant}
							className="size-9"
							onClick={actionHandlers[action.id]}
							aria-label={t(action.label)}
						>
							<HugeiconsIcon icon={action.icon} />
						</Button>
					))}
				</div>

				<DropdownMenu>
					<DropdownMenuTrigger asChild className="sm:hidden">
						<Button size="icon" variant="outline" className="size-9" aria-label={t("projects.actions")}>
							<HugeiconsIcon icon={MoreHorizontalIcon} />
						</Button>
					</DropdownMenuTrigger>
					<DropdownMenuContent align="end">
						{actions.map((action) => (
							<DropdownMenuItem
								key={action.id}
								variant={action.id === "delete" ? "destructive" : undefined}
								onClick={actionHandlers[action.id]}
							>
								<HugeiconsIcon icon={action.icon} />
								{t(action.label)}
							</DropdownMenuItem>
						))}
					</DropdownMenuContent>
				</DropdownMenu>
			</div>

			<DeleteProjectDialog
				isOpen={isDeleteDialogOpen}
				onOpenChange={setIsDeleteDialogOpen}
				projectNames={selectedProjectNames}
				onConfirm={handleDeleteConfirm}
			/>
		</>
	);
}

function SortDropdown({ children }: { children: React.ReactNode }) {
	const { t } = useI18n();
	const { sortKey, setSortKey } = useProjectsStore();

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
			<DropdownMenuContent className="w-48" align="center">
				<DropdownMenuCheckboxItem
					checked={sortKey === "createdAt"}
					onCheckedChange={() => setSortKey({ sortKey: "createdAt" })}
				>
					{t("projects.created")}
				</DropdownMenuCheckboxItem>
				<DropdownMenuCheckboxItem
					checked={sortKey === "updatedAt"}
					onCheckedChange={() => setSortKey({ sortKey: "updatedAt" })}
				>
					{t("projects.modified")}
				</DropdownMenuCheckboxItem>
				<DropdownMenuCheckboxItem
					checked={sortKey === "name"}
					onCheckedChange={() => setSortKey({ sortKey: "name" })}
				>
					{t("common.name")}
				</DropdownMenuCheckboxItem>
				<DropdownMenuCheckboxItem
					checked={sortKey === "duration"}
					onCheckedChange={() => setSortKey({ sortKey: "duration" })}
				>
					{t("projects.duration")}
				</DropdownMenuCheckboxItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/**
 * Opens a project saved as one file (Save as one file in the editor's project menu), then the editor on
 * it. The server checks every file and never replaces a project that is here (#1990).
 */
export function OpenProjectFileButton() {
	const { t } = useI18n();
	const router = useRouter();
	const input = useRef<HTMLInputElement>(null);
	const [isOpening, setIsOpening] = useState(false);
	const open = async (file: File) => {
		setIsOpening(true);
		const toastId = toast.loading(t("projectFile.opening"));
		try {
			const opened = await openProjectFile(file);
			await projectList.refresh();
			revealNewProject({ name: opened.name });
			toast.success(t("projectFile.opened", { name: opened.name }), { id: toastId, description: !opened.media ? t("projectFile.openedWithoutMedia") : opened.missing ? t("projectFile.openedMissing", { count: opened.missing }) : undefined });
			router.push(`/editor/${opened.id}`);
		} catch (error) {
			toast.error(t("projectFile.openFailed"), { id: toastId, description: error instanceof Error ? localizeErrorDetail(error.message, t) : t("common.tryAgain") });
		} finally {
			setIsOpening(false);
		}
	};

	return (
		<>
			<IconTooltip label={t("projectFile.open")}>
				<Button variant="outline" size="icon" className="size-10 shrink-0" aria-label={t("projectFile.open")} disabled={isOpening} onClick={() => input.current?.click()} data-open-project-file>
					<HugeiconsIcon icon={FileImportIcon} />
				</Button>
			</IconTooltip>
			<input
				ref={input}
				type="file"
				accept=".bopcut"
				hidden
				data-project-file-input
				onChange={(event) => {
					const file = event.target.files?.[0];
					event.target.value = "";
					if (file) void open(file);
				}}
			/>
		</>
	);
}

export function NewProjectButton() {
	const { t } = useI18n();
	const { start, dialog } = useCreateProject();

	return (
		<>
			<Button
				size="lg"
				className="flex px-5 md:px-6"
				onClick={start}
			>
				<span className="text-sm font-medium hidden md:block">{t("projects.newProject")}</span>
				<span className="text-sm font-medium block md:hidden">{t("projects.new")}</span>
			</Button>
			{dialog}
		</>
	);
}

function ProjectItem({
	project,
	allProjectIds,
}: {
	project: TProjectMetadata;
	allProjectIds: string[];
}) {
	const { locale, t } = useI18n();
	const {
		selectedProjectIds,
		viewMode,
		sortKey,
		setProjectSelected,
		selectProjectRange,
		removeProjectFromSelection,
	} = useProjectsStore();
	// The date follows the sort: when sorted by creation, the creation date; otherwise the last change.
	const showsCreated = sortKey === "createdAt";
	const shownDate = formatDate({ date: showsCreated ? project.createdAt : project.updatedAt, locale });
	const dateLabel = t(showsCreated ? "projects.createdOn" : "projects.modifiedOn", { date: shownDate });
	const selectedProjectIdSet = new Set(selectedProjectIds);
	const isSelected = selectedProjectIdSet.has(project.id);
	const selectedProjectCount = selectedProjectIds.length;
	const [isDropdownOpen, setIsDropdownOpen] = useState(false);
	const [isRenameDialogOpen, setIsRenameDialogOpen] = useState(false);
	const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
	const [isInfoDialogOpen, setIsInfoDialogOpen] = useState(false);
	const [isModeDialogOpen, setIsModeDialogOpen] = useState(false);
	const durationLabel = formatProjectDuration(project.duration);
	// A menu of the project is open: the editor that runs its actions starts loading.
	const openMenu = (open: boolean) => {
		if (open) preloadEditor();
		setIsDropdownOpen(open);
	};
	const isMultiSelect = selectedProjectCount > 1;
	const isGridView = viewMode === "grid";

	const handleRename = () => setIsRenameDialogOpen(true);
	const handleDuplicate = async () => {
		await duplicateProjects({ ids: [project.id] });
	};
	const handleDeleteClick = () => setIsDeleteDialogOpen(true);
	const handleInfoClick = () => setIsInfoDialogOpen(true);
	const archived = useProjectList((list) => list.isArchived({ id: project.id }));
	const handleArchive = async () => {
		if (await projectList.setArchived({ ids: [project.id], archived: !archived })) {
			removeProjectFromSelection({ projectId: project.id });
		}
	};
	const handleDeleteConfirm = async () => {
		await deleteProjects({ ids: [project.id] });
		removeProjectFromSelection({ projectId: project.id });
		setIsDeleteDialogOpen(false);
	};

	const handleCheckboxChange = ({
		checked,
		shiftKey,
	}: {
		checked: boolean;
		shiftKey: boolean;
	}) => {
		if (shiftKey && checked) {
			selectProjectRange({ projectId: project.id, allProjectIds });
			return;
		}
		setProjectSelected({ projectId: project.id, isSelected: checked });
	};

	const gridContent = (
		<Card className="bg-background overflow-hidden border-none p-0">
			<div className="bg-muted relative aspect-video">
				<div className="absolute inset-0">
					{project.thumbnail ? (
						<ProjectThumbnail src={project.thumbnail} />
					) : (
						<div className="flex size-full items-center justify-center">
							<OcVideoIcon className="text-muted-foreground size-12 shrink-0" />
						</div>
					)}
				</div>

				{durationLabel && (
					<div className="absolute bottom-2 right-2 bg-black/60 text-white text-xs font-semibold px-2 py-1 rounded-sm">
						{durationLabel}
					</div>
				)}
			</div>

			<CardContent className="flex flex-col gap-2 px-0 pt-4">
				<h3 className="group-hover:text-foreground/90 line-clamp-2 text-sm leading-snug font-medium">
					{project.name}
				</h3>
				{(project.mode || project.has3dScene) && (
					<div className="flex flex-wrap gap-1.5">
						{project.mode && <ModeBadge mode={project.mode} />}
						{project.has3dScene && <Badge3d />}
					</div>
				)}
				<div className="text-muted-foreground flex items-center gap-1.5 text-sm">
					<HugeiconsIcon icon={Calendar04Icon} className="size-4" />
					<span>{dateLabel}</span>
				</div>
			</CardContent>
		</Card>
	);

	const listRowContent = (
		<div className="flex items-center gap-3 flex-1 min-w-0">
			<div className="bg-muted relative size-10 rounded overflow-hidden shrink-0">
				{project.thumbnail ? (
					<ProjectThumbnail src={project.thumbnail} fit="cover" />
				) : (
					<div className="flex size-full items-center justify-center">
						<OcVideoIcon className="text-muted-foreground size-5 shrink-0" />
					</div>
				)}
			</div>

			<h3 className="group-hover:text-foreground/90 text-sm font-medium truncate flex-1 min-w-0">
				{project.name}
			</h3>

			{project.has3dScene && <Badge3d />}
			{project.mode && <ModeBadge mode={project.mode} />}

			<span className="text-muted-foreground text-sm shrink-0 hidden sm:block">
				{durationLabel || "—"}
			</span>

			<span className="text-muted-foreground text-sm shrink-0 w-auto pl-8 text-right hidden xs:block" title={dateLabel}>
				{shownDate}
			</span>
		</div>
	);

	const listContent = (
		<div
			className={`flex items-center gap-4 py-2 px-4 border-b border-border/50 ${
				isSelected ? "bg-primary/5" : ""
			}`}
		>
			<Checkbox
				checked={isSelected}
				aria-label={t("projects.selectProject", { name: project.name })}
				onMouseDown={(event) => event.preventDefault()}
				onClick={(event) => {
					handleCheckboxChange({
						checked: !isSelected,
						shiftKey: event.shiftKey,
					});
				}}
				onCheckedChange={() => {}}
				className="size-5 shrink-0"
			/>

			<Link href={`/editor/${project.id}`} className="flex-1 min-w-0">
				{listRowContent}
			</Link>

			{!isMultiSelect && (
				<ProjectMenu
					isOpen={isDropdownOpen}
					onOpenChange={openMenu}
					variant="list"
					onRenameClick={handleRename}
					onDuplicateClick={handleDuplicate}
					onDeleteClick={handleDeleteClick}
					onInfoClick={handleInfoClick}
					onArchiveClick={handleArchive}
					onModeClick={() => setIsModeDialogOpen(true)}
					isArchived={archived}
				/>
			)}
		</div>
	);

	return (
		<>
			<ContextMenu onOpenChange={(open) => open && preloadEditor()}>
				<ContextMenuTrigger asChild>
					<div className="group relative">
						{isGridView ? (
							<>
								<Link href={`/editor/${project.id}`} className="block">
									{gridContent}
								</Link>

								<Checkbox
									checked={isSelected}
									aria-label={t("projects.selectProject", { name: project.name })}
									onMouseDown={(event) => event.preventDefault()}
									onClick={(event) => {
										handleCheckboxChange({
											checked: !isSelected,
											shiftKey: event.shiftKey,
										});
									}}
									onCheckedChange={() => {}}
									className={`absolute z-10 size-5 top-3 left-3 ${
										isSelected || isDropdownOpen
											? "opacity-100"
											: "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
									}`}
								/>

								{!isMultiSelect && (
									<ProjectMenu
										isOpen={isDropdownOpen}
										onOpenChange={openMenu}
										onRenameClick={handleRename}
										onDuplicateClick={handleDuplicate}
										onDeleteClick={handleDeleteClick}
										onInfoClick={handleInfoClick}
										onArchiveClick={handleArchive}
										onModeClick={() => setIsModeDialogOpen(true)}
										isArchived={archived}
									/>
								)}
							</>
						) : (
							listContent
						)}
					</div>
				</ContextMenuTrigger>
				<ProjectContextMenuContent
					onRenameClick={handleRename}
					onDuplicateClick={handleDuplicate}
					onDeleteClick={handleDeleteClick}
					onInfoClick={handleInfoClick}
					onArchiveClick={handleArchive}
					onModeClick={() => setIsModeDialogOpen(true)}
					isArchived={archived}
				/>
			</ContextMenu>

			<RenameProjectDialog
				isOpen={isRenameDialogOpen}
				onOpenChange={setIsRenameDialogOpen}
				projectName={project.name}
				onConfirm={async (newName) => {
					await renameProject({ id: project.id, name: newName });
					setIsRenameDialogOpen(false);
				}}
			/>

			<DeleteProjectDialog
				isOpen={isDeleteDialogOpen}
				onOpenChange={setIsDeleteDialogOpen}
				projectNames={[project.name]}
				onConfirm={handleDeleteConfirm}
			/>

			<ProjectInfoDialog
				isOpen={isInfoDialogOpen}
				onOpenChange={setIsInfoDialogOpen}
				project={project}
			/>

			<ProjectModeDialog
				isOpen={isModeDialogOpen}
				onOpenChange={setIsModeDialogOpen}
				purpose="change"
				current={project.mode ?? null}
				onChoose={(mode) => {
					setIsModeDialogOpen(false);
					void setProjectMode({ id: project.id, mode });
				}}
			/>
		</>
	);
}

function Badge3d() {
	const { t } = useI18n();
	return <span className="bg-muted text-muted-foreground w-fit shrink-0 rounded px-1.5 py-0.5 text-xs" title={t("projects.has3dScene")} data-3d-badge>3D</span>;
}

function ModeBadge({ mode }: { mode: ProjectMode }) {
	const { t } = useI18n();
	return (
		<span className="bg-muted text-muted-foreground w-fit shrink-0 rounded px-1.5 py-0.5 text-xs">
			{t(projectModeLabel(mode))}
		</span>
	);
}

function ProjectContextMenuContent({
	onRenameClick,
	onDuplicateClick,
	onDeleteClick,
	onInfoClick,
	onArchiveClick,
	onModeClick,
	isArchived,
}: {
	onRenameClick: () => void;
	onDuplicateClick: () => void;
	onDeleteClick: () => void;
	onInfoClick: () => void;
	onArchiveClick: () => void;
	onModeClick: () => void;
	isArchived: boolean;
}) {
	const { t } = useI18n();
	return (
		<ContextMenuContent>
			<ContextMenuItem
				icon={<HugeiconsIcon icon={Edit03Icon} />}
				onClick={onRenameClick}
			>
				{t("common.rename")}
			</ContextMenuItem>
			<ContextMenuItem
				icon={<HugeiconsIcon icon={Copy01Icon} />}
				onClick={onDuplicateClick}
			>
				{t("common.duplicate")}
			</ContextMenuItem>
			<ContextMenuItem
				icon={<HugeiconsIcon icon={InformationCircleIcon} />}
				onClick={onInfoClick}
			>
				{t("common.info")}
			</ContextMenuItem>
			<ContextMenuItem
				icon={<HugeiconsIcon icon={Target02Icon} />}
				onClick={onModeClick}
			>
				{t("projectMode.menu")}
			</ContextMenuItem>
			<ContextMenuItem
				icon={<HugeiconsIcon icon={isArchived ? ArchiveArrowUpIcon : Archive02Icon} />}
				onClick={onArchiveClick}
			>
				{t(isArchived ? "projects.restore" : "projects.archive")}
			</ContextMenuItem>
			<ContextMenuSeparator />
			<ContextMenuItem
				variant="destructive"
				icon={<HugeiconsIcon icon={Delete02Icon} />}
				onClick={onDeleteClick}
			>
				{t("common.delete")}
			</ContextMenuItem>
		</ContextMenuContent>
	);
}

function ProjectMenu({
	isOpen,
	onOpenChange,
	variant = "grid",
	onRenameClick,
	onDuplicateClick,
	onDeleteClick,
	onInfoClick,
	onArchiveClick,
	onModeClick,
	isArchived,
}: {
	isOpen: boolean;
	onOpenChange: (open: boolean) => void;
	variant?: "grid" | "list";
	onRenameClick: () => void;
	onDuplicateClick: () => void;
	onDeleteClick: () => void;
	onInfoClick: () => void;
	onArchiveClick: () => void;
	onModeClick: () => void;
	isArchived: boolean;
}) {
	const { t } = useI18n();
	const handleMenuClick = ({
		event,
	}: {
		event: MouseEvent<HTMLButtonElement>;
	}) => {
		event.preventDefault();
		event.stopPropagation();
	};

	const handleMenuKeyDown = ({
		event,
	}: {
		event: KeyboardEvent<HTMLButtonElement>;
	}) => {
		if (event.key !== "Enter" && event.key !== " ") {
			return;
		}
		// Not to the card, which would open the project; the menu still opens.
		event.stopPropagation();
	};

	const handleRename = () => {
		onRenameClick();
		onOpenChange(false);
	};

	const handleDuplicate = () => {
		onDuplicateClick();
		onOpenChange(false);
	};

	const handleDeleteClick = () => {
		onDeleteClick();
		onOpenChange(false);
	};

	const handleInfoClick = () => {
		onInfoClick();
		onOpenChange(false);
	};

	const handleArchiveClick = () => {
		onArchiveClick();
		onOpenChange(false);
	};

	const handleModeClick = () => {
		onModeClick();
		onOpenChange(false);
	};

	const isGrid = variant === "grid";

	return (
		<DropdownMenu open={isOpen} onOpenChange={onOpenChange}>
			<DropdownMenuTrigger asChild>
				<Button
					variant="background"
					className={
						isGrid
							? `absolute z-10 top-3 right-3 ${isOpen ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"}`
							: "!bg-transparent !shadow-none"
					}
					size="icon"
					aria-label={t("projects.menu")}
					onClick={(event) =>
						handleMenuClick({
							event: event as unknown as MouseEvent<HTMLButtonElement>,
						})
					}
					onMouseDown={(event) => event.stopPropagation()}
					onKeyDown={(event) =>
						handleMenuKeyDown({
							event: event as unknown as KeyboardEvent<HTMLButtonElement>,
						})
					}
				>
					<HugeiconsIcon
						icon={MoreHorizontalIcon}
						className="text-foreground"
						aria-hidden="true"
					/>
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent className="w-48" align="end">
				<DropdownMenuItem onClick={handleRename}>
					<HugeiconsIcon icon={Edit03Icon} />
					{t("common.rename")}
				</DropdownMenuItem>
				<DropdownMenuItem onClick={handleDuplicate}>
					<HugeiconsIcon icon={Copy01Icon} />
					{t("common.duplicate")}
				</DropdownMenuItem>
				<DropdownMenuItem onClick={handleInfoClick}>
					<HugeiconsIcon icon={InformationCircleIcon} />
					{t("common.info")}
				</DropdownMenuItem>
				<DropdownMenuItem onClick={handleModeClick}>
					<HugeiconsIcon icon={Target02Icon} />
					{t("projectMode.menu")}
				</DropdownMenuItem>
				<DropdownMenuItem onClick={handleArchiveClick}>
					<HugeiconsIcon icon={isArchived ? ArchiveArrowUpIcon : Archive02Icon} />
					{t(isArchived ? "projects.restore" : "projects.archive")}
				</DropdownMenuItem>
				<DropdownMenuItem variant="destructive" onClick={handleDeleteClick}>
					<HugeiconsIcon icon={Delete02Icon} />
					{t("common.delete")}
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

function ProjectsSkeleton({ viewMode }: { viewMode: "grid" | "list" }) {
	const skeletonIds = Array.from(
		{ length: 24 },
		(_, index) => `skeleton-${index}`,
	);

	// Rows like the list it stands in for, so nothing jumps when the projects come.
	if (viewMode === "list") {
		return (
			<div className="flex flex-col gap-1" data-skeleton="list">
				{skeletonIds.slice(0, 12).map((skeletonId) => (
					<div key={skeletonId} className="flex items-center gap-4 px-2 py-2">
						<Skeleton className="bg-muted/50 aspect-video h-10 shrink-0 rounded-sm" />
						<Skeleton className="bg-muted/50 h-4 w-1/3" />
						<Skeleton className="bg-muted/50 ml-auto h-4 w-24" />
					</div>
				))}
			</div>
		);
	}

	return (
		<div className="px-4 xs:grid-cols-2 grid grid-cols-1 gap-6 sm:grid-cols-3 lg:grid-cols-4" data-skeleton="grid">
			{skeletonIds.map((skeletonId) => (
				<Card
					key={skeletonId}
					className="bg-background overflow-hidden border-none p-0"
				>
					<div className="bg-muted relative aspect-video">
						<div className="absolute inset-0">
							<Skeleton className="bg-muted/50 size-full" />
						</div>
					</div>
					<CardContent className="flex flex-col gap-2 px-0 pt-4">
						<Skeleton className="bg-muted/50 h-4 w-3/4" />
						<div className="text-muted-foreground flex items-center gap-1.5">
							<Skeleton className="bg-muted/50 size-4" />
							<Skeleton className="bg-muted/50 h-4 w-24" />
						</div>
					</CardContent>
				</Card>
			))}
		</div>
	);
}

/** Projects whose file cannot be read, as after a power cut: each says so, and goes on from its latest earlier version. */
export function DamagedProjects({ archived }: { archived: boolean }) {
	const { t, locale } = useI18n();
	const damaged = useProjectList((list) => list.getDamaged().filter(({ id }) => list.isArchived({ id }) === archived));
	const [repairing, setRepairing] = useState<string | null>(null);
	return damaged.map(({ id, name, versionAt }) => (
		<div key={id} role="alert" className="mx-4 flex flex-wrap items-center gap-3 rounded-md border p-3 text-sm">
			<div className="min-w-0 flex-1 basis-64">
				<p className="truncate font-medium">{t("projects.damaged", { name })}</p>
				<p className="text-muted-foreground">
					{versionAt
						? t("projects.damagedVersion", { date: formatDateTime({ date: new Date(versionAt), locale }) })
						: t("projects.damagedNoVersion", { folder: `projects/${id}` })}
				</p>
			</div>
			<Button variant="outline" onClick={() => void projectList.setArchived({ ids: [id], archived: !archived })}>
				{t(archived ? "projects.restore" : "projects.archive")}
			</Button>
			{versionAt && (
				<Button disabled={repairing !== null} onClick={() => { setRepairing(id); void projectList.repair({ id }).finally(() => setRepairing(null)); }}>
					{t("projects.repair")}
				</Button>
			)}
		</div>
	));
}

function ProjectListError({ detail }: { detail: string }) {
	const { t } = useI18n();
	return (
		<div role="alert" className="flex flex-col items-center justify-center gap-4 py-16 text-center">
			<h3 className="text-lg font-medium">{t("projects.listFailed")}</h3>
			<p className="text-muted-foreground max-w-md text-sm">{t("projects.listFailedDescription")}</p>
			<details className="text-muted-foreground max-w-md break-words text-xs">
				<summary className="cursor-pointer">{t("common.errorDetails")}</summary>
				<p>{localizeErrorDetail(detail, t)}</p>
			</details>
			<Button onClick={() => void projectList.load()}>{t("common.retry")}</Button>
		</div>
	);
}

function EmptyState() {
	const { t } = useI18n();
	const { searchQuery, setSearchQuery, modeFilter, setModeFilter, setShowArchived } = useProjectsStore();
	const router = useRouter();
	const savedCount = useProjectList((list) => list.getProjects().length);

	const { start: handleCreateProject, dialog: createDialog } = useCreateProject();

	// Projects exist but none shows: say why, with the button that brings them back.
	if (savedCount > 0 && !searchQuery.trim()) {
		const byMode = modeFilter !== "all";
		return (
			<div className="flex flex-col items-center justify-center gap-5 py-16 text-center">
				<h3 className="text-lg font-medium">{t(byMode ? "projects.noModeResults" : "projects.allArchived")}</h3>
				<Button
					onClick={() => (byMode ? setModeFilter({ modeFilter: "all" }) : setShowArchived({ showArchived: true }))}
					variant="outline"
					size="lg"
				>
					{t(byMode ? "projects.showAllModes" : "projects.showArchivedProjects")}
				</Button>
			</div>
		);
	}

	if (savedCount > 0) {
		return (
			<div className="flex flex-col items-center justify-center gap-5 py-16 text-center">
				<div className="flex flex-col items-center gap-8">
					<HugeiconsIcon
						icon={Search01Icon}
						className="text-muted-foreground size-16 bg-accent/35 border rounded-md p-4"
					/>
					<div className="flex flex-col items-center gap-3">
						<h3 className="text-lg font-medium">{t("projects.noResults")}</h3>
						<p className="text-muted-foreground max-w-md">
							{t("projects.noSearchResults", { query: searchQuery })}
						</p>
					</div>
				</div>
				<Button
					onClick={() => setSearchQuery({ query: "" })}
					variant="outline"
					size="lg"
				>
					{t("projects.clearSearch")}
				</Button>
			</div>
		);
	}

	return (
		<div className="flex flex-col items-center justify-center gap-6 py-16 text-center">
			<div className="flex flex-col items-center gap-2">
				<div className="bg-muted/30 flex size-16 items-center justify-center rounded-full">
					<HugeiconsIcon
						icon={Video01Icon}
						className="text-muted-foreground size-8"
					/>
				</div>
				<h3 className="text-lg font-medium">{t("projects.empty")}</h3>
				<p className="text-muted-foreground max-w-md">
					{t("projects.emptyDescription")}
				</p>
			</div>
			<Button size="lg" className="gap-2" onClick={handleCreateProject}>
				<HugeiconsIcon icon={PlusSignIcon} />
				{t("projects.createFirst")}
			</Button>
			{createDialog}
		</div>
	);
}
