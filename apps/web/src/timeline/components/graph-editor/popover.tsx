"use client";

import { useI18n } from "@/i18n/provider";
import { memo, useState } from "react";
import { Popover, PopoverContent } from "@/components/ui/popover";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { cn } from "@/utils/ui";
import { HugeiconsIcon } from "@hugeicons/react";
import {
	ArrowDown01Icon,
	Delete02Icon,
	PlusSignIcon,
} from "@hugeicons/core-free-icons";
import { getBezierPoint } from "@/animation/bezier";
import { bounceProgress } from "@/animation/bounce";
import type { NormalizedCubicBezier } from "@/animation/types";
import type { GraphEditorComponentOption } from "./session";
import {
	BUILTIN_PRESETS,
	PRESET_MATCH_TOLERANCE,
} from "./easing-presets";
import { customPresetLabel, removePreset, restorePreset, savePreset, useCustomPresets } from "./custom-presets-store";
import { toast } from "sonner";
import { BezierGraph, BEZIER_GRAPH_MIN_HEIGHT } from "./bezier-graph";

const COLLAPSED_MAX = 9;
const THUMB_SEGMENTS = 24;
/** The bounce's thumb is sampled finer: its arcs are short. */
const BOUNCE_THUMB_SEGMENTS = 64;
const THUMB_WIDTH = 40;
const THUMB_HEIGHT = 22;
const THUMB_PADDING_X = 4;
const THUMB_PADDING_Y = 3;
const COLLAPSED_GRID_MAX_HEIGHT = 120;
const EXPANDED_GRID_MAX_HEIGHT = 240;

export function GraphEditorPopover({
	children,
	side,
	open,
	onOpenChange,
	value,
	message,
	componentOptions,
	activeComponentKey,
	onActiveComponentKeyChange,
	onPreviewValue,
	onCommitValue,
	onCancelPreview,
	canBounce = false,
	onBounce,
	overview,
}: {
	children: React.ReactNode;
	side?: "top" | "bottom" | "left" | "right";
	open?: boolean;
	onOpenChange?: (open: boolean) => void;
	value: NormalizedCubicBezier | null;
	message: string;
	componentOptions: GraphEditorComponentOption[];
	activeComponentKey: string | null;
	onActiveComponentKeyChange?: (componentKey: string) => void;
	onPreviewValue?: (value: NormalizedCubicBezier) => void;
	onCommitValue?: (value: NormalizedCubicBezier) => void;
	onCancelPreview?: () => void;
	/** The selection has a number to bounce: a bounce replaces its segment with keyframes (`onBounce`). */
	canBounce?: boolean;
	onBounce?: () => void;
	/** The whole movement, above the piece of it that is shaped. */
	overview?: React.ReactNode;
}) {
	const { t } = useI18n();
	const [isExpanded, setIsExpanded] = useState(false);
	const custom = useCustomPresets();
	const allPresets = [...BUILTIN_PRESETS, ...custom];
	const canEdit = value !== null;
	const activePresetId =
		value == null
			? null
			: (allPresets.find((preset) =>
					preset.value.every(
						(presetValue, index) =>
							Math.abs(presetValue - value[index]) < PRESET_MATCH_TOLERANCE,
					),
				)?.id ?? null);

	return (
		<Popover
			open={open}
			onOpenChange={(nextOpen) => {
				if (!nextOpen) {
					onCancelPreview?.();
				}
				onOpenChange?.(nextOpen);
			}}
		>
			{children}
			<PopoverContent
				side={side}
				sideOffset={8}
				className="w-60 overflow-hidden px-0"
			>
				{componentOptions.length > 1 && (
					<div className="border-b px-3 py-2">
						<div className="bg-muted/40 inline-flex rounded-md p-0.5">
							{componentOptions.map((component) => (
								<button
									key={component.key}
									type="button"
									onClick={() => onActiveComponentKeyChange?.(component.key)}
									className={cn(
										"cursor-pointer rounded-sm px-2 py-1 text-xs font-medium",
										activeComponentKey === component.key
											? "bg-background text-foreground shadow-xs"
											: "text-muted-foreground hover:text-foreground",
									)}
								>
									{component.labelKey ? t(component.labelKey) : component.key.toUpperCase()}
								</button>
							))}
						</div>
					</div>
				)}

				<div className="flex flex-col gap-3 px-3 py-3">
					{overview}
					{value ? (
						<BezierGraph
							value={value}
							onChange={onPreviewValue}
							onChangeEnd={onCommitValue}
							onCancel={onCancelPreview}
						/>
					) : (
						<GraphEditorEmptyState message={message} />
					)}
				</div>

				<Tabs variant="underline" defaultValue="presets" className="flex flex-col gap-2">
					<TabsList className="px-3">
						<TabsTrigger value="presets" className="text-xs">
							{t("graph.presets")}
						</TabsTrigger>
						<TabsTrigger value="saved" className="text-xs">
							{t("common.saved")}
						</TabsTrigger>
					</TabsList>
					<TabsContent value="presets" className="px-3 pb-0">
						<ExpandableGrid
							isExpanded={isExpanded}
							shouldExpand={BUILTIN_PRESETS.length + 1 > COLLAPSED_MAX}
							onExpand={() => setIsExpanded(true)}
							expandLabel={t("graph.showAllPresets")}
						>
							{BUILTIN_PRESETS.map((preset) => (
								<PresetItem
									key={preset.id}
									value={preset.value}
									label={t(preset.labelKey)}
									isActive={activePresetId === preset.id}
									disabled={!canEdit}
									onSelect={() => onCommitValue?.(preset.value)}
								/>
							))}
							<PresetItem
								value={bounceProgress}
								label={t("graph.bounce")}
								title={t("graph.bounceHint")}
								isActive={false}
								disabled={!canEdit || !canBounce}
								onSelect={() => onBounce?.()}
							/>
						</ExpandableGrid>
					</TabsContent>
					<TabsContent value="saved" className="px-3">
						<div className="grid grid-cols-3 gap-1">
							{custom.map((preset) => (
								<PresetItem
									key={preset.id}
									value={preset.value}
									label={customPresetLabel(preset.label, t)}
									isActive={activePresetId === preset.id}
									disabled={!canEdit}
									onSelect={() => onCommitValue?.(preset.value)}
									deleteLabel={t("graph.deletePreset", { name: customPresetLabel(preset.label, t) })}
									onDelete={() => {
										// Presets live outside the project history, so the toast carries the Undo.
										const removed = removePreset({ id: preset.id });
										if (!removed) return;
										toast(t("graph.presetDeleted", { name: customPresetLabel(preset.label, t) }), {
											action: { label: t("shortcuts.action.undo"), onClick: () => restorePreset(removed) },
										});
									}}
								/>
							))}
							<button
								type="button"
								onClick={() => value && savePreset({ value })}
								disabled={!canEdit}
								className={cn(
									"text-muted-foreground flex flex-col items-center justify-center gap-1 rounded-sm px-1 py-1",
									canEdit
										? "hover:bg-foreground/5 cursor-pointer"
										: "cursor-not-allowed opacity-50",
								)}
							>
								<div className="border-foreground/10 flex aspect-video w-full items-center justify-center rounded-sm border border-dashed">
									<HugeiconsIcon
										icon={PlusSignIcon}
										className="size-3.5 opacity-40"
									/>
								</div>
								<span className="text-[10px] leading-tight">{t("common.save")}</span>
							</button>
						</div>
					</TabsContent>
				</Tabs>
			</PopoverContent>
		</Popover>
	);
}

function GraphEditorEmptyState({ message }: { message: string }) {
	return (
		<div
			style={{ minHeight: BEZIER_GRAPH_MIN_HEIGHT }}
			className="bg-muted/20 text-muted-foreground flex items-center justify-center rounded-sm border border-dashed px-3 text-center text-xs leading-relaxed"
		>
			{message}
		</div>
	);
}

export function ExpandableGrid({
	children,
	isExpanded,
	shouldExpand,
	onExpand,
	expandLabel,
}: {
	children: React.ReactNode;
	isExpanded: boolean;
	shouldExpand: boolean;
	onExpand: () => void;
	/** The accessible name and tooltip of the arrow that shows the presets below the first rows. */
	expandLabel: string;
}) {
	const gridStyle = shouldExpand
		? isExpanded
			? { maxHeight: EXPANDED_GRID_MAX_HEIGHT, overflowY: "auto" as const }
			: { maxHeight: COLLAPSED_GRID_MAX_HEIGHT, overflow: "hidden" as const }
		: undefined;

	return (
		<div className="relative">
			<div className="grid grid-cols-3 gap-1" style={gridStyle}>
				{children}
			</div>
			{!isExpanded && shouldExpand && (
				<div className="from-popover/0 to-popover absolute inset-x-0 bottom-0 flex h-8 items-center justify-center bg-linear-to-b">
					<Button
						variant="ghost"
						size="icon"
						className="size-5"
						aria-label={expandLabel}
						title={expandLabel}
						onClick={onExpand}
					>
						<HugeiconsIcon
							icon={ArrowDown01Icon}
							className="text-muted-foreground size-3"
						/>
					</Button>
				</div>
			)}
		</div>
	);
}

export function PresetItem({
	value,
	label,
	title,
	isActive,
	onSelect,
	onDelete,
	deleteLabel,
	disabled,
}: {
	/** A cubic-bezier curve, or a function from progress (0..1) to value for a curve no bezier makes. */
	value: NormalizedCubicBezier | ((progress: number) => number);
	label: string;
	title?: string;
	isActive: boolean;
	onSelect: () => void;
	onDelete?: () => void;
	deleteLabel?: string;
	disabled?: boolean;
}) {
	// The delete button sits next to the preset button (buttons cannot be nested). It shows on hover,
	// on keyboard focus, and always on touch screens, which have no hover.
	return (
		<div className="group relative">
			<button
				type="button"
				onClick={onSelect}
				disabled={disabled}
				title={title}
				className={cn(
					"flex w-full flex-col items-center gap-1 rounded-sm px-1 py-1",
					disabled
						? "cursor-not-allowed opacity-50"
						: "hover:bg-foreground/5 cursor-pointer",
					isActive && "bg-primary/5! text-primary",
				)}
			>
				<div
					className={cn(
						"flex aspect-video w-full items-center justify-center rounded-sm bg-foreground/5",
						isActive && "bg-primary/5!",
					)}
				>
					<CurveThumb value={value} />
				</div>
				<span
					className={cn(
						"text-[10px] leading-tight",
						isActive ? "text-primary" : "text-muted-foreground",
					)}
				>
					{label}
				</span>
			</button>
			{onDelete && (
				<Button
					type="button"
					variant="destructive"
					size="icon"
					aria-label={deleteLabel}
					title={deleteLabel}
					className="absolute -right-1 -top-1 hidden size-5 rounded-full [&_svg]:size-3 group-hover:flex group-focus-within:flex pointer-coarse:flex pointer-coarse:size-6"
					onClick={onDelete}
				>
					<HugeiconsIcon icon={Delete02Icon} />
				</Button>
			)}
		</div>
	);
}

function toThumbX({ value }: { value: number }) {
	return THUMB_PADDING_X + value * (THUMB_WIDTH - THUMB_PADDING_X * 2);
}

function toThumbY({ value }: { value: number }) {
	return THUMB_PADDING_Y + (1 - value) * (THUMB_HEIGHT - THUMB_PADDING_Y * 2);
}

// Memoized: dragging a handle re-renders the popover on every frame, and the preset curves do not change.
const CurveThumb = memo(function CurveThumb({ value }: { value: NormalizedCubicBezier | ((progress: number) => number) }) {
	const { t } = useI18n();
	const points: string[] = [];
	const segments = typeof value === "function" ? BOUNCE_THUMB_SEGMENTS : THUMB_SEGMENTS;
	for (let i = 0; i <= segments; i++) {
		const progress = i / segments;
		const x = toThumbX({ value: typeof value === "function" ? progress : getBezierPoint({ progress, p0: 0, p1: value[0], p2: value[2], p3: 1 }) });
		const y = toThumbY({ value: typeof value === "function" ? value(progress) : getBezierPoint({ progress, p0: 0, p1: value[1], p2: value[3], p3: 1 }) });
		points.push(`${x},${y}`);
	}
	return (
		<svg
			width={THUMB_WIDTH}
			height={THUMB_HEIGHT}
			viewBox={`0 0 ${THUMB_WIDTH} ${THUMB_HEIGHT}`}
		>
			<title>{t("graph.curvePreview")}</title>
			<path
				d={`M${points.join("L")}`}
				fill="none"
				className="stroke-current"
				strokeWidth={1.5}
				strokeLinecap="round"
			/>
		</svg>
	);
});
