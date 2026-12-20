"use client";

import { HugeiconsIcon } from "@hugeicons/react";
import { PlusSignIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import { type PointerEvent as ReactPointerEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { BoundingBoxOutline } from "@/preview/components/handle-primitives";
import { usePreviewViewport } from "@/preview/components/preview-viewport";
import { getVisibleElementsWithBounds } from "@/preview/element-bounds";
import { getHitElements } from "@/preview/hit-test";
import { useFacePick } from "@/reframe/components/face-pick";
import { cn } from "@/utils/ui";
import { carried, elementsById, followOf, ownPoseAt, poseAt } from "../follow";
import { runFollowPoint } from "../follow-point";
import { pointAt, useClipPick } from "../pick";
import { grownBy, grownOf } from "../point-growth";
import { inPicture, onCanvas } from "../point-path";
import { fittedSize } from "../point-plan";
import { type PointWaiting, pointVideos, stopPointPick, usePointPick } from "../point-pick";
import { clipLabel } from "../targets";

type Point = { x: number; y: number };
/** A finger covers what it points at: the cross is this far above it. */
const ABOVE_FINGER = 56;
/** How far an arrow key moves the cross, as a share of the canvas; with Shift five times as far. */
const STEP = 0.01;
/** What the clip can also go along with, next to the point's place. */
const ALONG = [["size", "attach.point.size", "attach.point.withSize"], ["turn", "attach.point.turn", "attach.point.withTurn"]] as const;
const ARROWS: Record<string, readonly [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** The topmost video to follow at a point of the canvas (from its top left), and the place in its picture that is there. */
function videoAt(editor: EditorCore, waiting: PointWaiting, point: Point): { id: string; name: string; at: Point } | null {
	const { tracks } = editor.scenes.getActiveScene();
	const clip = elementsById(tracks).get(waiting.clip.elementId);
	if (!clip) return null;
	const time = editor.playback.getCurrentTime(), canvas = editor.project.getCanvasSize(), mediaAssets = editor.media.getAssets();
	const able = new Set(pointVideos({ tracks, clip, again: waiting.again }).map(({ id }) => id));
	const shown = getVisibleElementsWithBounds({ tracks, currentTime: time, canvasSize: canvas, mediaAssets }).filter(({ elementId }) => able.has(elementId));
	const [hit] = getHitElements({ canvasX: point.x, canvasY: point.y, elementsWithBounds: shown });
	const asset = hit?.element.type === "video" ? mediaAssets.find(({ id }) => id === (hit.element as { mediaId: string }).mediaId) : undefined;
	if (!hit || !asset?.width || !asset.height) return null;
	const at = inPicture({ x: point.x - canvas.width / 2, y: point.y - canvas.height / 2 }, poseAt(hit.element, tracks, time, false), fittedSize({ width: asset.width, height: asset.height }, canvas));
	return { id: hit.elementId, name: clipLabel(hit.element), at };
}

/** Where the clip is on the canvas, with its size and turn; `aim`: where a clip put back on its point goes when that is the point. */
function outlineOf(editor: EditorCore, waiting: PointWaiting, aim: Point | null) {
	const { tracks } = editor.scenes.getActiveScene();
	const time = editor.playback.getCurrentTime(), canvas = editor.project.getCanvasSize(), mediaAssets = editor.media.getAssets();
	const [entry] = getVisibleElementsWithBounds({ tracks, currentTime: time, canvasSize: canvas, mediaAssets, onlyElements: [waiting.clip], includeCompound: true });
	if (!entry) return null;
	const { element, bounds } = entry;
	const offset = waiting.again ? element.attachedTo?.offset : undefined;
	const there = aim && offset && videoAt(editor, waiting, aim);
	if (!there) return bounds;
	const video = elementsById(tracks).get(there.id)!;
	const asset = mediaAssets.find(({ id }) => id === (video as { mediaId: string }).mediaId)!;
	const link = element.attachedTo!;
	const point = onCanvas(there.at, link.rest, fittedSize({ width: asset.width!, height: asset.height! }, canvas));
	const own = ownPoseAt(element, time - element.startTime);
	const away = grownBy(offset, grownOf(link, own));
	const follow = followOf(element, () => elementsById(tracks));
	const [now, then] = [carried(own, follow, time, false), carried({ ...own, x: point.x + away.x, y: point.y + away.y }, follow, time, false)];
	return { ...bounds, cx: bounds.cx + then.x - now.x, cy: bounds.cy + then.y - now.y };
}

/** Over the preview while the point a clip will follow is picked: a click on a video there is the point, Escape cancels. */
export function PointPickLayer() {
	const waiting = usePointPick((state) => state.waiting);
	// Nothing goes on waiting without a preview to pick in.
	useEffect(() => stopPointPick, []);
	return waiting && <Layer waiting={waiting} />;
}

function Layer({ waiting }: { waiting: PointWaiting }) {
	const { t } = useI18n();
	const editor = useEditor();
	const viewport = usePreviewViewport();
	const along = usePointPick();
	const layer = useRef<HTMLDivElement>(null);
	const pressKey = useRef<(event: KeyboardEvent) => boolean>(() => false);
	const [aim, setAim] = useState<Point | null>(null);
	/** The cross is drawn where no pointer shows the place: under a finger, and for the arrow keys. */
	const [crossed, setCrossed] = useState(false);
	/** While a finger is down the hint is out of its way: the point may be under it. */
	const [pressed, setPressed] = useState(false);
	// What is under the cross changes with the playhead and the clips too.
	const gone = useEditor((e) => e.scenes.getActiveSceneOrNull()?.id !== waiting.sceneId || !elementsById(e.scenes.getActiveScene().tracks).has(waiting.clip.elementId));
	useEditor((e) => e.playback.getCurrentTime());
	useEffect(() => { if (gone) stopPointPick(); }, [gone]);

	useEffect(() => {
		const before = document.activeElement as HTMLElement | null;
		// The menu it was chosen from keeps the focus until it is gone, and gives it back then.
		const focused = [0, 60, 200, 400].map((wait) => window.setTimeout(() => {
			if (!layer.current?.contains(document.activeElement)) layer.current?.focus({ preventScroll: true });
		}, wait));
		// Ahead of the editor's shortcuts: the arrow keys would move the playhead.
		const press = (event: KeyboardEvent) => {
			if (event.key === "Escape") stopPointPick();
			else if (event.target !== layer.current || !pressKey.current(event)) return;
			event.preventDefault();
			event.stopImmediatePropagation();
		};
		window.addEventListener("keydown", press, true);
		// Another pick takes its place.
		const others = [useClipPick.subscribe(({ waiting }) => { if (waiting) stopPointPick(); }), useFacePick.subscribe(({ clip }) => { if (clip) stopPointPick(); })];
		return () => {
			for (const each of focused) window.clearTimeout(each);
			window.removeEventListener("keydown", press, true);
			for (const stop of others) stop();
			pointAt(null);
			if (before?.isConnected) before.focus({ preventScroll: true });
		};
	}, []);

	const under = gone || !aim ? null : videoAt(editor, waiting, aim);
	const id = under?.id ?? null;
	useEffect(() => pointAt(id), [id]);

	const take = (point: Point) => {
		const video = videoAt(editor, waiting, point);
		if (!video) return;
		editor.playback.pause();
		const { size, turn } = usePointPick.getState();
		const pick = { follower: waiting.clip.elementId, video: video.id, at: editor.playback.getCurrentTime(), point: video.at, again: waiting.again, size, turn };
		stopPointPick();
		void runFollowPoint(editor, pick);
	};
	const pointOf = (event: ReactPointerEvent): Point | null => viewport.screenToCanvas({ clientX: event.clientX, clientY: event.clientY - (event.pointerType === "touch" ? ABOVE_FINGER : 0) });
	const move = (event: ReactPointerEvent) => {
		if (!event.isPrimary) return;
		setCrossed(event.pointerType === "touch");
		setAim(pointOf(event));
	};
	const canvas = editor.project.getCanvasSize();
	const outline = gone ? null : outlineOf(editor, waiting, aim);
	/** A key pressed on the layer itself; whether it was one of its own. */
	const onKey = (event: KeyboardEvent): boolean => {
		if (event.ctrlKey || event.metaKey || event.altKey) return false;
		const from = aim ?? { x: outline?.cx ?? canvas.width / 2, y: outline?.cy ?? canvas.height / 2 };
		const arrow = ARROWS[event.key];
		if (arrow) {
			const by = STEP * (event.shiftKey ? 5 : 1);
			const to = (value: number, way: number, size: number) => Math.max(0, Math.min(size, value + way * by * size));
			setAim({ x: to(from.x, arrow[0], canvas.width), y: to(from.y, arrow[1], canvas.height) });
			setCrossed(true);
		} else if (event.key === "Enter") take(from);
		else return false;
		return true;
	};
	useLayoutEffect(() => { pressKey.current = onKey; });
	if (gone) return null;

	const scale = viewport.getDisplayScale();
	const cross = crossed && aim ? viewport.canvasToOverlay({ canvasX: aim.x, canvasY: aim.y }) : null;
	const percent = (share: number) => Math.round(share * 100);
	return (
		<div
			ref={layer}
			role="application"
			tabIndex={0}
			aria-label={t("attach.point.hint")}
			className={cn("absolute inset-0 z-40 touch-none outline-none", aim && !under ? "cursor-not-allowed" : "cursor-crosshair")}
			data-point-pick
			onPointerDown={(event) => {
				event.preventDefault();
				event.stopPropagation();
				if (event.button !== 0) return;
				event.currentTarget.setPointerCapture(event.pointerId);
				setPressed(event.pointerType === "touch");
				move(event);
			}}
			onPointerMove={move}
			onPointerUp={(event) => {
				event.stopPropagation();
				setPressed(false);
				const point = event.isPrimary && event.button === 0 ? pointOf(event) : null;
				if (point) take(point);
			}}
			onPointerCancel={() => { setPressed(false); setAim(null); }}
			onPointerLeave={(event) => { if (event.pointerType === "mouse") setAim(null); }}
			onContextMenu={(event) => {
				event.preventDefault();
				event.stopPropagation();
			}}
		>
			{outline && (
				<BoundingBoxOutline
					dashed
					center={viewport.canvasToOverlay({ canvasX: outline.cx, canvasY: outline.cy })}
					outlineWidth={Math.abs(outline.width) * scale.x}
					outlineHeight={Math.abs(outline.height) * scale.y}
					rotation={outline.rotation}
				/>
			)}
			{cross && (
				<svg className="pointer-events-none absolute inset-0 size-full" aria-hidden focusable="false" data-point-cross>
					<g transform={`translate(${cross.x.toFixed(1)} ${cross.y.toFixed(1)})`} fill="none" strokeLinecap="round">
						{[["rgb(0 0 0 / 0.6)", 4], ["white", 1.5]].map(([stroke, strokeWidth]) => <path key={stroke} stroke={String(stroke)} strokeWidth={strokeWidth} d="M0 -4V-16M0 4V16M-4 0H-16M4 0H16" />)}
					</g>
				</svg>
			)}
			<div className={cn("bg-popover pointer-events-none absolute top-3 left-1/2 flex w-max max-w-[calc(100%-1rem)] -translate-x-1/2 flex-wrap items-center gap-x-2 gap-y-1 rounded-md border py-1 pr-1 pl-3 text-xs shadow pointer-coarse:pl-2", pressed && "opacity-0")}>
				{/* On a phone it stays in one row: what is behind it is what has to be seen. */}
				<span className="pointer-coarse:hidden">{t("attach.point.hint")}</span>
				<span className="hidden pointer-coarse:inline">{t("attach.point.hintTouch")}</span>
				<div className="pointer-events-auto flex flex-wrap items-center gap-1" onPointerDown={(event) => event.stopPropagation()} onPointerUp={(event) => event.stopPropagation()}>
					{/* Put back on its point, it goes on as it did. */}
					{!waiting.again && ALONG.map(([what, label, says]) => (
						<Button key={what} size="sm" variant={along[what] ? "secondary" : "outline"} className="h-6 gap-1 px-2 text-xs pointer-coarse:h-9" aria-label={t(says)} title={t(says)} aria-pressed={along[what]} data-point-with={what} onClick={() => usePointPick.setState({ [what]: !along[what] })}>
							<HugeiconsIcon icon={along[what] ? Tick02Icon : PlusSignIcon} className="size-3" />
							{t(label)}
						</Button>
					))}
					<Button size="sm" variant="ghost" className="h-6 px-2 text-xs pointer-coarse:h-9" onClick={stopPointPick}>{t("common.cancel")}</Button>
				</div>
			</div>
			<span role="status" className="sr-only">
				{crossed && aim ? (under ? t("attach.point.at", { x: percent(under.at.x), y: percent(under.at.y), name: under.name }) : t("attach.point.nothingHere")) : ""}
			</span>
		</div>
	);
}
