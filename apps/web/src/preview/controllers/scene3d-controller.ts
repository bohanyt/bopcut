// Picking and dragging in the preview while a 3D scene is open, and looking around in it. The habits are
// those of the flat preview (see preview-interaction-controller): a press picks what is nearest, a drag
// moves what is selected under it, one drag is one Undo step, and Escape takes it back.
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { MIN_TRANSFORM_SCALE } from "@/animation/transform";
import type { TimelineManager } from "@/core/managers/timeline-manager";
import type { MediaAsset } from "@/media/types";
import { usePoseStore } from "@/model3d/pose-store";
import type { PreviewPointerCapture } from "@/preview/pointer-capture";
import { boxOf, poseGesturePatch, type PoseSession, startScenePose, takesPress } from "@/preview/pose-gesture";
import { SNAP_THRESHOLD_SCREEN_PIXELS, snapRotation } from "@/preview/preview-snap";
import { buildTransformGesturePatch, captureGestureTarget, type GestureTarget } from "@/preview/transform-gesture";
import type { SceneCamera } from "@/space3d/camera";
import { isEverywhere } from "@/space3d/lights";
import { arrowOf, asideDrag, AXES, type Axis, floorDrag, moveDrag, scaleDrag, sizeFor, turnDrag, turnsOf } from "@/space3d/drags";
import { footOf } from "@/space3d/floor";
import { aimedAt, cameraShape, orbited, panned, viewValues, zoomedAt } from "@/space3d/free-view";
import { withoutCarried } from "@/attach/follow";
import { cameraOf, lightOf, objectsAt, outlineOf, type SceneObject } from "@/space3d/scene-objects";
import type { Point, Sight, Vec } from "@/space3d/sight";
import { along, minus } from "@/space3d/sight";
import { snapPlace, type SnapLine3d } from "@/space3d/snap";
import type { ElementRef, SceneTracks, TextElement, TimelineElement, VisualElement } from "@/timeline";
import { finishFocusedField } from "@/utils/browser";
import { clamp } from "@/utils/math";

/** Closer than this to where it was pressed (screen pixels), the pointer has not dragged: a finger is never still. */
const SLOP = 3;
const TURN_STEP = 15;
const LIMITS: Readonly<Record<string, readonly [number, number]>> = { modelScale: [0.01, 10] };
/** A Y arrow points up, as things stand; its number grows downward. */
export const ARROWS: Readonly<Record<Axis, Vec>> = { x: AXES.x, y: [0, -1, 0], z: AXES.z };

/** What a handle in the picture does, as its `data-grab` says it. */
export type Grab =
	| { kind: "arrow"; axis: Axis }
	| { kind: "ring"; path: string }
	| { kind: "size" }
	/** The icon of a camera, a light or the ground. */
	| { kind: "icon"; elementId: string }
	/** The point a light shines at, or a camera looks at. */
	| { kind: "aim"; elementId: string };

export function grabOf(target: EventTarget | null): Grab | null {
	const [kind, of] = ((target as Element | null)?.closest?.("[data-grab]")?.getAttribute("data-grab") ?? "").split(":");
	if (kind === "arrow") return { kind, axis: of as Axis };
	if (kind === "ring") return { kind, path: of };
	if (kind === "icon" || kind === "aim") return { kind, elementId: of };
	return kind === "size" ? { kind } : null;
}

/** The point a light shines at or a camera looks at; null for a clip without one. */
export function aimOf(object: SceneObject, time: number): Vec | null {
	if (object.kind === "camera") return object.at;
	const light = lightOf(object, time);
	if (!light || light.kind === "ambient" || light.kind === "surroundings" || light.kind === "point") return null;
	return [light.target.x, light.target.y, light.target.z];
}

/**
 * Where a clip's handles are: a camera's on its body, not on the point it looks at. The ground's are to the
 * left, as its middle is under what stands on it.
 */
export function handlePoint(object: SceneObject, canvas: Sight["canvas"], time: number, aiming: string | null): Vec {
	if (aiming === object.elementId) return aimOf(object, time) ?? object.pivot;
	if (object.kind === "ground") return minus(object.pivot, [Math.min(canvas.width, canvas.height) * 0.4, 0, 0]);
	return object.kind === "camera" ? cameraShape({ camera: cameraOf(object, time), canvas }).eye : object.pivot;
}

/** Whether a clip has a place of its own: ambient light and surroundings come from everywhere. */
export const hasPlace = (object: SceneObject): boolean =>
	object.kind !== "light" || !isEverywhere(object.element.params.lightKind);

type Numbers = Record<string, number>;
type Moved = { object: SceneObject; target: GestureTarget<Numbers> };
type Held = { pointerId: number; release: () => void };
type Gesture =
	| Held & { kind: "pending"; start: Point; topmost: SceneObject | null; own: SceneObject | null; shift: boolean; touch: boolean }
	| Held & { kind: "move"; grab: Grab | null; /** A press on an icon that has not become a drag yet. */ pressed?: Point; place: Vec; drag: (to: Point) => Vec; below: number; ground?: number; sight: Sight; patch: (by: Vec, place: Vec) => Change[] }
	| Held & { kind: "turn"; grab: Grab; path: string; value: number; moved: Moved; drag: (to: Point) => number }
	| Held & { kind: "scale"; grab: Grab; moved: Moved; drag: (to: Point) => number }
	/** Turning a part of a posed model (see pose-gesture). */
	| Held & { kind: "pose"; /** A press that has not become a drag yet. */ pressed?: Point; session: PoseSession }
	| Held & { kind: "look"; how: "orbit" | "pan"; start: Point; sight: Sight; touch: boolean }
	| Held & { kind: "pinch"; other: number; starts: [Point, Point]; now: [Point, Point]; sight: Sight };
type Change = ElementRef & { updates: Partial<TimelineElement> };

/** What the preview shows of a drag: its handle, the number it changes, and what it caught on. */
export type DragState = { grab: Grab | null; kind: Gesture["kind"]; readout?: string; lines: readonly SnapLine3d[] };

export interface Scene3dDeps {
	viewport: {
		pointerCapture: PreviewPointerCapture;
		screenToCanvas: (at: { clientX: number; clientY: number }) => Point | null;
		screenPixelsToLogicalThreshold: (size: { screenPixels: number }) => Point;
	};
	scene: {
		/** A command may leave the scene under a gesture, which then only ends. */
		isOpen: () => boolean;
		/** What the open scene is seen with now: its camera, or the free view. */
		getSight: () => Sight;
		getObjects: () => readonly SceneObject[];
		getTracks: () => SceneTracks;
		getTime: () => number;
		hitModel?: Parameters<typeof objectsAt>[3];
		getMediaAssets: () => readonly MediaAsset[];
	};
	/** The view of one's own, while it is on. */
	freeView: { isOn: () => boolean; look: (camera: SceneCamera) => void };
	handles: {
		/** How far from the middle the rings are in the picture, in canvas pixels. */
		getRingSize: () => number;
		getAiming: () => string | null;
		aim: (elementId: string | null) => void;
	};
	selection: { get: () => readonly ElementRef[]; set: (elements: readonly ElementRef[]) => void; clear: () => void };
	timeline: {
		previewElements: (updates: readonly Change[], options?: { replace: boolean }) => void;
		commitPreview: () => void;
		beginPreviewGesture: TimelineManager["beginPreviewGesture"];
	};
	editText: (text: ElementRef & { element: TextElement }) => void;
	isEditingText: () => boolean;
}

const same = (one: ElementRef, other: ElementRef) => one.trackId === other.trackId && one.elementId === other.elementId;
const refOf = ({ trackId, elementId }: ElementRef): ElementRef => ({ trackId, elementId });
const rounded = (value: number, steps = 100) => Math.round(value * steps) / steps + 0;
const POSITION = ["transform.positionX", "transform.positionY", "transform.positionZ"] as const;
const AIM = ["params.lightTargetX", "params.lightTargetY", "params.lightTargetZ"] as const;
/** A place's numbers once moved; a direction it did not move in keeps its number to the last digit. */
const placed = (paths: readonly string[], from: Vec, by: Vec): Numbers =>
	Object.fromEntries(paths.map((path, i) => [path, Math.abs(by[i]) < 1e-9 ? from[i] : rounded(from[i] + by[i])]));
const numbersAt = (paths: readonly string[], at: Vec): Numbers => placed(paths, at, [0, 0, 0]);

export class Scene3dController {
	private gesture: Gesture | null = null;
	private owner: ReturnType<TimelineManager["beginPreviewGesture"]> | null = null;
	private memberId: string | null = null;
	private state: DragState | null = null;
	private readonly listeners = new Set<() => void>();

	constructor(private readonly depsRef: { readonly current: Scene3dDeps }) {}

	private get deps() { return this.depsRef.current; }

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	};
	getDrag = (): DragState | null => this.state;

	private show(state: DragState | null) {
		this.state = state;
		for (const listener of this.listeners) listener();
	}

	cancel = (): void => {
		this.memberId = null;
		this.owner?.cancel();
	};

	private pointAt(event: { clientX: number; clientY: number }) {
		return this.deps.viewport.screenToCanvas({ clientX: event.clientX, clientY: event.clientY });
	}

	/** Takes the pointer for a gesture; null when something else has it. */
	private hold({ currentTarget, pointerId }: ReactPointerEvent): Held | null {
		const release = this.deps.viewport.pointerCapture.tryCapture({ currentTarget, pointerId }, () => this.cancel());
		if (!release) return null;
		this.owner = this.deps.timeline.beginPreviewGesture(() => {
			this.owner = null;
			const gesture = this.gesture;
			if ((gesture?.kind === "look" || gesture?.kind === "pinch") && this.deps.scene.isOpen() && this.deps.freeView.isOn()) this.deps.freeView.look(gesture.sight.camera);
			this.end();
		});
		return { pointerId, release };
	}
	private end() {
		const gesture = this.gesture;
		this.gesture = null;
		gesture?.release();
		if (this.state) this.show(null);
	}
	private finish() {
		this.owner?.finish();
		this.owner = null;
		this.end();
	}

	onPointerDown = (event: ReactPointerEvent): void => {
		if (!this.deps.scene.isOpen()) return;
		const start = this.pointAt(event);
		if (!start) return;
		const { gesture } = this;
		if (gesture && event.pointerType === "touch" && event.pointerId !== gesture.pointerId) this.pinch(gesture, event.pointerId, start);
		if (this.owner || this.deps.isEditingText() || this.deps.viewport.pointerCapture.isActive) return;
		const free = this.deps.freeView.isOn();
		// The middle button pans, as in a preview that is zoomed in; Alt goes around whatever is under the pointer.
		const look = free && (event.button === 1 ? "pan" : event.button === 0 && event.altKey ? "orbit" : null);
		if (event.button !== 0 && !look) return;
		finishFocusedField(event.currentTarget);
		if (look) {
			event.preventDefault();
			const held = this.hold(event);
			if (held) this.startLook(held, look, start, event.pointerType === "touch");
			return;
		}
		const grab = grabOf(event.target);
		if (grab && this.grab(grab, event, start)) return;
		if (!grab && this.pose(event, start)) return;
		const hits = objectsAt(this.deps.scene.getSight(), this.deps.scene.getObjects(), start, this.deps.scene.hitModel);
		const selected = this.deps.selection.get();
		const held = this.hold(event);
		if (!held) return;
		this.gesture = {
			...held, kind: "pending", start, topmost: hits[0] ?? null, own: hits.find((hit) => selected.some((ref) => same(ref, hit))) ?? null,
			shift: event.shiftKey, touch: event.pointerType === "touch",
		};
	};

	/** In pose mode a press on that model takes the part under it, or in the rest of its box the one already chosen; false when it is next to it. */
	private pose(event: ReactPointerEvent, start: Point): boolean {
		const { elementId, part, setPart, isChosen } = usePoseStore.getState();
		const { scene } = this.deps;
		const object = elementId ? scene.getObjects().find((each) => each.elementId === elementId) : undefined;
		if (!object) return false;
		const sight = scene.getSight();
		// On its surface, which a pose can take out of the box around it at rest, or else in that box.
		const at = [scene.hitModel, undefined].map((hitModel) => objectsAt(sight, scene.getObjects(), start, hitModel)).find((hits) => hits.some((hit) => same(hit, object)));
		const box = boxOf(outlineOf(sight, object.corners), sight.canvas);
		if (at?.slice(0, at.findIndex((hit) => same(hit, object))).some((front) => takesPress(boxOf(outlineOf(sight, front.corners), sight.canvas), box))) return false;
		const { element } = object;
		const session = startScenePose({
			object, sight, at: start, timelineTime: scene.getTime(), isChosen, fallbackPart: at ? part : null,
			mediaAsset: element.type === "image" ? scene.getMediaAssets().find(({ id }) => id === element.mediaId) : undefined,
		});
		if (!session) return false;
		const held = this.hold(event);
		if (!held) return true;
		if (session.part !== part) setPart(session.part);
		this.gesture = { ...held, kind: "pose", pressed: start, session };
		return true;
	}

	private grab(grab: Grab, event: ReactPointerEvent, start: Point): boolean {
		const { scene, selection, handles } = this.deps;
		const objects = scene.getObjects();
		const sight = scene.getSight();
		if (grab.kind === "icon" || grab.kind === "aim") {
			const object = objects.find(({ elementId }) => elementId === grab.elementId);
			if (!object) return false;
			const held = this.hold(event);
			if (!held) return true;
			// As with clips there: first selected, then dragged. A view that has just left the camera has it in the middle.
			if (grab.kind === "icon" && this.deps.freeView.isOn() && !selection.get().some((ref) => same(ref, object))) {
				// An icon stands for its own clip, also of one in a group.
				this.memberId = object.elementId;
				this.gesture = { ...held, kind: "pending", start, topmost: object, own: null, shift: event.shiftKey, touch: event.pointerType === "touch" };
				return true;
			}
			selection.set([refOf(object)]);
			handles.aim(grab.kind === "aim" ? object.elementId : null);
			this.startMove(held, grab, [object], sight, start, object.kind === "ground" ? "y" : undefined);
			return true;
		}
		const object = objects.find((each) => selection.get().some((ref) => same(ref, each)));
		if (!object) return false;
		if (grab.kind === "arrow") {
			const held = this.hold(event);
			if (held) this.startMove(held, grab, [object], sight, start, grab.axis);
			return true;
		}
		const turn = grab.kind === "ring" ? turnsOf(object).find(({ path }) => path === grab.path) : undefined;
		const numbers: Numbers = turn ? { [turn.path]: turn.value } : Object.fromEntries(object.sizes.map(({ path, value }) => [path, value]));
		if (Object.keys(numbers).length === 0) return false;
		const held = this.hold(event);
		if (!held) return true;
		const moved = this.captured(object, numbers);
		this.gesture = turn
			? { ...held, kind: "turn", grab, path: turn.path, value: turn.value, moved, drag: turnDrag(sight, object.pivot, turn.axis, sizeFor(sight, object.pivot, handles.getRingSize()), start) }
			: { ...held, kind: "scale", grab, moved, drag: scaleDrag(sight, object.pivot, start) };
		this.show({ grab, kind: this.gesture.kind, lines: [] });
		return true;
	}

	private captured(object: SceneObject, values: Numbers): Moved {
		return { object, target: captureGestureTarget({
			element: object.element as VisualElement, timelineTime: this.deps.scene.getTime(), values, tracks: this.deps.scene.getTracks(), space: true,
		}) };
	}

	/** Moves these clips together; the first is the one that follows the pointer and catches. */
	private startMove(held: Held, grab: Grab | null, objects: readonly SceneObject[], sight: Sight, start: Point, axis?: Axis) {
		const { scene, handles } = this.deps;
		const time = scene.getTime();
		const [leader] = objects;
		const aiming = handles.getAiming() === leader.elementId && objects.length === 1 && aimOf(leader, time) !== null;
		const place = handlePoint(leader, sight.canvas, time, aiming ? leader.elementId : null);
		const way = axis && ARROWS[axis];
		const aside = way && arrowOf(sight, place, way, 1)?.aside;
		const ref = refOf(leader);
		let patch: (by: Vec, place: Vec) => Change[];
		if (aiming && leader.kind === "camera") {
			const camera = cameraOf(leader, time);
			const { target } = this.captured(leader, viewValues(camera, leader.place.rotate));
			patch = (_, to) => [{ ...ref, updates: buildTransformGesturePatch({ target, values: viewValues(aimedAt({ camera, canvas: sight.canvas }, to), leader.place.rotate) }) }];
		} else if (aiming) {
			const { target } = this.captured(leader, numbersAt(AIM, place));
			patch = (by) => [{ ...ref, updates: buildTransformGesturePatch({ target, values: placed(AIM, place, by) }) }];
		} else {
			// A clip attached to another one of them moves along with that one.
			const all = withoutCarried(objects, scene.getTracks()).map((object) => this.captured(object, numbersAt(POSITION, object.at)));
			patch = (by) => all.map(({ object, target }) => ({
				...refOf(object),
				// The ground has no sides to move to: it only goes up and down.
				updates: buildTransformGesturePatch({ target, values: placed(POSITION, object.at, object.kind === "ground" ? [0, by[1], 0] : by) }),
			}));
		}
		const ground = scene.getObjects().find(({ kind }) => kind === "ground");
		// A model that stands on something stays on it: the Y arrow lifts it.
		const foot = grab ? null : footOf(leader, this.staying(leader, objects), scene.hitModel);
		const slide = foot && floorDrag(sight, foot, start);
		const stands = !aiming && leader.corners.length > 0;
		this.gesture = {
			...held, kind: "move", grab, place, sight, patch, pressed: grab?.kind === "icon" || grab?.kind === "aim" ? start : undefined,
			drag: slide ? (to) => along(place, minus(slide(to), foot), 1) : way ? (aside ? asideDrag(sight, place, start, way, aside) : moveDrag(sight, place, start, way)) : moveDrag(sight, place, start),
			below: stands ? Math.max(...leader.corners.map((corner) => corner[1])) - place[1] : 0,
			ground: stands && ground && !objects.includes(ground) ? ground.at[1] : undefined,
		};
		this.show({ grab, kind: "move", lines: [] });
	}

	/** What stays where it is while these move: not what is attached to the first of them either. */
	private staying(leader: SceneObject, objects: readonly SceneObject[]): SceneObject[] {
		const { getObjects, getTracks } = this.deps.scene;
		const tracks = getTracks();
		return getObjects().filter((object) => !objects.some((moved) => same(moved, object)) && withoutCarried([leader, object], tracks).includes(object));
	}

	private startLook(held: Held, how: "orbit" | "pan", start: Point, touch: boolean) {
		this.gesture = { ...held, kind: "look", how, start, sight: this.deps.scene.getSight(), touch };
		this.show({ grab: null, kind: "look", lines: [] });
	}

	/** A second finger in the free view: two pan and zoom, unless the first one is dragging a clip. */
	private pinch(gesture: Gesture, other: number, at: Point) {
		if (!this.deps.freeView.isOn() || !(gesture.kind === "pending" || gesture.kind === "look") || !gesture.touch) return;
		const { start, pointerId, release } = gesture;
		// From where the first finger is now, not where it was pressed.
		const first = gesture.kind === "look" ? (this.last ?? start) : start;
		this.gesture = { kind: "pinch", pointerId, release, other, starts: [first, at], now: [first, at], sight: this.deps.scene.getSight() };
		this.show({ grab: null, kind: "pinch", lines: [] });
	}
	private last: Point | null = null;

	onPointerMove = (event: ReactPointerEvent): void => {
		const { gesture } = this;
		if (!gesture) return;
		const to = this.pointAt(event);
		if (!to) return;
		if (gesture.kind === "pinch") {
			const which = event.pointerId === gesture.pointerId ? 0 : event.pointerId === gesture.other ? 1 : null;
			if (which === null) return;
			gesture.now[which] = to;
			const middle = ([one, two]: [Point, Point]) => ({ x: (one.x + two.x) / 2, y: (one.y + two.y) / 2 });
			const apart = ([one, two]: [Point, Point]) => Math.max(1, Math.hypot(one.x - two.x, one.y - two.y));
			this.deps.freeView.look(zoomedAt(gesture.sight, apart(gesture.starts) / apart(gesture.now), middle(gesture.starts), middle(gesture.now)));
			return;
		}
		if (gesture.pointerId !== event.pointerId) return;
		this.last = to;
		if (gesture.kind === "pending") {
			if (this.isStill(gesture.start, to)) return;
			this.startDrag(gesture);
		}
		const drag = this.gesture;
		if (drag?.kind === "look") {
			const { how, start, sight } = drag;
			this.deps.freeView.look(how === "pan" ? panned(sight, start, to) : orbited(sight.camera, to.x - start.x, to.y - start.y, sight.canvas.height));
		} else if (drag?.kind === "pose") {
			if (drag.pressed && this.isStill(drag.pressed, to)) return;
			drag.pressed = undefined;
			const { trackId, elementId } = drag.session;
			this.deps.timeline.previewElements([{ trackId, elementId, updates: poseGesturePatch(drag.session, to, { trackball: event.shiftKey }) }], { replace: true });
		} else if (drag?.kind === "move") this.move(drag, to, event.shiftKey);
		else if (drag?.kind === "turn") this.turn(drag, to, event.shiftKey);
		else if (drag?.kind === "scale") this.scale(drag, to);
	};

	private isStill(start: Point, to: Point): boolean {
		const slop = this.deps.viewport.screenPixelsToLogicalThreshold({ screenPixels: SLOP });
		return Math.abs(to.x - start.x) <= slop.x && Math.abs(to.y - start.y) <= slop.y;
	}

	/** A press that became a drag: the clip under it moves, or in the free view, the view. */
	private startDrag(pending: Extract<Gesture, { kind: "pending" }>) {
		const { scene, selection, freeView } = this.deps;
		const { start, own, topmost, pointerId, release } = pending;
		const held = { pointerId, release };
		// Looking around would otherwise move whatever the drag began on: there a clip is selected first.
		const leader = own ?? (freeView.isOn() ? null : topmost);
		if (!leader) {
			if (freeView.isOn()) this.startLook(held, pending.shift ? "pan" : "orbit", start, pending.touch);
			else this.finish();
			return;
		}
		const refs = own ? selection.get() : this.groupOf(leader);
		const objects = scene.getObjects().filter((object) => !same(object, leader) && refs.some((ref) => same(ref, object)) && hasPlace(object));
		if (!own) selection.set(refs);
		this.deps.handles.aim(null);
		this.startMove(held, null, [leader, ...objects], scene.getSight(), start);
	}

	private move(gesture: Extract<Gesture, { kind: "move" }>, to: Point, free: boolean) {
		const { grab, place: from, sight, below, ground } = gesture;
		if (gesture.pressed && this.isStill(gesture.pressed, to)) return;
		gesture.pressed = undefined;
		const moved = gesture.drag(to);
		const pixels = this.deps.viewport.screenPixelsToLogicalThreshold({ screenPixels: SNAP_THRESHOLD_SCREEN_PIXELS }).x;
		const { place, lines } = free ? { place: moved, lines: [] } : snapPlace({ sight, from, to: moved, pixels, ground, below });
		const by = minus(place, from);
		const changes = gesture.patch(by, place);
		this.deps.timeline.previewElements(changes, { replace: true });
		const axis = grab?.kind === "arrow" ? grab.axis : null;
		this.show({ grab, kind: "move", lines, ...(axis && { readout: `${axis.toUpperCase()} ${Math.round(place[["x", "y", "z"].indexOf(axis)])}` }) });
	}

	private turn(gesture: Extract<Gesture, { kind: "turn" }>, to: Point, steps: boolean) {
		const { grab, path, value, moved } = gesture;
		const asked = value + gesture.drag(to);
		const caught = steps ? Math.round(asked / TURN_STEP) * TURN_STEP : snapRotation({ proposedRotation: asked }).snappedRotation;
		// A clip's own turn is at most one full turn either way; the others hold ten.
		const turned = path === "transform.rotate" ? caught % 360 : clamp({ value: caught, min: -3600, max: 3600 });
		this.preview(moved, { [path]: rounded(turned, 10) });
		this.show({ grab, kind: "turn", lines: [], readout: `${Math.round(turned)}°` });
	}

	private scale(gesture: Extract<Gesture, { kind: "scale" }>, to: Point) {
		const { grab, moved } = gesture;
		const sizes = Object.entries(moved.target.values);
		const limits = sizes.map(([path, value]) => (LIMITS[path] ?? [MIN_TRANSFORM_SCALE, 100_000]).map((limit) => limit / Math.max(Math.abs(value), 1e-6)));
		// All by the same share, as far as the first of them can go.
		const by = clamp({ value: gesture.drag(to), min: Math.max(...limits.map(([min]) => min)), max: Math.min(...limits.map(([, max]) => max)) });
		const values = Object.fromEntries(sizes.map(([path, value]) => [path, by === 1 ? value : rounded(value * by, 10_000)]));
		this.preview(moved, values);
		this.show({ grab, kind: "scale", lines: [], readout: `${Math.round(Math.abs(Object.values(values)[0]) * 100)}%` });
	}

	private preview({ object, target }: Moved, values: Numbers) {
		this.deps.timeline.previewElements([{ ...refOf(object), updates: buildTransformGesturePatch({ target, values }) }], { replace: true });
	}

	onPointerUp = ({ type, pointerId }: ReactPointerEvent): void => {
		const { gesture } = this;
		if (!gesture || (gesture.pointerId !== pointerId && !(gesture.kind === "pinch" && gesture.other === pointerId))) return;
		if (type === "pointercancel" || type === "lostpointercapture") {
			this.cancel();
			return;
		}
		this.last = null;
		this.finish();
		if (gesture.kind === "pose" && gesture.pressed && gesture.session.under) usePoseStore.getState().setPart(gesture.session.under);
		if (gesture.kind === "move" || gesture.kind === "turn" || gesture.kind === "scale" || gesture.kind === "pose") this.deps.timeline.commitPreview();
		if (gesture.kind !== "pending") return;
		const { topmost } = gesture;
		this.deps.handles.aim(null);
		if (!topmost) {
			this.memberId = null;
			this.deps.selection.clear();
			return;
		}
		if (this.memberId !== topmost.elementId) this.memberId = null;
		this.deps.selection.set(this.groupOf(topmost));
	};

	/** The clips that go with this one, unless it was picked out of its group with a double click. */
	private groupOf(object: SceneObject): ElementRef[] {
		const { groupId } = object.element;
		if (!groupId || this.memberId === object.elementId) return [refOf(object)];
		const { overlay, main, audio } = this.deps.scene.getTracks();
		return [...overlay, main, ...audio].flatMap((track) => (track.elements as TimelineElement[])
			.filter((element) => element.groupId === groupId).map((element) => ({ trackId: track.id, elementId: element.id })));
	}

	onDoubleClick = (event: ReactMouseEvent): void => {
		if (this.owner || this.deps.isEditingText() || this.deps.viewport.pointerCapture.isActive || grabOf(event.target)) return;
		const point = this.pointAt(event);
		const [hit] = point ? objectsAt(this.deps.scene.getSight(), this.deps.scene.getObjects(), point, this.deps.scene.hitModel) : [];
		if (!hit) return;
		if (hit.element.groupId && this.memberId !== hit.elementId) {
			this.memberId = hit.elementId;
			this.deps.selection.set([refOf(hit)]);
		} else if (hit.element.type === "text") this.deps.editText({ ...refOf(hit), element: hit.element });
	};
}
