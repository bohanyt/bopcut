"use client";

import { useState } from "react";
import {
	getKeyframeAtTime,
	hasKeyframesForPath,
	resolveAnimationPathValueAtTime,
	upsertPathKeyframe,
} from "@/animation";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { coerceParamValue, getParamChannelLayout, type NumberParamDefinition, type ParamValue } from "@/params";
import { writeElementParamValue, type ElementParamDefinition } from "@/params/registry";
import type { TimelineElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { useElementPlayhead } from "../hooks/use-element-playhead";
import { PropertyParamField } from "./property-param-field";
import { ElementParamField } from "./element-params-tab";

/** Scale's slider reaches from a tenth to four times the size; typing goes further. 100% sits near its middle. */
const SCALE_SLIDER = { min: 10, max: 400, detent: 100, curve: "quadratic" as const };

/** A scale setting (1 = full size) as its field shows it: in percent, with a slider. */
export function scaleInPercent(param: NumberParamDefinition): NumberParamDefinition {
	return {
		...param,
		displayMultiplier: 100,
		min: param.min * 100,
		max: param.max === undefined ? undefined : param.max * 100,
		step: 1,
		minMagnitude: param.minMagnitude === undefined ? undefined : param.minMagnitude * 100,
		slider: SCALE_SLIDER,
	};
}

/**
 * One size for both scales after a change to `size`: each is multiplied by the same factor, so a
 * mirrored side stays mirrored and a stretched clip keeps its stretch.
 */
export function resizeUniformly({ x, y, size }: { x: number; y: number; size: number }): { x: number; y: number } {
	const current = Math.max(Math.abs(x), Math.abs(y));
	if (current === 0) return { x: Math.sign(x || 1) * size, y: Math.sign(y || 1) * size };
	const factor = size / current;
	return { x: x * factor, y: y * factor };
}

/**
 * The scale (1 = the whole clip fits the frame) at which a picture of this size covers the whole frame,
 * cropping what sticks out; null without the picture's size.
 */
export function fillScale({ media, canvas }: {
	media?: { width?: number; height?: number } | null;
	canvas?: { width: number; height: number } | null;
}): number | null {
	if (!media?.width || !media.height || !canvas?.width || !canvas.height) return null;
	const across = canvas.width / media.width;
	const down = canvas.height / media.height;
	return Math.max(across, down) / Math.min(across, down);
}

/**
 * Scale as editors such as CapCut show it: one percent slider that keeps the clip's proportions, and a
 * "Uniform scale" switch that splits it into width (X) and height (Y), each with its own slider.
 */
export function ScaleFields({
	element,
	trackId,
	xParam,
	yParam,
	baseX,
	baseY,
}: {
	element: TimelineElement;
	trackId: string;
	xParam: ElementParamDefinition;
	yParam: ElementParamDefinition;
	baseX: number;
	baseY: number;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	// A video or photo can be sized to fit or to fill the frame in one click.
	const fill = useEditor((e) => fillScale({
		media: "mediaId" in element ? e.media.getAssets().find((asset) => asset.id === element.mediaId) : null,
		canvas: e.project.getActiveOrNull()?.settings.canvasSize,
	}));
	const hasX = hasKeyframesForPath({ animations: element.animations, propertyPath: xParam.key });
	const hasY = hasKeyframesForPath({ animations: element.animations, propertyPath: yParam.key });
	const { localTime, isPlayheadWithinElementRange, getLocalTime } = useElementPlayhead({
		startTime: element.startTime,
		duration: element.duration,
		hasKeyframes: hasX || hasY,
	});
	const valueOf = ({ param, base }: { param: ElementParamDefinition; base: number }) => Number(resolveAnimationPathValueAtTime({
		animations: element.animations,
		propertyPath: param.key,
		localTime,
		fallbackValue: base,
	}));
	const x = valueOf({ param: xParam, base: baseX });
	const y = valueOf({ param: yParam, base: baseY });
	// Uniform while both sides have one size, as a new clip does; the person can split them.
	const [uniform, setUniform] = useState(() => Math.abs(Math.abs(x) - Math.abs(y)) < 1e-6);

	if (xParam.type !== "number" || yParam.type !== "number") return null;
	const uniformSwitch = (
		<>
			<span className="text-muted-foreground text-xs">{t("properties.uniformScale")}</span>
			<Switch aria-label={t("properties.uniformScale")} checked={uniform} onCheckedChange={setUniform} />
		</>
	);

	if (!uniform) {
		return (
			<>
				<ElementParamField element={element} trackId={trackId} param={xParam} baseValue={baseX} shown={scaleInPercent(xParam)} suffix="%" afterLabel={uniformSwitch} />
				<ElementParamField element={element} trackId={trackId} param={yParam} baseValue={baseY} shown={scaleInPercent(yParam)} suffix="%" />
			</>
		);
	}

	// Both scales change in one preview and one Undo step, keyframed where the setting already has keyframes.
	const updatesFor = (next: { x: number; y: number }): TimelineElement => {
		let updated = element;
		let animations = element.animations;
		for (const [param, value, keyed] of [[xParam, next.x, hasX], [yParam, next.y, hasY]] as const) {
			if (keyed && isPlayheadWithinElementRange) {
				animations = upsertPathKeyframe({
					animations,
					propertyPath: param.key,
					time: localTime,
					value,
					channelLayout: getParamChannelLayout({ param }),
					coerceValue: ({ value: raw }) => coerceParamValue({ param, value: raw }),
				});
			} else {
				updated = writeElementParamValue({ element: updated, param, value });
			}
		}
		return { ...updated, animations };
	};

	const keyframeAt = (param: ElementParamDefinition) => isPlayheadWithinElementRange
		? getKeyframeAtTime({ animations: element.animations, propertyPath: param.key, time: localTime })
		: null;
	const xKey = keyframeAt(xParam);
	const yKey = keyframeAt(yParam);
	const size = Math.max(Math.abs(x), Math.abs(y));
	const resizeTo = (next: number) => {
		editor.timeline.previewElements({
			updates: [{ trackId, elementId: element.id, updates: updatesFor(resizeUniformly({ x, y, size: next })) }],
		});
		editor.timeline.commitPreview();
	};
	const quickSizes = fill !== null && (
		<>
			{([["properties.fit", "properties.fitHint", 1], ["properties.fill", "properties.fillHint", fill]] as const).map(([label, hint, target]) => (
				<Button
					key={label}
					variant="text"
					size="text"
					className="text-muted-foreground hover:text-foreground text-xs"
					title={t(hint)}
					aria-label={`${t(label)}: ${t(hint)}`}
					onClick={() => resizeTo(target)}
				>
					{t(label)}
				</Button>
			))}
			<span aria-hidden="true" className="bg-border mx-0.5 h-3 w-px" />
		</>
	);
	const sizeParam: NumberParamDefinition = { ...scaleInPercent(yParam), key: "transform.scale", labelKey: "params.scale", min: 0, default: 1 };

	return (
		<PropertyParamField
			param={sizeParam}
			value={size}
			clipSeconds={element.duration / TICKS_PER_SECOND}
			suffix="%"
			afterLabel={<>{quickSizes}{uniformSwitch}</>}
			onPreview={(value: ParamValue) => {
				editor.timeline.previewElements({
					updates: [{ trackId, elementId: element.id, updates: updatesFor(resizeUniformly({ x, y, size: Number(value) })) }],
				});
			}}
			onCommit={() => editor.timeline.commitPreview()}
			keyframe={{
				isActive: xKey !== null || yKey !== null,
				isDisabled: !isPlayheadWithinElementRange,
				onToggle: () => {
					if (!isPlayheadWithinElementRange) return;
					const existing = [[xParam, xKey], [yParam, yKey]] as const;
					if (xKey || yKey) {
						editor.timeline.removeKeyframes({
							keyframes: existing.flatMap(([param, key]) => key ? [{ trackId, elementId: element.id, propertyPath: param.key, keyframeId: key.id }] : []),
						});
						return;
					}
					const time = hasX || hasY ? localTime : getLocalTime();
					editor.timeline.upsertKeyframes({
						keyframes: [
							{ trackId, elementId: element.id, propertyPath: xParam.key, time, value: x },
							{ trackId, elementId: element.id, propertyPath: yParam.key, time, value: y },
						],
					});
				},
			}}
		/>
	);
}
