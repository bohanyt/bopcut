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
import { usePropertyDraft } from "@/components/editor/panels/properties/hooks/use-property-draft";
import {
	OcMirrorIcon,
	OcShapesIcon,
	OcTextHeightIcon,
	OcTextWidthIcon,
} from "@/components/icons";
import { cn } from "@/utils/ui";

type MasksTabProps = {
	element: MaskableElement;
	trackId: string;
};

type MaskItemProps = {
	trackId: string;
	elementId: string;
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
						elementId={element.id}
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
	elementId,
	mask,
	getBounds,
	previewParam,
	onCommit,
}: MaskItemProps) {
	const { t } = useI18n();
	const editor = useEditor();
	const definition = getMaskDefinition(mask.type);
	const canLock = isRectangleMaskParams(mask.params as RectangleMaskParams);
	const locked = canLock && mask.params.canvasLocked === true;
	// Locking keeps the box where it is on the canvas now; unlocking keeps it where it is on the clip now.
	const toggleCanvasLock = () => {
		const bounds = getBounds();
		if (!bounds) return;
		const canvas = editor.project.getCanvasSize();
		const params = locked
			? maskInElementSpace({ mask, frame: bounds, canvas }).params
			: paramsLockedToCanvas({ params: mask.params as RectangleMaskParams, frame: bounds, canvas });
		const element = editor.timeline.getElementsWithTracks({ elements: [{ trackId, elementId }] })[0]?.element;
		const masks = element && "masks" in element ? element.masks ?? [] : [];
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
								title={t(locked ? "properties.maskLockedToCanvas" : "properties.lockMaskToCanvas", { name: t(definition.nameKey) })}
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
					mask={mask}
					definition={definition}
					previewParam={previewParam}
					onCommit={onCommit}
				/>
			</SectionContent>
		</Section>
	);
}

function MaskParamsFields({
	mask,
	definition,
	previewParam,
	onCommit,
}: {
	mask: Mask;
	definition: RegisteredMaskDefinition;
	previewParam: PreviewParamHandler;
	onCommit: () => void;
}) {
	const { t } = useI18n();
	const { timeline } = useEditor();
	const featherParam = getNumberParamDefinition({
		definition,
		key: "feather",
	});
	const strokeWidthParam = getNumberParamDefinition({
		definition,
		key: "strokeWidth",
	});
	const previewNumberParam = (key: string) => (value: number) =>
		previewParam(key)(value);
	const previewStrokeColor = previewParam("strokeColor");
	const strokeAlignParam = definition.params.find(
		(param): param is SelectParamDefinition<string> =>
			param.key === "strokeAlign" && param.type === "select",
	);

	return (
		<SectionFields>
			{isTextMask(mask) ? (
				<TextMaskFields
					mask={mask}
					previewParam={previewParam}
					onCommit={onCommit}
					fontSizeParam={getNumberParamDefinition({
						definition,
						key: "fontSize",
					})}
				/>
			) : null}
			{definition.features.hasPosition &&
				"centerX" in mask.params &&
				"centerY" in mask.params && (
					<SectionField label={t("properties.position")}>
						<div className="flex items-center gap-2">
							<MaskNumberField
								className="flex-1"
								icon="X"
								label={t("params.positionX")}
								param={getNumberParamDefinition({
									definition,
									key: "centerX",
								})}
								value={getMaskNumber({
									params: mask.params,
									key: "centerX",
								})}
								onPreview={previewNumberParam("centerX")}
								onCommit={onCommit}
							/>
							<MaskNumberField
								className="flex-1"
								icon="Y"
								label={t("params.positionY")}
								param={getNumberParamDefinition({
									definition,
									key: "centerY",
								})}
								value={getMaskNumber({
									params: mask.params,
									key: "centerY",
								})}
								onPreview={previewNumberParam("centerY")}
								onCommit={onCommit}
							/>
						</div>
					</SectionField>
				)}

			{definition.features.sizeMode === "width-height" &&
				"width" in mask.params &&
				"height" in mask.params && (
					<SectionField label={t("common.size")}>
						<div className="flex items-center gap-2">
							<MaskNumberField
								className="flex-1"
								icon="W"
								param={getNumberParamDefinition({
									definition,
									key: "width",
								})}
								value={getMaskNumber({
									params: mask.params,
									key: "width",
								})}
								onPreview={previewNumberParam("width")}
								onCommit={onCommit}
							/>
							<MaskNumberField
								className="flex-1"
								icon="H"
								param={getNumberParamDefinition({
									definition,
									key: "height",
								})}
								value={getMaskNumber({
									params: mask.params,
									key: "height",
								})}
								onPreview={previewNumberParam("height")}
								onCommit={onCommit}
							/>
						</div>
					</SectionField>
				)}

			{definition.features.sizeMode === "height-only" &&
				"height" in mask.params && (
					<SectionField label={t("common.height")}>
						<MaskNumberField
							icon="H"
							param={getNumberParamDefinition({
								definition,
								key: "height",
							})}
							value={getMaskNumber({
								params: mask.params,
								key: "height",
							})}
							onPreview={previewNumberParam("height")}
							onCommit={onCommit}
						/>
					</SectionField>
				)}

			{definition.features.sizeMode === "width-only" &&
				"width" in mask.params && (
					<SectionField label={t("common.width")}>
						<MaskNumberField
							icon="W"
							param={getNumberParamDefinition({
								definition,
								key: "width",
							})}
							value={getMaskNumber({
								params: mask.params,
								key: "width",
							})}
							onPreview={previewNumberParam("width")}
							onCommit={onCommit}
						/>
					</SectionField>
				)}

			{definition.features.sizeMode === "uniform" && "scale" in mask.params && (
				<SectionField label={t("params.scale")}>
					<MaskNumberField
						icon={
							isTextMask(mask) ? <HugeiconsIcon icon={ArrowExpandIcon} /> : "S"
						}
						param={getNumberParamDefinition({
							definition,
							key: "scale",
						})}
						value={getMaskNumber({
							params: mask.params,
							key: "scale",
						})}
						onPreview={previewNumberParam("scale")}
						onCommit={onCommit}
					/>
				</SectionField>
			)}

			{definition.features.hasRotation && "rotation" in mask.params && (
				<SectionField label={t("params.rotation")}>
					<MaskNumberField
						icon={<HugeiconsIcon icon={RotateClockwiseIcon} />}
						param={getNumberParamDefinition({
							definition,
							key: "rotation",
						})}
						value={getMaskNumber({
							params: mask.params,
							key: "rotation",
						})}
						onPreview={previewNumberParam("rotation")}
						onCommit={onCommit}
					/>
				</SectionField>
			)}

			<SectionField label={t("params.feather")}>
				<MaskNumberField
					icon={<HugeiconsIcon icon={FeatherIcon} />}
					param={featherParam}
					value={getMaskNumber({
						params: mask.params,
						key: "feather",
					})}
					onPreview={previewNumberParam("feather")}
					onCommit={onCommit}
				/>
			</SectionField>

			<SectionField label={t("properties.stroke")}>
				<div className="flex flex-col gap-2">
					<div className="flex items-center gap-2">
						<MaskNumberField
							className="flex-1"
							icon="W"
							param={strokeWidthParam}
							value={getMaskNumber({
								params: mask.params,
								key: "strokeWidth",
							})}
							onPreview={previewNumberParam("strokeWidth")}
							onCommit={onCommit}
						/>
						<ColorPicker
							beginDragGesture={timeline.beginPreviewGesture}
							className=""
							label={t("params.strokeColor")}
							value={mask.params.strokeColor.replace(/^#/, "").toUpperCase()}
							onChange={(color) => previewStrokeColor(`#${color}`)}
							onChangeEnd={(color) => {
								previewStrokeColor(`#${color}`);
								onCommit();
							}}
						/>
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
				</div>
			</SectionField>
		</SectionFields>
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
	previewParam,
	onCommit,
	fontSizeParam,
}: {
	mask: TextMask;
	previewParam: PreviewParamHandler;
	onCommit: () => void;
	fontSizeParam: NumberParamDefinition;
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
			<SectionField label={t("common.size")}>
				<MaskNumberField
					icon={<HugeiconsIcon icon={TextFontIcon} />}
					label={t("params.fontSize")}
					param={fontSizeParam}
					value={mask.params.fontSize}
					onPreview={previewNumberParam("fontSize")}
					onCommit={onCommit}
				/>
			</SectionField>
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

function getNumberParamDefinition({
	definition,
	key,
}: {
	definition: RegisteredMaskDefinition;
	key: string;
}): NumberParamDefinition {
	const param = definition.params.find((candidate) => candidate.key === key);

	if (!param || param.type !== "number") {
		throw new Error(`Missing number param definition for mask key "${key}"`);
	}

	return param;
}

function getMaskNumber<
	TParams extends Mask["params"],
	TKey extends keyof TParams & string,
>({ params, key }: { params: TParams; key: TKey }): number {
	const value = params[key];

	if (typeof value !== "number") {
		throw new Error(`Expected numeric mask param for "${key}"`);
	}

	return value;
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
