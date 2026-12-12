"use client";

import { useRef, useState } from "react";
import { NumberField } from "@/components/ui/number-field";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { getChannel, setChannel } from "@/animation";
import { isScalarChannel } from "@/animation/interpolation";
import { hasKeyframesForPath } from "@/animation/keyframe-query";
import type { CurveHandle, ElementAnimations } from "@/animation/types";
import { MIN_TRANSFORM_SCALE } from "@/animation/transform";
import { getBuiltInElementParams } from "@/params/registry";
import { buildTransformGesturePatch, captureTransformGestureTarget, type TransformGestureTarget } from "@/preview/transform-gesture";
import type { ElementRef, TimelineElement, VisualElement } from "@/timeline/types";
import type { ElementUpdate } from "@/timeline/update-pipeline";
import { isLockedElement } from "@/timeline/lock";
import { isTransitionPart } from "@/timeline/transition-link";

type Start = { trackId: string; target: TransformGestureTarget };
/** How far the handles were dragged: the scale in percent, the move in canvas pixels. */
export type TransformChange = { zoom: number; dx: number; dy: number };

const TRANSFORM_KEYS = ["transform.scaleX", "transform.scaleY", "transform.positionX", "transform.positionY"] as const;

/** Clips with a picture to scale and move (not sound, effect clips or transition parts). */
export const hasTransform = (element: TimelineElement) =>
	!isTransitionPart(element) && getBuiltInElementParams({ type: element.type }).some(({ key }) => key === "transform.scaleX");

/** Whether keyframes drive the clip's scale or place: there a drag adds a keyframe at the playhead. */
const keyframed = (element: TimelineElement) =>
	TRANSFORM_KEYS.some((propertyPath) => hasKeyframesForPath({ animations: element.animations, propertyPath }));

/**
 * Every key of a property with its value mapped: on a clip the playhead is not in, a keyframe at the
 * playhead would not show, so its whole animation moves (or scales: with `slope`, each key's curve
 * handles scale by what that key's value was scaled by).
 */
function mapKeyValues({ animations, propertyPath, map, slope }: {
	animations: ElementAnimations | undefined;
	propertyPath: (typeof TRANSFORM_KEYS)[number];
	map: (value: number) => number;
	slope?: (value: number, mapped: number) => number;
}): ElementAnimations | undefined {
	const channel = getChannel({ animations, propertyPath });
	if (!channel || !isScalarChannel(channel)) return animations;
	return setChannel({
		animations,
		propertyPath,
		channel: {
			...channel,
			keys: channel.keys.map((key) => {
				const value = map(key.value);
				const by = slope ? slope(key.value, value) : 1;
				const handle = (curve: CurveHandle | undefined) => curve && { ...curve, dv: curve.dv * by };
				return {
					...key,
					value,
					...(key.leftHandle && { leftHandle: handle(key.leftHandle) }),
					...(key.rightHandle && { rightHandle: handle(key.rightHandle) }),
				};
			}),
		},
	});
}

/** Each clip's transform at the playhead as the drag starts. */
export function transformStart(clips: readonly { trackId: string; element: TimelineElement }[], timelineTime: number): Map<string, Start> {
	return new Map(clips.map(({ trackId, element }) => [element.id, {
		trackId,
		target: captureTransformGestureTarget({ element: element as VisualElement, timelineTime }),
	}]));
}

/**
 * The updates that scale every clip by `zoom` percent (each from its own size, its mirroring and width to
 * height kept) and move it by `dx`, `dy` canvas pixels (each from its own place), as a drag on the canvas
 * does: a property with keyframes gets a keyframe at the playhead when the playhead is in the clip, and
 * otherwise its every key moves or scales the same way (a key at the playhead would not show). Only the
 * properties that change are written.
 */
export function relativeTransformUpdates({ start, change, clips }: {
	start: ReadonlyMap<string, Start>;
	change: TransformChange;
	clips: readonly { element: TimelineElement }[];
}): ElementUpdate[] {
	const factor = Math.max(0, 1 + change.zoom / 100);
	const scaled = (value: number) => {
		const next = Math.round(value * factor * 10000) / 10000;
		return Math.sign(value || 1) * Math.max(MIN_TRANSFORM_SCALE, Math.abs(next));
	};
	return clips.flatMap(({ element }) => {
		const from = start.get(element.id);
		if (!from) return [];
		const now = from.target.values;
		const values: Partial<Record<(typeof TRANSFORM_KEYS)[number], number>> = {};
		let animations = from.target.animations;
		const set = (propertyPath: (typeof TRANSFORM_KEYS)[number], map: (value: number) => number, slope?: (value: number, mapped: number) => number) => {
			if (!from.target.isWithinRange && hasKeyframesForPath({ animations: from.target.animations, propertyPath })) {
				animations = mapKeyValues({ animations, propertyPath, map, slope });
			} else values[propertyPath] = map(now[propertyPath]);
		};
		if (change.zoom !== 0) {
			// The smallest size can stop a key short of the factor: its handles follow its own change.
			const slope = (value: number, mapped: number) => value === 0 ? factor : mapped / value;
			set("transform.scaleX", scaled, slope);
			set("transform.scaleY", scaled, slope);
		}
		if (change.dx !== 0) set("transform.positionX", (value) => Math.round(value + change.dx));
		if (change.dy !== 0) set("transform.positionY", (value) => Math.round(value + change.dy));
		const patch = buildTransformGesturePatch({ target: from.target, values });
		// Outside the clip the patch writes no keys of its own: the moved ones are the clip's animation.
		if (animations !== from.target.animations) patch.animations = animations;
		const changed = Object.keys(patch.params ?? {}).length > 0 || patch.animations !== undefined;
		return changed ? [{ trackId: from.trackId, elementId: element.id, patch }] : [];
	});
}

/** How far one arrow key press changes the scale (percent) or place (pixels); ten times with Shift. */
const KEY_STEP = 1;

/**
 * With several clips selected: drag Scale to scale all their pictures by the same percent and X or Y to
 * move them all by the same distance, each from its own size and place, as one Undo step per drag (or
 * per arrow key press on a focused field). Locked clips keep theirs (the count leaves them out); a clip
 * with keyframes on its scale or place gets a keyframe at the playhead, as on the canvas, or has its whole
 * animation moved when the playhead is not in it.
 */
export function MultiTransformControl({ refs }: { refs: readonly ElementRef[] }) {
	const editor = useEditor();
	const { t } = useI18n();
	const [change, setChange] = useState<TransformChange>({ zoom: 0, dx: 0, dy: 0 });
	const latest = useRef<TransformChange>({ zoom: 0, dx: 0, dy: 0 });
	const start = useRef<Map<string, Start> | null>(null);
	const clips = editor.timeline.getElementsWithTracks({ elements: [...refs] })
		.filter(({ track, element }) => hasTransform(element) && !isLockedElement(track, element))
		.map(({ track, element }) => ({ trackId: track.id, element }));
	if (clips.length < 2) return null;
	const keyed = clips.filter(({ element }) => keyframed(element)).length;

	const reset = () => {
		start.current = null;
		latest.current = { zoom: 0, dx: 0, dy: 0 };
		setChange(latest.current);
	};
	const scrub = (part: keyof TransformChange) => (value: number) => {
		start.current ??= transformStart(clips, editor.playback.getCurrentTime());
		// Scaling down stops at nothing: the smallest size is the floor anyway.
		latest.current = { ...latest.current, [part]: part === "zoom" ? Math.max(-100, Math.round(value)) : Math.round(value) };
		setChange(latest.current);
		const updates = relativeTransformUpdates({ start: start.current, change: latest.current, clips });
		// Back at no change: the clips show as they are.
		if (updates.length) editor.timeline.previewElementUpdates({ updates });
		else editor.timeline.discardPreview();
	};
	const nudge = (part: keyof TransformChange) => (event: React.KeyboardEvent<HTMLInputElement>) => {
		const direction = event.key === "ArrowUp" || event.key === "ArrowRight" ? 1 : event.key === "ArrowDown" || event.key === "ArrowLeft" ? -1 : 0;
		if (!direction || start.current) return;
		event.preventDefault();
		const change = { zoom: 0, dx: 0, dy: 0, [part]: direction * KEY_STEP * (event.shiftKey ? 10 : 1) };
		const updates = relativeTransformUpdates({ start: transformStart(clips, editor.playback.getCurrentTime()), change, clips });
		if (updates.length) editor.timeline.updateElements({ updates });
	};
	const commit = () => {
		if (start.current) {
			const updates = relativeTransformUpdates({ start: start.current, change: latest.current, clips });
			if (updates.length) editor.timeline.updateElements({ updates });
			else editor.timeline.discardPreview();
		}
		reset();
	};
	const cancel = () => {
		editor.timeline.discardPreview();
		reset();
	};
	const signed = (value: number) => `${value > 0 ? "+" : ""}${value}`;
	const field = (part: keyof TransformChange, label: string, icon: string, sensitivity: number) => (
		<NumberField
			icon={icon}
			aria-label={label}
			title={label}
			handleLabel={t("properties.transformAllHandle", { name: label })}
			value={signed(change[part])}
			readOnly
			onKeyDown={nudge(part)}
			dragSensitivity={sensitivity}
			beginScrubGesture={editor.timeline.beginPreviewGesture}
			onScrub={scrub(part)}
			onScrubEnd={commit}
			onScrubCancel={cancel}
		/>
	);
	return (
		<div className="flex flex-col gap-1.5 px-4 pt-4" data-multi-transform="">
			<span className="text-muted-foreground text-xs">{t("properties.transformAll", { count: clips.length })}</span>
			<div className="grid grid-cols-3 gap-2">
				{field("zoom", t("params.scale"), "%", 0.5)}
				{field("dx", t("params.positionX"), "X", 2)}
				{field("dy", t("params.positionY"), "Y", 2)}
			</div>
			{keyed > 0 && <span className="text-muted-foreground text-xs">{t("properties.transformKeyframed", { count: keyed })}</span>}
		</div>
	);
}
