"use client";

import { HugeiconsIcon } from "@hugeicons/react";
import {
	AlignBottomIcon,
	AlignHorizontalCenterIcon,
	AlignLeftIcon,
	AlignRightIcon,
	AlignTopIcon,
	AlignVerticalCenterIcon,
} from "@hugeicons/core-free-icons";
import {
	getElementLocalTime,
	atRest,
	hasKeyframesForPath,
	keyTime,
	resolveAnimationPathValueAtTime,
	upsertPathKeyframe,
} from "@/animation";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey } from "@/i18n/translate";
import { coerceParamValue, getParamChannelLayout } from "@/params";
import { writeElementParamValue, type ElementParamDefinition } from "@/params/registry";
import { compoundBounds } from "@/preview/compound-bounds";
import { getCornerPosition, getElementBounds, type ElementBounds } from "@/preview/element-bounds";
import { buildTransformGesturePatch, captureTransformGestureTarget } from "@/preview/transform-gesture";
import type { TimelineElement, VisualElement } from "@/timeline";
import { mediaTime } from "@/wasm";
import { keysMovedTo } from "../move-keys";

export type FrameAlign = "left" | "center" | "right" | "top" | "middle" | "bottom";

/**
 * How far a clip moves, in canvas pixels, to line up with an edge or the middle of the frame. A turned
 * clip lines up by the box around it, so none of it sticks out on that side.
 */
export function frameAlignShift({ bounds, canvasSize, align }: {
	bounds: ElementBounds;
	canvasSize: { width: number; height: number };
	align: FrameAlign;
}): { x: number; y: number } {
	const corners = (["top-left", "top-right", "bottom-left", "bottom-right"] as const).map((corner) =>
		getCornerPosition({ bounds, corner }),
	);
	const left = Math.min(...corners.map((corner) => corner.x));
	const right = Math.max(...corners.map((corner) => corner.x));
	const top = Math.min(...corners.map((corner) => corner.y));
	const bottom = Math.max(...corners.map((corner) => corner.y));
	switch (align) {
		case "left": return { x: -left, y: 0 };
		case "center": return { x: canvasSize.width / 2 - (left + right) / 2, y: 0 };
		case "right": return { x: canvasSize.width - right, y: 0 };
		case "top": return { x: 0, y: -top };
		case "middle": return { x: 0, y: canvasSize.height / 2 - (top + bottom) / 2 };
		case "bottom": return { x: 0, y: canvasSize.height - bottom };
	}
}

const BUTTONS: readonly { align: FrameAlign; labelKey: StaticMessageKey; icon: typeof AlignLeftIcon }[] = [
	{ align: "left", labelKey: "properties.alignLeft", icon: AlignLeftIcon },
	{ align: "center", labelKey: "properties.alignCenter", icon: AlignHorizontalCenterIcon },
	{ align: "right", labelKey: "properties.alignRight", icon: AlignRightIcon },
	{ align: "top", labelKey: "properties.alignTop", icon: AlignTopIcon },
	{ align: "middle", labelKey: "properties.alignMiddle", icon: AlignVerticalCenterIcon },
	{ align: "bottom", labelKey: "properties.alignBottom", icon: AlignBottomIcon },
];

/**
 * Six buttons under Position, as in CapCut: each moves the clip to an edge or the middle of the frame in
 * one Undo step. Where the position has keyframes, the move is a keyframe at the playhead.
 */
export function FrameAlignButtons({ element, trackId, xParam, yParam, baseX, baseY }: {
	element: TimelineElement;
	trackId: string;
	xParam: ElementParamDefinition;
	yParam: ElementParamDefinition;
	baseX: number;
	baseY: number;
}) {
	const { t } = useI18n();
	const editor = useEditor();

	// Read at the click, so the buttons do not follow the playhead.
	const alignTo = (align: FrameAlign) => {
		const canvasSize = editor.project.getCanvasSizeOrNull();
		if (!canvasSize) return;
		const time = editor.playback.getCurrentTime();
		const localTime = mediaTime({
			ticks: getElementLocalTime({ timelineTime: time, elementStartTime: element.startTime, elementDuration: element.duration }),
		});
		const mediaAsset = "mediaId" in element ? editor.media.getAssets().find((asset) => asset.id === element.mediaId) : null;
		const { tracks, space: kind } = editor.scenes.getActiveScene();
		const space = kind === "3d";
		const frame = getElementBounds({ element, canvasSize, mediaAsset, localTime, includeCompound: true, tracks, space });
		if (!frame) return;
		const content = element.type === "compound" && !space
			? compoundBounds({ element, frame, canvasSize, mediaAssets: editor.media.getAssets(), scenes: editor.scenes.getScenes() }) : null;
		const bounds = content ?? frame;
		const shift = frameAlignShift({ bounds, canvasSize, align });
		if (element.attachedTo) {
			// What it follows can turn and size its own numbers: the same step as a drag on the canvas.
			const target = captureTransformGestureTarget({ element: element as VisualElement, timelineTime: time, tracks, space });
			const { x, y } = target.transform.position;
			const patch = buildTransformGesturePatch({ target, values: { "transform.positionX": x + shift.x, "transform.positionY": y + shift.y } });
			if (Object.keys(patch.params ?? {}).length > 0 || patch.animations) editor.timeline.updateElements({ updates: [{ trackId, elementId: element.id, patch }] });
			return;
		}
		const withinClip = time >= element.startTime && time <= element.startTime + element.duration;

		let updated = element;
		let animations = element.animations;
		for (const [param, base, delta] of [[xParam, baseX, shift.x], [yParam, baseY, shift.y]] as const) {
			if (Math.abs(delta) < 1e-6) continue;
			const current = Number(resolveAnimationPathValueAtTime({
				animations: atRest(element.animations),
				propertyPath: param.key,
				localTime,
				fallbackValue: base,
			}));
			const value = current + delta;
			const keyed = hasKeyframesForPath({ animations: element.animations, propertyPath: param.key });
			if (keyed && !withinClip) {
				animations = keysMovedTo({ animations, propertyPath: param.key, param, localTime, value });
			} else if (keyed) {
				animations = upsertPathKeyframe({
					animations,
					propertyPath: param.key,
					time: keyTime({ animations, propertyPath: param.key, time: localTime }),
					value,
					channelLayout: getParamChannelLayout({ param }),
					coerceValue: ({ value: raw }) => coerceParamValue({ param, value: raw }),
				});
			} else {
				updated = writeElementParamValue({ element: updated, param, value });
			}
		}
		if (updated === element && animations === element.animations) return;
		editor.timeline.previewElements({ updates: [{ trackId, elementId: element.id, updates: { ...updated, animations } }] });
		editor.timeline.commitPreview();
	};

	return (
		<div role="group" aria-label={t("properties.alignToFrame")} className="flex items-center justify-between">
			{BUTTONS.map(({ align, labelKey, icon }) => (
				<Button
					key={align}
					type="button"
					variant="ghost"
					size="icon"
					title={t(labelKey)}
					aria-label={t(labelKey)}
					onClick={() => alignTo(align)}
				>
					<HugeiconsIcon icon={icon} />
				</Button>
			))}
		</div>
	);
}
