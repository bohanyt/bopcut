"use client";

import { useI18n } from "@/i18n/provider";
import { cn } from "@/utils/ui";
import { clamp } from "@/utils/math";
import { useRef, useState, useLayoutEffect, type ComponentProps } from "react";
import { useFocusLock } from "@/hooks/use-focus-lock";
import { Button } from "@/components/ui/button";
import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowTurnBackwardIcon } from "@hugeicons/core-free-icons";
import { ChevronsLeftRight } from "lucide-react";
import { startPointerScrub } from "./pointer-scrub";
import { finishFocusedField } from "@/utils/browser";

const SUFFIX_GAP_PX = 6;

const DRAG_SENSITIVITIES = {
	default: 1,
	slow: 0.5,
} as const;

type DragSensitivity = "default" | "slow";

type ScrubRange = {
	from: number;
	to: number;
	pixelsPerUnit: number;
};

type ScrubClamp = {
	min?: number;
	max?: number;
};

function clampScrubValue({
	value,
	min,
	max,
}: {
	value: number;
	min?: number;
	max?: number;
}): number {
	if (min != null && max != null) return clamp({ value, min, max });
	if (min != null) return Math.max(min, value);
	if (max != null) return Math.min(max, value);
	return value;
}

function getActiveRange({
	value,
	direction,
	ranges,
}: {
	value: number;
	direction: number;
	ranges: readonly ScrubRange[];
}): ScrubRange | undefined {
	return ranges.find((range) =>
		direction > 0
			? value >= range.from && value < range.to
			: value > range.from && value <= range.to,
	);
}

function scrubAcrossRanges({
	startValue,
	pixelDelta,
	ranges,
	min,
	max,
}: {
	startValue: number;
	pixelDelta: number;
	ranges: readonly ScrubRange[];
	min?: number;
	max?: number;
}): number {
	let currentValue = clampScrubValue({ value: startValue, min, max });
	let remainingPixels = pixelDelta;

	while (remainingPixels !== 0) {
		const direction = Math.sign(remainingPixels);

		const range = getActiveRange({ value: currentValue, direction, ranges });
		if (!range) break;

		const boundary = direction > 0 ? range.to : range.from;
		const pixelsToBoundary =
			Math.abs(boundary - currentValue) * range.pixelsPerUnit;

		if (Math.abs(remainingPixels) <= pixelsToBoundary) {
			currentValue += remainingPixels / range.pixelsPerUnit;
			break;
		}

		currentValue = boundary;
		remainingPixels -= direction * pixelsToBoundary;
	}

	return clampScrubValue({ value: currentValue, min, max });
}

interface NumberFieldProps
	extends Omit<ComponentProps<"input">, "size" | "type"> {
	icon?: React.ReactNode;
	suffix?: string;
	suffixClassName?: string;
	/** A named speed, or how much one pixel of dragging changes the value. */
	dragSensitivity?: DragSensitivity | number;
	scrubRanges?: readonly ScrubRange[];
	scrubClamp?: ScrubClamp;
	onScrub?: (value: number) => void;
	onScrubEnd?: () => void;
	onScrubCancel?: () => void;
	beginScrubGesture?: Parameters<typeof startPointerScrub>[0]["beginGesture"];
	allowExpressions?: boolean;
	onReset?: () => void;
	isDefault?: boolean;
	/** What the drag handle is called for a screen reader, when "Drag to adjust value" does not say which. */
	handleLabel?: string;
	/** Where a drag starts when the field shows no number (several clips with different values). */
	scrubStart?: number;
}

function NumberField({
	className,
	icon,
	suffix,
	suffixClassName,
	disabled,
	dragSensitivity = "default",
	scrubRanges,
	scrubClamp,
	onScrub,
	onScrubEnd,
	onScrubCancel,
	beginScrubGesture,
	value,
	allowExpressions = true,
	onKeyDown,
	onFocus,
	onBlur,
	onMouseDown,
	onReset,
	isDefault = false,
	handleLabel,
	scrubStart = 0,
	ref,
	...props
}: NumberFieldProps & { ref?: React.Ref<HTMLInputElement> }) {
	const { t } = useI18n();
	const inputRef = useRef<HTMLInputElement>(null);
	const ghostRef = useRef<HTMLSpanElement>(null);
	const cancelScrub = useRef<(() => void) | null>(null);
	const [isInputFocused, setIsInputFocused] = useState(false);
	const [suffixLeft, setSuffixLeft] = useState(0);
	const ghostValue = Array.isArray(value) ? value.join(", ") : String(value ?? "");

	useLayoutEffect(() => {
		if (!suffix) {
			setSuffixLeft(0);
			return;
		}
		if (!ghostRef.current || !inputRef.current) return;
		if (ghostRef.current.textContent !== ghostValue) {
			ghostRef.current.textContent = ghostValue;
		}
		// The input's own window: the field may render in a document other than the global one.
		const view = inputRef.current.ownerDocument.defaultView;
		const paddingLeft =
			parseFloat(view?.getComputedStyle(inputRef.current).paddingLeft ?? "") || 0;
		setSuffixLeft(paddingLeft + ghostRef.current.offsetWidth);
	}, [ghostValue, suffix]);

	const { containerRef: wrapperRef } = useFocusLock<HTMLDivElement>({
		isActive: isInputFocused,
		onDismiss: () => inputRef.current?.blur(),
		cursor: "text",
		allowSelector: "input, textarea, [contenteditable]",
	});

	// A field that can be scrubbed always shows a handle: its short label, or a plain arrows mark.
	const handle = icon ?? (onScrub ? <ChevronsLeftRight /> : null);
	const canScrub = Boolean(handle && onScrub);
	useLayoutEffect(() => () => cancelScrub.current?.(), [
		canScrub,
		disabled,
		beginScrubGesture,
	]);

	const handleIconPointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
		if (!onScrub || disabled || event.button !== 0 || !event.isPrimary) return;
		cancelScrub.current?.();
		const parsed = parseFloat(String(value ?? "0"));
		const startValue = Number.isNaN(parsed) ? scrubStart : parsed;
		finishFocusedField(event.currentTarget);
		let pixelDelta = 0;

		cancelScrub.current = startPointerScrub({
			target: event.currentTarget,
			pointerId: event.pointerId,
			touchX: event.pointerType === "touch" || event.pointerType === "pen" ? event.clientX : undefined,
			beginGesture: beginScrubGesture,
			onEnd: () => {
				cancelScrub.current = null;
			},
			onMove: (delta) => {
				pixelDelta += delta;
				const newValue = scrubRanges
					? scrubAcrossRanges({
							startValue,
							pixelDelta,
							ranges: scrubRanges,
							min: scrubClamp?.min,
							max: scrubClamp?.max,
						})
					: startValue + pixelDelta * (typeof dragSensitivity === "number" ? dragSensitivity : DRAG_SENSITIVITIES[dragSensitivity]);
				onScrub(newValue);
			},
			onCommit: () => onScrubEnd?.(),
			onCancel: () => onScrubCancel?.(),
		});
	};

	const inputNode = (
		<input
			type={allowExpressions ? "text" : "number"}
			inputMode={allowExpressions ? "decimal" : undefined}
			ref={inputRef}
			disabled={disabled}
			value={value}
			className="text-sm leading-none bg-transparent outline-none min-w-0 flex-1 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
			onMouseDown={(event) => {
				const inputElement = event.currentTarget;
				const shouldPreventNativeCaretPlacement =
					event.button === 0 && document.activeElement !== inputElement;
				if (shouldPreventNativeCaretPlacement) {
					event.preventDefault();
					inputElement.focus();
					inputElement.select();
				}
				onMouseDown?.(event);
			}}
			onFocus={(event) => {
				setIsInputFocused(true);
				event.currentTarget.select();
				onFocus?.(event);
			}}
			onKeyDown={(event) => {
				if (event.nativeEvent.isComposing) return;
				const shouldBlurInput = event.key === "Enter" || event.key === "Escape";
				// The handler sees the key before the blur, so Escape can drop the edit instead of committing it.
				onKeyDown?.(event);
				if (shouldBlurInput) event.currentTarget.blur();
			}}
			onBlur={(event) => {
				setIsInputFocused(false);
				onBlur?.(event);
			}}
			{...props}
		/>
	);

	return (
		<div
			ref={wrapperRef}
			data-number-field=""
			className={cn(
				"border-border bg-accent flex h-7 pointer-coarse:h-9 w-full min-w-0 items-center rounded-md border text-sm outline-none cursor-text disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 focus-within:border-primary focus-within:ring-0 focus-within:ring-primary/10 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40",
				disabled && "pointer-events-none cursor-not-allowed opacity-50",
				className,
			)}
		>
			{handle &&
				(canScrub ? (
					<button
						type="button"
						aria-label={handleLabel ?? t("common.dragToAdjust")}
						disabled={disabled}
						className="text-muted-foreground [&_svg]:size-3.5! shrink-0 touch-none select-none pl-2.5 text-sm leading-none cursor-ew-resize"
						onMouseDown={(event) => event.preventDefault()}
						onPointerDown={handleIconPointerDown}
					>
						{handle}
					</button>
				) : (
					<span className="text-muted-foreground [&_svg]:size-3.5! shrink-0 select-none pl-2.5 text-sm leading-none">
						{handle}
					</span>
				))}
			<span
				className={cn(
					"relative flex flex-1 min-w-0 items-center",
					handle ? "px-1.5" : "pl-2.5",
					onReset ? "pr-0" : "pr-2.5",
				)}
			>
				{inputNode}
				{suffix && (
					<>
						{/* Ghost mirrors value text to measure width for suffix positioning */}
						<span
							ref={ghostRef}
							className="invisible absolute text-sm leading-none whitespace-pre pointer-events-none"
							aria-hidden="true"
						>
							{ghostValue}
						</span>
						<span
							className={cn(
								"absolute top-1/2 -translate-y-1/2 select-none pointer-events-none text-sm leading-none",
								suffixClassName,
							)}
							style={{ left: suffixLeft + SUFFIX_GAP_PX }}
						>
							{suffix}
						</span>
					</>
				)}
			</span>
			{onReset && !isDefault && (
				<div className="shrink-0 pr-2 flex items-center">
					<Button
						variant="text"
						size="text"
						aria-label={t("common.resetToDefault")}
						onClick={onReset}
					>
						<HugeiconsIcon icon={ArrowTurnBackwardIcon} className="size-3.5!" />
					</Button>
				</div>
			)}
		</div>
	);
}

export { NumberField };
