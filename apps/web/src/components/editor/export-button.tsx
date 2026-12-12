"use client";

import { useI18n } from "@/i18n/provider";
import { getExportErrorMessage } from "@/i18n/export-messages";
import { exportRetryHelps, restartGraphicsFor } from "@/export/retry";
import { useEffect, useRef, useState } from "react";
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
import { Check, Copy, Download, RotateCcw } from "lucide-react";
import {
	EXPORT_FORMAT_VALUES,
	EXPORT_QUALITY_VALUES,
	type ExportFormat,
	type ExportQuality,
} from "@/export";
import {
	Section,
	SectionContent,
	SectionHeader,
	SectionTitle,
} from "@/components/section";
import { useEditor } from "@/editor/use-editor";
import { EXPORT_LOUDNESS_TARGETS, useExportChoicesStore } from "@/export/choices-store";

const LOUDNESS_NAMES: Record<(typeof EXPORT_LOUDNESS_TARGETS)[number], StaticMessageKey> = {
	[-14]: "export.loudness14",
	[-16]: "export.loudness16",
};
import { DOWNLOAD_HOLD_MS, releaseExportFile } from "@/export/output-file";
import { downloadBlob } from "@/utils/browser";
import { isCoarsePointer } from "@/utils/platform";
import { toast } from "sonner";
import { saveRenderPresets } from "@/text/render-presets";

const FORMAT_NAMES: Record<ExportFormat, string> = { mp4: "MP4", webm: "WebM" };
const QUALITY_NAMES: Record<ExportQuality, StaticMessageKey> = {
	low: "export.qualityLow", medium: "export.qualityMedium", high: "export.qualityHigh", very_high: "export.qualityVeryHigh",
};

/**
 * Says that the video was handed to the browser as a download, and how many missing media it left
 * out. Without it a finished export only closes the panel, which looks like nothing happened when
 * the browser does not show its download (a phone's download bar is easy to miss).
 */
export function exportSavedMessage({ t, filename, skipped }: {
	t: ReturnType<typeof useI18n>["t"];
	filename: string;
	skipped: number;
}): string {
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
	const done = progress - start.progress;
	const elapsed = (now - start.time) / 1000;
	if (elapsed < 2 || done < 0.02 || progress >= 0.99) return null;
	return Math.max(1, Math.round((elapsed * (1 - progress)) / done));
}

/**
 * The panel's next reading of a running export, from the start it kept (`start`) and what the export says
 * now. The pace starts at the first progress the panel sees: work before any progress (measuring loudness)
 * does not count, and the panel can be closed and opened again partway. A finished export clears it, so
 * the next one starts afresh.
 */
export function nextExportPace(start: ExportPaceStart | null, { isExporting, now, progress }: {
	isExporting: boolean;
	now: number;
	progress: number;
}): { start: ExportPaceStart | null; secondsLeft: number | null } {
	if (!isExporting) return { start: null, secondsLeft: null };
	if (progress <= 0) return { start, secondsLeft: null };
	const from = start ?? { time: now, progress };
	return { start: from, secondsLeft: exportSecondsLeft({ start: from, now, progress }) };
}

/** The time left of an export, in seconds up to a minute and a half, then in minutes. */
export function exportTimeLeftMessage({ t, seconds }: { t: ReturnType<typeof useI18n>["t"]; seconds: number }): string {
	return seconds < 90
		? t("export.secondsLeft", { count: seconds })
		: t("export.minutesLeft", { count: Math.round(seconds / 60) });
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
		case "finalizing": return t("export.stage.finalizing");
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
					<div className="relative flex items-center gap-1.5 rounded-[0.6rem] bg-linear-270 from-[#2567EC] to-[#37B6F7] px-4 py-1 shadow-[0_1px_3px_0px_rgba(0,0,0,0.65)]">
						{isExporting && !isExportPopoverOpen && (
							// The button fills as the export goes, under its text: readable at a glance.
							<span
								aria-hidden="true"
								data-export-fill=""
								className="pointer-events-none absolute inset-0 z-20 origin-left rounded-[0.6rem] bg-white/30 transition-transform duration-300 ease-linear motion-reduce:transition-none"
								style={{ transform: `scaleX(${Math.min(1, Math.max(0, progress))})` }}
							/>
						)}
						<HugeiconsIcon icon={TransitionTopIcon} className="z-50 size-3.5" />
						<span className="z-50 text-[0.875rem]">{t("export.action")}</span>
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
						<div className="absolute top-0 left-0 z-10 flex size-full items-center justify-center rounded-[0.6rem] bg-linear-to-t from-white/0 to-white/50">
							<div className="absolute top-[0.08rem] z-50 h-[calc(100%-2px)] w-[calc(100%-2px)] rounded-[0.6rem] bg-linear-270 from-[#2567EC] to-[#37B6F7]"></div>
						</div>
					</div>
				</button>
			</PopoverTrigger>
			{hasProject && <ExportPopover onOpenChange={setIsExportPopoverOpen} />}
		</Popover>
	);
}

function ExportPopover({
	onOpenChange,
}: {
	onOpenChange: (open: boolean) => void;
}) {
	const { t } = useI18n();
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
	const { format, quality, includeAudio: shouldIncludeAudio, size: chosenSize, loudness, choose } = useExportChoicesStore();
	const setFormat = (format: ExportFormat) => choose({ format });
	const setQuality = (quality: ExportQuality) => choose({ quality });
	const setShouldIncludeAudio = (includeAudio: boolean) => choose({ includeAudio });
	const setSize = (size: number | undefined) => choose({ size });
	const setLoudness = (loudness: number | undefined) => choose({ loudness });
	// The frame of the Mix being exported (the open one).
	const canvas = useEditor((e) => e.project.getCanvasSizeOrNull()) ?? undefined;
	const resolutions = canvas ? exportResolutionChoices(canvas) : [];
	// A size chosen before the canvas grew past it no longer applies (the popover stays mounted).
	const size = offeredExportSize(canvas, chosenSize);
	const [isRetrying, setIsRetrying] = useState(false);
	// Where the running export's pace starts, and the time it still needs from there.
	const paceStart = useRef<ExportPaceStart | null>(null);
	const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
	useEffect(() => {
		const next = nextExportPace(paceStart.current, { isExporting, now: performance.now(), progress });
		paceStart.current = next.start;
		setSecondsLeft(next.secondsLeft);
	}, [isExporting, progress]);
	const summary = canvas && activeProject
		? exportSettingsSummary(t, { canvas, size, fps: activeProject.settings.fps, format, quality, includeAudio: shouldIncludeAudio })
		: null;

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
		// The timeline as it is rendered: the styles of its text are kept once the video is done.
		const rendered = {
			scenes: editor.scenes.getScenes(),
			sceneId: editor.scenes.getCompoundPath()[0]?.sceneId ?? editor.scenes.getActiveSceneOrNull()?.id,
			base: t("export.renderPresetName", { project: activeProject.metadata.name }),
		};

		const result = await editor.project.export({
			retryResult,
			restoreMissingMedia,
			options: {
				format,
				quality,
				fps: activeProject.settings.fps,
				includeAudio: shouldIncludeAudio,
				allowMissing,
				...(size ? { size } : {}),
				...(shouldIncludeAudio && loudness !== undefined ? { loudness } : {}),
			},
		});

		if (result.cancelled) {
			if (editor.project.getExportState().result === result) editor.project.clearExportState();
			return;
		}

		if (result.success && result.file) {
			const extension = getExportFileExtension({ format });
			const exportedMix = editor.project.getActiveMix();
			const filename = canvas
				? exportFileName({ project: activeProject.metadata.name, mix: exportedMix && !exportedMix.isMain ? exportedMix.name : undefined, canvas, size, extension })
				: `${activeProject.metadata.name}${extension}`;
			// Only "Export without missing media" allows missing media, after a failure that listed them.
			const skipped = allowMissing ? retryResult?.missingMedia?.length ?? 0 : 0;
			toast.success(exportSavedMessage({ t, filename, skipped }));
			if (result.loudness) {
				const { before, after, target } = result.loudness;
				toast.success(t("export.loudnessDone", { target, before: before ?? "-", after: after ?? "-" }));
			}
			// The download reads the file from disk: it is removed a while later, not now.
			downloadBlob({
				blob: result.file.slice(0, result.file.size, getExportMimeType({ format })),
				filename,
			});
			releaseExportFile({ file: result.file, afterMs: DOWNLOAD_HOLD_MS });
			if (rendered.sceneId) {
				saveRenderPresets({ scenes: rendered.scenes, sceneId: rendered.sceneId, base: rendered.base })
					.then((count) => count > 0 && toast.success(t("export.renderPresetsSaved", { count })))
					.catch((error) => console.warn("Text styles of the render were not saved as presets:", error));
			}

			editor.project.clearExportState();
			onOpenChange(false);
		}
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
			aria-label={t(isExporting ? "export.exporting" : "export.project")}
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
											</RadioGroup>
										</SectionContent>
									</Section>

									<Section collapsible defaultOpen={false}>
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
									</Section>

									{canvas && resolutions.length > 0 && (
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
											<TitleWithValue title={t("export.audio")} value={shouldIncludeAudio && loudness !== undefined ? t("export.audioLoudness", { target: loudness }) : t(shouldIncludeAudio ? "export.audioOn" : "export.audioOff")} />
										</SectionHeader>
										<SectionContent>
											<div className="flex items-center space-x-2">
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
											</div>
											<RadioGroup
												aria-label={t("export.loudness")}
												className="mt-3"
												disabled={!shouldIncludeAudio}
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
								</div>

								<div className="flex shrink-0 flex-col gap-2 p-3 pt-0">
									{/* Exactly what will be written, also when there is no other size to choose. */}
									{summary && <p data-export-summary className="text-muted-foreground text-center font-mono text-xs">{summary.line}</p>}
									{otherExportRunning && (
										<p className="text-muted-foreground text-xs">
											{t("export.otherRunning")}
										</p>
									)}
									<Button
										onClick={() => handleExport()}
										className="w-full gap-2"
										disabled={otherExportRunning}
									>
										<Download className="size-4" />
										{t("export.action")}
									</Button>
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
										{secondsLeft !== null && (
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
 * language switch, so the export controls and work in flight stay in view.
 */
export function keepsExportPanelOpen(target: EventTarget | null): boolean {
	const element = target as Partial<Element> | null;
	return typeof element?.closest === "function" && element.closest("[data-language-switch], [data-app-menu]") !== null;
}
