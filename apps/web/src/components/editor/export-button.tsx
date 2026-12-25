"use client";

import { useI18n } from "@/i18n/provider";
import { getExportErrorMessage } from "@/i18n/export-messages";
import { exportRetryHelps, restartGraphicsFor } from "@/export/retry";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { TransitionTopIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Progress } from "@/components/ui/progress";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/utils/ui";
import {
	getExportMimeType,
	getExportFileExtension,
	exportFileName,
	exportOutputSize,
	exportResolutionChoices,
	offeredExportSize,
	type ExportResult,
	type ExportStep,
} from "@/export";
import type { StaticMessageKey } from "@/i18n/translate";
import { Check, Copy, Download, Play, Plus, RotateCcw } from "lucide-react";
import {
	EXPORT_FORMAT_VALUES,
	EXPORT_QUALITY_VALUES,
	type ExportFormat,
	type ExportQuality,
	keptPercent,
} from "@/export";
import {
	Section,
	SectionContent,
	SectionHeader,
	SectionTitle,
} from "@/components/section";
import { useEditor } from "@/editor/use-editor";
import { EXPORT_LOUDNESS_TARGETS, useExportChoicesStore } from "@/export/choices-store";
import {
	GIF_COLOR_MODES,
	GIF_FRAME_RATES,
	estimateGifBytes,
	gifFrameSize,
	gifSourceSize,
	gifWidthChoices,
	offeredGifWidth,
	type GifColors,
	type GifOptions,
} from "@/export/gif";
import { mediaTimeFromSeconds, TICKS_PER_SECOND } from "@/wasm";
import { CopyMixCommand } from "@/commands/scene";
import { checkBeforeExport, SOUND_CHECKS, type ExportCheck } from "@/export/check-before-export";
import { emptyStart } from "@/export/empty-start";
import { exportPart, partFileLabel, type ExportRange } from "@/export/range";
import { marksOf, useRangeMarksStore } from "@/editing/range-marks-store";
import { mixOf, nextClipName } from "@/timeline/mixes";
import { exportCredits, type ExportCredits } from "@/export/export-credits";
import { captionLines, SUBTITLE_FORMATS, subtitleFile, type SubtitleFormat, type SubtitleLine, timelineChapters } from "@/export/subtitle-file";
import { isFullVersionComing, useFullVersions } from "@/media/full-versions";
import type { MediaAsset } from "@/media/types";
import { calculateTotalDuration, type TScene } from "@/timeline";
import type { EditorCore } from "@/core";
import { formatTime } from "@/retrieval/time";
import { pictureSpan } from "@/export/still-picture";
import { ExportPicture } from "./export-picture";
import { Spinner } from "@/components/ui/spinner";
import { FindingList, useVideoCheck, VideoCheckSection, videoCheckSummary } from "./export-video-check";

const LOUDNESS_NAMES: Record<(typeof EXPORT_LOUDNESS_TARGETS)[number], StaticMessageKey> = {
	[-14]: "export.loudness14",
	[-16]: "export.loudness16",
};
import { DOWNLOAD_HOLD_MS, releaseExportFile } from "@/export/output-file";
import { downloadBlob } from "@/utils/browser";
import { isCoarsePointer } from "@/utils/platform";
import { secondsLeftAtPace, timeLeftMessage } from "@/utils/time-left";
import { toast } from "sonner";
import { saveRenderPresets } from "@/text/render-presets";
import { keepVersion } from "@/project/versions";

const FORMAT_NAMES: Record<ExportFormat, string> = { mp4: "MP4", webm: "WebM", gif: "GIF", wav: "WAV" };
const GIF_COLOR_NAMES: Record<GifColors, StaticMessageKey> = { smaller: "export.gifColorsSmaller", better: "export.gifColorsBetter" };
/** Above this estimate the GIF section says a video would be far smaller. */
const LARGE_GIF_BYTES = 40 * 1024 * 1024;
const QUALITY_NAMES: Record<ExportQuality, StaticMessageKey> = {
	low: "export.qualityLow", medium: "export.qualityMedium", high: "export.qualityHigh", very_high: "export.qualityVeryHigh",
};

/**
 * Says that the video was handed to the browser as a download, and how many missing media it left
 * out. Without it a finished export only closes the panel, which looks like nothing happened when
 * the browser does not show its download (a phone's download bar is easy to miss).
 */
export function exportSavedMessage({ t, filename, skipped, gif = false, soundOnly = false }: {
	t: ReturnType<typeof useI18n>["t"];
	filename: string;
	skipped: number;
	gif?: boolean;
	soundOnly?: boolean;
}): string {
	if (soundOnly) {
		return skipped > 0
			? t("export.savedSoundWithout", { file: filename, count: skipped })
			: t("export.savedSound", { file: filename });
	}
	if (gif) {
		return skipped > 0
			? t("export.savedGifWithout", { file: filename, count: skipped })
			: t("export.savedGif", { file: filename });
	}
	return skipped > 0
		? t("export.savedWithout", { file: filename, count: skipped })
		: t("export.saved", { file: filename });
}

/** Where a running export was when its pace started to count: a time in milliseconds and its progress. */
export type ExportPaceStart = { time: number; progress: number };

/**
 * The seconds an export still needs, at the pace it kept since `start`. Null until it has run 2 s and moved
 * 2% since then, and from 99% on, while the file is finished and no more frames count.
 */
export function exportSecondsLeft({ start, now, progress }: {
	start: ExportPaceStart;
	/** Milliseconds, on the clock of `start.time`. */
	now: number;
	progress: number;
}): number | null {
	return secondsLeftAtPace({ elapsedMs: now - start.time, done: progress - start.progress, fraction: progress });
}

/**
 * The panel's next reading of a running export, from the start it kept (`start`) and what the export says
 * now. The pace starts at the first progress the panel sees: work before any progress (measuring loudness)
 * does not count, and the panel can be closed and opened again partway. A finished export clears it, so
 * the next one starts afresh.
 */
export function nextExportPace(start: ExportPaceStart | null, { isExporting, continuing = false, now, progress }: {
	isExporting: boolean;
	/** The frames a stopped export left are read: the pace counts from the first new one. */
	continuing?: boolean;
	now: number;
	progress: number;
}): { start: ExportPaceStart | null; secondsLeft: number | null } {
	if (!isExporting || continuing) return { start: null, secondsLeft: null };
	if (progress <= 0) return { start, secondsLeft: null };
	const from = start ?? { time: now, progress };
	return { start: from, secondsLeft: exportSecondsLeft({ start: from, now, progress }) };
}

/** The time left of an export, in seconds up to a minute and a half, then in minutes. */
export function exportTimeLeftMessage({ t, seconds }: { t: ReturnType<typeof useI18n>["t"]; seconds: number }): string {
	return timeLeftMessage(t, seconds);
}

/**
 * What a running export is doing, under its bar: its stage, or before any (reading the media) that it is
 * getting ready. None while the frames are being encoded: the percent says it then.
 */
export function exportStageMessage({ t, stage, encoding }: {
	t: ReturnType<typeof useI18n>["t"];
	stage: ExportStep | undefined;
	encoding: boolean;
}): string | null {
	if (!stage) return encoding ? null : t("export.stage.preparing");
	switch (stage.kind) {
		case "checking-videos": return t("export.stage.checkingVideos", { checked: stage.checked, total: stage.total });
		case "measuring-loudness":
			if (stage.percent === undefined) return t("export.stage.measuringLoudness");
			// A second check (after the gain was corrected) says so, rather than starting again at 0% under the same words.
			if ((stage.pass ?? 1) > 2) return t("export.stage.checkingLoudnessAgain", { percent: stage.percent });
			return (stage.pass ?? 1) > 1
				? t("export.stage.checkingLoudness", { percent: stage.percent })
				: t("export.stage.measuringLoudnessPercent", { percent: stage.percent });
		case "mixing-audio": return t("export.stage.mixingAudio");
		case "starting-encoding": return t("export.stage.startingEncoding");
		case "continuing": return t("export.stage.continuing", { percent: stage.from });
		case "finalizing": return t("export.stage.finalizing");
		case "making-gif": return t("export.stage.makingGif");
	}
}

/** What an export will write, each part as shown on its section and in the summary line. */
export function exportSettingsSummary(
	t: ReturnType<typeof useI18n>["t"],
	{ canvas, size, fps, format, quality, includeAudio }: {
		canvas: { width: number; height: number };
		size?: number;
		fps: { numerator: number; denominator: number };
		format: ExportFormat;
		quality: ExportQuality;
		includeAudio: boolean;
	},
) {
	const output = exportOutputSize({ canvas, size });
	const parts = {
		size: `${output.width}×${output.height}`,
		fps: `${Math.round((fps.numerator / fps.denominator) * 100) / 100}`,
		format: FORMAT_NAMES[format],
		quality: t(QUALITY_NAMES[quality]),
		audio: t(includeAudio ? "export.audioOn" : "export.audioOff"),
	};
	return {
		...parts,
		line: t("export.summary", { ...parts, audio: t(includeAudio ? "export.summaryAudio" : "export.summaryNoAudio") }),
	};
}

/** A size in megabytes as the GIF estimate shows it: one decimal under 10 MB. */
function megabytes(bytes: number): string {
	const mb = bytes / (1024 * 1024);
	return mb < 10 ? String(Math.max(0.1, Math.round(mb * 10) / 10)) : String(Math.round(mb));
}

/** What a GIF export will write, with about how large it gets (see estimateGifBytes). */
export function gifSettingsSummary(
	t: ReturnType<typeof useI18n>["t"],
	{ canvas, gif, seconds }: { canvas: { width: number; height: number }; gif: GifOptions; seconds: number },
) {
	const frame = gifFrameSize(canvas, gif.width);
	const bytes = estimateGifBytes({ ...frame, fps: gif.fps, seconds, colors: gif.colors });
	const parts = { size: `${frame.width}×${frame.height}`, fps: String(gif.fps), megabytes: megabytes(bytes) };
	return { ...parts, bytes, line: t("export.summaryGif", parts) };
}

/** A section title with the setting's current value at its end, so it reads without opening it. */
function TitleWithValue({ title, value }: { title: string; value: string }) {
	return (
		<>
			<SectionTitle>{title}</SectionTitle>
			<span data-export-value className="text-muted-foreground ml-auto truncate pl-2 text-xs">{value}</span>
		</>
	);
}

function isExportFormat(value: string): value is ExportFormat {
	return EXPORT_FORMAT_VALUES.some((formatValue) => formatValue === value);
}

function isExportQuality(value: string): value is ExportQuality {
	return EXPORT_QUALITY_VALUES.some((qualityValue) => qualityValue === value);
}

export function ExportButton() {
	const { t } = useI18n();
	const [isExportPopoverOpen, setIsExportPopoverOpen] = useState(false);
	const editor = useEditor();
	const activeProject = useEditor((e) => e.project.getActiveOrNull());
	const hasProject = !!activeProject;
	const { isExporting, progress, encoding, result } = useEditor((e) => e.project.getExportState());
	const exportFailed = !isExporting && !!result && !result.success;

	// Closing the panel keeps a running export going (it downloads when done): only Cancel stops it.
	// A failed export also stays, until Back or the next export: closing the panel (a tap outside on a
	// phone) must not hide what went wrong, so the button marks it and reopening shows it again.
	// Choices made in another tab since: read them again on open (a read; nothing is written).
	useEffect(() => {
		if (isExportPopoverOpen) void useExportChoicesStore.persist?.rehydrate();
	}, [isExportPopoverOpen]);

	const handlePopoverOpenChange = ({ open }: { open: boolean }) => {
		const state = editor.project.getExportState();
		if (!open && !state.isExporting && !(state.result && !state.result.success)) {
			editor.project.clearExportState();
		}
		setIsExportPopoverOpen(open);
	};

	return (
		<Popover
			open={isExportPopoverOpen}
			onOpenChange={(open) => handlePopoverOpenChange({ open })}
		>
			<PopoverTrigger asChild>
				<button
					type="button"
					data-export-button=""
					className={cn(
						"flex items-center gap-1.5 rounded-md bg-[#38BDF8] px-[0.12rem] py-[0.12rem] text-white",
						hasProject ? "cursor-pointer" : "cursor-not-allowed opacity-50",
					)}
					onClick={hasProject ? () => setIsExportPopoverOpen(true) : undefined}
					disabled={!hasProject}
					onKeyDown={(event) => {
						if (hasProject && (event.key === "Enter" || event.key === " ")) {
							event.preventDefault();
							setIsExportPopoverOpen(true);
						}
					}}
				>
					<div className="relative flex items-center gap-1.5 rounded-[0.6rem] bg-linear-270 from-[#2567EC] to-[#37B6F7] px-3 sm:px-4 py-1 shadow-[0_1px_3px_0px_rgba(0,0,0,0.65)]">
						{isExporting && !isExportPopoverOpen && (
							// The button fills as the export goes, under its text: readable at a glance.
							<span
								aria-hidden="true"
								data-export-fill=""
								className="pointer-events-none absolute inset-0 z-20 origin-left rounded-[0.6rem] bg-white/30 transition-transform duration-300 ease-linear motion-reduce:transition-none"
								style={{ transform: `scaleX(${Math.min(1, Math.max(0, progress))})` }}
							/>
						)}
						<HugeiconsIcon icon={TransitionTopIcon} className="z-50 size-3.5 max-sm:hidden" />
						{/* On a phone the running percent takes the word's place: the header has no room for both. */}
						<span className={cn("z-50 text-[0.875rem]", isExporting && !isExportPopoverOpen && "max-sm:sr-only")}>{t("export.action")}</span>
						{isExporting && !isExportPopoverOpen && (
							// No percent before the frames (checks, loudness passes): the open panel says what it is doing.
							<span className="z-50 text-[0.75rem] tabular-nums">{encoding || progress > 0 ? `${Math.round(progress * 100)}%` : "…"}</span>
						)}
						{exportFailed && !isExportPopoverOpen && (
							<span className="z-50 flex size-4 items-center justify-center rounded-full bg-red-600 text-[0.7rem] font-bold leading-none" title={t("export.failed")}>
								<span aria-hidden="true">!</span>
								<span className="sr-only">{t("export.failed")}</span>
							</span>
						)}
						<div data-export-shine="" className="absolute top-0 left-0 z-10 flex size-full items-center justify-center rounded-[0.6rem] bg-linear-to-t from-white/0 to-white/50">
							<div className="absolute top-[0.08rem] z-50 h-[calc(100%-2px)] w-[calc(100%-2px)] rounded-[0.6rem] bg-linear-270 from-[#2567EC] to-[#37B6F7]"></div>
						</div>
					</div>
				</button>
			</PopoverTrigger>
			{hasProject && <ExportPopover open={isExportPopoverOpen} onOpenChange={setIsExportPopoverOpen} />}
		</Popover>
	);
}

/** The credits the exported scene needs; none when it cannot be read (the video is made either way). */
function creditsOf(scenes: TScene[], sceneId: string | undefined, assets: MediaAsset[], of: { audio: boolean; picture: boolean; part: ExportRange | null }): ExportCredits {
	const root = scenes.find(({ id }) => id === sceneId);
	try {
		return root ? exportCredits({ root, scenes, assets, ...of }) : { lines: [], shareAlike: false };
	} catch (error) {
		console.warn("The credits of the export could not be listed:", error);
		return { lines: [], shareAlike: false };
	}
}

/** The captions and chapter lines of the exported scene (#1983); none when they cannot be read. */
function pageExtrasOf(scenes: TScene[], sceneId: string | undefined, firstTitle: string, part: ExportRange | null): { subtitles?: SubtitleLine[]; chapters?: { text: string; warnings: string[] } } {
	const root = scenes.find(({ id }) => id === sceneId);
	if (!root) return {};
	try {
		const subtitles = captionLines(root, scenes, part);
		const chapters = timelineChapters(root, firstTitle, part);
		return { ...(subtitles.length && { subtitles }), ...(chapters && { chapters }) };
	} catch (error) {
		console.warn("The captions and chapters of the export could not be read:", error);
		return {};
	}
}

/**
 * The exported scene without its empty start (see emptyStart), or null when it has none or it is `kept`. Not chosen
 * yet, it is left out unless a sound plays in it.
 */
function startCut(editor: EditorCore, chosen: { sceneId: string; keep: boolean } | null): { sceneId: string; seconds: number; heard: boolean; keep: boolean; range: ExportRange | null } | null {
	const scenes = editor.scenes.getScenes(), id = exportSceneId(editor), fps = editor.project.getActiveOrNull()?.settings.fps;
	const scene = scenes.find((candidate) => candidate.id === id);
	const empty = scene && fps ? emptyStart({ scene, scenes, assets: editor.media.getAssets(), fps }) : null;
	if (!scene || !fps || !empty) return null;
	const range = exportPart({ range: { start: empty.end }, total: calculateTotalDuration({ tracks: scene.tracks }), fps });
	if (!range || range === "empty") return null;
	const keep = chosen?.sceneId === scene.id ? chosen.keep : empty.heard;
	return { sceneId: scene.id, seconds: empty.end / TICKS_PER_SECOND, heard: empty.heard, keep, range: keep ? null : range };
}

/** The scene an export renders: the top of the open compound clip's path, else the open scene. */
function exportSceneId(editor: EditorCore): string | undefined {
	return editor.scenes.getCompoundPath()[0]?.sceneId ?? editor.scenes.getActiveSceneOrNull()?.id;
}

/**
 * The check before export (#1732) while `enabled` (the panel open on its settings): worked out once the panel
 * is drawn, and again when the timeline, its media, the frame or the `part` to export change. Nothing is read
 * while it is closed.
 */
function useExportChecks(enabled: boolean, part: ExportRange | null): ExportCheck[] | null {
	const scenes = useEditor((e) => (enabled ? e.scenes.getScenes() : null));
	const sceneId = useEditor((e) => (enabled ? exportSceneId(e) : undefined));
	const assets = useEditor((e) => (enabled ? e.media.getAssets() : null));
	const missing = useEditor((e) => (enabled ? e.media.getMissingMedia() : null));
	const canvas = useEditor((e) => (enabled ? e.project.getCanvasSizeOrNull() : null));
	const [checks, setChecks] = useState<ExportCheck[] | null>(null);
	const from = part && part.start / TICKS_PER_SECOND, to = part && part.end / TICKS_PER_SECOND;
	useEffect(() => {
		if (!scenes || !assets || !missing) {
			setChecks(null);
			return;
		}
		// After the panel shows: a long timeline takes a moment.
		const timer = setTimeout(() => {
			const root = scenes.find(({ id }) => id === sceneId);
			try {
				setChecks(root && canvas
					? checkBeforeExport({ root, scenes, assets, missing: new Set(missing.map(({ id }) => id)), canvas, ...(from !== null && to !== null && { range: { from, to } }) })
					: []);
			} catch (error) {
				// No list rather than a wrong "all clear": the export itself is not affected.
				console.warn("The check before export failed:", error);
				setChecks(null);
			}
		}, 0);
		return () => clearTimeout(timer);
	}, [scenes, sceneId, assets, missing, canvas, from, to]);
	return checks;
}

/** A finished export shown in the panel: what was saved, the loudness pass, the credits it needs, and the file to play. */
type FinishedExport = {
	saved: string;
	loudness?: string;
	/** Credit lines the sounds it uses ask for, to paste into the video's description (#1712). */
	credits?: ExportCredits;
	/** The captions it shows, to save as a subtitle file, and the chapter lines from `Chapter:` notes (#1983). */
	subtitles?: SubtitleLine[];
	chapters?: { text: string; warnings: string[] };
	/** The video's file name, which a subtitle file takes. */
	filename: string;
	file: Blob;
	gif: boolean;
	/** Made with sound. */
	sound: boolean;
	/** Only the sound (a WAV), without a picture. */
	soundOnly: boolean;
	/** Where on the timeline it starts, in seconds: 0 unless only a part was exported. */
	from: number;
	/** The scene it shows, and the timeline as it was rendered. */
	sceneId: string | undefined;
	scenes: TScene[];
	/** Lets the file on disk go once the Done view ends: Play and the check read it until then. */
	release: () => void;
};

function ExportPopover({
	open,
	onOpenChange,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	const { t, locale } = useI18n();
	const editor = useEditor();
	const activeProject = useEditor((e) => e.project.getActive());
	const exportState = useEditor((e) => e.project.getExportState());
	const { isExporting, progress, stage, encoding = false, result: exportResult } = exportState;
	const stageMessage = exportStageMessage({ t, stage, encoding });
	// Before the frames (checks, loudness passes) the bar has no percent of its own and moves without one; a
	// loudness pass says how far it has got in the stage text.
	const measured = encoding || progress > 0;
	// Another export (an agent's) is running: one runs at a time.
	const otherExportRunning = useEditor(
		(e) => e.renderer.isExportRunning() && !e.project.getExportState().isExporting,
	);
	// The person's last choices, kept across reloads and projects (see ExportChoices).
	const { format, quality, includeAudio: shouldIncludeAudio, size: chosenSize, loudness, gif: chosenGif, pace, choose } = useExportChoicesStore();
	const setFormat = (format: ExportFormat) => choose({ format });
	const setQuality = (quality: ExportQuality) => choose({ quality });
	const setShouldIncludeAudio = (includeAudio: boolean) => choose({ includeAudio });
	const setSize = (size: number | undefined) => choose({ size });
	const setLoudness = (loudness: number | undefined) => choose({ loudness });
	const setGif = (change: Partial<GifOptions>) => choose({ gif: { ...chosenGif, ...change } });
	// The frame of the Mix being exported (the open one).
	const canvas = useEditor((e) => e.project.getCanvasSizeOrNull()) ?? undefined;
	const resolutions = canvas ? exportResolutionChoices(canvas) : [];
	// A size chosen before the canvas grew past it no longer applies (the popover stays mounted).
	const size = offeredExportSize(canvas, chosenSize);
	const [isRetrying, setIsRetrying] = useState(false);
	// The finished export, when the panel was open as it finished (#1732). Closing the panel ends it, unless its
	// check is running or found something: going to one place must not lose the others (#1888). On another scene
	// the panel has that one's settings, as it is to be exported now, and the check goes on.
	const [kept, setFinished] = useState<FinishedExport | null>(null);
	const sceneId = useEditor((e) => (kept ? exportSceneId(e) : undefined));
	const finished = kept?.sceneId === sceneId ? kept : null;
	const isOpen = useRef(open);
	const videoCheck = useVideoCheck(kept, (state) => {
		if (!kept || (isOpen.current && finished)) return;
		if (state.status === "done" && state.check.findings.length > 0) {
			toast(videoCheckSummary(t, state.check, kept.sound), {
				description: kept.saved,
				duration: 15000,
				action: { label: t("export.videoCheck.show"), onClick: () => void openScene(kept.sceneId).then((there) => there && onOpenChange(true)) },
			});
			return;
		}
		// The next time the panel opens it offers to play the video or to try again.
		if (state.status !== "done") return void toast.error(t("export.videoCheck.failed"), { description: kept.saved });
		toast.success(videoCheckSummary(t, state.check, kept.sound), { description: kept.saved });
		setFinished(null);
	});
	const { state: checked } = videoCheck;
	const keepsFinished = checked?.status === "running" || (checked?.status === "done" && checked.check.findings.length > 0);
	useEffect(() => {
		isOpen.current = open;
		if (!open && !keepsFinished) setFinished(null);
	}, [open]);
	// The file stays on disk while the Done view can play or check it.
	useEffect(() => () => kept?.release(), [kept]);
	const projectId = activeProject?.metadata.id;
	useEffect(() => () => setFinished(null), [projectId]);
	const currentScenes = useEditor((e) => (finished ? e.scenes.getScenes() : null));
	const failed = !!exportResult && !exportResult.success;
	// What the person chose to save a scene of pictures and text as, when not what it opens on.
	const [savedAs, setSavedAs] = useState<{ sceneId: string; picture: boolean } | null>(null);
	// Export again, or a video instead of a picture: the settings come with focus on Export.
	const exportButton = useRef<HTMLButtonElement>(null);
	const focusExport = useRef(false);
	useEffect(() => {
		if (finished || !focusExport.current) return;
		focusExport.current = false;
		exportButton.current?.focus();
	}, [finished, savedAs]);
	// A scene of pictures and text can be saved as a picture: it opens on that when nothing in it moves.
	const pictureScene = useEditor((e) => (open && !isExporting ? e.scenes.getScenes().find(({ id }) => id === exportSceneId(e)) : undefined));
	const assets = useEditor((e) => e.media.getAssets());
	const picture = useMemo(() => (pictureScene ? pictureSpan(pictureScene.tracks, assets) : null), [pictureScene, assets]);
	const asPicture = picture && (savedAs && savedAs.sceneId === pictureScene?.id ? savedAs.picture : !picture.moves) ? picture : null;
	const hasSampleWords = !!asPicture && !!pictureScene?.tracks.overlay.some((track) => track.type === "text" && !track.hidden
		&& track.elements.some(({ params, hidden }) => !hidden && (params.content === t("cover.line1") || params.content === t("cover.line2"))));
	// In and Out on the timeline to export can be the part to export; it opens on the whole timeline.
	const allMarks = useRangeMarksStore((state) => state.marks);
	const marks = useEditor((e) => marksOf(allMarks, exportSceneId(e)));
	const [partChosen, setPartChosen] = useState(false);
	useEffect(() => {
		if (!marks) setPartChosen(false);
	}, [marks]);
	const total = useEditor((e) => {
		// Inside a compound clip too, the whole timeline around it is exported.
		const scene = e.scenes.getScenes().find(({ id }) => id === exportSceneId(e));
		return scene ? calculateTotalDuration({ tracks: scene.tracks }) : e.timeline.getTotalDuration();
	});
	const projectFps = activeProject?.settings.fps;
	const marked = useMemo(() => {
		const range = marks && projectFps ? exportPart({ range: { start: marks.in, end: marks.out }, total, fps: projectFps }) : null;
		return range === "empty" ? null : range;
	}, [marks, projectFps, total]);
	const soundOnly = format === "wav";
	const markedPart = partChosen ? marked : null;
	// A timeline whose first picture comes later: whether the video starts empty or at that picture.
	const [startKept, setStartKept] = useState<{ sceneId: string; keep: boolean } | null>(null);
	const emptyBefore = useMemo(() => (pictureScene && !markedPart && !soundOnly ? startCut(editor, startKept) : null), [editor, pictureScene, assets, projectFps, markedPart, soundOnly, startKept]);
	const part = markedPart ?? emptyBefore?.range ?? null;
	// A failed export tried again makes the same part; `named` puts it in the file name.
	const lastPart = useRef<{ range: ExportRange | null; named: boolean }>({ range: null, named: false });
	const allChecks = useExportChecks(open && !isExporting && !failed && !finished, part);
	// A video without sound (a GIF, or audio turned off) has no word to cut off.
	const heard = soundOnly || (format !== "gif" && shouldIncludeAudio);
	const checks = allChecks && (soundOnly ? allChecks.filter(({ kind }) => SOUND_CHECKS.has(kind)) : heard ? allChecks : allChecks.filter(({ kind }) => kind !== "cut-word"));
	// What can be wrong with a picture: not its gaps and words, nor what an app's buttons would cover in a video.
	const pictureChecks = allChecks?.filter(({ kind }) => kind !== "gap" && kind !== "empty-end" && kind !== "cut-word" && kind !== "text-under-buttons");
	// The full quality of an online video is still on its way: the export can start once it is in.
	const fullComing = useFullVersions(isFullVersionComing);
	const [waits, setWaits] = useState<{ sceneId?: string } | null>(null);
	useEffect(() => () => setWaits(null), [projectId]);
	useEffect(() => {
		if (!waits || fullComing) return;
		setWaits(null);
		if (useFullVersions.getState().items.some(({ state }) => state === "failed")) toast.error(t("fullVersion.failed"));
		// Another scene was opened meanwhile: that one was not asked for.
		else if (waits.sceneId !== exportSceneId(editor)) toast(t("export.fullReady"));
		else void handleExport();
	}, [waits, fullComing]);
	// Where the running export's pace starts, and the time it still needs from there.
	const paceStart = useRef<ExportPaceStart | null>(null);
	const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
	const continuing = stage?.kind === "continuing";
	useEffect(() => {
		const next = nextExportPace(paceStart.current, { isExporting, continuing, now: performance.now(), progress });
		paceStart.current = next.start;
		setSecondsLeft(next.secondsLeft);
	}, [isExporting, continuing, progress]);
	const summary = canvas && activeProject
		? exportSettingsSummary(t, { canvas, size, fps: activeProject.settings.fps, format, quality, includeAudio: shouldIncludeAudio })
		: null;
	// A GIF's width is at most the canvas's: a width chosen for a wider canvas is the widest offered here.
	const gifWidths = canvas ? gifWidthChoices(canvas.width) : [];
	const gif: GifOptions = canvas ? { ...chosenGif, width: offeredGifWidth(canvas.width, chosenGif.width) } : chosenGif;
	const seconds = (part ? part.end - part.start : total) / TICKS_PER_SECOND;
	const gifSummary = canvas && format === "gif" ? gifSettingsSummary(t, { canvas, gif, seconds }) : null;
	const summaryLine = soundOnly ? t("export.summarySound", { length: formatTime(seconds) })
		: [format === "gif" ? gifSummary?.line : summary?.line, part && formatTime(seconds)].filter(Boolean).join(" · ");
	const partTimes = marked && { from: formatTime(marked.start / TICKS_PER_SECOND), to: formatTime(marked.end / TICKS_PER_SECOND), length: formatTime((marked.end - marked.start) / TICKS_PER_SECOND) };

	const handleExport = async ({
		allowMissing = false,
		retryResult,
		restoreMissingMedia = false,
	}: {
		allowMissing?: boolean;
		retryResult?: ExportResult;
		restoreMissingMedia?: boolean;
	} = {}) => {
		if (!activeProject) return;
		// Read now: a panel closed while it waited for the full quality keeps no scene.
		if (!retryResult) lastPart.current = markedPart ? { range: markedPart, named: true } : { range: soundOnly ? null : startCut(editor, startKept)?.range ?? null, named: false };
		const { range, named } = lastPart.current;
		// The timeline as it is rendered: the styles of its text are kept once the video is done.
		const rendered = {
			scenes: editor.scenes.getScenes(),
			sceneId: editor.scenes.getCompoundPath()[0]?.sceneId ?? editor.scenes.getActiveSceneOrNull()?.id,
			base: t("export.renderPresetName", { project: activeProject.metadata.name }),
		};

		const result = await editor.project.export({
			retryResult,
			restoreMissingMedia,
			options: format === "gif"
				? { format, quality, includeAudio: false, allowMissing, gif, ...(range && { range }), ...(pace === "gentle" ? { pace } : {}) }
				: soundOnly
				? { format, quality, includeAudio: true, allowMissing, ...(range && { range }), ...(loudness !== undefined ? { loudness } : {}) }
				: {
					format,
					quality,
					fps: activeProject.settings.fps,
					includeAudio: shouldIncludeAudio,
					allowMissing,
					...(range && { range }),
					...(size ? { size } : {}),
					...(shouldIncludeAudio && loudness !== undefined ? { loudness } : {}),
					...(pace === "gentle" ? { pace } : {}),
				},
		});

		if (result.cancelled) {
			const percent = keptPercent(result);
			if (percent !== undefined) toast(t("export.stopped"), { description: t("export.kept", { percent }) });
			if (editor.project.getExportState().result === result) editor.project.clearExportState();
			return;
		}

		if (result.success && result.file) {
			const extension = getExportFileExtension({ format });
			// The version that was rendered: another one can have been opened meanwhile.
			const exportedMix = mixOf(rendered.scenes, rendered.sceneId);
			const fileSize = format === "gif" && canvas ? gifSourceSize(canvas, gif.width) : size;
			const filename = exportFileName({
				project: activeProject.metadata.name, mix: exportedMix && !exportedMix.isMain ? exportedMix.name : undefined,
				part: range && named ? partFileLabel(range) : undefined, canvas: soundOnly ? undefined : canvas, size: fileSize, extension,
			});
			// Only "Export without missing media" allows missing media, after a failure that listed them.
			const skipped = allowMissing ? retryResult?.missingMedia?.length ?? 0 : 0;
			const saved = exportSavedMessage({ t, filename, skipped, gif: format === "gif", soundOnly });
			const loudnessLine = result.loudness
				? t("export.loudnessDone", { target: result.loudness.target, before: result.loudness.before ?? "-", after: result.loudness.after ?? "-" })
				: undefined;
			const credits = creditsOf(rendered.scenes, rendered.sceneId, editor.media.getAssets(), { audio: heard, picture: !soundOnly, part: range });
			// The open panel shows it (the Done view); a panel closed meanwhile says it in a message.
			const shown = isOpen.current;
			if (!shown) {
				toast.success(saved);
				if (loudnessLine) toast.success(loudnessLine);
				if (credits.lines.length) {
					toast(credits.lines.length === 1 ? t("export.creditsNeededOne") : t("export.creditsNeeded", { count: credits.lines.length }), {
						duration: 15000,
						action: { label: t("export.copyCredits"), onClick: () => void navigator.clipboard?.writeText(credits.lines.join("\n")).catch(() => undefined) },
					});
				}
			}
			const blob = result.file.slice(0, result.file.size, getExportMimeType({ format }));
			// The download reads the file from disk: it is removed a while later, not now (and not while the Done
			// view can still play it).
			downloadBlob({ blob, filename });
			const exported = result.file;
			const release = () => releaseExportFile({ file: exported, afterMs: DOWNLOAD_HOLD_MS });
			if (!shown) release();
			// The timeline of a finished video can be gone back to; one edited meanwhile is no longer that video's.
			if (rendered.scenes === editor.scenes.getScenes()) {
				void keepVersion({ editor, kind: "export", label: filename })
					.catch((error) => console.warn("No earlier version was kept of the export:", error));
			}
			if (rendered.sceneId && !soundOnly) {
				saveRenderPresets({ scenes: rendered.scenes, sceneId: rendered.sceneId, base: rendered.base })
					.then((count) => count > 0 && toast.success(t("export.renderPresetsSaved", { count })))
					.catch((error) => console.warn("Text styles of the render were not saved as presets:", error));
			}

			editor.project.clearExportState();
			if (shown) {
				setFinished({
					saved,
					loudness: loudnessLine,
					...(credits.lines.length && { credits }),
					...pageExtrasOf(rendered.scenes, rendered.sceneId, t("export.chaptersStart"), range),
					filename,
					file: blob,
					gif: format === "gif",
					sound: heard,
					soundOnly,
					from: (range?.start ?? 0) / TICKS_PER_SECOND,
					sceneId: rendered.sceneId,
					scenes: rendered.scenes,
					release,
				});
			}
		}
	};

	/** The scene opened, or null when that did not happen (the project closed meanwhile, or the scene is gone). */
	const openScene = async (sceneId: string | undefined): Promise<TScene | null> => {
		if (sceneId && editor.scenes.getActiveSceneOrNull()?.id !== sceneId) {
			await editor.scenes.switchToScene({ sceneId }).catch(() => {});
		}
		const scene = editor.scenes.getActiveSceneOrNull();
		return scene && (!sceneId || scene.id === sceneId) ? scene : null;
	};

	// Go there: the exported scene at the finding, its clip selected, with the panel closed to see it.
	const goThere = async ({ at, elementId }: { at: number; elementId?: string }, sceneId = exportSceneId(editor)) => {
		onOpenChange(false);
		const scene = await openScene(sceneId);
		// Without the scene the time would be another one's.
		if (!scene) return;
		if (elementId) {
			const track = [...scene.tracks.overlay, scene.tracks.main, ...scene.tracks.audio]
				.find((candidate) => candidate.elements.some(({ id }) => id === elementId));
			if (track) editor.selection.setSelectedElements({ elements: [{ trackId: track.id, elementId }] });
		}
		editor.playback.seek({ time: mediaTimeFromSeconds({ seconds: at }) });
		editor.playback.revealPlayhead();
	};

	// Make another clip: a new empty scene with the exported one's frame, so the recording and its words are already there.
	const makeAnother = async () => {
		const sceneId = exportSceneId(editor), scenes = editor.scenes.getScenes();
		if (!sceneId) return;
		onOpenChange(false);
		const command = new CopyMixCommand(sceneId, nextClipName((number) => t("mixes.clipName", { number }), scenes), true);
		editor.command.execute({ command });
		const id = command.getMixId();
		if (!id) return;
		await editor.scenes.switchToScene({ sceneId: id }).catch((error) => console.error("Failed to switch scene:", error));
		toast.success(t("mixes.copied", { name: editor.scenes.getActiveSceneOrNull()?.name ?? "" }), { description: t("mixes.clipDetail") });
	};

	const handleRetry = async () => {
		if (!exportResult) return;
		setIsRetrying(true);
		try {
			await restartGraphicsFor(exportResult);
			await handleExport({ retryResult: exportResult, restoreMissingMedia: true });
		} finally {
			setIsRetrying(false);
		}
	};

	const handleCancel = () => {
		editor.project.cancelExport();
	};

	return (
		<PopoverContent
			aria-label={finished
				? t(doneTitle(finished))
				: t(isExporting ? "export.exporting" : "export.project")}
			className="bg-background flex max-h-(--radix-popover-content-available-height) w-80 max-w-[calc(100vw-1rem)] flex-col overflow-y-auto p-0"
			onInteractOutside={(event) => {
				if (keepsExportPanelOpen(event.target)) event.preventDefault();
			}}
		>
			{exportResult && !exportResult.success ? (
				<ExportError
					result={exportResult}
					isRetrying={isRetrying}
					onRetry={handleRetry}
					onBack={() => editor.project.clearExportState()}
					onAllowMissing={() => handleExport({ allowMissing: true, retryResult: exportResult })}
				/>
			) : finished ? (
				<ExportDone
					finished={finished}
					onAgain={() => { focusExport.current = true; setFinished(null); }}
					onAnother={() => void makeAnother()}
					check={finished.gif || finished.soundOnly ? null : (
						<VideoCheckSection
							state={checked}
							sound={finished.sound}
							edited={currentScenes !== finished.scenes}
							onStart={() => void videoCheck.start()}
							onCancel={videoCheck.cancel}
							onGoThere={({ at }) => void goThere({ at: at + finished.from }, finished.sceneId)}
						/>
					)}
				/>
			) : asPicture && pictureScene && canvas && activeProject ? (
				<ExportPicture
					canvas={canvas}
					span={asPicture}
					note={hasSampleWords ? t("export.picture.sampleText") : undefined}
					fileName={exportFileName({ project: activeProject.metadata.name, mix: pictureScene.isMain ? undefined : pictureScene.name, canvas, extension: ".png" })}
					onAsVideo={() => { focusExport.current = true; setSavedAs({ sceneId: pictureScene.id, picture: false }); }}
					onSaved={() => onOpenChange(false)}
				>
					{!!pictureChecks?.length && <ExportChecks checks={pictureChecks} onGoThere={(check) => void goThere(check)} />}
				</ExportPicture>
			) : (
				<>
					<div className="flex shrink-0 items-center justify-between p-3 border-b">
						<h3 className="font-medium text-sm">
							{t(isExporting ? "export.exporting" : "export.project")}
						</h3>
					</div>

					{/* On a short screen (a phone on its side) the settings scroll; the title and Export stay in view. */}
					<div className="flex min-h-0 flex-col gap-4">
						{!isExporting && (
							<>
								<div className="flex min-h-0 flex-col overflow-y-auto">
									{checks && <ExportChecks checks={checks} onGoThere={(check) => void goThere(check)} />}
									{partTimes && (
										<Section collapsible defaultOpen showTopBorder={false}>
											<SectionHeader>
												<TitleWithValue title={t("export.range")} value={markedPart ? `${partTimes.from}–${partTimes.to}` : t("export.rangeWhole")} />
											</SectionHeader>
											<SectionContent>
												<RadioGroup
													aria-label={t("export.range")}
													data-export-range=""
													value={markedPart ? "part" : "all"}
													onValueChange={(value) => setPartChosen(value === "part")}
												>
													<div className="flex items-center space-x-2">
														<RadioGroupItem value="all" id="range-all" />
														<Label htmlFor="range-all">{t("export.rangeAll", { length: formatTime(total / TICKS_PER_SECOND) })}</Label>
													</div>
													<div className="flex items-center space-x-2">
														<RadioGroupItem value="part" id="range-part" />
														<Label htmlFor="range-part">{t("export.rangePart", partTimes)}</Label>
													</div>
												</RadioGroup>
											</SectionContent>
										</Section>
									)}
									{emptyBefore && (
										<Section collapsible defaultOpen showTopBorder={false}>
											<SectionHeader>
												<TitleWithValue title={t("export.start")} value={t(emptyBefore.keep ? "export.startEmpty" : "export.startPicture")} />
											</SectionHeader>
											<SectionContent>
												<div className="flex items-center space-x-2">
													<Checkbox
														id="export-empty-start"
														checked={emptyBefore.keep}
														onCheckedChange={(checked) => setStartKept({ sceneId: emptyBefore.sceneId, keep: !!checked })}
													/>
													<Label htmlFor="export-empty-start">
														{t("export.keepEmptyStart", { seconds: emptyBefore.seconds.toLocaleString(locale, { maximumFractionDigits: emptyBefore.seconds < 1 ? 2 : 1 }) })}
													</Label>
												</div>
												{emptyBefore.heard && <p className="text-muted-foreground mt-2 text-xs">{t("export.emptyStartSound")}</p>}
											</SectionContent>
										</Section>
									)}
									<Section
										collapsible
										defaultOpen={false}
										showTopBorder={false}
									>
										<SectionHeader>
											<TitleWithValue title={t("export.format")} value={FORMAT_NAMES[format]} />
										</SectionHeader>
										<SectionContent>
											<RadioGroup
												aria-label={t("export.format")}
												value={format}
												onValueChange={(value) => {
													if (isExportFormat(value)) {
														setFormat(value);
													}
												}}
											>
												<div className="flex items-center space-x-2">
													<RadioGroupItem value="mp4" id="mp4" />
													<Label htmlFor="mp4">
														{t("export.mp4")}
													</Label>
												</div>
												<div className="flex items-center space-x-2">
													<RadioGroupItem value="webm" id="webm" />
													<Label htmlFor="webm">
														{t("export.webm")}
													</Label>
												</div>
												<div className="flex items-center space-x-2">
													<RadioGroupItem value="gif" id="gif" />
													<Label htmlFor="gif">
														{t("export.gif")}
													</Label>
												</div>
												<div className="flex items-center space-x-2">
													<RadioGroupItem value="wav" id="wav" />
													<Label htmlFor="wav">
														{t("export.wav")}
													</Label>
												</div>
											</RadioGroup>
										</SectionContent>
									</Section>

									{format === "gif" ? (
										<Section collapsible defaultOpen>
											<SectionHeader>
												<TitleWithValue title={t("export.gifSettings")} value={gifSummary ? `${gifSummary.size} · ${gifSummary.fps} fps` : ""} />
											</SectionHeader>
											<SectionContent>
												<div className="flex flex-col gap-3">
													<RadioGroup
														aria-label={t("export.gifWidth")}
														value={String(gif.width)}
														onValueChange={(value) => setGif({ width: Number(value) })}
													>
														<p className="text-muted-foreground text-xs">{t("export.gifWidth")}</p>
														{canvas && gifWidths.map((width) => {
															const frame = gifFrameSize(canvas, width);
															return (
																<div key={width} className="flex items-center space-x-2">
																	<RadioGroupItem value={String(width)} id={`gif-width-${width}`} />
																	<Label htmlFor={`gif-width-${width}`}>{`${frame.width} × ${frame.height}`}</Label>
																</div>
															);
														})}
													</RadioGroup>
													<RadioGroup
														aria-label={t("export.gifFrameRate")}
														value={String(gif.fps)}
														onValueChange={(value) => setGif({ fps: Number(value) })}
													>
														<p className="text-muted-foreground text-xs">{t("export.gifFrameRate")}</p>
														{GIF_FRAME_RATES.map((fps) => (
															<div key={fps} className="flex items-center space-x-2">
																<RadioGroupItem value={String(fps)} id={`gif-fps-${fps}`} />
																<Label htmlFor={`gif-fps-${fps}`}>{`${fps} fps`}</Label>
															</div>
														))}
													</RadioGroup>
													<RadioGroup
														aria-label={t("export.gifColors")}
														value={gif.colors}
														onValueChange={(value) => {
															const colors = GIF_COLOR_MODES.find((mode) => mode === value);
															if (colors) setGif({ colors });
														}}
													>
														<p className="text-muted-foreground text-xs">{t("export.gifColors")}</p>
														{GIF_COLOR_MODES.map((colors) => (
															<div key={colors} className="flex items-center space-x-2">
																<RadioGroupItem value={colors} id={`gif-colors-${colors}`} />
																<Label htmlFor={`gif-colors-${colors}`}>{t(GIF_COLOR_NAMES[colors])}</Label>
															</div>
														))}
													</RadioGroup>
													<div className="flex items-center space-x-2">
														<Checkbox id="gif-loop" checked={gif.loop} onCheckedChange={(checked) => setGif({ loop: !!checked })} />
														<Label htmlFor="gif-loop">{t("export.gifLoop")}</Label>
													</div>
													<p className="text-muted-foreground text-xs">{t("export.gifNoSound")}</p>
													{gifSummary && gifSummary.bytes > LARGE_GIF_BYTES && (
														<p data-export-gif-large className="text-xs text-amber-600 dark:text-amber-400">{t("export.gifLarge", { megabytes: gifSummary.megabytes })}</p>
													)}
												</div>
											</SectionContent>
										</Section>
									) : (
										<>
										{!soundOnly && <Section collapsible defaultOpen={false}>
											<SectionHeader>
												<TitleWithValue title={t("export.quality")} value={t(QUALITY_NAMES[quality])} />
											</SectionHeader>
											<SectionContent>
												<RadioGroup
													aria-label={t("export.quality")}
													value={quality}
													onValueChange={(value) => {
														if (isExportQuality(value)) {
															setQuality(value);
														}
													}}
												>
													<div className="flex items-center space-x-2">
														<RadioGroupItem value="low" id="low" />
														<Label htmlFor="low">{t("export.low")}</Label>
													</div>
													<div className="flex items-center space-x-2">
														<RadioGroupItem value="medium" id="medium" />
														<Label htmlFor="medium">{t("export.medium")}</Label>
													</div>
													<div className="flex items-center space-x-2">
														<RadioGroupItem value="high" id="high" />
														<Label htmlFor="high">{t("export.high")}</Label>
													</div>
													<div className="flex items-center space-x-2">
														<RadioGroupItem value="very_high" id="very_high" />
														<Label htmlFor="very_high">
															{t("export.veryHigh")}
														</Label>
													</div>
												</RadioGroup>
											</SectionContent>
										</Section>}

										{!soundOnly && canvas && resolutions.length > 0 && (
											<Section collapsible defaultOpen={false}>
												<SectionHeader>
													<TitleWithValue title={t("export.resolution")} value={summary?.size ?? ""} />
												</SectionHeader>
												<SectionContent>
													<RadioGroup
														aria-label={t("export.resolution")}
														value={size ? String(size) : "project"}
														onValueChange={(value) => setSize(value === "project" ? undefined : Number(value))}
													>
														<div className="flex items-center space-x-2">
															<RadioGroupItem value="project" id="resolution-project" />
															<Label htmlFor="resolution-project">
																{t("export.resolutionProject", { width: canvas.width, height: canvas.height })}
															</Label>
														</div>
														{resolutions.map(({ size: choice, label, width, height }) => (
															<div key={choice} className="flex items-center space-x-2">
																<RadioGroupItem value={String(choice)} id={`resolution-${choice}`} />
																<Label htmlFor={`resolution-${choice}`}>
																	{t("export.resolutionLarger", { label, width, height })}
																</Label>
															</div>
														))}
													</RadioGroup>
												</SectionContent>
											</Section>
										)}

										<Section collapsible defaultOpen={false}>
											<SectionHeader>
												<TitleWithValue title={t("export.audio")} value={heard && loudness !== undefined ? t("export.audioLoudness", { target: loudness }) : t(heard ? "export.audioOn" : "export.audioOff")} />
											</SectionHeader>
											<SectionContent>
												{!soundOnly && <div className="flex items-center space-x-2">
													<Checkbox
														id="include-audio"
														checked={shouldIncludeAudio}
														onCheckedChange={(checked) =>
															setShouldIncludeAudio(!!checked)
														}
													/>
													<Label htmlFor="include-audio">
														{t("export.includeAudio")}
													</Label>
												</div>}
												<RadioGroup
													aria-label={t("export.loudness")}
													className={soundOnly ? undefined : "mt-3"}
													disabled={!heard}
													value={loudness === undefined ? "mix" : String(loudness)}
													onValueChange={(value) => setLoudness(value === "mix" ? undefined : Number(value))}
												>
													<p className="text-muted-foreground text-xs">{t("export.loudness")}</p>
													{[["mix", t("export.loudnessMix")] as const, ...EXPORT_LOUDNESS_TARGETS.map((target) => [String(target), t(LOUDNESS_NAMES[target])] as const)].map(([value, label]) => (
														<div key={value} className="flex items-center space-x-2">
															<RadioGroupItem value={value} id={`loudness-${value}`} />
															<Label htmlFor={`loudness-${value}`}>{label}</Label>
														</div>
													))}
												</RadioGroup>
											</SectionContent>
										</Section>
										</>
									)}
								</div>

								<div className="flex shrink-0 flex-col gap-2 p-3 pt-0">
									{/* Exactly what will be written, also when there is no other size to choose. */}
									{summaryLine && <p data-export-summary className="text-muted-foreground text-center font-mono text-xs">{summaryLine}</p>}
									{/* The pause after each frame leaves the graphics card to the preview and other programs. */}
									{!soundOnly && <div className="flex items-start gap-2">
										<Checkbox
											id="export-gentle"
											className="mt-0.5"
											checked={pace === "gentle"}
											onCheckedChange={(checked) => choose({ pace: checked ? "gentle" : "fast" })}
											aria-describedby="export-gentle-hint"
										/>
										<div className="grid gap-0.5">
											<Label htmlFor="export-gentle">{t("export.gentle")}</Label>
											<p id="export-gentle-hint" className="text-muted-foreground text-xs">{t("export.gentleHint")}</p>
										</div>
									</div>}
									{otherExportRunning && (
										<p className="text-muted-foreground text-xs">
											{t("export.otherRunning")}
										</p>
									)}
									{waits ? (
										<div data-export-waits="" className="bg-accent flex items-center gap-2 rounded-md px-3 py-2">
											<Spinner className="size-4 shrink-0" />
											<p role="status" className="min-w-0 flex-1 text-xs">{t("export.fullWaiting")}</p>
											<Button variant="ghost" size="sm" onClick={() => setWaits(null)}>{t("common.cancel")}</Button>
										</div>
									) : fullComing && checks?.some(({ kind }) => kind === "light") && (
										<Button variant="secondary" className="h-auto min-h-9 w-full whitespace-normal" disabled={otherExportRunning} onClick={() => setWaits({ sceneId: exportSceneId(editor) })}>
											{t("export.whenFull")}
										</Button>
									)}
									<Button
										ref={exportButton}
										onClick={() => { setWaits(null); void handleExport(); }}
										className="w-full gap-2"
										disabled={otherExportRunning}
									>
										<Download className="size-4" />
										{t(checks?.length ? "export.anyway" : "export.action")}
									</Button>
									{picture && pictureScene && (
										<Button variant="link" className="h-auto w-full whitespace-normal py-1 text-xs" onClick={() => setSavedAs({ sceneId: pictureScene.id, picture: true })}>
											{t("export.picture.title")}
										</Button>
									)}
								</div>
							</>
						)}

						{isExporting && (
							<div className="space-y-4 p-3">
								<div className="flex flex-col gap-2">
									<div className="flex items-center justify-between text-center">
										<p className="text-muted-foreground text-sm">
											{measured ? `${Math.round(progress * 100)}%` : null}
										</p>
										{secondsLeft !== null && stage?.kind !== "making-gif" && (
											<p className="text-muted-foreground text-sm">{exportTimeLeftMessage({ t, seconds: secondsLeft })}</p>
										)}
									</div>
									<Progress value={measured ? progress * 100 : null} aria-label={t("export.exporting")} className="w-full" />
									{/* Always there, so a screen reader hears each new stage. */}
									<p role="status" data-export-stage="" className="text-sm empty:hidden">{stageMessage ?? ""}</p>
									{/* On a touch device another app or the screen turning off pauses the page, and the export with it. */}
									<p className="text-muted-foreground text-xs">{t(isCoarsePointer() ? "export.keepPageOpen" : "export.keepsRunning")}</p>
								</div>

								<Button
									variant="outline"
									className="w-full rounded-md"
									onClick={handleCancel}
								>
									{t("common.cancel")}
								</Button>
							</div>
						)}
					</div>
				</>
			)}
		</PopoverContent>
	);
}

/** What a finding says, with its time on the timeline. */
export function exportCheckMessage(t: ReturnType<typeof useI18n>["t"], check: ExportCheck): string {
	const time = formatTime(check.at);
	switch (check.kind) {
		case "offline": return t("export.check.offline", { time });
		case "light": return t("export.check.light", { time });
		case "gap": return t("export.check.gap", { time });
		case "empty-end": return t("export.check.emptyEnd", { time });
		case "cut-word": return t("export.check.cutWord", { time });
		case "review": return t("export.check.review", { time });
		case "rejected": return t("export.check.rejected", { time });
		case "text-outside": return t("export.check.textOutside", { time });
		case "text-at-edge": return t("export.check.textAtEdge", { time });
		case "text-under-buttons": return t("export.check.textUnderButtons", { time });
	}
}

/** The check before export: each finding with its time and Go there. Advice only; Export stays open. */
export function ExportChecks({ checks, onGoThere }: { checks: ExportCheck[]; onGoThere: (check: ExportCheck) => void }) {
	const { t } = useI18n();
	/** The media, word or note a finding is about. */
	const about = (check: ExportCheck) =>
		check.kind === "offline" || check.kind === "light" ? check.name : check.kind === "cut-word" ? `“${check.word}”` : check.kind === "review" || check.kind === "rejected" ? check.note : "";
	return (
		<Section collapsible defaultOpen={checks.length > 0} showTopBorder={false}>
			<SectionHeader>
				<TitleWithValue title={t("export.check.title")} value={checks.length ? String(checks.length) : t("export.check.clearShort")} />
			</SectionHeader>
			<SectionContent>
				{checks.length === 0 ? (
					<p data-export-checks="" className="text-muted-foreground text-xs">{t("export.check.clear")}</p>
				) : (
					<FindingList rows={checks.map((check) => ({
						key: `${check.kind}-${check.at}-${"elementId" in check ? check.elementId : ""}`,
						kind: check.kind,
						message: exportCheckMessage(t, check),
						about: about(check),
						onGoThere: () => onGoThere(check),
					}))} />
				)}
			</SectionContent>
		</Section>
	);
}

/** What a finished export is called. */
const doneTitle = ({ gif, soundOnly }: Pick<FinishedExport, "gif" | "soundOnly">): StaticMessageKey =>
	soundOnly ? "export.doneSound" : gif ? "export.doneGif" : "export.done";

/** The Done view: the video is ready, Play shows the file just made, `check` looks through it, Export again goes back to the settings, and Make another clip starts an empty one. */
export function ExportDone({ finished, check, onAgain, onAnother }: { finished: FinishedExport; check: ReactNode; onAgain: () => void; onAnother: () => void }) {
	const { t } = useI18n();
	const [url, setUrl] = useState<string | null>(null);
	const play = useRef<HTMLButtonElement>(null);
	const player = useRef<HTMLVideoElement & HTMLAudioElement>(null);
	// The Export button that had focus is gone: the first action takes it.
	useEffect(() => {
		play.current?.focus();
	}, []);
	useEffect(() => () => {
		if (url) URL.revokeObjectURL(url);
	}, [url]);
	return (
		<div className="flex flex-col gap-3 p-3" data-export-done="">
			<h3 className="font-medium text-sm">{t(doneTitle(finished))}</h3>
			<p className="text-muted-foreground text-xs break-all">{finished.saved}</p>
			{finished.loudness && <p className="text-muted-foreground text-xs">{finished.loudness}</p>}
			{finished.credits && <ExportCreditList credits={finished.credits} />}
			{finished.subtitles && <ExportSubtitles lines={finished.subtitles} filename={finished.filename} />}
			{finished.chapters && <ExportChapters chapters={finished.chapters} />}
			{url && (finished.gif
				? <img src={url} alt={finished.saved} className="max-h-[50dvh] w-full rounded-md bg-black object-contain" />
				: finished.soundOnly
				? <audio ref={player} src={url} controls autoPlay className="w-full" />
				: <video ref={player} src={url} controls autoPlay playsInline className="max-h-[50dvh] w-full rounded-md bg-black object-contain" />)}
			<div className="flex gap-2">
				<Button
					ref={play}
					variant="outline"
					className="flex-1 gap-2"
					onClick={() => {
						// Once shown, Play plays it again from the start (focus stays here).
						if (!url) setUrl(URL.createObjectURL(finished.file));
						else if (player.current) {
							player.current.currentTime = 0;
							void player.current.play().catch(() => {});
						}
					}}
				>
					<Play className="size-4" />
					{t("export.play")}
				</Button>
				<Button variant="outline" className="flex-1 gap-2" onClick={onAgain}>
					<RotateCcw className="size-4" />
					{t("export.again")}
				</Button>
			</div>
			{check}
			<Button className="gap-2" title={t("export.anotherHint")} onClick={onAnother} data-export-another="">
				<Plus className="size-4" />
				{t("export.another")}
			</Button>
		</div>
	);
}

/** The credit lines the video's sounds ask for, ready to copy into its description. */
function ExportCreditList({ credits }: { credits: ExportCredits }) {
	const { t } = useI18n();
	const [copied, setCopied] = useState(false);
	const text = credits.lines.join("\n");
	return (
		<div className="flex flex-col gap-2 rounded-md border p-2" data-export-credits="">
			<p className="text-xs font-medium">{t("export.credits")}</p>
			<p className="text-muted-foreground text-xs">{t("export.creditsHint")}</p>
			<textarea
				readOnly
				aria-label={t("export.credits")}
				value={text}
				rows={Math.min(4, credits.lines.length + 1)}
				className="bg-muted/40 w-full resize-none rounded-sm p-1.5 text-xs"
				onFocus={(event) => event.currentTarget.select()}
			/>
			{credits.shareAlike && <p className="text-xs text-amber-600 dark:text-amber-400">{t("export.creditsShareAlike")}</p>}
			<Button
				variant="outline"
				size="sm"
				className="gap-2"
				data-copy-credits=""
				onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => undefined)}
			>
				{copied ? <Check className="size-4" /> : <Copy className="size-4" />}
				{t(copied ? "export.creditsCopied" : "export.copyCredits")}
			</Button>
		</div>
	);
}

/** The captions as a subtitle file, for a video page's closed captions and translations. */
function ExportSubtitles({ lines, filename }: { lines: SubtitleLine[]; filename: string }) {
	const { t } = useI18n();
	const download = (format: SubtitleFormat) => downloadBlob({
		blob: new Blob([subtitleFile(lines, format)], { type: format === "srt" ? "application/x-subrip" : "text/vtt" }),
		filename: `${filename.replace(/\.[^.]+$/, "")}.${format}`,
	});
	return (
		<div className="flex flex-col gap-2 rounded-md border p-2" data-export-subtitles="">
			<p className="text-xs font-medium">{t("export.subtitles")}</p>
			<p className="text-muted-foreground text-xs">{t("export.subtitlesHint")}</p>
			<div className="flex gap-2">
				{SUBTITLE_FORMATS.map((format) => (
					<Button key={format} variant="outline" size="sm" className="flex-1 gap-2" data-subtitles={format} onClick={() => download(format)}>
						<Download className="size-4" />
						.{format}
					</Button>
				))}
			</div>
		</div>
	);
}

/** The chapter lines the timeline's `Chapter:` notes give, ready to copy into the video's description. */
function ExportChapters({ chapters }: { chapters: { text: string; warnings: string[] } }) {
	const { t } = useI18n();
	const [copied, setCopied] = useState(false);
	return (
		<div className="flex flex-col gap-2 rounded-md border p-2" data-export-chapters="">
			<p className="text-xs font-medium">{t("export.chapters")}</p>
			<p className="text-muted-foreground text-xs">{t("export.chaptersHint")}</p>
			<textarea
				readOnly
				aria-label={t("export.chapters")}
				value={chapters.text}
				rows={Math.min(6, chapters.text.split("\n").length + 1)}
				className="bg-muted/40 w-full resize-none rounded-sm p-1.5 text-xs"
				onFocus={(event) => event.currentTarget.select()}
			/>
			{chapters.warnings.length > 0 && <p className="text-xs text-amber-600 dark:text-amber-400">{t("export.chaptersRules")}</p>}
			<Button
				variant="outline"
				size="sm"
				className="gap-2"
				data-copy-chapters=""
				onClick={() => void navigator.clipboard?.writeText(chapters.text).then(() => setCopied(true), () => undefined)}
			>
				{copied ? <Check className="size-4" /> : <Copy className="size-4" />}
				{t(copied ? "export.creditsCopied" : "export.copyChapters")}
			</Button>
		</div>
	);
}

export function ExportError({
	result,
	isRetrying,
	onRetry,
	onBack,
	onAllowMissing,
}: {
	result: ExportResult;
	isRetrying: boolean;
	onRetry: () => void;
	onBack: () => void;
	onAllowMissing: () => void;
}) {
	const { t } = useI18n();
	const [copied, setCopied] = useState(false);
	const [copyBlocked, setCopyBlocked] = useState(false);
	// Size, dimension and encoder errors repeat on every try: the way on is other settings.
	const canRetry = exportRetryHelps(result);
	// The Export or Cancel button that had focus is gone: focus goes to the main action, inside the popover.
	const mainRef = useRef<HTMLButtonElement>(null);
	useEffect(() => { mainRef.current?.focus(); }, [canRetry]);
	const error = result.error || t("export.unknownError");
	const keptShare = keptPercent(result);
	const missingMedia = result.missingMedia ?? [];
	const details = [error, ...missingMedia.map(({ name, error }) => `${name}: ${error}`)].join("\n");

	const handleCopy = async () => {
		try {
			// Missing on a plain-HTTP page (a phone opening the editor over the local network).
			if (!navigator.clipboard?.writeText) throw new Error("No clipboard");
			await navigator.clipboard.writeText(details);
			setCopied(true);
			setTimeout(() => setCopied(false), 1000);
		} catch {
			setCopyBlocked(true);
		}
	};

	return (
		<div className="space-y-4 p-3">
			<div role="alert" className="flex flex-col gap-1.5">
				<p className="text-destructive text-sm font-medium">{t("export.failed")}</p>
				<p className="text-muted-foreground break-words text-xs">{getExportErrorMessage(result, t)}</p>
				{keptShare !== undefined && <p className="text-xs">{t("export.kept", { percent: keptShare })}</p>}
				{missingMedia.length > 0 && (
					<ul className="text-muted-foreground max-h-24 list-disc space-y-1 overflow-y-auto pl-4 text-xs">
						{missingMedia.map(({ id, name }) => <li key={id}>{name}</li>)}
					</ul>
				)}
			</div>

			{copyBlocked && (
				<label className="flex flex-col gap-1 text-xs">
					<span className="text-muted-foreground">{t("export.copyBlocked")}</span>
					<textarea
						readOnly
						value={details}
						rows={3}
						className="bg-muted w-full resize-none rounded-sm p-2 font-mono text-xs"
						onFocus={(event) => event.currentTarget.select()}
					/>
				</label>
			)}
			<div className="flex gap-2">
				<Button
					variant="outline"
					size="sm"
					className="h-8 flex-1 text-xs"
					onClick={handleCopy}
				>
					{copied ? <Check className="text-constructive" /> : <Copy />}
					{t("export.copy")}
				</Button>
				{canRetry && (
					<Button
						ref={mainRef}
						variant="outline"
						size="sm"
						className="h-8 flex-1 text-xs"
						onClick={onRetry}
						disabled={isRetrying}
					>
						<RotateCcw />
						{t(isRetrying ? "export.retrying" : "export.retry")}
					</Button>
				)}
			</div>
			<Button
				ref={canRetry ? undefined : mainRef}
				variant={canRetry ? "outline" : "default"}
				size="sm"
				className="w-full text-xs"
				onClick={onBack}
			>
				{t("export.changeSettings")}
			</Button>
			{missingMedia.length > 0 && (
				<Button variant="outline" size="sm" className="h-auto min-h-9 w-full whitespace-normal text-xs" onClick={onAllowMissing} disabled={isRetrying}>
					{t("export.allowMissing")}
				</Button>
			)}
		</div>
	);
}

/**
 * A press that leaves the export panel open: in the app menu (language, theme, smooth scrubbing) or a
 * language switch, so the export controls and work in flight stay in view; or on a message, whose button can
 * be about the panel (on touch the press would close it after Show opened it).
 */
export function keepsExportPanelOpen(target: EventTarget | null): boolean {
	const element = target as Partial<Element> | null;
	return typeof element?.closest === "function" && element.closest("[data-language-switch], [data-app-menu], [data-sonner-toaster]") !== null;
}
