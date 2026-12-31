"use client";

import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Crosshair } from "lucide-react";
import { useEditor } from "@/editor/use-editor";
import { useContainerSize } from "@/hooks/use-container-size";
import { useI18n } from "@/i18n/provider";
import { usePoseStore } from "@/model3d/pose-store";
import { aimOf, type DragState, handlePoint, hasPlace, type Scene3dDeps } from "@/preview/controllers/scene3d-controller";
import { frameInFreeView } from "@/preview/free-view-actions";
import { useFreeView } from "@/preview/free-view-store";
import { useOpenScene3d, useReadModels, useScene3dController } from "@/preview/hooks/use-scene3d";
import { arrowsAt, cornersOf, type HandleSizes, handleSizes, lineBetween, ringsAt, spotOf, type View } from "@/preview/scene3d-handles";
import type { OpenScene3d } from "@/preview/scene3d-reader";
import { useSceneTools } from "@/preview/scene3d-tools-store";
import { CAMERA_3D_ID, type SceneCamera } from "@/space3d/camera";
import { type Axis, ringOf, turnsOf } from "@/space3d/drags";
import { cameraShape, zoomedAt } from "@/space3d/free-view";
import { GROUND_3D_ID, LIGHT_3D_ID } from "@/space3d/lights";
import { cameraOf, lightOf, outlineOf, outsideOf, type SceneObject } from "@/space3d/scene-objects";
import { along, eyeOf, lengthOf, minus, type Point, targetOf, type Vec } from "@/space3d/sight";
import { CONTROLLER_ID, isController } from "@/attach/controller";
import { useClipPick } from "@/attach/pick";
import { markedControllers } from "@/attach/targets";
import { lockedRefs } from "@/timeline/lock";
import { SCENE_CLIP_ICONS } from "@/timeline/components/scene3d-tools";
import { isNarrowPreview } from "@/preview/toolbar-layout";
import { clamp } from "@/utils/math";
import { isCoarsePointer } from "@/utils/platform";
import { cn } from "@/utils/ui";
import { usePreviewCaptureTarget, usePreviewViewport } from "./preview-viewport";
import { getResizeCursor } from "./handle-primitives";
import type { TextPlace } from "./text-edit-overlay";

/** The same in light and dark: they are drawn over the picture, not over the editor. Each has its letter too. */
const COLORS: Readonly<Record<Axis, string>> = { x: "#ff7171", y: "#4ade80", z: "#6cb0ff" };
const SHADE = "rgb(0 0 0 / 0.55)";
const ICONS = { camera: CAMERA_3D_ID, light: LIGHT_3D_ID, ground: GROUND_3D_ID } as const;

type Room = { width: number; height: number };
const points = (spots: readonly Point[]) => spots.map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");

/** A line over any picture: light, with a dark edge. */
function Line({ ends, color = "white", width = 1.5, dashed, opacity }: { ends: readonly Point[] | null; color?: string; width?: number; dashed?: boolean; opacity?: number }) {
	if (!ends) return null;
	const shared = { points: points(ends), fill: "none", strokeLinecap: "round" as const, strokeLinejoin: "round" as const, strokeDasharray: dashed ? "5 5" : undefined };
	return (
		<g opacity={opacity}>
			<polyline {...shared} stroke={SHADE} strokeWidth={width + 2} />
			<polyline {...shared} stroke={color} strokeWidth={width} />
		</g>
	);
}

const closed = (outline: readonly Point[]): Point[] => (outline.length > 1 ? [...outline, outline[0]] : [...outline]);

function Letter({ at, axis, radius }: { at: Point; axis: Axis; radius: number }) {
	return (
		<>
			<circle cx={at.x} cy={at.y} r={radius} fill={COLORS[axis]} stroke={SHADE} strokeWidth={1} />
			<text x={at.x} y={at.y} fill="#101010" fontSize={radius * 1.25} fontWeight={700} textAnchor="middle" dominantBaseline="central" className="select-none">
				{axis.toUpperCase()}
			</text>
		</>
	);
}

/** `body`: a model's outline. A press there takes the model, not an arrow that starts at its feet and goes up through it. */
function Arrows({ view, at, axes, sizes, gap, drag, body = [] }: { view: View; at: Vec; axes: readonly Axis[]; sizes: HandleSizes; gap: number; drag: DragState | null; body?: readonly Point[] }) {
	const { badge, hit } = sizes;
	const active = drag?.grab?.kind === "arrow" ? drag.grab.axis : null;
	return arrowsAt(view, at, axes, sizes, gap).map(({ axis, from, to, way, aside }) => {
		const tip = (side: number) => `${to.x + (way.x * 0.62 - way.y * 0.78 * side) * badge},${to.y + (way.y * 0.62 + way.x * 0.78 * side) * badge}`;
		return (
			<g key={axis} opacity={active && active !== axis ? 0.25 : 1} data-axis={axis}>
				<Line ends={[from, to]} color={COLORS[axis]} width={2.5} dashed={aside} />
				<polygon
					points={`${tip(1)} ${to.x + way.x * (badge + 7)},${to.y + way.y * (badge + 7)} ${tip(-1)}`}
					fill={COLORS[axis]} stroke={SHADE} strokeWidth={1} strokeLinejoin="round"
				/>
				<Letter at={to} axis={axis} radius={badge} />
				<g data-grab={`arrow:${axis}`} className="pointer-events-auto" style={{ cursor: getResizeCursor({ angleDeg: (Math.atan2(way.y, way.x) * 180) / Math.PI }) }}>
					{outsideOf(body, from, to).map(([start, end], i) => <line key={i} x1={start.x} y1={start.y} x2={end.x} y2={end.y} stroke="transparent" strokeWidth={hit} />)}
					<circle cx={to.x + way.x * 3} cy={to.y + way.y * 3} r={hit} fill="transparent" />
				</g>
			</g>
		);
	});
}

function Rings({ view, object, sizes, drag }: { view: View; object: SceneObject; sizes: HandleSizes; drag: DragState | null }) {
	const active = drag?.grab?.kind === "ring" ? drag.grab.path : null;
	const rings = ringsAt(view, object.pivot, turnsOf(object), sizes);
	return (
		<>
			{rings.map(({ path, name, front, back }) => (active && active !== path ? null : (
				<g key={path} fill="none" strokeLinecap="round" strokeLinejoin="round">
					<path d={back} stroke={COLORS[name]} strokeWidth={1.25} opacity={active ? 0.8 : 0.4} />
					<path d={front} stroke={SHADE} strokeWidth={4.5} />
					<path d={front} stroke={COLORS[name]} strokeWidth={2.5} />
					<path d={front} stroke="transparent" strokeWidth={sizes.hit} data-grab={`ring:${path}`} className="pointer-events-auto cursor-grab" style={{ pointerEvents: "stroke" }} />
				</g>
			)))}
			{!active && rings.map(({ path, name, badge }) => (
				<g key={path} data-grab={`ring:${path}`} className="pointer-events-auto cursor-grab">
					<Letter at={badge} axis={name} radius={sizes.badge - 1} />
					<circle cx={badge.x} cy={badge.y} r={sizes.hit} fill="transparent" />
				</g>
			))}
		</>
	);
}

/** A camera as what it takes: its place, the picture, and which side of that is up. */
function CameraShape({ view, camera, selected }: { view: View; camera: SceneCamera; selected: boolean }) {
	const { eye, corners: far } = cameraShape({ camera, canvas: view.sight.canvas });
	// Selected, all the way to what it looks at; else no larger than it takes to see which way it points.
	const corners = selected ? far : far.map((corner) => along(eye, minus(corner, eye), 0.3));
	const [left, right, , down] = corners;
	const up = along([0, 1, 2].map((i) => (left[i] + right[i]) / 2), minus(left, down), 0.08);
	const inset = (from: Vec, to: Vec) => along(from, minus(to, from), 0.45);
	return (
		<g data-camera-shape>
			{corners.map((corner, i) => <Line key={i} ends={lineBetween(view, eye, corner)} width={1} opacity={0.7} />)}
			{corners.map((corner, i) => <Line key={i} ends={lineBetween(view, corner, corners[(i + 1) % 4])} />)}
			<Line ends={lineBetween(view, inset(left, right), up)} />
			<Line ends={lineBetween(view, up, inset(right, left))} />
		</g>
	);
}

/** How a selected light shines: to what, and how wide. */
function LightShape({ view, object, time, aim }: { view: View; object: SceneObject; time: number; aim: Vec | null }) {
	const light = lightOf(object, time);
	if (!light || light.kind === "ambient" || !aim) return null;
	const color = light.color;
	const way = minus(aim, object.at);
	const far = lengthOf(way);
	if (light.kind !== "spot" || far < 1) return <Line ends={lineBetween(view, object.at, aim)} color={color} dashed />;
	const ring = ringOf(aim, way, far * Math.tan((Math.min(light.angle, 150) * Math.PI) / 360), 48);
	return (
		<>
			{ring.map((point, i) => <Line key={i} ends={lineBetween(view, point, ring[(i + 1) % ring.length])} color={color} width={1} />)}
			{[0, 12, 24, 36].map((i) => <Line key={i} ends={lineBetween(view, object.at, ring[i])} color={color} width={1} opacity={0.7} />)}
		</>
	);
}

/** A thing without a picture, and the point a light or a camera is turned to. `moves`: a drag on it moves it. */
function Mark({ at, grab, moves = true, selected, color, children }: { at: Point; grab?: string; moves?: boolean; selected?: boolean; color?: string; children: ReactNode }) {
	return (
		<div
			data-grab={grab}
			className={cn("absolute -m-4 flex size-8 items-center justify-center pointer-coarse:-m-5.5 pointer-coarse:size-11", grab ? "pointer-events-auto" : "pointer-events-none", grab && (moves ? "cursor-move" : "cursor-pointer"))}
			style={{ left: at.x, top: at.y }}
		>
			<span className={cn("relative flex size-7 items-center justify-center rounded-full border border-white/80 bg-black/65 text-white shadow-sm [&_svg]:size-4", selected && "ring-primary ring-2 ring-offset-1 ring-offset-black/60")}>
				{children}
				{color && <span className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border border-black/60" style={{ backgroundColor: color }} />}
			</span>
		</div>
	);
}

/** The number a drag changes, by its handle. */
function Readout({ at, children }: { at: Point; children: ReactNode }) {
	return (
		<div className="pointer-events-none absolute -translate-x-1/2 rounded bg-black/75 px-1.5 py-0.5 text-xs font-medium whitespace-nowrap text-white tabular-nums" style={{ left: at.x, top: at.y }} data-scene3d-readout>
			{children}
		</div>
	);
}

/** The text field on a card: an eye for perspective only at its middle, which is enough to type by. */
function textPlace(view: View, object: SceneObject): TextPlace | null {
	const [corner, right, , down] = object.corners;
	if (!corner) return null;
	const middle = [0, 1, 2].map((i) => (right[i] + down[i]) / 2);
	const spot = spotOf(view, middle);
	const step = (way: Vec, scale: number) => {
		const to = spotOf(view, along(middle, way, scale));
		return spot && to ? { x: to.x - spot.x, y: to.y - spot.y } : null;
	};
	const [across, under] = [step(object.axes.right, object.scale.x), step(object.axes.down, object.scale.y)];
	return spot && across && under ? { ...spot, right: across, down: under } : null;
}

function Handles({ scene, view, room, sizes, drag, onFrame }: { scene: OpenScene3d; view: View; room: Room; sizes: HandleSizes; drag: DragState | null; onFrame: () => void }) {
	const { t } = useI18n();
	const tool = useSceneTools((state) => state.tool);
	const aiming = useSceneTools((state) => state.aiming);
	const selectedRefs = useEditor((e) => e.selection.getSelectedElements());
	const { objects, time, isFree, sight } = scene;
	// A press on a model whose parts are posed turns those: its handles would take it.
	const posing = usePoseStore((state) => state.elementId);
	const isSelected = ({ elementId }: SceneObject) => selectedRefs.some((ref) => ref.elementId === elementId);
	const selected = objects.filter(isSelected);
	const looking = objects.filter(({ kind }) => kind === "camera").at(-1);
	const spotAt = (object: SceneObject) => handlePoint(object, sight.canvas, time, null);
	// From its own place (as the free view starts) a camera cannot be seen: it is all around.
	const isHere = (eye: Vec) => lengthOf(minus(eye, eyeOf(sight))) < lengthOf(minus(eyeOf(sight), targetOf(sight.camera))) * 0.05;
	const canSee = (object: SceneObject) => hasPlace(object) && !(object.kind === "camera" && isHere(spotAt(object)));
	// Seen through the camera the picture stays as it will be, but for what is being worked on.
	const picking = useClipPick((state) => state.waiting !== null);
	const pointed = useClipPick((state) => state.pointed);
	const controllers = new Set(markedControllers({ tracks: scene.tracks, time, all: isFree || picking, selected: selectedRefs.map(({ elementId }) => elementId) }).map(({ elementId }) => elementId));
	const iconOf = (object: SceneObject) => (isController(object.element) ? CONTROLLER_ID : object.kind in ICONS ? ICONS[object.kind as keyof typeof ICONS] : null);
	const marked = objects.filter((object) => (isController(object.element) ? controllers.has(object.elementId) : object.kind in ICONS && canSee(object) && (isFree || isSelected(object))));
	const only = selectedRefs.length === 1 && selected.length === 1 && canSee(selected[0]) ? selected[0] : null;
	const isLocked = !!only && lockedRefs(scene.tracks, [only]).length > 0;
	const aim = only && aimOf(only, time);
	const at = only && handlePoint(only, sight.canvas, time, aim ? aiming : null);
	const middle = at && spotOf(view, at);
	const picture = only?.kind === "card" || only?.kind === "model";
	const shownTool = picture ? tool : "move";
	const outline = (object: SceneObject) => outlineOf(sight, object.corners).map(view.toScreen);
	const grabbed = drag?.grab ?? null;
	const held = drag?.kind === "move" || drag?.kind === "turn" || drag?.kind === "scale";
	const corners = only && middle && shownTool === "scale" && !isLocked ? cornersOf(outline(only), middle, room, sizes.hit * 2 + 4) : [];
	const isOutside = only && !held && !(middle && middle.x >= 0 && middle.y >= 0 && middle.x <= room.width && middle.y <= room.height);
	const readoutSpot = (): Point => {
		if (!middle || !at) return { x: room.width / 2, y: 8 };
		if (grabbed?.kind !== "arrow") return { x: middle.x, y: middle.y + (shownTool === "turn" ? sizes.ring + 12 : 14) };
		const [arrow] = arrowsAt(view, at, [grabbed.axis], sizes, 0);
		return arrow ? { x: arrow.to.x + arrow.way.x * 40, y: arrow.to.y + arrow.way.y * 30 - 10 } : middle;
	};
	const readoutAt = (): Point => {
		const { x, y } = readoutSpot();
		return { x: clamp({ value: x, min: 28, max: room.width - 28 }), y: clamp({ value: y, min: 4, max: room.height - 28 }) };
	};
	return (
		<div className="pointer-events-none absolute inset-0 overflow-hidden">
			<svg className="pointer-events-none absolute inset-0 size-full" focusable="false" aria-hidden>
				{isFree && !isHere(eyeOf({ camera: scene.camera, canvas: sight.canvas })) && <CameraShape view={view} camera={scene.camera} selected={!!looking && isSelected(looking)} />}
				{marked.map((object) => object.kind === "camera" && object !== looking && <CameraShape key={object.elementId} view={view} camera={cameraOf(object, time)} selected={isSelected(object)} />)}
				{/* The selected ones, and the one a click would pick while a clip is picked. */}
				{objects.filter((object) => isSelected(object) || object.elementId === pointed).map((object) => (
					object.corners.length > 0 ? <g key={object.elementId} data-outline={object.elementId}><Line ends={closed(outline(object))} width={1.25} /></g>
						: object.kind === "light" ? <LightShape key={object.elementId} view={view} object={object} time={time} aim={aimOf(object, time)} />
							: object.kind === "ground" ? <GroundShape key={object.elementId} view={view} object={object} /> : null
				))}
				{drag?.lines.map(([from, to], i) => <Line key={i} ends={lineBetween(view, from, to)} color="#ffd54a" width={1.25} />)}
			</svg>
			{marked.map((object) => {
				const spot = spotOf(view, spotAt(object));
				const light = lightOf(object, time);
				const icon = iconOf(object);
				return spot && icon && (
					<Mark key={object.elementId} at={spot} grab={`icon:${object.elementId}`} moves={!isFree || isSelected(object)} selected={isSelected(object)} color={light?.color}>
						<HugeiconsIcon icon={SCENE_CLIP_ICONS[icon]} />
					</Mark>
				);
			})}
			{aim && only && (() => {
				const spot = spotOf(view, aim);
				return spot && <Mark at={spot} grab={isLocked ? undefined : `aim:${only.elementId}`} selected={aiming === only.elementId}><Crosshair /></Mark>;
			})()}
			{only && at && middle && !isLocked && (!held || grabbed) && posing !== only.elementId && (
				<svg className="pointer-events-none absolute inset-0 size-full" focusable="false" aria-hidden data-scene3d-handles={shownTool}>
					{shownTool === "move" && (
						<>
							<Arrows view={view} at={at} axes={only.kind === "ground" ? ["y"] : ["x", "y", "z"]} sizes={sizes} gap={picture ? 10 : 18} drag={drag} body={only.kind === "model" ? outline(only) : undefined} />
							{picture && <circle cx={middle.x} cy={middle.y} r={4} fill="white" stroke={SHADE} strokeWidth={1.5} />}
						</>
					)}
					{shownTool === "turn" && <Rings view={view} object={only} sizes={sizes} drag={drag} />}
					{corners.map((corner, i) => (
						<g key={i} data-grab="size" className="pointer-events-auto" style={{ cursor: getResizeCursor({ angleDeg: (Math.atan2(corner.y - middle.y, corner.x - middle.x) * 180) / Math.PI }) }}>
							<circle cx={corner.x} cy={corner.y} r={sizes.hit} fill="transparent" />
							<rect x={corner.x - 5.5} y={corner.y - 5.5} width={11} height={11} rx={2} fill="white" stroke={SHADE} strokeWidth={1.5} />
						</g>
					))}
				</svg>
			)}
			{drag?.readout && <Readout at={readoutAt()}>{drag.readout}</Readout>}
			{isOutside && (
				<button
					type="button"
					// Over the button that gives the camera this view, where that floats here too (see Scene3dBar).
					className={cn(isFree && isNarrowPreview(room.width) ? "bottom-13" : "bottom-2", "pointer-events-auto absolute left-1/2 flex h-8 -translate-x-1/2 items-center gap-1.5 rounded-full border border-white/80 bg-black/75 px-3 text-xs font-medium whitespace-nowrap text-white pointer-coarse:h-10")}
					data-scene3d-outside
					onPointerDown={(event) => event.stopPropagation()}
					onClick={onFrame}
				>
					{t("scene3d.outside")}
				</button>
			)}
		</div>
	);
}

/** How high the ground is: a circle on it. */
function GroundShape({ view, object }: { view: View; object: SceneObject }) {
	const ring = ringOf(object.at, [0, 1, 0], view.sight.canvas.height / 2, 48);
	return ring.map((point, i) => <Line key={i} ends={lineBetween(view, point, ring[(i + 1) % ring.length])} width={1.25} />);
}

/**
 * Over the picture of an open 3D scene: picks and drags its clips, and looks around in it. One element takes
 * every press, also those on a handle (`data-grab`), so a drag goes on when its handle changes shape or goes.
 */
export function Scene3dLayer({ editText, textEditor }: { editText: Scene3dDeps["editText"]; textEditor: ((place: TextPlace | null) => ReactNode) | null }) {
	const { t } = useI18n();
	const editor = useEditor();
	const viewport = usePreviewViewport();
	const captureTarget = usePreviewCaptureTarget();
	const scene = useOpenScene3d();
	useReadModels(scene);
	const isFree = useFreeView((state) => state.view !== null);
	const layerRef = useRef<HTMLDivElement>(null);
	const room = useContainerSize({ containerRef: layerRef });
	const [coarse] = useState(isCoarsePointer);
	const sizes = handleSizes({ width: Math.min(viewport.sceneWidth, room.width || Infinity), height: Math.min(viewport.sceneHeight, room.height || Infinity) }, coarse);
	const { controller, drag } = useScene3dController({ ringSize: sizes.ring, editText, isEditingText: () => textEditor !== null });
	const setLayer = useCallback((node: HTMLDivElement | null) => {
		layerRef.current = node;
		return captureTarget(node);
	}, [captureTarget]);

	const { screenToCanvas } = viewport;
	useEffect(() => {
		const layer = layerRef.current;
		if (!isFree || !layer) return;
		const onWheel = (event: WheelEvent) => {
			const { view, lookFrom } = useFreeView.getState();
			const at = screenToCanvas(event);
			if (!view || !at) return;
			event.preventDefault();
			const turned = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? 100 : 1);
			const { width, height } = editor.project.getCanvasSize();
			lookFrom({ ...view, camera: zoomedAt({ camera: view.camera, canvas: { width, height } }, Math.exp(Math.max(-40, Math.min(40, turned)) / 300), at) });
		};
		layer.addEventListener("wheel", onWheel, { passive: false });
		return () => layer.removeEventListener("wheel", onWheel);
	}, [isFree, editor, screenToCanvas]);

	const view: View | null = scene && {
		sight: scene.sight,
		scale: viewport.getDisplayScale().x,
		toScreen: ({ x, y }) => viewport.canvasToOverlay({ canvasX: x, canvasY: y }),
	};
	const typed = textEditor && scene ? scene.objects.find(({ elementId }) => editor.selection.getSelectedElements().some((ref) => ref.elementId === elementId)) : undefined;
	return (
		<div
			ref={setLayer}
			className={cn("pointer-events-auto absolute inset-0 touch-none", isFree && (drag?.kind === "look" || drag?.kind === "pinch" ? "cursor-grabbing" : "cursor-grab"))}
			role="application"
			aria-label={t("preview.canvasLabel")}
			data-scene3d-layer
			onPointerDown={(event) => {
				// In the free view the middle button pans the view, not the zoomed preview.
				if (!(isFree && event.button === 1) && viewport.handlePanPointerDown({ event })) return;
				controller.onPointerDown(event);
			}}
			onMouseDown={(event) => { if (isFree && event.button === 1) event.preventDefault(); }}
			onPointerMove={controller.onPointerMove}
			onPointerUp={controller.onPointerUp}
			onPointerCancel={controller.onPointerUp}
			// Taking a touch from the handle it began on is a loss there, not here.
			onLostPointerCapture={(event) => { if (event.target === event.currentTarget) controller.onPointerUp(event); }}
			onDoubleClick={controller.onDoubleClick}
			onDragStart={(event) => event.preventDefault()}
		>
			{scene && view && !textEditor && room.width > 0 && (
				<Handles scene={scene} view={view} room={room} sizes={sizes} drag={drag} onFrame={() => frameInFreeView(editor)} />
			)}
			{isFree && (
				<>
					<div className="pointer-events-none absolute inset-0 border-2 border-amber-500" />
					<div role="status" className="pointer-events-none absolute top-0 left-1/2 w-max max-w-full -translate-x-1/2 rounded-b-md bg-amber-500 px-2.5 py-0.5 text-center text-xs leading-snug font-medium text-black" data-free-view-note>
						{t(coarse ? "scene3d.freeViewMovesTouch" : "scene3d.freeViewMoves")}
						<span className="block opacity-75">{t("scene3d.freeViewNote")}</span>
					</div>
				</>
			)}
			{textEditor?.(view && typed ? textPlace(view, typed) : null)}
		</div>
	);
}
