"use client";

import { type MouseEvent as ReactMouseEvent, useEffect } from "react";
import { Button } from "@/components/ui/button";
import type { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { usePreviewViewport } from "@/preview/components/preview-viewport";
import { asMark } from "@/preview/controller-marks";
import { getShownElements } from "@/preview/compound-bounds";
import { getHitElements } from "@/preview/hit-test";
import { readScene3d } from "@/preview/scene3d-reader";
import { objectsAt } from "@/space3d/scene-objects";
import { project } from "@/space3d/sight";
import type { TimelineElement } from "@/timeline";
import { isController } from "../controller";
import { pickClip, pointAt, stopClipPick, useClipPick } from "../pick";

type Viewport = ReturnType<typeof usePreviewViewport>;

/** The clips under the pointer that a click can mean, the topmost first; a controller by its mark, over all else. */
function clipsUnder(editor: EditorCore, viewport: Viewport, event: { clientX: number; clientY: number }, can: (element: TimelineElement) => boolean): string[] {
	const point = viewport.screenToCanvas(event);
	if (!point) return [];
	const onCanvas = viewport.screenPixelsToLogicalThreshold;
	const space = readScene3d(editor);
	if (space) {
		const { sight, objects, models } = space;
		const marks = objects.filter(({ element }) => isController(element)).flatMap((object) => {
			const at = project(sight, object.pivot);
			return at ? [{ ...object, bounds: { cx: at.x, cy: at.y, width: 0, height: 0, rotation: 0 } }] : [];
		});
		const pressed = getHitElements({ canvasX: point.x, canvasY: point.y, elementsWithBounds: marks.map((mark) => asMark(mark, onCanvas)) });
		return [...pressed, ...objectsAt(sight, objects, point, (object, ray) => models.hitModel(object, ray))].filter(({ element }) => can(element)).map(({ elementId }) => elementId);
	}
	const shown = getShownElements({
		tracks: editor.scenes.getActiveScene().tracks, currentTime: editor.playback.getCurrentTime(),
		canvasSize: editor.project.getCanvasSize(), mediaAssets: editor.media.getAssets(), scenes: editor.scenes.getScenes(),
	}).filter(({ element }) => can(element));
	const pictures = shown.filter(({ element }) => !isController(element));
	const marks = shown.filter(({ element }) => isController(element)).map((entry) => asMark(entry, onCanvas));
	return getHitElements({ canvasX: point.x, canvasY: point.y, elementsWithBounds: [...pictures, ...marks] }).map(({ elementId }) => elementId);
}

/** Over the preview while a clip is picked: a click there or on the timeline picks it, Escape cancels. */
export function ClipPickLayer() {
	const waiting = useClipPick((state) => state.waiting);
	// Nothing goes on waiting without a preview to pick in (another layout, the editor closed).
	useEffect(() => stopClipPick, []);
	return waiting && <PickLayer waiting={waiting} />;
}

function PickLayer({ waiting }: { waiting: NonNullable<ReturnType<typeof useClipPick.getState>["waiting"]> }) {
	const { t } = useI18n();
	const editor = useEditor();
	const viewport = usePreviewViewport();

	useEffect(() => {
		const cancel = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.stopImmediatePropagation();
			stopClipPick();
		};
		// On the timeline a press picks the clip, and neither selects, drags nor trims it.
		const pick = (event: Event) => {
			const id = (event.target as Element | null)?.closest?.("[data-timeline-element-id]")?.getAttribute("data-timeline-element-id");
			if (!id) return;
			event.stopPropagation();
			if (event.type === "click") pickClip(id);
		};
		const presses = ["pointerdown", "mousedown", "click", "dblclick"];
		window.addEventListener("keydown", cancel, true);
		for (const type of presses) window.addEventListener(type, pick, true);
		return () => {
			window.removeEventListener("keydown", cancel, true);
			for (const type of presses) window.removeEventListener(type, pick, true);
		};
	}, []);

	// Another scene was opened, or the clips are gone: there is nothing to pick for any more.
	const gone = useEditor((e) => e.scenes.getActiveSceneOrNull()?.id !== waiting.sceneId || e.timeline.getElementsWithTracks({ elements: [...waiting.elements] }).length === 0);
	useEffect(() => { if (gone) stopClipPick(); }, [gone]);

	const under = (event: ReactMouseEvent): string | undefined => {
		const clips = clipsUnder(editor, viewport, event, waiting.can);
		// The only clip it is for is seen through; of several, one can be what the others are attached to.
		const [only, more] = waiting.elements;
		return more ? clips[0] : clips.find((id) => id !== only.elementId);
	};
	return (
		<div
			role="application"
			aria-label={t(waiting.hint)}
			className="absolute inset-0 z-40 cursor-crosshair touch-none"
			data-attach-pick
			onPointerDown={(event) => {
				event.preventDefault();
				event.stopPropagation();
			}}
			onPointerMove={(event) => pointAt(under(event) ?? null)}
			onPointerLeave={() => pointAt(null)}
			// No menu of the clip under it meanwhile.
			onContextMenu={(event) => {
				event.preventDefault();
				event.stopPropagation();
			}}
			onClick={(event) => {
				event.stopPropagation();
				const id = under(event);
				if (id) pickClip(id);
			}}
		>
			{!waiting.isSaidInPanel && (
				<div className="bg-popover pointer-events-none absolute top-3 left-1/2 flex w-max max-w-[calc(100%-1rem)] -translate-x-1/2 items-center gap-2 rounded-md border py-1 pr-1 pl-3 text-xs shadow">
					<span role="status">{t(waiting.hint)}</span>
					<Button
						size="sm"
						variant="ghost"
						className="pointer-events-auto h-6 px-2 text-xs pointer-coarse:h-9"
						onPointerDown={(event) => event.stopPropagation()}
						onClick={(event) => {
							event.stopPropagation();
							stopClipPick();
						}}
					>
						{t("common.cancel")}
					</Button>
				</div>
			)}
		</div>
	);
}
