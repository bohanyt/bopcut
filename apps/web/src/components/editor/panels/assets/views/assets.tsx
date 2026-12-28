"use client";

import { getBrowserTranslator } from "@/i18n/browser";

import { useI18n } from "@/i18n/provider";
import { addedVideoOnMain } from "@/timeline/placement/main-track";
import type { StaticMessageKey } from "@/i18n/translate";
import Image from "next/image";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { type ImportActivity, ImportProgress, MediaDragOverlay } from "@/components/editor/panels/assets/drag-overlay";
import { ImportRuns, leftFilesOut, uploadPercent } from "@/components/editor/panels/assets/import-runs";
import { FromUrlDialog } from "@/components/editor/panels/assets/from-url-dialog";
import { OfflineMedia } from "@/media/offline-media";
import { WebImageSearch } from "@/media/web-image-search";
import { openFindMoments } from "@/media/find-moments/store";
import { canGetWords, canHaveWords, getMediaWords, useWordsAvailable, WordsHint, WordsProgress } from "@/media/media-words";
import { useTakeWordsStatus } from "@/recording/take-words";
import { DraggableItem } from "@/components/editor/panels/assets/draggable-item";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import {
	ContextMenu,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuLabel,
	ContextMenuRadioGroup,
	ContextMenuRadioItem,
	ContextMenuSeparator,
	ContextMenuSub,
	ContextMenuSubContent,
	ContextMenuSubTrigger,
	ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { audioTrackOf } from "@/media/audio-track";
import { chooseAudioTrack, useAudioTrackCount } from "@/media/audio-track-choice";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import { DEFAULT_NEW_ELEMENT_DURATION } from "@/timeline/creation";
import { mediaTimeFromSeconds, type MediaTime } from "@/wasm";
import { useEditor } from "@/editor/use-editor";
import type { EditorCore } from "@/core";
import { useVisibleThumbnail } from "@/media/use-visible-thumbnail";
import { useFileUpload } from "@/media/use-file-upload";
import { invokeAction } from "@/actions";
import { MODEL_ACCEPT, isClipMedia, isDrawnFile, isModelFile } from "@/media/media-utils";
import { clipsUsingMedia, lockedClipsUsingMedia, mediaIdsInScenes, type MediaImportSession } from "@/core/managers/media-manager";
import { getFullVersion, useCanGetFullVersion } from "@/media/full-versions";
import { pickReplacementMedia } from "@/media/replace-media-picker";
import { opensLarge, opensSourceFirst, useSourceView } from "@/media/source-view";
import { type ImportFailure, showMediaUploadToast } from "@/media/upload-toast";
import {
	SelectableItem,
	SelectableSurface,
	useSelection,
	useSelectionPinnedIds,
	useSelectionScope,
} from "@/selection";
import { MediaMulticamItem } from "@/multicam/components/multicam-menu-items";
import { buildElementFromMedia } from "@/timeline/element-utils";
import {
	type MediaSortKey,
	type MediaSortOrder,
	type MediaViewMode,
	useAssetsPanelStore,
} from "@/components/editor/panels/assets/assets-panel-store";
import { filterMediaItems, hidesAdded, hidesRevealed, isFiltering, mediaBinView, mediaFilterIn, offersModels } from "@/components/editor/panels/assets/media-filter";
import { MediaFilterBar } from "@/components/editor/panels/assets/media-filter-bar";
import type { ClipMediaAsset, MediaAsset } from "@/media/types";
import { WINDOW_FROM, useWindowedItems } from "@/components/editor/panels/assets/views/windowing";
import { cn } from "@/utils/ui";
import {
	CloudUploadIcon,
	GridViewIcon,
	LeftToRightListDashIcon,
	SortingOneNineIcon,
	CubeIcon,
	Image02Icon,
	Link01Icon,
	MusicNote03Icon,
	Video01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { formatDuration } from "./media-duration";
import { nameOrder } from "@/utils/string";

export function MediaView() {
	const { t } = useI18n();
	const editor = useEditor();
	const mediaFiles = useEditor((e) => e.media.getAssets());
	const activeProject = useEditor((e) => e.project.getActive());

	const {
		mediaViewMode,
		setMediaViewMode,
		highlightMediaId,
		clearHighlight,
		mediaSortBy,
		mediaSortOrder,
		setMediaSort,
		mediaFilter: storedFilter,
		setMediaFilter,
		clearMediaFilter,
		partOfLink,
		clearPartOfLink,
	} = useAssetsPanelStore();
	const projectId = activeProject.metadata.id;
	const mediaFilter = mediaFilterIn({ filter: storedFilter, projectId });

	const [isProcessing, setIsProcessing] = useState(false);
	const [progress, setProgress] = useState(0);
	// The file an import is on; Cancel stops every import that runs (one progress shows for them all).
	const [importing, setImporting] = useState<Omit<ImportActivity, "onCancel"> | null>(null);
	const [importRuns] = useState(() => new ImportRuns());
	const cancelImport = useCallback(() => {
		importRuns.cancelAll();
		setImporting((was) => was && { ...was, stopping: true });
	}, [importRuns]);
	const importActivity = useMemo(() => importing && { ...importing, onCancel: cancelImport }, [importing, cancelImport]);
	const [fromUrlOpen, setFromUrlOpen] = useState(false);

	/** Imports the files; gives back the assets made or reused for them, in the files' order. */
	const processFiles = async (chosen: File[], session: MediaImportSession | null): Promise<MediaAsset[]> => {
		if (!chosen || chosen.length === 0) return [];
		if (!session) {
			toast.error(getBrowserTranslator()("projects.noneActive"));
			return [];
		}
		const files = await editor.media.joinSplitFiles({ session, files: chosen });
		if (!files?.length) return [];
		const added: (MediaAsset | null)[] = [];

		const controller = importRuns.start();
		// New files show, whatever the bin was filtered to.
		clearMediaFilter();
		setIsProcessing(true);
		setProgress(0);
		try {
			await showMediaUploadToast({
				filesCount: files.length,
				promise: async () => {
					const assetNames: string[] = [];
					const reusedNames: string[] = [];
					const luts: string[] = [];
					const failed: ImportFailure[] = [];
					let reported = 0;
					await editor.media.importFiles({
						session,
						files,
						cancel: controller.signal,
						onFileStart: ({ index, name }) => setImporting(({
							name, position: index + 1, total: files.length, stopping: controller.signal.aborted,
						})),
						// Read, the file is now saved: the bar follows its bytes (a long recording takes a while).
						onFileUpload: ({ index, sent, total }) => {
							setProgress(uploadPercent({ index, files: files.length, sent, total }));
							setImporting((was) => was && was.position === index + 1 && !was.saving ? { ...was, saving: true } : was);
						},
						onFile: ({ index, asset, reused, reason }) => {
							reported += 1;
							added[index] = asset;
							if (!asset && reason !== undefined) failed.push({ name: files[index].name, reason });
							if (reused) {
								if (asset) (isClipMedia(asset) ? reusedNames : luts).push(asset.name);
								return;
							}
							setProgress(Math.round(((index + 1) / files.length) * 100));
							if (asset && !isClipMedia(asset)) {
								luts.push(asset.name);
								return;
							}
							if (asset) assetNames.push(asset.name);
						},
					});
					// Cancel pressed while the last file was saved left nothing out: that import just finished.
					const cancelled = leftFilesOut({ cancelled: controller.signal.aborted, reported, total: files.length });
					return { uploadedCount: assetNames.length, assetNames, reusedNames, luts, failed, cancelled };
				},
			});
		} catch (error) {
			console.error("Error processing files:", error);
		} finally {
			// Another import still running keeps the progress and its Cancel.
			if (importRuns.finish(controller)) {
				setIsProcessing(false);
				setProgress(0);
				setImporting(null);
			}
		}
		// A cancelled import goes on no timeline: what it added stays in Media.
		return controller.signal.aborted ? [] : added.filter((asset): asset is MediaAsset => !!asset);
	};

	const { isDragOver, dragProps, openFilePicker, fileInputProps } =
		useFileUpload({
			accept: `image/*,.heic,.heif,.hif,video/*,audio/*,.m4v,.mkv,.ts,.m2ts,.mov,.flac,${MODEL_ACCEPT},.json,.lottie,.cube,.hdr`,
			multiple: true,
			onFilesSelected: processFiles,
		});

	// Stable, so the items of the list are not drawn again while an import reports progress.
	const handleRemove = useCallback(({
		event,
		ids,
	}: {
		event: React.MouseEvent;
		ids: string[];
	}) => {
		event.stopPropagation();

		invokeAction("remove-media-assets", {
			projectId,
			assetIds: ids,
		});
	}, [projectId]);

	const handleSort = ({ key }: { key: MediaSortKey }) => {
		if (mediaSortBy === key) {
			setMediaSort({
				key,
				order: mediaSortOrder === "asc" ? "desc" : "asc",
			});
		} else {
			setMediaSort({ key, order: "asc" });
		}
	};

	const binItems = useMemo(() => {
		// LUTs are chosen in the LUT effect, not placed as clips.
		const filtered = mediaFiles.filter(isClipMedia).filter((item) => !item.ephemeral);

		filtered.sort((a, b) => {
			let valueA: string | number;
			let valueB: string | number;

			switch (mediaSortBy) {
				case "name":
					valueA = nameOrder.compare(a.name, b.name);
					valueB = 0;
					break;
				case "type":
					valueA = a.type;
					valueB = b.type;
					break;
				case "duration":
					valueA = a.duration || 0;
					valueB = b.duration || 0;
					break;
				case "size":
					valueA = a.file.size;
					valueB = b.file.size;
					break;
				default:
					return 0;
			}

			if (valueA < valueB) return mediaSortOrder === "asc" ? -1 : 1;
			if (valueA > valueB) return mediaSortOrder === "asc" ? 1 : -1;
			return 0;
		});

		return filtered;
	}, [mediaFiles, mediaSortBy, mediaSortOrder]);
	const filtering = isFiltering(mediaFilter);
	const filteredMediaItems = useMemo(
		() => filterMediaItems({ items: binItems, filter: mediaFilter }),
		[binItems, mediaFilter],
	);
	const orderedMediaIds = useMemo(() => {
		return filteredMediaItems.map((item) => item.id);
	}, [filteredMediaItems]);
	// A file asked for elsewhere ("show in Media"), or one added since the filter was set, that the filter
	// hides: the filter goes, so it shows.
	const filterHides = hidesRevealed({ revealId: highlightMediaId, shownIds: orderedMediaIds, binItems, filtering }) ||
		hidesAdded({ filter: mediaFilter, binItems, shownIds: orderedMediaIds });
	const view = mediaBinView({ isDragOver, binCount: binItems.length, shownCount: filteredMediaItems.length, filtering });
	useEffect(() => {
		if (filterHides) clearMediaFilter();
	}, [filterHides, clearMediaFilter]);

	return (
		<>
			<input {...fileInputProps} />
			<FromUrlDialog
				open={fromUrlOpen || !!partOfLink}
				link={partOfLink}
				onOpenChange={(open) => {
					setFromUrlOpen(open);
					if (!open) clearPartOfLink();
				}}
				onFiles={processFiles}
			/>

			<PanelView
				title={t("shortcuts.category.assets")}
				actions={
					<MediaActions
						mediaViewMode={mediaViewMode}
						setMediaViewMode={setMediaViewMode}
						isProcessing={isProcessing}
						sortBy={mediaSortBy}
						sortOrder={mediaSortOrder}
						onSort={handleSort}
						onImport={openFilePicker}
						onFromUrl={() => setFromUrlOpen(true)}
					/>
				}
				className={cn(isDragOver && "bg-accent/30")}
				contentClassName="h-full"
				{...dragProps}
			>
				<OfflineMedia />
				<WordsProgress />
				<WebImageSearch />
				{view.filterBar && (
					<MediaFilterBar
						filter={mediaFilter}
						hasModels={offersModels({ items: binItems, filter: mediaFilter })}
						onChange={(next) => setMediaFilter({ ...next, projectId, knownIds: binItems.map(({ id }) => id) })}
					/>
				)}
				{view.content === "empty" ? (
					<MediaDragOverlay
						isVisible={true}
						isProcessing={isProcessing}
						progress={progress}
						importActivity={importActivity}
						onClick={openFilePicker}
						onFromUrl={isDragOver ? undefined : () => setFromUrlOpen(true)}
					/>
				) : view.content === "noMatch" ? (
					<>
					{isProcessing && <ImportProgress progress={progress} activity={importActivity} className="px-2 pb-2" />}
					<div role="status" className="text-muted-foreground flex flex-col items-center gap-2 px-4 py-8 text-center text-sm">
						<p>{t("assets.noMatch")}</p>
						<Button variant="outline" size="sm" onClick={clearMediaFilter}>
							{t("assets.showAllMedia")}
						</Button>
					</div>
					</>
				) : (
					<>
					{/* The rest of a batch keeps its progress once the first files are in the bin. */}
					{isProcessing && <ImportProgress progress={progress} activity={importActivity} className="px-2 pb-2" />}
					<SelectableSurface
						ariaLabel={t("shortcuts.category.assets")}
						orderedIds={orderedMediaIds}
						revealId={highlightMediaId}
						onRevealComplete={clearHighlight}
					>
						<MediaScopeRegistrar />
						<MediaItemList
							items={filteredMediaItems}
							mode={mediaViewMode}
							onRemove={handleRemove}
						/>
					</SelectableSurface>
					</>
				)}
				{/* Under the media: on a small screen it would push a first recording out of sight. */}
				<WordsHint />
			</PanelView>
		</>
	);
}

function MediaScopeRegistrar() {
	useSelectionScope();
	return null;
}

/**
 * A media item's + or double click: at the playhead, where there is room, or, for a video while Main
 * closes its gaps, right after the clips on Main (addedVideoOnMain). False when a long recording opens
 * first, to choose the part that is needed; Add there can still add all of it.
 */
export function addMediaToTimeline({ editor, asset, startTime }: { editor: EditorCore; asset: ClipMediaAsset; startTime: MediaTime }): false | undefined {
	if (opensSourceFirst(asset)) {
		useSourceView.getState().open(asset.id);
		return false;
	}
	const duration =
		asset.duration != null
			? mediaTimeFromSeconds({ seconds: asset.duration })
			: DEFAULT_NEW_ELEMENT_DURATION;
	const tracks = editor.scenes.getActiveScene().tracks;
	const onMain = addedVideoOnMain({ tracks, mediaType: asset.type, mainCloses: editor.command.ripplesOn(tracks.main.id) });
	const element = buildElementFromMedia({
		mediaId: asset.id,
		mediaType: asset.type,
		name: asset.name,
		duration,
		startTime: onMain?.startTime ?? startTime,
	});
	editor.timeline.insertElement({
		element,
		placement: onMain ? { mode: "explicit", trackId: onMain.trackId } : { mode: "auto" },
	});
}

function MediaAssetDraggable({
	item,
	preview,
	variant,
	isRounded,
}: {
	item: ClipMediaAsset;
	preview: React.ReactNode;
	variant: "card" | "compact";
	isRounded?: boolean;
}) {
	const editor = useEditor();
	const addElementAtTime = ({ asset, startTime }: { asset: ClipMediaAsset; startTime: MediaTime }) =>
		addMediaToTimeline({ editor, asset, startTime });

	return (
		<DraggableItem
			name={item.name}
			preview={preview}
			dragData={{
				id: item.id,
				type: "media",
				mediaType: item.type,
				name: item.name,
				...(item.type !== "audio" && {
					targetElementTypes: ["video", "image", "graphic"],
				}),
			}}
			shouldShowPlusOnDrag={false}
			addOnDoubleClick={!opensLarge(item)}
			onAddToTimeline={({ currentTime }) =>
				addElementAtTime({ asset: item, startTime: currentTime })
			}
			variant={variant}
			isRounded={isRounded}
		/>
	);
}

function MediaItemWithContextMenu({
	item,
	children,
	onRemove,
}: {
	item: ClipMediaAsset;
	children: React.ReactNode;
	onRemove: ({
		event,
		ids,
	}: {
		event: React.MouseEvent;
		ids: string[];
	}) => void;
}) {
	const opensAfter = useRef<(() => void) | null>(null);
	return (
		<ContextMenu>
			<ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
			<ContextMenuContent
				// Opened once the menu gave the focus back to the item: the view takes it from there, and returns it there.
				onCloseAutoFocus={() => {
					if (opensAfter.current) queueMicrotask(opensAfter.current);
					opensAfter.current = null;
				}}
			>
				<MediaItemMenu item={item} onRemove={onRemove} onOpen={(open) => { opensAfter.current = open; }} />
			</ContextMenuContent>
		</ContextMenu>
	);
}

/** The menu's items, drawn only while it is open: only then does the item read the selection. */
function MediaItemMenu({ item, onRemove, onOpen }: { item: ClipMediaAsset; onRemove: RemoveMedia; /** What to open once the menu is gone. */ onOpen: (open: () => void) => void }) {
	const { t } = useI18n();
	const { isSelected, selectedIds } = useSelection();
	const editor = useEditor();
	const idsToDelete = isSelected(item.id) ? selectedIds : [item.id];
	// Rendered while the menu is open: the clips that go with the media are counted then.
	const usedBy = clipsUsingMedia(editor.scenes.getScenes(), idsToDelete);
	// Locked clips keep their media: the delete is refused, so the item says why instead.
	const lockedBy = usedBy > 0 ? lockedClipsUsingMedia(editor.scenes.getScenes(), idsToDelete) : 0;
	const deleteLabel = lockedBy > 0
		? t("assets.deleteLocked", { count: lockedBy })
		: usedBy > 0
		? idsToDelete.length > 1
			? t("assets.deleteItemsUsed", { count: idsToDelete.length, clips: usedBy })
			: t("assets.deleteUsed", { count: usedBy })
		: idsToDelete.length > 1 ? t("assets.deleteItems", { count: idsToDelete.length }) : t("common.delete");

	return (
		<>
			{idsToDelete.length === 1 && canHaveWords(item) && (
				<ContextMenuItem
					data-find-moments
					onClick={() => {
						const projectId = editor.project.getActiveOrNull()?.metadata.id;
						if (projectId) onOpen(() => openFindMoments({ projectId, mediaId: item.id }));
					}}
				>
					{t("moments.title")}
				</ContextMenuItem>
			)}
			{idsToDelete.length === 1 && opensLarge(item) && (
				<ContextMenuItem data-choose-part onClick={() => onOpen(() => useSourceView.getState().open(item.id))}>
					{t(item.type === "image" ? "assets.viewModel" : "assets.choosePart")}
				</ContextMenuItem>
			)}
			<MediaMulticamItem ids={idsToDelete} />
			<GetWordsItem ids={idsToDelete} />
			{idsToDelete.length === 1 && <FullQualityItem item={item} />}
			{idsToDelete.length === 1 && <ReplaceFileItem item={item} />}
			{idsToDelete.length === 1 && <AudioTrackItem item={item} />}
			{idsToDelete.length === 1 && <CreditItems item={item} />}
			<ContextMenuItem
				variant="destructive"
				disabled={lockedBy > 0}
				onClick={(event: React.MouseEvent<HTMLDivElement>) =>
					onRemove({ event, ids: idsToDelete })
				}
			>
				{deleteLabel}
			</ContextMenuItem>
		</>
	);
}

/**
 * "Get words" for the audio and video among `ids` that have none, when speech-to-text is set up: only
 * on request, never by itself. Rendered while the menu is open.
 */
function GetWordsItem({ ids }: { ids: string[] }) {
	const { t } = useI18n();
	const editor = useEditor();
	const assets = useEditor((e) => e.media.getAssets());
	const status = useTakeWordsStatus();
	const available = useWordsAvailable();
	const chosen = assets.filter((asset) => ids.includes(asset.id));
	const coming = chosen.filter((asset) => status[asset.id] === "transcribing");
	const targets = chosen.filter((asset) => canGetWords(asset, status[asset.id]));
	if (!available || (!targets.length && !coming.length)) return null;
	return (
		<ContextMenuItem data-get-words disabled={!targets.length} onClick={() => getMediaWords(editor, targets)}>
			{!targets.length ? t("assets.gettingWords") : targets.length > 1 ? t("assets.getWordsCount", { count: targets.length }) : t("assets.getWords")}
		</ContextMenuItem>
	);
}

/** "Get full quality", for an online video whose full version was stopped or failed (see media/full-versions). */
function FullQualityItem({ item }: { item: ClipMediaAsset }) {
	const { t } = useI18n();
	if (!useCanGetFullVersion(item)) return null;
	return <ContextMenuItem data-full-quality onClick={() => getFullVersion(item.id)}>{t("fullVersion.get")}</ContextMenuItem>;
}

/**
 * "Replace file": every clip using this file shows a file the person picks instead, keeping its place,
 * length, trim, keyframes and effects. Only for a file the timeline uses. Rendered while the menu is open.
 */
function ReplaceFileItem({ item }: { item: ClipMediaAsset }) {
	const { t } = useI18n();
	const editor = useEditor();
	if (!mediaIdsInScenes(editor.scenes.getScenes()).has(item.id)) return null;
	return (
		<ContextMenuItem data-replace-file onClick={() => pickReplacementMedia({ editor, fromId: item.id, kind: item.type })}>
			{t("assets.replaceFile")}
		</ContextMenuItem>
	);
}

/**
 * "Audio track", for a recording with several (OBS can keep the microphone, the game and a call apart):
 * its clips are heard, drawn and given words from the chosen one. Rendered while the menu is open.
 */
function AudioTrackItem({ item }: { item: ClipMediaAsset }) {
	const { t } = useI18n();
	const editor = useEditor();
	const tracks = useAudioTrackCount(item);
	if (tracks < 2) return null;
	const track = audioTrackOf(item);
	return (
		<ContextMenuSub>
			<ContextMenuSubTrigger data-audio-track>{t("assets.audioTrack")}</ContextMenuSubTrigger>
			<ContextMenuSubContent>
				<ContextMenuRadioGroup
					value={String(Math.min(track, tracks - 1))}
					onValueChange={(value) => {
						const next = Number(value);
						if (next !== track) void chooseAudioTrack(editor, item, next, tracks);
					}}
				>
					{Array.from({ length: tracks }, (_, index) => (
						<ContextMenuRadioItem key={index} value={String(index)} data-audio-track-choice={index}>
							{t("assets.audioTrackN", { n: index + 1 })}
						</ContextMenuRadioItem>
					))}
				</ContextMenuRadioGroup>
			</ContextMenuSubContent>
		</ContextMenuSub>
	);
}

/**
 * A sound found online keeps its licence and credit (#1712): the licence and creator, Copy credit, and its
 * page. Rendered while the menu is open.
 */
function CreditItems({ item }: { item: ClipMediaAsset }) {
	const { t } = useI18n();
	const credit = item.credit;
	if (!credit) return null;
	const pageUrl = credit.pageUrl;
	return (
		<>
			<ContextMenuSeparator />
			<ContextMenuLabel data-media-credit className="text-muted-foreground text-xs font-normal">
				{[credit.license, credit.creator].filter(Boolean).join(" · ")}
				{credit.shareAlike && ` · ${t("sounds.shareAlike")}`}
			</ContextMenuLabel>
			<ContextMenuItem
				data-copy-credit
				onClick={() => void navigator.clipboard?.writeText(credit.credit).then(() => toast(t("assets.creditCopied")), () => undefined)}
			>
				{t("sounds.copyCredit")}
			</ContextMenuItem>
			{pageUrl && (
				<ContextMenuItem data-open-source-page onClick={() => window.open(pageUrl, "_blank", "noopener,noreferrer")}>
					{t("assets.openSourcePage")}
				</ContextMenuItem>
			)}
			<ContextMenuSeparator />
		</>
	);
}

type RemoveMedia = ({ event, ids }: { event: React.MouseEvent; ids: string[] }) => void;

/**
 * Memoized, like each of its items: an import's progress, a new file or a new sort order draws only
 * what changed instead of every item of a large bin again.
 */
const MediaItemList = memo(function MediaItemList({
	items,
	mode,
	onRemove,
}: {
	items: ClipMediaAsset[];
	mode: MediaViewMode;
	onRemove: RemoveMedia;
}) {
	const isGrid = mode === "grid";
	if (items.length >= WINDOW_FROM) return <WindowedMediaItems items={items} isGrid={isGrid} onRemove={onRemove} />;

	return (
		<div
			className={cn(isGrid ? "grid gap-4" : "flex flex-col gap-1.5")}
			style={
				isGrid ? { gridTemplateColumns: "repeat(auto-fill, 7rem)" } : undefined
			}
		>
			{items.map((item) => (
				<MediaListItem item={item} isGrid={isGrid} onRemove={onRemove} key={item.id} />
			))}
		</div>
	);
});

/**
 * A long bin draws only the rows on screen (and a few around them), each item placed where the grid or
 * list would put it. The Tab stop and a highlighted item stay drawn, so focus and "show in bin" work
 * when they are scrolled away.
 */
function WindowedMediaItems({ items, isGrid, onRemove }: { items: ClipMediaAsset[]; isGrid: boolean; onRemove: RemoveMedia }) {
	// Same sizes as the full grid (7rem items, gap-4) and list (gap-1.5).
	const { listRef, columns, rowHeight, first, last, itemWidth, gap } = useWindowedItems({
		count: items.length, itemWidthRem: isGrid ? 7 : undefined, gapRem: isGrid ? 1 : 0.375,
	});
	const pinned = useSelectionPinnedIds();
	const shown: number[] = [];
	for (let i = first * columns; i < Math.min(items.length, (last + 1) * columns); i++) shown.push(i);
	for (const id of pinned) {
		const index = items.findIndex((item) => item.id === id);
		if (index >= 0 && !shown.includes(index)) shown.push(index);
	}
	shown.sort((a, b) => a - b);
	const rows = Math.ceil(items.length / columns);

	return (
		<div ref={listRef} className="relative" style={{ height: Math.max(0, rows * rowHeight - gap) }}>
			{shown.map((index) => {
				const item = items[index];
				const row = Math.floor(index / columns);
				return (
					<div
						key={item.id}
						data-window-item
						className="absolute"
						style={{ top: row * rowHeight, ...(isGrid ? { left: (index % columns) * (itemWidth + gap), width: itemWidth } : { left: 0, right: 0 }) }}
					>
						<MediaListItem item={item} isGrid={isGrid} onRemove={onRemove} position={index + 1} setSize={items.length} />
					</div>
				);
			})}
		</div>
	);
}

const MediaListItem = memo(function MediaListItem({ item, isGrid, onRemove, position, setSize }: {
	item: ClipMediaAsset;
	isGrid: boolean;
	onRemove: RemoveMedia;
	/** In a windowed list: the item's place in the whole list, for screen readers. */
	position?: number;
	setSize?: number;
}) {
	return (
		<MediaItemWithContextMenu item={item} onRemove={onRemove}>
			<SelectableItem
				className={cn(!isGrid && "w-full")}
				id={item.id}
				aria-posinset={position}
				aria-setsize={setSize}
				// A double click, or Enter, opens a recording in the preview to choose a part (#1726), and a 3D model to turn it (#1892).
				onDoubleClick={opensLarge(item) ? () => useSourceView.getState().open(item.id) : undefined}
				onKeyDown={opensLarge(item) ? (event) => {
					if (event.key !== "Enter" || event.defaultPrevented || event.target !== event.currentTarget || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
					event.preventDefault();
					useSourceView.getState().open(item.id);
				} : undefined}
			>
				<MediaAssetDraggable
					item={item}
					preview={
						<MediaPreview
							item={item}
							variant={isGrid ? "grid" : "compact"}
						/>
					}
					variant={isGrid ? "card" : "compact"}
					isRounded={isGrid ? false : undefined}
				/>
			</SelectableItem>
		</MediaItemWithContextMenu>
	);
});

/** A video's length on its card: bottom left, clear of the + at bottom right (always shown on a phone). */
function MediaDurationBadge({ duration }: { duration?: number }) {
	if (!duration) return null;

	return (
		<div className="absolute bottom-1 left-1 rounded bg-black/70 px-1 text-xs text-white" data-media-duration>
			{formatDuration({ duration })}
		</div>
	);
}

function MediaDurationLabel({ duration }: { duration?: number }) {
	if (!duration) return null;

	return (
		<span className="text-xs opacity-70">{formatDuration({ duration })}</span>
	);
}

function MediaTypePlaceholder({
	icon,
	label,
	duration,
	variant,
	compact = false,
}: {
	icon: IconSvgElement;
	label: string;
	duration?: number;
	variant: "muted" | "bordered";
	/** The list view's 24px thumbnail: the icon only, the name is next to it. */
	compact?: boolean;
}) {
	if (compact) {
		return (
			<div
				className={cn(
					"text-muted-foreground flex size-full items-center justify-center rounded",
					variant === "muted" ? "bg-muted/30" : "border",
				)}
				title={label}
			>
				<HugeiconsIcon icon={icon} className="size-4" aria-hidden />
				<span className="sr-only">{label}</span>
			</div>
		);
	}
	const iconClassName = cn("size-6", variant === "bordered" && "mb-1");

	return (
		<div
			data-audio-thumb={variant === "bordered" ? "" : undefined}
			className={cn(
				"text-muted-foreground flex size-full flex-col items-center justify-center rounded",
				variant === "muted" ? "bg-muted/30" : "border",
			)}
		>
			<HugeiconsIcon icon={icon} className={iconClassName} />
			<span className="text-xs">{label}</span>
			<MediaDurationLabel duration={duration} />
		</div>
	);
}

const previewIntersections = new Map<Element, (visible: boolean) => void>();
let previewObserver: IntersectionObserver | undefined;

function MediaPreviewImage({ src, alt, className }: { src: string; alt: string; className: string }) {
	const ref = useRef<HTMLDivElement>(null);
	const [visible, setVisible] = useState(false);
	useEffect(() => {
		const node = ref.current;
		if (!node) return;
		if (typeof IntersectionObserver === "undefined") {
			setVisible(true);
			return;
		}
		previewObserver ??= new IntersectionObserver((entries) => {
			for (const entry of entries) previewIntersections.get(entry.target)?.(entry.isIntersecting);
		});
		previewIntersections.set(node, setVisible);
		previewObserver.observe(node);
		return () => {
			previewObserver?.unobserve(node);
			previewIntersections.delete(node);
		};
	}, []);
	return (
		<div ref={ref} className="absolute inset-0">
			{visible && <Image src={src} alt={alt} fill sizes="100vw" className={className} unoptimized />}
		</div>
	);
}

function MediaPreview({
	item,
	variant = "grid",
}: {
	item: ClipMediaAsset;
	variant?: "grid" | "compact";
}) {
	const { ref, thumbnailUrl } = useVisibleThumbnail(item);
	return (
		<div ref={ref} className="size-full">
			<MediaPreviewContent item={item} thumbnailUrl={thumbnailUrl} variant={variant} />
		</div>
	);
}

function MediaPreviewContent({ item, thumbnailUrl, variant }: {
	item: ClipMediaAsset;
	thumbnailUrl: string | undefined;
	variant: "grid" | "compact";
}) {
	const { t } = useI18n();
	const shouldShowDurationBadge = variant === "grid";

	if (item.type === "image") {
		const src = isDrawnFile(item.file) ? thumbnailUrl :
			item.file.type === "image/gif" ? item.url : thumbnailUrl ?? item.url;
		if (!src && isModelFile(item.file)) {
			return <MediaTypePlaceholder icon={CubeIcon} label={t("assets.model3d")} variant="muted" compact={variant === "compact"} />;
		}
		return (
			<div className="relative flex size-full items-center justify-center bg-muted">
				{src && <MediaPreviewImage src={src} alt={item.name} className="object-cover" />}
			</div>
		);
	}

	if (item.type === "video") {
		if (thumbnailUrl) {
			return (
				<div className="relative size-full">
					<MediaPreviewImage
						src={thumbnailUrl}
						alt={item.name}
						className="rounded object-cover"
					/>
					{shouldShowDurationBadge ? (
						<MediaDurationBadge duration={item.duration} />
					) : null}
				</div>
			);
		}

		return (
			<MediaTypePlaceholder
				icon={Video01Icon}
				label={t("assets.video")}
				duration={item.duration}
				variant="muted"
				compact={variant === "compact"}
			/>
		);
	}

	if (item.type === "audio") {
		return (
			<MediaTypePlaceholder
				icon={MusicNote03Icon}
				label={t("common.audio")}
				duration={item.duration}
				variant="bordered"
				compact={variant === "compact"}
			/>
		);
	}

	return (
		<MediaTypePlaceholder icon={Image02Icon} label={t("assets.unknown")} variant="muted" compact={variant === "compact"} />
	);
}

const MEDIA_SORT_LABELS = {
	name: "common.name",
	type: "assets.type",
	duration: "common.duration",
	size: "assets.fileSize",
} as const satisfies Record<MediaSortKey, StaticMessageKey>;

function MediaActions({
	mediaViewMode,
	setMediaViewMode,
	isProcessing,
	sortBy,
	sortOrder,
	onSort,
	onImport,
	onFromUrl,
}: {
	mediaViewMode: MediaViewMode;
	setMediaViewMode: (mode: MediaViewMode) => void;
	isProcessing: boolean;
	sortBy: MediaSortKey;
	sortOrder: MediaSortOrder;
	onSort: ({ key }: { key: MediaSortKey }) => void;
	onImport: () => void;
	onFromUrl: () => void;
}) {
	const { t } = useI18n();
	const switchViewLabel = t(mediaViewMode === "grid" ? "assets.switchList" : "assets.switchGrid");
	return (
		<div className="flex gap-1.5">
			<TooltipProvider>
				<Tooltip>
					<TooltipTrigger asChild>
						<Button
							size="icon"
							variant="ghost"
							aria-label={switchViewLabel}
							onClick={() =>
								setMediaViewMode(mediaViewMode === "grid" ? "list" : "grid")
							}
							disabled={isProcessing}
							className="items-center justify-center"
						>
							{mediaViewMode === "grid" ? (
								<HugeiconsIcon icon={LeftToRightListDashIcon} />
							) : (
								<HugeiconsIcon icon={GridViewIcon} />
							)}
						</Button>
					</TooltipTrigger>
					<TooltipContent>
						<p>{switchViewLabel}</p>
					</TooltipContent>
				</Tooltip>
				<Tooltip>
					<DropdownMenu>
						<TooltipTrigger asChild>
							<DropdownMenuTrigger asChild>
								<Button
									size="icon"
									variant="ghost"
									aria-label={t("assets.sort")}
									disabled={isProcessing}
									className="items-center justify-center"
								>
									<HugeiconsIcon icon={SortingOneNineIcon} />
								</Button>
							</DropdownMenuTrigger>
						</TooltipTrigger>
						<DropdownMenuContent align="end">
							<SortMenuItem
								label={t("common.name")}
								sortKey="name"
								currentSortBy={sortBy}
								currentSortOrder={sortOrder}
								onSort={onSort}
							/>
							<SortMenuItem
								label={t("assets.type")}
								sortKey="type"
								currentSortBy={sortBy}
								currentSortOrder={sortOrder}
								onSort={onSort}
							/>
							<SortMenuItem
								label={t("common.duration")}
								sortKey="duration"
								currentSortBy={sortBy}
								currentSortOrder={sortOrder}
								onSort={onSort}
							/>
							<SortMenuItem
								label={t("assets.fileSize")}
								sortKey="size"
								currentSortBy={sortBy}
								currentSortOrder={sortOrder}
								onSort={onSort}
							/>
						</DropdownMenuContent>
					</DropdownMenu>
					<TooltipContent>
						<p>
							{t("assets.sortBy", {
								label: t(MEDIA_SORT_LABELS[sortBy]),
								order: t(sortOrder === "asc" ? "assets.ascending" : "assets.descending"),
							})}
						</p>
					</TooltipContent>
				</Tooltip>
				<Tooltip>
					<TooltipTrigger asChild>
						<Button
							size="icon"
							variant="ghost"
							onClick={onFromUrl}
							disabled={isProcessing}
							className="items-center justify-center"
							aria-label={t("assets.addFromLink")}
						>
							<HugeiconsIcon icon={Link01Icon} />
						</Button>
					</TooltipTrigger>
					<TooltipContent>
						<p>{t("assets.addFromLinkHint")}</p>
					</TooltipContent>
				</Tooltip>
			</TooltipProvider>
			<Button
				data-import-media=""
				variant="outline"
				onClick={onImport}
				disabled={isProcessing}
				size="sm"
				className="items-center justify-center gap-1.5"
				title={t("assets.import")}
			>
				<HugeiconsIcon icon={CloudUploadIcon} />
				{/* A narrow panel keeps the icon only, so the button is never cut off at the edge. */}
				<span className="@max-[15rem]:sr-only">{t("assets.import")}</span>
			</Button>
		</div>
	);
}

export function SortMenuItem({
	label,
	sortKey,
	currentSortBy,
	currentSortOrder,
	onSort,
}: {
	label: string;
	sortKey: MediaSortKey;
	currentSortBy: MediaSortKey;
	currentSortOrder: MediaSortOrder;
	onSort: ({ key }: { key: MediaSortKey }) => void;
}) {
	const { t } = useI18n();
	const isActive = currentSortBy === sortKey;
	const arrow = isActive ? (currentSortOrder === "asc" ? "↑" : "↓") : "";

	// One of the keys is chosen; screen readers hear which, and in which order.
	return (
		<DropdownMenuItem
			role="menuitemradio"
			aria-checked={isActive}
			aria-label={isActive ? t("assets.sortBy", { label, order: t(currentSortOrder === "asc" ? "assets.ascending" : "assets.descending") }) : label}
			onClick={() => onSort({ key: sortKey })}
		>
			{label} <span aria-hidden>{arrow}</span>
		</DropdownMenuItem>
	);
}
