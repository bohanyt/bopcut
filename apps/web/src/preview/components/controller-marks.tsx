"use client";

import { markedControllers } from "@/attach/targets";
import { useAttachPick } from "@/attach/pick";
import { useEditor } from "@/editor/use-editor";
import { CONTROLLER_MARK_PX } from "@/preview/controller-marks";
import { getShownElements } from "@/preview/compound-bounds";
import type { ElementWithBounds } from "@/preview/element-bounds";
import type { EditorCore } from "@/core";
import type { ElementRef, SceneTracks } from "@/timeline";
import { BoundingBoxOutline } from "./handle-primitives";
import { usePreviewViewport } from "./preview-viewport";

/** Where clips are at the playhead, as a list of numbers: it stays the same list while they stay where they are. */
function placesOf(editor: EditorCore, pick: (tracks: SceneTracks, time: number) => ElementRef[]): (string | number)[] {
	const tracks = editor.timeline.getPreviewTracks() ?? editor.scenes.getActiveSceneOrNull()?.tracks;
	if (!tracks) return [];
	const currentTime = editor.playback.getCurrentTime();
	const refs = pick(tracks, currentTime);
	if (refs.length === 0) return [];
	return getShownElements({ tracks, currentTime, canvasSize: editor.project.getCanvasSize(), mediaAssets: editor.media.getAssets(), scenes: editor.scenes.getScenes(), onlyElements: refs })
		.flatMap(({ elementId, bounds }) => [elementId, bounds.cx, bounds.cy, bounds.width, bounds.height, bounds.rotation]);
}
const boundsIn = (places: (string | number)[]): Pick<ElementWithBounds, "elementId" | "bounds">[] =>
	Array.from({ length: places.length / 6 }, (_, i) => {
		const [elementId, cx, cy, width, height, rotation] = places.slice(i * 6, i * 6 + 6) as [string, number, number, number, number, number];
		return { elementId, bounds: { cx, cy, width, height, rotation } };
	});

const R = 5, ARM = CONTROLLER_MARK_PX / 2;
const CROSS = `M0 ${-R}V${-ARM}M0 ${R}V${ARM}M${-R} 0H${-ARM}M${R} 0H${ARM}`;

/** The controllers that matter now, each a small cross: it shows nothing in the video, so this is how it is found and moved. */
export function ControllerMarks() {
	const viewport = usePreviewViewport();
	const all = useAttachPick((state) => state.waiting !== null);
	const places = useEditor((e) => placesOf(e, (tracks, time) => markedControllers({ tracks, time, all, selected: e.selection.getSelectedElements().map(({ elementId }) => elementId) })));
	if (places.length === 0) return null;
	return (
		<svg className="pointer-events-none absolute inset-0 size-full" focusable="false" aria-hidden data-controller-marks>
			{boundsIn(places).map(({ elementId, bounds: { cx, cy, rotation } }) => {
				const { x, y } = viewport.canvasToOverlay({ canvasX: cx, canvasY: cy });
				return (
					<g key={elementId} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${rotation.toFixed(2)})`} fill="none" strokeLinecap="round">
						{[["rgb(0 0 0 / 0.55)", 3.5], ["white", 1.5]].map(([stroke, strokeWidth]) => (
							<g key={stroke} stroke={String(stroke)} strokeWidth={strokeWidth}><circle r={R} /><path d={CROSS} /></g>
						))}
					</g>
				);
			})}
		</svg>
	);
}

/** An outline around the clip a menu item or the pointer is on while the clip to attach to is chosen. */
export function PointedClip() {
	const viewport = usePreviewViewport();
	const pointed = useAttachPick((state) => state.pointed);
	const places = useEditor((e) => (pointed === null ? [] : placesOf(e, (tracks) => {
		const track = [...tracks.overlay, tracks.main].find(({ elements }) => elements.some(({ id }) => id === pointed));
		return track ? [{ trackId: track.id, elementId: pointed }] : [];
	})));
	const [clip] = boundsIn(places);
	if (!clip) return null;
	const { cx, cy, width, height, rotation } = clip.bounds;
	const scale = viewport.getDisplayScale();
	return (
		<BoundingBoxOutline
			center={viewport.canvasToOverlay({ canvasX: cx, canvasY: cy })}
			outlineWidth={Math.abs(width) * scale.x}
			outlineHeight={Math.abs(height) * scale.y}
			rotation={rotation}
		/>
	);
}
