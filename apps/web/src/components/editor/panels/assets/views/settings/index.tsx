"use client";

import { useI18n } from "@/i18n/provider";
import { getCanvasIssueMessage } from "@/i18n/canvas-messages";
import { projectModeLabel } from "@/project/components/project-mode-dialog";
import { isProjectMode, PROJECT_MODES } from "@/project/types";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { FPS_PRESETS, getCurrentFpsOption } from "@/fps/presets";
import { floatToFrameRate } from "@/fps/utils";
import { useEditor } from "@/editor/use-editor";
import {
	Section,
	SectionContent,
	SectionHeader,
	SectionTitle,
} from "@/components/section";
import { BackgroundContent } from "./background";
import { Button } from "@/components/ui/button";
import { NumberField } from "@/components/ui/number-field";
import { useEditorStore } from "@/editor/editor-store";
import { usePropertyDraft } from "@/components/editor/panels/properties/hooks/use-property-draft";
import { HugeiconsIcon } from "@hugeicons/react";
import { Tick02Icon } from "@hugeicons/core-free-icons";
import { cn } from "@/utils/ui";
import { dimensionToAspectRatio } from "@/utils/geometry";
import { formatNumberForDisplay, parseDecimalInput } from "@/utils/math";
import { OcSquarePlusIcon } from "@/components/icons";
import type { TCanvasSize } from "@/project/types";
import { toast } from "sonner";
import { getCanvasSizeIssue, getRendererLimits } from "@/services/renderer/renderer-device";
import { MIN_GPU_CANVAS_DIMENSION } from "@/canvas/sizes";

/** The mode Select's value for a project without one. */
const NO_MODE = "none";

const PRESET_LABELS: Record<string, string> = {
	"1:1": "1:1",
	"16:9": "16:9",
	"9:16": "9:16",
	"4:3": "4:3",
};

function areCanvasSizesEqual({
	left,
	right,
}: {
	left: TCanvasSize;
	right: TCanvasSize;
}) {
	return left.width === right.width && left.height === right.height;
}

function formatCanvasDimension({ value }: { value: number }) {
	return formatNumberForDisplay({ value, maxFractionDigits: 0 });
}

function parseCanvasDimension({ input }: { input: string }): number | null {
	const parsed = parseDecimalInput({ input });
	if (parsed === null) return null;

	const rounded = Math.round(parsed);
	return rounded > 0 ? rounded : null;
}

function customCanvasSizeError(size: TCanvasSize, changedDimension?: keyof TCanvasSize) {
	// Let users repair the two sides of an oversized saved canvas independently.
	const changedSize = changedDimension ? { width: 1, height: 1, [changedDimension]: size[changedDimension] } : size;
	const { maxSurfaceDimension } = getRendererLimits();
	if (getCanvasSizeIssue(changedSize, maxSurfaceDimension)) return getCanvasSizeIssue(size, maxSurfaceDimension);
	if (maxSurfaceDimension === undefined && Math.max(changedSize.width, changedSize.height) > MIN_GPU_CANVAS_DIMENSION) {
		return { kind: "graphicsNotReady", max: MIN_GPU_CANVAS_DIMENSION } as const;
	}
}

function useCanvasDimensionDraft({
	value,
	onCommit,
}: {
	value: number;
	onCommit: (value: number) => void;
}) {
	return usePropertyDraft({
		displayValue: formatCanvasDimension({ value }),
		parse: (input) => parseCanvasDimension({ input }),
		onCommit: (nextValue) => {
			if (nextValue !== value) onCommit(nextValue);
		},
	});
}

/**
 * The open project's settings, in the header's frame menu (beside the project name): its frame rate,
 * the open scene's frame (aspect ratio or a size of its own), the background and the project's mode.
 */
export function ProjectSettings() {
	const { t } = useI18n();
	const editor = useEditor();
	const activeProject = useEditor((e) => e.project.getActive());
	const fpsOption = getCurrentFpsOption(activeProject.settings.fps);
	const fpsOptions = FPS_PRESETS.some(({ value }) => value === fpsOption.value)
		? FPS_PRESETS
		: [...FPS_PRESETS, fpsOption];
	const { canvasPresets } = useEditorStore();
	const currentCanvasSize = useEditor((e) => e.project.getCanvasSize());
	// Another scene than the main one has its own frame: the size set here is that scene's.
	const sceneName = useEditor((e) => {
		const mix = e.project.getActiveMix();
		return mix && !mix.isMain ? mix.name : null;
	});
	const canvasSizeMode = activeProject.settings.canvasSizeMode ?? "preset";
	const lastCustomCanvasSize =
		activeProject.settings.lastCustomCanvasSize ?? null;

	const presetItems = canvasPresets.map((preset, index) => {
		const ratio = dimensionToAspectRatio(preset);
		return {
			id: index.toString(),
			label: PRESET_LABELS[ratio] ?? ratio,
			ratio,
			canvasSize: preset,
		};
	});

	// A frame picked here for the project, not for a Mix's own frame, stays when the first clip lands on an
	// empty timeline (see TProjectSettings.canvasSizeChosen).
	const marksChosen = !sceneName && !activeProject.settings.canvasSizeChosen;
	const chosenMark = marksChosen ? { canvasSizeChosen: true } : {};

	const selectedPresetId = canvasSizeMode === "preset"
		? (presetItems.find((preset) =>
				areCanvasSizesEqual({
					left: preset.canvasSize,
					right: currentCanvasSize,
				}),
			)?.id ?? null)
		: null;

	const updateCustomCanvasSize = ({
		canvasSize,
	}: {
		canvasSize: TCanvasSize;
	}) => {
		const shouldUpdateCanvasSize = !areCanvasSizesEqual({
			left: canvasSize,
			right: currentCanvasSize,
		});
		const shouldUpdateLastCustomCanvasSize =
			lastCustomCanvasSize === null ||
			!areCanvasSizesEqual({
				left: canvasSize,
				right: lastCustomCanvasSize,
			});
		const shouldUpdateCanvasSizeMode = canvasSizeMode !== "custom";

		if (
			!shouldUpdateCanvasSize &&
			!shouldUpdateLastCustomCanvasSize &&
			!shouldUpdateCanvasSizeMode &&
			!marksChosen
		) {
			return;
		}

		editor.project.updateSettings({
			settings: {
				...(shouldUpdateCanvasSize ? { canvasSize } : {}),
				...(shouldUpdateCanvasSizeMode
					? { canvasSizeMode: "custom" as const }
					: {}),
				lastCustomCanvasSize: canvasSize,
				...chosenMark,
			},
		});
	};

	const selectPresetCanvasSize = ({
		canvasSize,
	}: {
		canvasSize: TCanvasSize;
	}) => {
		const shouldUpdateCanvasSize = !areCanvasSizesEqual({
			left: canvasSize,
			right: currentCanvasSize,
		});
		const shouldUpdateCanvasSizeMode = canvasSizeMode !== "preset";

		if (!shouldUpdateCanvasSize && !shouldUpdateCanvasSizeMode && !marksChosen) return;

		editor.project.updateSettings({
			settings: {
				...(shouldUpdateCanvasSize ? { canvasSize } : {}),
				...(shouldUpdateCanvasSizeMode
					? { canvasSizeMode: "preset" as const }
					: {}),
				...chosenMark,
			},
		});
	};

	const selectCustomCanvasSize = () => {
		const canvasSize = lastCustomCanvasSize ?? currentCanvasSize;
		if (customCanvasSizeError(canvasSize)) {
			// Open the fields at the current size and keep the preference for a capable device.
			if (canvasSizeMode !== "custom") {
				editor.project.updateSettings({ settings: { canvasSizeMode: "custom" } });
			}
			return;
		}
		updateCustomCanvasSize({ canvasSize });
	};

	const commitDimension = (dimension: keyof TCanvasSize, value: number) => {
		const canvasSize = { ...currentCanvasSize, [dimension]: value };
		const error = customCanvasSizeError(canvasSize, dimension);
		if (error) {
			toast.error(
				error.kind === "graphicsNotReady"
					? t("settings.graphicsNotReady", { max: error.max })
					: getCanvasIssueMessage(error, t),
			);
			return;
		}
		updateCustomCanvasSize({ canvasSize });
	};

	const widthDraft = useCanvasDimensionDraft({
		value: currentCanvasSize.width,
		onCommit: (width) => commitDimension("width", width),
	});

	const heightDraft = useCanvasDimensionDraft({
		value: currentCanvasSize.height,
		onCommit: (height) => commitDimension("height", height),
	});

	const isCustomSelected = canvasSizeMode === "custom";

	// A mode this version does not know reads as none, as the layout reads it.
	const mode = isProjectMode(activeProject.metadata.mode) ? activeProject.metadata.mode : NO_MODE;

	return (
		<div className="flex flex-col" data-project-settings>
			<Section showTopBorder={false}>
				<SectionHeader className="justify-between">
					<SectionTitle className="flex-1">{t("settings.frameRate")}</SectionTitle>
					<Select
						value={fpsOption.value}
						onValueChange={(value) => {
							if (value === fpsOption.value) return;
							const fps = floatToFrameRate(Number(value));
							editor.project.updateSettings({ settings: { fps } });
						}}
					>
						<SelectTrigger
							className="bg-transparent border-none p-1 h-auto"
							aria-label={t("settings.frameRate")}
						>
							<SelectValue placeholder={t("settings.selectFrameRate")} />
						</SelectTrigger>
						<SelectContent>
							{fpsOptions.map((preset) => (
								<SelectItem key={preset.value} value={preset.value}>
									{preset.label}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</SectionHeader>
			</Section>
			<Section
				showTopBorder={false}
				collapsible
				sectionKey="settings:aspect-ratio"
			>
				<SectionHeader>
					<SectionTitle className="flex-1">{t("settings.aspectRatio")}</SectionTitle>
				</SectionHeader>
				<SectionContent className="px-2 flex flex-col gap-1 pb-2">
					{sceneName && (
						<p className="px-1 pb-1 text-xs text-muted-foreground" data-scene-frame>
							{t("settings.sceneFrame", { name: sceneName })}
						</p>
					)}
					{presetItems.map((preset) => (
						<AspectRatioItem
							key={preset.id}
							label={preset.label}
							previewIcon={<AspectRatioPreview ratio={preset.ratio} />}
							isSelected={selectedPresetId === preset.id}
							onClick={() => {
								selectPresetCanvasSize({
									canvasSize: preset.canvasSize,
								});
							}}
						/>
					))}
					<div className="pb-2">
						<AspectRatioItem
							label={t("common.custom")}
							previewIcon={<OcSquarePlusIcon />}
							isSelected={isCustomSelected}
							onClick={selectCustomCanvasSize}
							className={isCustomSelected ? "rounded-b-none border-b-0" : undefined}
						/>
						{isCustomSelected && (
							<div className="flex items-center gap-2 rounded-b-md border border-t-0 border-secondary-border bg-secondary px-2 pb-2 text-foreground">
								<NumberField
									value={widthDraft.displayValue}
									className="w-full min-w-0"
									aria-label={t("settings.canvasWidth")}
									onFocus={widthDraft.onFocus}
									onChange={widthDraft.onChange}
									onBlur={widthDraft.onBlur}
									onKeyDown={widthDraft.onKeyDown}
								/>
								<NumberField
									value={heightDraft.displayValue}
									className="w-full min-w-0"
									aria-label={t("settings.canvasHeight")}
									onFocus={heightDraft.onFocus}
									onChange={heightDraft.onChange}
									onBlur={heightDraft.onBlur}
									onKeyDown={heightDraft.onKeyDown}
								/>
							</div>
						)}
					</div>
				</SectionContent>
			</Section>
			<Section showTopBorder={false} collapsible defaultOpen={false} sectionKey="settings:background">
				<SectionHeader>
					<SectionTitle className="flex-1">{t("settings.background")}</SectionTitle>
				</SectionHeader>
				<SectionContent className="px-0 pb-2">
					<BackgroundContent />
				</SectionContent>
			</Section>
			<Section showTopBorder={false}>
				<SectionHeader className="justify-between">
					<SectionTitle className="flex-1">{t("projectMode.changeTitle")}</SectionTitle>
					<Select
						value={mode}
						onValueChange={(value) => {
							if (value === mode) return;
							if (value !== NO_MODE && !isProjectMode(value)) return;
							void editor.project.setProjectMode({ id: activeProject.metadata.id, mode: value === NO_MODE ? null : value });
						}}
					>
						<SelectTrigger className="bg-transparent border-none p-1 h-auto" aria-label={t("projectMode.changeTitle")}>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{PROJECT_MODES.map((entry) => (
								<SelectItem key={entry} value={entry} disabled={entry === "generating"}>
									{t(projectModeLabel(entry))}
									{entry === "generating" && <span className="text-muted-foreground ml-1 text-xs">{t("projectMode.comingSoon")}</span>}
								</SelectItem>
							))}
							<SelectItem value={NO_MODE}>{t("projectMode.none")}</SelectItem>
						</SelectContent>
					</Select>
				</SectionHeader>
			</Section>
		</div>
	);
}

function AspectRatioItem({
	label,
	previewIcon,
	isSelected,
	onClick,
	className,
}: {
	label: string;
	previewIcon: React.ReactNode;
	isSelected: boolean;
	onClick: () => void;
	className?: string;
}) {
	return (
		<Button
			variant={isSelected ? "secondary" : "ghost"}
			className={cn(
				"px-2 py-0 flex flex-col h-fit w-full",
				!isSelected && "border border-transparent opacity-75!",
				className,
			)}
			aria-pressed={isSelected}
			data-canvas-choice
			onClick={onClick}
		>
			<div className="w-full flex justify-between items-center h-8">
				<div className="flex-1 flex items-center gap-2">
					<div className="flex items-center justify-center size-5">
						{previewIcon}
					</div>
					<span className="min-w-0 text-sm truncate">{label}</span>
				</div>
				<div>
					{isSelected && <HugeiconsIcon icon={Tick02Icon} className="size-4" />}
				</div>
			</div>
		</Button>
	);
}

function AspectRatioPreview({ ratio }: { ratio?: string }) {
	if (!ratio) return null;

	const [w, h] = ratio.split(":").map(Number);
	const maxSize = 16;
	const width = w >= h ? maxSize : (w / h) * maxSize;
	const height = h >= w ? maxSize : (h / w) * maxSize;

	return (
		<div
			style={{ width, height, borderWidth: 1.5 }}
			className="rounded-xs border-current opacity-60"
		/>
	);
}
