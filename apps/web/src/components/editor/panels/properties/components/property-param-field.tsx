"use client";

import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent, type ReactNode } from "react";
import { useI18n } from "@/i18n/provider";
import {
	clampToNumberRange,
	type ParamDefinition,
	type NumberParamDefinition,
	type ParamValue,
} from "@/params";
import {
	formatNumberForDisplay,
	getFractionDigitsForStep,
	parseDecimalInput,
} from "@/utils/math";
import { SectionField } from "@/components/section";
import { NumberField } from "@/components/ui/number-field";
import { Slider } from "@/components/ui/slider";
import type { PreviewGesture } from "@/core/managers/timeline-manager";
import { Switch } from "@/components/ui/switch";
import { ColorPicker } from "@/components/ui/color-picker";
import { FontPicker } from "@/components/ui/font-picker";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { usePropertyDraft } from "../hooks/use-property-draft";
import { fromSliderPosition, keyedSliderValue, scrubPerPixel, settleOnDetent, SLIDER_POSITIONS, toSliderPosition, type SliderScale } from "@/params/slider-scale";
import { PropertyKeyframeToggle } from "../rules/follow-controls";
import { RuleButton, type RuleOf, RulePanel } from "../rules/rule-controls";
import { Textarea } from "@/components/ui/textarea";
import { useEditor } from "@/editor/use-editor";
import type { EditorCore } from "@/core";
import { useCommittedRef } from "@/hooks/use-committed-ref";
import { LutField } from "@/effects/components/lut-field";
import { PictureField } from "@/media/components/picture-field";

export function PropertyParamField({
	param,
	value,
	live,
	clipSeconds,
	onPreview,
	onCommit,
	keyframe,
	rule,
	afterLabel,
	suffix,
	name,
	placeholder,
	shortText,
}: {
	param: ParamDefinition;
	value: ParamValue;
	/** Of a number: what it shows instead of `value` while the clip is being changed elsewhere (dragged in the preview), or null. */
	live?: (editor: EditorCore) => number | null;
	/** The field's name, when it is not the setting's. */
	name?: string;
	/** Of a text field that is empty, and of a picture when those it sets differ. */
	placeholder?: string;
	/** A text of one line: the field starts that high, and Enter leaves it (Shift+Enter starts a line). */
	shortText?: boolean;
	onPreview: (value: ParamValue) => void;
	onCommit: () => void;
	keyframe?: {
		isActive: boolean;
		isDisabled: boolean;
		onToggle: () => void;
	};
	/** The property itself, for a movement of its own (a sway, a loop): its button and, when open, its panel. */
	rule?: RuleOf;
	/** The clip's length in seconds, for sliders limited to half of it. */
	clipSeconds?: number;
	/** A control at the right end of the label's line. */
	afterLabel?: ReactNode;
	/** The unit after a number (a percent setting shows "%" by itself). */
	suffix?: string;
}) {
	const { locale, t } = useI18n();
	const label = name ?? t(param.labelKey);
	const field = (
		<SectionField
			label={label}
			afterLabel={afterLabel}
			beforeLabel={
				keyframe && param.keyframable !== false ? (
					<>
						<PropertyKeyframeToggle
							of={rule}
							isActive={keyframe.isActive}
							isDisabled={keyframe.isDisabled}
							title={t("properties.toggleKeyframe", { property: label.toLocaleLowerCase(locale) })}
							onToggle={keyframe.onToggle}
						/>
						{rule && <RuleButton of={rule} name={label} param={param} />}
					</>
				) : undefined
			}
		>
			<ParamInput
				param={param}
				label={label}
				placeholder={placeholder}
				shortText={shortText}
				value={value}
				live={live}
				clipSeconds={clipSeconds}
				suffix={suffix}
				onPreview={onPreview}
				onCommit={onCommit}
			/>
		</SectionField>
	);
	return rule ? <>{field}<RulePanel of={rule} name={label} shown={param} suffix={suffix} /></> : field;
}

/**
 * The setting as its field shows it: a percent setting (`unit`) in percent of its maximum, 0 to 100,
 * with its slider. What is stored keeps its own range.
 */
export function shownNumberParam(param: NumberParamDefinition): NumberParamDefinition {
	if (param.unit !== "percent" || param.max === undefined || param.max <= 0) return param;
	const factor = 100 / param.max;
	const scaled = (value: number | undefined) => (value === undefined ? undefined : value * factor);
	return {
		...param,
		unit: undefined,
		displayMultiplier: factor,
		min: param.min * factor,
		max: 100,
		step: param.step * factor,
		minMagnitude: scaled(param.minMagnitude),
		slider: param.slider && {
			...param.slider,
			min: scaled(param.slider.min),
			max: scaled(param.slider.max),
			step: scaled(param.slider.step),
			detent: scaled(param.slider.detent),
		},
	};
}

function ParamInput({
	param,
	label,
	placeholder,
	shortText,
	value,
	live,
	clipSeconds,
	suffix,
	onPreview,
	onCommit,
}: {
	param: ParamDefinition;
	/** The label beside a field is not tied to it: each control carries its own name. */
	label: string;
	placeholder?: string;
	shortText?: boolean;
	value: ParamValue;
	live?: (editor: EditorCore) => number | null;
	clipSeconds?: number;
	suffix?: string;
	onPreview: (value: ParamValue) => void;
	onCommit: () => void;
}) {
	const { t } = useI18n();
	const { timeline } = useEditor();
	if (param.type === "number") {
		return (
			<NumberParamField
				param={shownNumberParam(param)}
				label={label}
				saved={typeof value === "number" ? value : Number(value)}
				live={live}
				clipSeconds={clipSeconds}
				suffix={suffix ?? (param.unit === "percent" ? "%" : undefined)}
				onPreview={onPreview}
				onCommit={onCommit}
			/>
		);
	}

	if (param.type === "boolean") {
		return (
			<Switch
				aria-label={label}
				checked={Boolean(value)}
				onCheckedChange={(checked) => {
					onPreview(checked);
					onCommit();
				}}
			/>
		);
	}

	if (param.type === "select") {
		return (
			<Select
				value={String(value)}
				onValueChange={(selected) => {
					onPreview(selected);
					onCommit();
				}}
			>
				<SelectTrigger className="w-full" aria-label={label}>
					<SelectValue />
				</SelectTrigger>
				<SelectContent>
					{param.options.map((option) => (
						<SelectItem key={option.value} value={option.value}>
							{t(option.labelKey)}
						</SelectItem>
					))}
				</SelectContent>
			</Select>
		);
	}

	if (param.type === "color") {
		return (
			<ColorPicker
				label={label}
				beginDragGesture={timeline.beginPreviewGesture}
				value={String(value).replace(/^#/, "").toUpperCase()}
				onChange={(color) => onPreview(`#${color}`)}
				onChangeEnd={(color) => {
					onPreview(`#${color}`);
					onCommit();
				}}
			/>
		);
	}

	if (param.type === "font") {
		return (
			<FontPicker
				label={label}
				defaultValue={String(value)}
				onValueChange={(family) => {
					onPreview(family);
					onCommit();
				}}
			/>
		);
	}

	if (param.type === "text") {
		return (
			<TextParamField
				label={label}
				multiline
				placeholder={placeholder}
				short={shortText}
				value={String(value)}
				onPreview={onPreview}
				onCommit={onCommit}
			/>
		);
	}

	if (param.type === "lut") {
		return <LutField label={label} value={String(value)} onPreview={onPreview} onCommit={onCommit} />;
	}

	if (param.type === "picture") {
		return <PictureField label={label} value={String(value)} placeholder={placeholder} onPreview={onPreview} onCommit={onCommit} />;
	}

	// A curve has no field of its own: the effect draws all of its curves in one graph (see CurvesField).
	return null;
}

/** `value` is the committed text: what is typed is kept here until it is committed. */
function TextParamField({
	label,
	multiline,
	placeholder,
	short,
	value,
	onPreview,
	onCommit,
}: {
	label: string;
	multiline: boolean;
	placeholder?: string;
	short?: boolean;
	value: string;
	onPreview: (value: string) => void;
	onCommit: () => void;
}) {
	const { timeline } = useEditor();
	const [draft, setDraft] = useState<string | null>(null);
	const cancelled = useRef(false);
	const unmount = useCommittedRef(() => {
		if (draft !== null) onCommit();
	});
	// Another clip was selected while typing.
	useEffect(() => () => unmount.current(), [unmount]);

	const field = {
		"aria-label": label,
		placeholder,
		value: draft ?? value,
		onChange: ({ currentTarget }: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
			setDraft(currentTarget.value);
			onPreview(currentTarget.value);
		},
		/** Escape leaves the field without committing: the blur that follows drops the edit. */
		onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
			if (event.key === "Escape") cancelled.current = true;
			if (!short || event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
			event.preventDefault();
			event.currentTarget.blur();
		},
		onBlur: () => {
			if (cancelled.current) {
				cancelled.current = false;
				if (draft !== null) timeline.discardPreview();
			} else {
				onCommit();
			}
			setDraft(null);
		},
	};
	return multiline ? (
		<Textarea {...field} {...(short && { rows: 1, className: "min-h-9 field-sizing-content" })} />
	) : (
		<input
			className="border-input bg-accent h-9 w-full rounded-md border px-3 text-sm outline-none"
			{...field}
		/>
	);
}

function NumberParamField({
	param,
	label,
	saved,
	live,
	clipSeconds,
	suffix,
	onPreview,
	onCommit,
}: {
	param: NumberParamDefinition;
	/** The field's accessible name: the short label shown next to it is often a single letter. */
	label: string;
	saved: number;
	live?: (editor: EditorCore) => number | null;
	clipSeconds?: number;
	suffix?: string;
	onPreview: (value: number) => void;
	onCommit: () => void;
}) {
	const { timeline } = useEditor();
	// Read here, so that a drag in the preview draws the number again and not the whole field.
	const value = useEditor((editor) => live?.(editor) ?? saved);
	const { min, step, displayMultiplier = 1 } = param;
	const slider = param.slider;
	// The value under a dragged slider thumb or the number's own drag handle: the number and the
	// slider follow the drag (the panel itself shows the saved value until release).
	const [sliding, setSliding] = useState<number | null>(null);
	// A fade is at most half the clip, whether it is typed, dragged or slid.
	const max = slider?.halfOfClip && clipSeconds
		? Math.max(min + step, Math.min(param.max ?? Infinity, (clipSeconds / 2) * displayMultiplier))
		: param.max;
	const displayValue = value * displayMultiplier;
	const toFieldValue = (nextDisplayValue: number) =>
		clampToNumberRange({ value: nextDisplayValue, step, min, max, minMagnitude: param.minMagnitude });

	const previewFromDisplay = (displayVal: number) => {
		onPreview(toFieldValue(displayVal) / displayMultiplier);
	};

	const maxFractionDigits = getFractionDigitsForStep({ step });

	const draft = usePropertyDraft({
		displayValue: formatNumberForDisplay({
			value: displayValue,
			maxFractionDigits,
		}),
		parse: (input) => {
			const parsed = parseDecimalInput({ input });
			if (parsed === null) return null;
			return toFieldValue(parsed);
		},
		onPreview: previewFromDisplay,
		onCommit,
		onInvalid: () => timeline.discardPreview(),
	});

	const handleReset = () => {
		onPreview(param.default);
		onCommit();
	};

	const field = (
		<NumberField
			icon={param.shortLabel}
			suffix={suffix}
			aria-label={label}
			value={sliding !== null ? formatNumberForDisplay({ value: sliding, maxFractionDigits }) : draft.displayValue}
			dragSensitivity={param.scrubPerPixel ?? scrubPerPixel({ min, max, step })}
			isDefault={value === param.default}
			onFocus={draft.onFocus}
			onChange={draft.onChange}
			onBlur={draft.onBlur}
			onKeyDown={draft.onKeyDown}
			onScrub={(next) => {
				setSliding(toFieldValue(next));
				previewFromDisplay(next);
			}}
			onScrubEnd={() => {
				setSliding(null);
				onCommit();
			}}
			onScrubCancel={() => setSliding(null)}
			beginScrubGesture={timeline.beginPreviewGesture}
			onReset={handleReset}
		/>
	);
	const sliderMax = slider?.max !== undefined ? (max !== undefined ? Math.min(slider.max, max) : slider.max) : max;
	if (!slider || sliderMax === undefined) return field;
	// Slider and number share one row: the slider adds no height to the panel.
	return (
		<div className="flex items-center gap-2">
			<ParamSlider
				label={label}
				scale={{ min: Math.max(min, slider.min ?? min), max: sliderMax, curve: slider.curve ?? "linear" }}
				step={slider.step ?? step}
				value={sliding ?? displayValue}
				detent={slider.detent}
				format={(next) => formatNumberForDisplay({ value: next, maxFractionDigits })}
				onSliding={setSliding}
				onSlide={previewFromDisplay}
				onCommit={onCommit}
				onReset={handleReset}
			/>
			<div className="w-24 shrink-0">{field}</div>
		</div>
	);
}

/**
 * A slider for a number: one drag is one preview committed on release (one Undo step), and Escape
 * during a drag drops it. Near the detent (marked on the track) it settles on it; a double-click
 * resets the value. A linear slider works in the value's own units; a curved one in positions.
 */
export function ParamSlider({ label, scale, step, value, detent, format, onSliding, onSlide, onCommit, onReset }: {
	label: string; scale: SliderScale; step: number; value: number; detent?: number;
	format: (value: number) => string;
	onSliding: (value: number | null) => void;
	onSlide: (value: number) => void; onCommit: () => void; onReset: () => void;
}) {
	const { timeline } = useEditor();
	const gesture = useRef<PreviewGesture | null>(null);
	// True while a key press is handled: the slider reports the commit before the change then, and a
	// key moves the value in one go, so each press is saved at once without a preview.
	const keying = useRef(false);
	// The panel shows the saved value while a drag previews: the slider keeps its own until release,
	// so it moves under the pointer and reports the change on release.
	const [sliding, setSlidingValue] = useState<number | null>(null);
	const setSliding = (next: number | null) => {
		setSlidingValue(next);
		onSliding(next);
	};
	const curved = scale.curve !== "linear";
	const shown = sliding ?? value;
	const toSlider = (next: number) => curved ? toSliderPosition(next, scale) : Math.max(scale.min, Math.min(scale.max, next));
	const fromSlider = (position: number) => curved ? fromSliderPosition(position, scale) : position;
	const end = () => {
		gesture.current?.finish();
		gesture.current = null;
		setSliding(null);
	};
	const detentAt = detent !== undefined && detent > scale.min && detent < scale.max
		? (curved ? toSliderPosition(detent, scale) / SLIDER_POSITIONS : (detent - scale.min) / (scale.max - scale.min)) * 100
		: null;
	return (
		<div
			className="relative min-w-0 flex-1"
			onKeyDownCapture={() => {
				keying.current = true;
			}}
			onKeyDown={(event) => {
				keying.current = false;
				if (event.key !== "Escape" || !gesture.current) return;
				event.stopPropagation();
				gesture.current.cancel();
			}}
		>
			{detentAt !== null && (
				<span aria-hidden="true" className="bg-muted-foreground/60 pointer-events-none absolute top-1/2 h-2.5 w-px -translate-y-1/2" style={{ left: `${detentAt}%` }} />
			)}
			<Slider
				aria-label={label}
				min={curved ? 0 : scale.min}
				max={curved ? SLIDER_POSITIONS : scale.max}
				step={curved ? 1 : step}
				value={[toSlider(shown)]}
				valueText={curved ? format(shown) : undefined}
				onPointerDown={() => {
					gesture.current?.finish();
					gesture.current = timeline.beginPreviewGesture(() => {
						gesture.current = null;
						setSliding(null);
					});
				}}
				onValueChange={([next]) => {
					// The detent helps a dragging pointer; a key step must be able to leave it.
					if (keying.current) {
						onSlide(curved ? keyedSliderValue({ value: shown, position: next, scale, step }) : fromSlider(next));
						onCommit();
						return;
					}
					const settled = settleOnDetent(fromSlider(next), detent, scale);
					setSliding(settled);
					onSlide(settled);
				}}
				onValueCommit={() => {
					if (keying.current) return;
					onCommit();
					end();
				}}
				onDoubleClick={onReset}
			/>
		</div>
	);
}
