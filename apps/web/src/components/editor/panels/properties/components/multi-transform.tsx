"use client";

import { useRef, useState } from "react";
import { NumberField } from "@/components/ui/number-field";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { MIN_TRANSFORM_SCALE } from "@/animation/transform";
import { getBuiltInElementParams } from "@/params/registry";
import type { ElementRef, TimelineElement } from "@/timeline/types";
import type { ElementUpdate } from "@/timeline/update-pipeline";
import { isLockedElement } from "@/timeline/lock";
import { isTransitionPart } from "@/timeline/transition-link";

type Start = { trackId: string; scaleX: number; scaleY: number; positionX: number; positionY: number };
/** How far the handles were dragged: the zoom in percent, the move in canvas pixels. */
export type TransformChange = { zoom: number; dx: number; dy: number };

const SCALE_KEYS = ["transform.scaleX", "transform.scaleY"];
const POSITION_KEYS = ["transform.positionX", "transform.positionY"];

/** Clips with a picture to zoom and move (not sound, effect clips or transition parts). */
export const hasTransform = (element: TimelineElement) =>
	!isTransitionPart(element) && getBuiltInElementParams({ type: element.type }).some(({ key }) => key === "transform.scaleX");

/** Whether keyframes drive any of these properties: then a new base value would not show, so the clip keeps its own. */
const keyframed = (element: TimelineElement, keys: readonly string[]) => keys.some((key) => !!element.animations?.[key]);

const number = (element: TimelineElement, key: string, fallback: number) => {
	const value = (element.params as Record<string, unknown>)[key];
	return typeof value === "number" && Number.isFinite(value) ? value : fallback;
};

/** Each clip's transform as the drag starts. */
export function transformStart(clips: readonly { trackId: string; element: TimelineElement }[]): Map<string, Start> {
	return new Map(clips.map(({ trackId, element }) => [element.id, {
		trackId,
		scaleX: number(element, "transform.scaleX", 1),
		scaleY: number(element, "transform.scaleY", 1),
		positionX: number(element, "transform.positionX", 0),
		positionY: number(element, "transform.positionY", 0),
	}]));
}

/**
 * The updates that zoom every clip by `zoom` percent (each from its own size, its mirroring and width to
 * height kept) and move it by `dx`, `dy` canvas pixels (each from its own place). A side a clip has keyframes
 * on is left out for that clip.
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
		const params: Record<string, number> = {};
		if (change.zoom !== 0 && !keyframed(element, SCALE_KEYS)) {
			params["transform.scaleX"] = scaled(from.scaleX);
			params["transform.scaleY"] = scaled(from.scaleY);
		}
		if ((change.dx !== 0 || change.dy !== 0) && !keyframed(element, POSITION_KEYS)) {
			params["transform.positionX"] = Math.round(from.positionX + change.dx);
			params["transform.positionY"] = Math.round(from.positionY + change.dy);
		}
		return Object.keys(params).length ? [{ trackId: from.trackId, elementId: element.id, patch: { params } as Partial<TimelineElement> }] : [];
	});
}

/**
 * With several clips selected: drag Zoom to zoom all their pictures by the same percent and X or Y to move
 * them all by the same distance, each from its own size and place, as one Undo step per drag. Locked clips
 * keep theirs (the count leaves them out); a clip with keyframes on its size or place keeps that side.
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
	const kept = clips.filter(({ element }) => keyframed(element, SCALE_KEYS) || keyframed(element, POSITION_KEYS)).length;

	const reset = () => {
		start.current = null;
		latest.current = { zoom: 0, dx: 0, dy: 0 };
		setChange(latest.current);
	};
	const scrub = (part: keyof TransformChange) => (value: number) => {
		start.current ??= transformStart(clips);
		latest.current = { ...latest.current, [part]: Math.round(value) };
		setChange(latest.current);
		editor.timeline.previewElementUpdates({ updates: relativeTransformUpdates({ start: start.current, change: latest.current, clips }) });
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
			value={signed(change[part])}
			readOnly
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
			{kept > 0 && <span className="text-muted-foreground text-xs">{t("properties.transformKeyframed", { count: kept })}</span>}
		</div>
	);
}
