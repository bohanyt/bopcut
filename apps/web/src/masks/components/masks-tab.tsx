"use client";

import { useI18n } from "@/i18n/provider";
import type { MaskableElement } from "@/timeline";
import type { Mask, MaskType, TextMask } from "@/masks/types";
import type { NumberParamDefinition, SelectParamDefinition } from "@/params";
import {
	buildDefaultMaskInstance,
	getMaskDefinition,
	getMaskDefinitionsForMenu,
} from "@/masks";
import { useEditor } from "@/editor/use-editor";
import { useElementPreview } from "@/timeline/hooks/use-element-preview";
import { useMenuPreview } from "@/editor/use-menu-preview";
import { getVisibleElementsWithBounds } from "@/preview/element-bounds";
import { HugeiconsIcon } from "@hugeicons/react";
import {
	ArrowExpandIcon,
	Delete02Icon,
	FeatherIcon,
	NodeRemoveIcon,
	PinIcon,
	PlusSignIcon,
	RotateClockwiseIcon,
	TextFontIcon,
} from "@hugeicons/core-free-icons";
import { buildMaskParamPath } from "@/animation/mask-param-channel";
import { isMaskKeyed, maskAt, maskKeyParams } from "@/masks/at-time";
import { maskInElementSpace, paramsLockedToCanvas } from "@/masks/canvas-lock";
import { isRectangleMaskParams } from "@/masks/geometry";
import type { RectangleMaskParams } from "@/masks/types";
import type { ElementBounds } from "@/preview/element-bounds";
import { useContext, useEffect, useRef, useState } from "react";
import { InPropertiesList } from "@/components/editor/panels/properties/in-list";
import { useCommittedRef } from "@/hooks/use-committed-ref";
import { Button } from "@/components/ui/button";
import { ColorPicker } from "@/components/ui/color-picker";
import { FontPicker } from "@/components/ui/font-picker";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { NumberField } from "@/components/ui/number-field";
import { ParamSlider } from "@/components/editor/panels/properties/components/property-param-field";
import { scrubPerPixel } from "@/params/slider-scale";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import {
	clamp,
	formatNumberForDisplay,
	getFractionDigitsForStep,
	parseDecimalInput,
	snapToStep,
} from "@/utils/math";
import {
	Section,
	SectionContent,
	SectionField,
	SectionFields,
	SectionHeader,
	SectionTitle,
} from "@/components/section";
import { KeyframeToggle } from "@/components/editor/panels/properties/components/keyframe-toggle";
import { useElementPlayhead } from "@/components/editor/panels/properties/hooks/use-element-playhead";
import { useKeyframedParamProperty } from "@/components/editor/panels/properties/hooks/use-keyframed-param-property";
import { usePropertyDraft } from "@/components/editor/panels/properties/hooks/use-property-draft";
import {
	OcMirrorIcon,
	OcShapesIcon,
	OcTextHeightIcon,
	OcTextWidthIcon,
} from "@/components/icons";
import { cn } from "@/utils/ui";

/** What says where a box mask is and how large. */
const BOX_SETTINGS = ["centerX", "centerY", "width", "height", "rotation"] as const;

type MasksTabProps = {
	element: MaskableElement;
	trackId: string;
};

type MaskItemProps = {
	trackId: string;
	/** The clip, with any change being previewed. */
	element: MaskableElement;
	/** The mask as it is stored; what its keyframes make of it at the playhead is `maskAt`. */
	mask: Mask;
	/** Where the element is drawn at the playhead (within the clip), for locking a box to the canvas there. */
	getBounds: () => ElementBounds | null;
	previewParam: (key: string) => (value: number | string | boolean) => void;
	onCommit: () => void;
};

type EmptyViewProps = {
	onAddMask: () => void;
};

type PreviewParamHandler = (
	key: string,
) => (value: number | string | boolean) => void;

type RegisteredMaskDefinition = ReturnType<typeof getMaskDefinition>;

/** A mask in its tab: as stored (`mask`) and as it is at the playhead (`now`). */
type ShownMask = {
	element: MaskableElement;
	trackId: string;
	mask: Mask;
	now: Mask;
	definition: RegisteredMaskDefinition;
	playhead: ReturnType<typeof useElementPlayhead>;
};

function isTextMask(mask: Mask): mask is TextMask {
	return mask.type === "text";
}

function withPreviewedMaskParam({
	mask,
	key,
	value,
}: {
	mask: Mask;
	key: string;
	value: number | string | boolean;
}): Mask {
	switch (mask.type) {
		case "split":
			return { ...mask, params: { ...mask.params, [key]: value } };
		case "cinematic-bars":
			return { ...mask, params: { ...mask.params, [key]: value } };
		case "rectangle":
			return { ...mask, params: { ...mask.params, [key]: value } };
		case "ellipse":
			return { ...mask, params: { ...mask.params, [key]: value } };
		case "heart":
			return { ...mask, params: { ...mask.params, [key]: value } };
		case "diamond":
			return { ...mask, params: { ...mask.params, [key]: value } };
		case "star":
			return { ...mask, params: { ...mask.params, [key]: value } };
		case "text":
			return { ...mask, params: { ...mask.params, [key]: value } };
		case "freeform":
			return { ...mask, params: { ...mask.params, [key]: value } };
	}
}

export function MasksTab({ element, trackId }: MasksTabProps) {
	const { t } = useI18n();
	const editor = useEditor();
	const { renderElement, previewUpdates, commit } =
		useElementPreview<MaskableElement>({
			trackId,
			elementId: element.id,
			fallback: element,
		});
	const maskDefs = getMaskDefinitionsForMenu();
	const masks = element.masks ?? [];
	const renderMasks = renderElement.masks ?? masks;
	const hasMask = masks.length > 0;
	const { onPointerLeave, onOpenChange, markCommitted } = useMenuPreview();
	const [isDropdownOpen, setIsDropdownOpen] = useState(false);
	const getBounds = () => {
		const clampedTime = Math.min(
			Math.max(editor.playback.getCurrentTime(), element.startTime),
			element.startTime + element.duration - 1,
		);
		const [entry] = getVisibleElementsWithBounds({
			tracks: editor.timeline.getPreviewTracks() ?? editor.scenes.getActiveScene().tracks,
			currentTime: clampedTime,
			canvasSize: editor.project.getCanvasSize(),
			mediaAssets: editor.media.getAssets(),
			onlyElements: [{ trackId, elementId: element.id }],
			includeCompound: true,
		});
		return entry?.bounds ?? null;
	};
	const getElementSize = () => {
		const bounds = getBounds();
		return bounds && { width: bounds.width, height: bounds.height };
	};

	const handleDropdownOpenChange = (open: boolean) => {
		if (hasMask && open) return;
		setIsDropdownOpen(open);
		onOpenChange(open);
	};

	const previewMask = ({ maskType }: { maskType: MaskType }) => {
		editor.timeline.previewElements({
			updates: [
				{
					trackId,
					elementId: element.id,
					updates: {
						masks: [
							buildDefaultMaskInstance({
								maskType,
								elementSize: getElementSize(),
							}),
						],
					} as Partial<MaskableElement>,
				},
			],
		});
	};

	const commitMask = ({ maskType }: { maskType: MaskType }) => {
		previewMask({ maskType });
		editor.timeline.commitPreview();
		markCommitted();
		setIsDropdownOpen(false);
	};

	const previewMaskParam =
		({ index, key }: { index: number; key: string }) =>
		(value: number | string | boolean) => {
			if (!renderMasks[index]) {
				return;
			}

			const updatedMasks = renderMasks.map((existingMask, maskIndex) =>
				maskIndex !== index
					? existingMask
					: withPreviewedMaskParam({ mask: existingMask, key, value }),
			);

			previewUpdates({ masks: updatedMasks });
		};

	return (
		<div className="flex flex-col h-full">
			<div className="border-b px-3.5 h-11 shrink-0 flex items-center justify-between gap-2">
				<SectionTitle>{t("properties.masks")}</SectionTitle>
				<DropdownMenu
					open={hasMask ? false : isDropdownOpen}
					onOpenChange={handleDropdownOpenChange}
				>
					{hasMask ? (
						<Tooltip>
							<TooltipTrigger asChild>
								<span className="inline-flex">
									<Button
										variant="ghost"
										size="icon"
										disabled
										aria-label={t("properties.addMask")}
									>
										<HugeiconsIcon icon={PlusSignIcon} className="size-3.5!" />
									</Button>
								</span>
							</TooltipTrigger>
							<TooltipContent className="max-w-56 text-balance">
								{t("properties.oneMask")}
							</TooltipContent>
						</Tooltip>
					) : (
						<DropdownMenuTrigger asChild>
							<Button variant="ghost" size="icon" aria-label={t("properties.addMask")}>
								<HugeiconsIcon icon={PlusSignIcon} className="size-3.5!" />
							</Button>
						</DropdownMenuTrigger>
					)}
					<DropdownMenuContent className="w-40" onPointerLeave={onPointerLeave}>
						{maskDefs.map((definition) => (
							<DropdownMenuItem
								key={definition.type}
								onPointerEnter={() =>
									previewMask({ maskType: definition.type })
								}
								onClick={() => commitMask({ maskType: definition.type })}
							>
								<HugeiconsIcon {...definition.icon} />
								{t(definition.nameKey)}
							</DropdownMenuItem>
						))}
					</DropdownMenuContent>
				</DropdownMenu>
			</div>

			{masks.length === 0 ? (
				<EmptyView onAddMask={() => setIsDropdownOpen(true)} />
			) : (
				masks.map((mask, index) => (
					<MaskItem
						key={`${element.id}:${mask.id}`}
						trackId={trackId}
						element={renderElement}
						mask={renderMasks[index] ?? mask}
						getBounds={getBounds}
						previewParam={(paramKey) =>
							previewMaskParam({ index, key: paramKey })
						}
						onCommit={commit}
					/>
				))
			)}
		</div>
	);
}

function MaskItem({
	trackId,
	element,
	mask,
	getBounds,
	previewParam,
	onCommit,
}: MaskItemProps) {
	const { t } = useI18n();
	const editor = useEditor();
	const elementId = element.id;
	const definition = getMaskDefinition(mask.type);
	const playhead = useElementPlayhead({
		startTime: element.startTime,
		duration: element.duration,
		hasKeyframes: isMaskKeyed(mask, element.animations),
	});
	const now = maskAt(mask, element.animations, playhead.localTime);
	const canLock = isRectangleMaskParams(mask.params as RectangleMaskParams);
	const locked = canLock && mask.params.canvasLocked === true;
	// Keyframes of the box are in the space it has now, so it changes space only without them.
	const boxKeyed = BOX_SETTINGS.some((paramKey) => element.animations?.[buildMaskParamPath({ maskId: mask.id, paramKey })]);
	// Locking keeps the box where it is on the canvas now; unlocking keeps it where it is on the clip now.
	const toggleCanvasLock = () => {
		const bounds = getBounds();
		if (!bounds) return;
		const canvas = editor.project.getCanvasSize();
		const params = locked
			? maskInElementSpace({ mask, frame: bounds, canvas }).params
			: paramsLockedToCanvas({ params: mask.params as RectangleMaskParams, frame: bounds, canvas });
		const clip = editor.timeline.getElementsWithTracks({ elements: [{ trackId, elementId }] })[0]?.element;
		const masks = clip && "masks" in clip ? clip.masks ?? [] : [];
		editor.timeline.updateElements({
			updates: [{ trackId, elementId, patch: { masks: masks.map((entry) => (entry.id === mask.id ? { ...entry, params } as Mask : entry)) } }],
		});
	};
	// Points of this freeform mask selected in the preview. The Delete key removes them; so does a button, for touch.
	const selectedPoints = useEditor((e) => {
		const selection = e.selection.getSelectedMaskPointSelection();
		return selection?.trackId === trackId && selection.elementId === elementId && selection.maskId === mask.id
			? selection.pointIds
			: null;
	});

	return (
		<Section sectionKey={`mask-item:${elementId}:${mask.id}`} showTopBorder={false}>
			<SectionHeader
				trailing={
					<div className="flex items-center gap-1">
						{selectedPoints && (
							<Button
								variant="ghost"
								size="icon"
								aria-label={t("properties.removeMaskPoints")}
								title={t("properties.removeMaskPoints")}
								onClick={() =>
									editor.timeline.deleteFreeformPathMaskPoints({
										trackId,
										elementId,
										maskId: mask.id,
										pointIds: selectedPoints,
									})
								}
							>
								<HugeiconsIcon icon={NodeRemoveIcon} />
							</Button>
						)}
						{canLock && (
							<Button
								variant="ghost"
								size="icon"
								aria-pressed={locked}
								aria-label={t("properties.lockMaskToCanvas", { name: t(definition.nameKey) })}
								title={t(boxKeyed ? "properties.maskLockKeyed" : locked ? "properties.maskLockedToCanvas" : "properties.lockMaskToCanvas", { name: t(definition.nameKey) })}
								disabled={boxKeyed}
								className={cn(locked && "text-primary")}
								onClick={toggleCanvasLock}
							>
								<HugeiconsIcon icon={PinIcon} />
							</Button>
						)}
						<Button
							variant="ghost"
							size="icon"
							aria-label={t("properties.invertMask", { name: t(definition.nameKey) })}
							title={t("properties.invertMask", { name: t(definition.nameKey) })}
							aria-pressed={Boolean(mask.params.inverted)}
							onClick={() =>
								editor.timeline.toggleMaskInverted({
									trackId,
									elementId,
									maskId: mask.id,
								})
							}
						>
							<OcMirrorIcon
								className={cn(mask.params.inverted && "-scale-x-100")}
							/>
						</Button>
						<Button
							variant="ghost"
							size="icon"
							aria-label={t("properties.removeMask", { name: t(definition.nameKey) })}
							title={t("properties.removeMask", { name: t(definition.nameKey) })}
							onClick={() =>
								editor.timeline.removeMask({
									trackId,
									elementId,
									maskId: mask.id,
								})
							}
						>
							<HugeiconsIcon icon={Delete02Icon} />
						</Button>
					</div>
				}
			>
				<div className="flex items-center gap-2">
					<HugeiconsIcon {...definition.icon} size={14} />
					<SectionTitle className="capitalize font-normal">
						{t(definition.nameKey)}
					</SectionTitle>
				</div>
			</SectionHeader>
			<SectionContent>
				<MaskParamsFields
					shown={{ element, trackId, mask, now, definition, playhead }}
					previewParam={previewParam}
					onCommit={onCommit}
				/>
			</SectionContent>
		</Section>
	);
}

function MaskParamsFields({
	shown,
	previewParam,
	onCommit,
}: {
	shown: ShownMask;
	previewParam: PreviewParamHandler;
	onCommit: () => void;
}) {
	const { t } = useI18n();
	const { now: mask, definition } = shown;
	const { features } = definition;
	const strokeAlignParam = definition.params.find(
		(param): param is SelectParamDefinition<string> =>
			param.key === "strokeAlign" && param.type === "select",
	);

	return (
		<SectionFields>
			{isTextMask(mask) ? (
				<TextMaskFields mask={mask} shown={shown} previewParam={previewParam} onCommit={onCommit} />
			) : null}
			{features.hasPosition && "centerX" in mask.params && (
				<div className="grid grid-cols-2 gap-2">
					<MaskSetting shown={shown} paramKey="centerX" label={t("params.positionX")} icon="X" />
					<MaskSetting shown={shown} paramKey="centerY" label={t("params.positionY")} icon="Y" />
				</div>
			)}
			{features.sizeMode === "width-height" && "width" in mask.params && (
				<div className="grid grid-cols-2 gap-2">
					<MaskSetting shown={shown} paramKey="width" icon="W" />
					<MaskSetting shown={shown} paramKey="height" icon="H" />
				</div>
			)}
			{features.sizeMode === "height-only" && "height" in mask.params && <MaskSetting shown={shown} paramKey="height" icon="H" />}
			{features.sizeMode === "width-only" && "width" in mask.params && <MaskSetting shown={shown} paramKey="width" icon="W" />}
			{features.sizeMode === "uniform" && "scale" in mask.params && (
				<MaskSetting shown={shown} paramKey="scale" icon={isTextMask(mask) ? <HugeiconsIcon icon={ArrowExpandIcon} /> : "S"} />
			)}
			{features.hasRotation && "rotation" in mask.params && (
				<MaskSetting shown={shown} paramKey="rotation" icon={<HugeiconsIcon icon={RotateClockwiseIcon} />} />
			)}
			<MaskSetting shown={shown} paramKey="feather" icon={<HugeiconsIcon icon={FeatherIcon} />} />
			<div className="grid grid-cols-2 gap-2">
				<MaskSetting shown={shown} paramKey="strokeWidth" icon="W" />
				<MaskColor shown={shown} paramKey="strokeColor" />
			</div>
			{strokeAlignParam ? (
				<Select
					value={mask.params.strokeAlign}
					onValueChange={(value) => {
						previewParam("strokeAlign")(value);
						onCommit();
					}}
				>
					<SelectTrigger className="w-full" aria-label={t("params.strokeAlign")}>
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						{strokeAlignParam.options.map((option) => (
							<SelectItem key={option.value} value={option.value}>
								{t(option.labelKey)}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			) : null}
		</SectionFields>
	);
}

/** One setting of a mask that can have keyframes: its value now, how to change it, and its keyframe button. */
function useMaskSetting({ shown, paramKey, label }: { shown: ShownMask; paramKey: string; label?: string }) {
	const { locale, t } = useI18n();
	const { element, trackId, mask, now, definition, playhead } = shown;
	const param = definition.params.find(({ key }) => key === paramKey);
	const stored = maskKeyParams(mask.type).find(({ key }) => key === paramKey);
	if (!param || !stored) throw new Error(`Missing param definition for mask key "${paramKey}"`);
	const value = now.params[paramKey as keyof Mask["params"]] as unknown as number | string;
	const name = label ?? t(param.labelKey);
	const keyed = useKeyframedParamProperty({
		param: stored,
		trackId,
		elementId: element.id,
		animations: element.animations,
		propertyPath: buildMaskParamPath({ maskId: mask.id, paramKey }),
		localTime: playhead.localTime,
		getLocalTime: playhead.getLocalTime,
		isPlayheadWithinElementRange: playhead.isPlayheadWithinElementRange,
		resolvedValue: value,
		buildBaseUpdates: ({ value }) => ({
			masks: (element.masks ?? []).map((entry) => (entry.id === mask.id ? withPreviewedMaskParam({ mask: entry, key: paramKey, value }) : entry)),
		}),
	});
	const toggle = (
		<KeyframeToggle
			isActive={keyed.isKeyframedAtTime}
			isDisabled={!playhead.isPlayheadWithinElementRange}
			title={t("properties.toggleKeyframe", { property: name.toLocaleLowerCase(locale) })}
			onToggle={keyed.toggleKeyframe}
		/>
	);
	return { param, name, value, toggle, onPreview: keyed.onPreview, onCommit: keyed.onCommit };
}

function MaskSetting({ shown, paramKey, label, icon }: { shown: ShownMask; paramKey: string; label?: string; icon?: React.ReactNode }) {
	const { param, name, value, toggle, onPreview, onCommit } = useMaskSetting({ shown, paramKey, label });
	if (param.type !== "number" || typeof value !== "number") return null;
	return (
		<SectionField label={name} beforeLabel={toggle}>
			<MaskNumberField icon={icon} label={name} param={param} value={value} onPreview={onPreview} onCommit={onCommit} />
		</SectionField>
	);
}

function MaskColor({ shown, paramKey }: { shown: ShownMask; paramKey: string }) {
	const { timeline } = useEditor();
	const { name, value, toggle, onPreview, onCommit } = useMaskSetting({ shown, paramKey });
	return (
		<SectionField label={name} beforeLabel={toggle}>
			<ColorPicker
				beginDragGesture={timeline.beginPreviewGesture}
				label={name}
				value={String(value).replace(/^#/, "").toUpperCase()}
				onChange={(color) => onPreview(`#${color}`)}
				onChangeEnd={(color) => {
					onPreview(`#${color}`);
					onCommit();
				}}
			/>
		</SectionField>
	);
}

const LETTER_SPACING_PARAM: NumberParamDefinition = {
	key: "letterSpacing",
	labelKey: "params.letterSpacing",
	type: "number",
	default: 0,
	min: -100,
	max: 500,
	step: 1,
	slider: { min: -20, max: 100, detent: 0 },
};

const LINE_HEIGHT_PARAM: NumberParamDefinition = {
	key: "lineHeight",
	labelKey: "params.lineHeight",
	type: "number",
	default: 1.2,
	min: 0.1,
	max: 10,
	step: 0.1,
	slider: { min: 0.5, max: 3, detent: 1.2 },
};

function TextMaskFields({
	mask,
	shown,
	previewParam,
	onCommit,
}: {
	mask: TextMask;
	shown: ShownMask;
	previewParam: PreviewParamHandler;
	onCommit: () => void;
}) {
	const { t } = useI18n();
	const { timeline } = useEditor();
	const pendingPreview = useRef<ReturnType<typeof timeline.getPreviewTracks>>(null);
	const commitContent = useCommittedRef(() => {
		const preview = pendingPreview.current;
		pendingPreview.current = null;
		if (preview && timeline.getPreviewTracks() === preview) onCommit();
	});
	useEffect(() => () => commitContent.current(), [commitContent]);
	const content = usePropertyDraft({
		displayValue: mask.params.content,
		parse: (input) => input,
		onPreview: (value) => {
			previewParam("content")(value);
			pendingPreview.current = timeline.getPreviewTracks();
		},
		onCommit: () => commitContent.current(),
		// Escape: the typed text is dropped with its preview.
		onInvalid: () => {
			const preview = pendingPreview.current;
			pendingPreview.current = null;
			if (preview && timeline.getPreviewTracks() === preview) timeline.discardPreview();
		},
		supportsExpressions: false,
	});

	const previewNumberParam = (key: string) => (value: number) =>
		previewParam(key)(value);

	return (
		<>
			<SectionField label={t("params.content")}>
				<Textarea
					aria-label={t("params.content")}
					value={content.displayValue}
					className="min-h-20"
					onFocus={content.onFocus}
					onChange={content.onChange}
					onKeyDown={content.onKeyDown}
					onBlur={content.onBlur}
				/>
			</SectionField>
			<SectionField label={t("properties.font")}>
				<FontPicker
					label={t("properties.font")}
					defaultValue={mask.params.fontFamily}
					onValueChange={(value) => {
						previewParam("fontFamily")(value);
						onCommit();
					}}
				/>
			</SectionField>
			<MaskSetting shown={shown} paramKey="fontSize" label={t("params.fontSize")} icon={<HugeiconsIcon icon={TextFontIcon} />} />
			<SectionField label={t("params.letterSpacing")}>
				<MaskNumberField
					icon={<OcTextWidthIcon size={14} />}
					param={LETTER_SPACING_PARAM}
					value={mask.params.letterSpacing ?? 0}
					onPreview={previewNumberParam("letterSpacing")}
					onCommit={onCommit}
				/>
			</SectionField>
			<SectionField label={t("params.lineHeight")}>
				<MaskNumberField
					icon={<OcTextHeightIcon size={14} />}
					param={LINE_HEIGHT_PARAM}
					value={mask.params.lineHeight ?? 1.2}
					onPreview={previewNumberParam("lineHeight")}
					onCommit={onCommit}
				/>
			</SectionField>
		</>
	);
}

function MaskNumberField({
	param,
	value,
	onPreview,
	onCommit,
	icon,
	label,
	className,
}: {
	param: NumberParamDefinition;
	value: number;
	onPreview: (value: number) => void;
	onCommit: () => void;
	icon?: React.ReactNode;
	/** The field's accessible name, when the param's own label is too short (X, Size). */
	label?: string;
	className?: string;
}) {
	const { t } = useI18n();
	const { timeline } = useEditor();
	const isPercent = param.unit === "percent";
	const percentMax = param.max ?? 100;
	const displayMultiplier = isPercent
		? 100 / percentMax
		: (param.displayMultiplier ?? 1);
	const min = isPercent ? 0 : param.min;
	const max = isPercent ? 100 : param.max;
	const step = isPercent ? 1 : param.step;
	const displayValue = value * displayMultiplier;
	const maxFractionDigits = getFractionDigitsForStep({ step });

	const clampDisplay = (nextDisplayValue: number) =>
		max !== undefined
			? clamp({ value: nextDisplayValue, min, max })
			: Math.max(min, nextDisplayValue);

	const previewFromDisplay = (nextDisplayValue: number) => {
		onPreview(
			clampDisplay(snapToStep({ value: nextDisplayValue, step })) /
				displayMultiplier,
		);
	};

	const draft = usePropertyDraft({
		displayValue: formatNumberForDisplay({
			value: displayValue,
			maxFractionDigits,
		}),
		parse: (input) => {
			const parsed = parseDecimalInput({ input });
			if (parsed === null) return null;
			return (
				clampDisplay(snapToStep({ value: parsed, step })) / displayMultiplier
			);
		},
		onPreview,
		onCommit,
		onInvalid: () => timeline.discardPreview(),
	});
	// The value under a dragged slider thumb: the number beside it follows the drag.
	const [sliding, setSliding] = useState<number | null>(null);
	const name = label ?? t(param.labelKey);
	const format = (next: number) => formatNumberForDisplay({ value: next, maxFractionDigits });

	const field = (
		<NumberField
			className={param.slider ? undefined : className}
			icon={icon}
			aria-label={name}
			value={sliding !== null ? format(sliding) : draft.displayValue}
			dragSensitivity={scrubPerPixel({ min, max, step })}
			onFocus={draft.onFocus}
			onChange={draft.onChange}
			onBlur={draft.onBlur}
			onKeyDown={draft.onKeyDown}
			onScrub={previewFromDisplay}
			onScrubEnd={onCommit}
			beginScrubGesture={timeline.beginPreviewGesture}
		/>
	);
	if (!param.slider || max === undefined) return field;
	const sliderMax = param.slider.max !== undefined ? Math.min(param.slider.max, max) : max;
	return (
		<div className={cn("flex items-center gap-2", className)}>
			<ParamSlider
				label={name}
				scale={{ min: Math.max(min, param.slider.min ?? min), max: sliderMax, curve: param.slider.curve ?? "linear" }}
				step={step}
				value={displayValue}
				detent={param.slider.detent}
				format={format}
				onSliding={setSliding}
				onSlide={previewFromDisplay}
				onCommit={onCommit}
				onReset={() => {
					onPreview(param.default);
					onCommit();
				}}
			/>
			<div className="w-24 shrink-0">{field}</div>
		</div>
	);
}

function EmptyView({ onAddMask }: EmptyViewProps) {
	const { t } = useI18n();
	if (useContext(InPropertiesList)) {
		return (
			<div className="flex items-center justify-between gap-2 px-3.5 pb-3 text-sm" data-empty-part>
				<span className="text-muted-foreground">{t("properties.noMasks")}</span>
				<Button variant="outline" size="sm" onClick={onAddMask}>{t("properties.addMask")}</Button>
			</div>
		);
	}
	return (
		<div className="flex flex-col h-full items-center justify-center gap-4 text-center">
			<OcShapesIcon className="size-10 text-muted-foreground" strokeWidth={1} />
			<div className="flex flex-col gap-2">
				<h3 className="font-medium text-foreground">{t("properties.noMasks")}</h3>
				<p className="text-muted-foreground text-sm text-balance max-w-40">
					{t("properties.noMasksHint")}
				</p>
			</div>
			<Button variant="default" size="sm" onClick={onAddMask}>
				{t("properties.addMask")}
			</Button>
		</div>
	);
}
