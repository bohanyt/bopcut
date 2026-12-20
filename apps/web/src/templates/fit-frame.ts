// A template made for one frame, laid out for another: a name strip from a 16:9 video in a 9:16 one. It scales
// evenly by the frame's short side, and each group of parts stays at the edge it is near (pure). Text is sized up
// roughly and never measured: the server has no canvas, and it must get the same layout as the browser.
import { resolveAnimationPathValueAtTime } from "@/animation";
import { mapKeyValues } from "@/animation/map-key-values";
import { buildMaskParamPath } from "@/animation/mask-param-channel";
import type { ElementAnimations } from "@/animation/types";
import { isCanvasLocked } from "@/masks/canvas-lock";
import type { Mask } from "@/masks/types";
import type { ParamValues } from "@/params";
import { readPictureBox } from "@/media/picture-box";
import { isSceneClip } from "@/space3d/scene-roles";
import { STICKER_INTRINSIC_SIZE_FALLBACK } from "@/stickers/intrinsic-size";
import { FONT_SIZE_SCALE_REFERENCE } from "@/text/typography";
import type { CompoundElement, TimelineElement, TScene } from "@/timeline";
import { followersRefitted } from "@/timeline/property-follow";
import type { Frame } from "./definition";
import { refitLetters } from "./letters";
import { clipList, mapClips } from "./tracks";

/** A part this close to a frame's whole width or height fills it, and goes on doing so. */
const FULL = 0.98;
/** Parts this near to one another (in short sides) belong together. */
const TOUCHING = 0.03;
/** A group this near to an edge (a share of the frame's side) keeps its distance to it. */
const NEAR = 0.2;
/** Margins that differ by less than this share of the frame: the group is in the middle. */
const CENTERED = 0.1;
/** The most of a frame's side a group takes that has to be made smaller for it. */
const MOST = 0.94;
/** Roughly how wide a letter is, in font sizes. */
const LETTER = 0.5;
/** The frame's edge keeps at least this much of its width clear of text that gets a width here. */
const CLEAR = 0.04;

/** Settings in pixels of the frame, whatever the clip. Those of a text's box count in font sizes (see `sizeOf`). */
const IN_PIXELS = new Set([
	"transform.positionZ", "shake.intensity", "letterSpacing", "background.offsetX", "background.offsetY",
	"stroke.inner.widthPx", "stroke.outer.widthPx", "shadow.offsetX", "shadow.offsetY", "shadow.blur",
]);
/** The same of a 3D scene's lights and ground, which are shapes: their settings animate as `params.<key>`. */
const SCENE_PIXELS = new Set(["lightTargetX", "lightTargetY", "lightTargetZ", "shadowSoftness", "groundSize"]);
const TEXT_BOX = new Set(["background.paddingX", "background.paddingY", "background.borderWidth"]);
const MASK_PIXELS = ["feather", "strokeWidth", "letterSpacing"];

type Axis = "x" | "y";
type Span = { from: number; to: number };
/** What a part takes of the frame, in pixels from its middle. */
type Part = { element: TimelineElement; x: Span; y: Span; full: Record<Axis, boolean>; turned: boolean };

const numberOf = (params: ParamValues, key: string, fallback: number): number => {
	const value = params[key];
	return typeof value === "number" && Number.isFinite(value) ? value : fallback;
};

/** A picture in a template has a box, which says its shape (templates/file). */
const boxOf = ({ params }: TimelineElement) => {
	const box = readPictureBox(params);
	return box && { width: box.shape, height: 1 };
};

/** How large a shape, a sticker or a picture is at its scale of 1: as large as fits in the frame. */
function drawnSize(element: TimelineElement, frame: Frame): Frame {
	const source = element.type === "sticker"
		? { width: element.intrinsicWidth ?? STICKER_INTRINSIC_SIZE_FALLBACK, height: element.intrinsicHeight ?? STICKER_INTRINSIC_SIZE_FALLBACK }
		: element.type === "graphic" ? { width: 1, height: 1 } : { width: frame.width, height: frame.height, ...(element.type === "image" && boxOf(element)) };
	const contain = Math.min(frame.width / source.width, frame.height / source.height);
	return { width: source.width * contain, height: source.height * contain };
}

/** Where a clip is halfway through: it has come in by then, and not left yet. */
function partOf(element: TimelineElement, frame: Frame): Part {
	const at = (key: string, fallback: number): number => resolveAnimationPathValueAtTime({
		animations: element.animations, propertyPath: key, localTime: element.duration / 2, fallbackValue: numberOf(element.params, key, fallback),
	});
	const { params } = element;
	const scale = { x: at("transform.scaleX", 1), y: at("transform.scaleY", 1) };
	let left = -0.5, right = 0.5, height: number;
	if (element.type === "text") {
		const size = (at("fontSize", 15) * frame.height) / FONT_SIZE_SCALE_REFERENCE;
		const boxed = params["background.enabled"] === true ? at("fontSize", 15) / 15 : 0;
		const padding = { x: at("background.paddingX", 0) * boxed, y: at("background.paddingY", 0) * boxed };
		const typed = String(params.content ?? "").split("\n");
		const most = numberOf(params, element.caption ? "caption.maxWidth" : "fit.width", 0);
		const letters = Math.max(...typed.map((line) => line.length)) * (size * LETTER + at("letterSpacing", 0));
		const room = most > 0 ? Math.max(1, most - 2 * padding.x) : Infinity;
		const width = Math.max(1, Math.min(letters, room));
		const lines = typed.length + (letters > room ? Math.min(Math.ceil(letters / room), numberOf(params, "fit.lines", 0) || Infinity) - 1 : 0);
		height = lines * size * at("lineHeight", 1.2) + 2 * padding.y;
		const from = params.textAlign === "left" ? 0 : params.textAlign === "right" ? -width : -width / 2;
		[left, right] = [from - padding.x, from + width + padding.x];
	} else {
		const drawn = drawnSize(element, frame);
		[left, right, height] = [-drawn.width / 2, drawn.width / 2, drawn.height];
	}
	const radians = (at("transform.rotate", 0) * Math.PI) / 180;
	const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
	const corners = [left, right].flatMap((x) => [-height / 2, height / 2].map((y) => [x * scale.x * cos - y * scale.y * sin, x * scale.x * sin + y * scale.y * cos]));
	const span = (axis: 0 | 1, middle: number): Span => {
		const values = corners.map((corner) => corner[axis]);
		return { from: middle + Math.min(...values), to: middle + Math.max(...values) };
	};
	const [x, y] = [span(0, at("transform.positionX", 0)), span(1, at("transform.positionY", 0))];
	const fills = ({ from, to }: Span, side: number) => element.type !== "text" && from <= -(side * FULL) / 2 && to >= (side * FULL) / 2;
	return { element, x, y, full: { x: fills(x, frame.width), y: fills(y, frame.height) }, turned: Math.abs(sin) > 1e-6 };
}

/** A group of parts that touch, along one axis: what it takes of the frame. Parts that fill the frame that way are in none. */
type Group = Span & { aligned: "left" | "right" | null };

function groupsOf(parts: readonly Part[], axis: Axis, frame: Frame): Map<string, Group> {
	const side = axis === "x" ? frame.width : frame.height;
	const near = (TOUCHING * Math.min(frame.width, frame.height)) / 2;
	const members = parts.filter(({ full }) => !full[axis]);
	const group = new Map(members.map((part, index) => [part.element.id, index]));
	const join = (one: string, other: string) => {
		const [to, from] = [group.get(one), group.get(other)];
		if (to === undefined || from === undefined || to === from) return;
		for (const [id, index] of group) if (index === from) group.set(id, to);
	};
	const meet = (one: Span, other: Span) => one.from - near <= other.to + near && other.from - near <= one.to + near;
	for (const [index, one] of members.entries()) {
		for (const other of members.slice(index + 1)) if (meet(one.x, other.x) && meet(one.y, other.y)) join(one.element.id, other.element.id);
		// What a clip is attached to carries it: the two never part.
		for (const holder of one.element.attachedTo?.to ?? []) join(one.element.id, holder);
	}
	const clamp = (value: number) => Math.min(side / 2, Math.max(-side / 2, value));
	const spans = new Map<number, Group>();
	for (const { element, [axis]: span } of members) {
		const index = group.get(element.id)!;
		const known = spans.get(index);
		const align = axis === "x" && element.type === "text" && (element.params.textAlign === "left" || element.params.textAlign === "right") ? element.params.textAlign : null;
		spans.set(index, {
			from: Math.min(known?.from ?? Infinity, clamp(span.from)), to: Math.max(known?.to ?? -Infinity, clamp(span.to)),
			aligned: known?.aligned ?? align,
		});
	}
	return new Map([...group].map(([id, index]) => [id, spans.get(index)!]));
}

type Fit = {
	/** The size of everything, in pixels of the new frame for each of the old. */
	scale: number;
	/** The new place of a pixel of the old frame, from the middle of each. */
	place: (element: TimelineElement, axis: Axis) => (value: number) => number;
	/** What a part that fills the frame is stretched by on top of `scale`, to go on filling it. */
	fill: (element: TimelineElement) => Record<Axis, number>;
};

function fitOf(scene: TScene, from: Frame, to: Frame): Fit {
	const sides = { x: [from.width, to.width], y: [from.height, to.height] } as const;
	let scale = Math.min(to.width, to.height) / Math.min(from.width, from.height);
	const parts = scene.space === "3d" ? [] : clipList(scene.tracks).filter((element) => element.type !== "effect" && !isSceneClip(element)).map((element) => partOf(element, from));
	const byId = new Map(parts.map((part) => [part.element.id, part]));
	const groups = { x: groupsOf(parts, "x", from), y: groupsOf(parts, "y", from) };
	// Shapes and pictures have to fit as they are, those that touch together; a text is wrapped.
	const shapes = parts.filter(({ element }) => element.type !== "text");
	for (const axis of ["x", "y"] as const) {
		const [old, now] = sides[axis];
		for (const span of groupsOf(shapes, axis, from).values()) {
			const taken = span.to - span.from;
			if (taken > 0) scale = Math.min(scale, (Math.max(MOST, taken / old) * now) / taken);
		}
	}
	/** Everything moves by the same: 0 keeps the distance to the middle, -1 that to the left or top edge, 1 that to the right or bottom one. */
	const moved = (axis: Axis, towards: number) => (towards * (sides[axis][1] - sides[axis][0] * scale)) / 2;
	/** How far the group goes. One that is at no edge stays as far across the frame as it was, inside of it. */
	const shift = (group: Group | undefined, axis: Axis): number => {
		if (!group || group.from >= group.to) return 0;
		const [old, now] = sides[axis];
		const [before, after] = [group.from + old / 2, old / 2 - group.to];
		const centered = Math.abs(before - after) <= CENTERED * old;
		if (!centered && Math.min(before, after) <= NEAR * old) return moved(axis, before < after ? -1 : 1);
		const [first, last] = [-now / 2 - group.from * scale, now / 2 - group.to * scale];
		if (first <= last) return Math.min(last, Math.max(first, moved(axis, (group.from + group.to) / old)));
		// Text that will be wrapped: it starts where there is room for it.
		return group.aligned === "left" ? first + CLEAR * now : group.aligned === "right" ? last - CLEAR * now : (first + last) / 2;
	};
	return {
		scale,
		place: (element, axis) => {
			const [old, now] = sides[axis];
			const part = byId.get(element.id);
			if (!part) return (value) => value * scale;
			if (part.full[axis]) return (value) => (value * now) / old;
			const by = shift(groups[axis].get(element.id), axis);
			// What comes in from outside of the frame, or leaves it, does so in the new one too.
			return (value) => value * scale + (value < -old / 2 ? moved(axis, -1) : value > old / 2 ? moved(axis, 1) : by);
		},
		fill: (element) => {
			const part = byId.get(element.id);
			if (!part || (!part.full.x && !part.full.y)) return { x: 1, y: 1 };
			const by = { x: part.full.x ? to.width / (from.width * scale) : 1, y: part.full.y ? to.height / (from.height * scale) : 1 };
			const rectangle = part.element.type === "graphic" && part.element.definitionId === "rectangle" && !part.turned;
			if (rectangle || part.full.x !== part.full.y) return by;
			// Anything else keeps its proportions, and covers the frame.
			return { x: Math.max(by.x, by.y), y: Math.max(by.x, by.y) };
		},
	};
}

/** How far a text's box reaches beside its letters, in pixels before its scale. */
export const boxPadding = (params: ParamValues): number =>
	params["background.enabled"] === true ? (numberOf(params, "background.paddingX", 0) * numberOf(params, "fontSize", 15)) / 15 : 0;

/** The width there is for a text where it stands in a frame this wide, up to the edge it has to keep clear of: in pixels before its scale, its box included. */
export function textRoom(params: ParamValues, width: number): number {
	const free = width * (1 - 2 * CLEAR);
	const side = params.textAlign === "left" ? -1 : params.textAlign === "right" ? 1 : 0;
	const x = numberOf(params, "transform.positionX", 0) + side * boxPadding(params);
	const start = x + width / 2 - width * CLEAR;
	const room = side < 0 ? free - Math.max(0, start) : side > 0 ? Math.min(free, start) : free - 2 * Math.abs(x);
	return Math.max(free / 4, room) / Math.max(0.01, Math.abs(numberOf(params, "transform.scaleX", 1)));
}

/** The template in a frame of another size or shape. Placing one always starts from the frame it was made for. */
export function fitToFrame(scene: TScene, to: Frame): TScene {
	const { template } = scene;
	if (!template) return scene;
	const from = template.frame;
	if (from.width === to.width && from.height === to.height) return scene;
	const fit = fitOf(scene, from, to);
	const { scale } = fit;
	// A font size is a share of the frame's height, and a text's box counts in font sizes written as if it were not.
	const font = (scale * from.height) / to.height;
	const box = scale / font;
	const narrower = to.width < from.width * scale - 1;

	const change = <E extends TimelineElement>(element: E): E => {
		const [x, y] = [fit.place(element, "x"), fit.place(element, "y")];
		const fill = fit.fill(element);
		// Its scale makes up for what it is drawn at in the new frame.
		const own = element.type === "graphic" || element.type === "sticker" || element.type === "image" ? (scale * drawnSize(element, from).width) / drawnSize(element, to).width : 1;
		const maps = new Map<string, { map: (value: number) => number; by: number }>([
			["transform.positionX", { map: x, by: scale }], ["transform.positionY", { map: y, by: scale }],
		]);
		const times = (key: string, by: number) => { if (Math.abs(by - 1) > 1e-9) maps.set(key, { map: (value) => value * by, by }); };
		times("transform.scaleX", fill.x * own);
		times("transform.scaleY", fill.y * own);
		for (const key of IN_PIXELS) times(key, scale);
		if (element.type === "text") {
			times("fontSize", font);
			for (const key of TEXT_BOX) times(key, box);
		}
		if (isSceneClip(element)) for (const key of SCENE_PIXELS) times(key, scale);

		const params = { ...element.params };
		let animations: ElementAnimations | undefined = element.animations;
		const mapKeys = (propertyPath: string, map: (value: number) => number, by: number) => {
			animations = mapKeyValues({ animations, propertyPath, map, slope: () => by });
		};
		for (const [key, { map, by }] of maps) {
			const value = params[key];
			if (typeof value === "number") params[key] = map(value);
			mapKeys(SCENE_PIXELS.has(key) ? `params.${key}` : key, map, by);
		}
		if (element.type === "text") {
			const key = element.caption ? "caption.maxWidth" : "fit.width";
			const was = numberOf(params, key, 0);
			const room = textRoom(params, to.width);
			// Its lines had room before: in a narrower frame they wrap instead of running out of it.
			const width = was > 0 ? Math.min(was * scale, room) : narrower ? room : 0;
			if (width !== was) params[key] = Math.round(width);
		}
		const masks = "masks" in element && element.masks ? element.masks.map((mask) => {
			const changed = maskIn(mask, { x, y, scale, from, to });
			for (const [key, { map, by }] of changed.maps) mapKeys(buildMaskParamPath({ maskId: mask.id, paramKey: key }), map, by);
			return changed.mask;
		}) : undefined;
		const rest = element.attachedTo?.rest;
		const holder = rest && clipList(scene.tracks).find(({ id }) => element.attachedTo!.to.includes(id));
		const attached = rest && holder ? {
			...element.attachedTo!,
			rest: {
				...rest, x: fit.place(holder, "x")(rest.x), y: fit.place(holder, "y")(rest.y), z: rest.z * scale,
				scaleX: rest.scaleX * fit.fill(holder).x, scaleY: rest.scaleY * fit.fill(holder).y,
			},
			// How far it stays from a point it follows.
			...(element.attachedTo!.offset && { offset: { x: element.attachedTo!.offset.x * (x(1) - x(0)), y: element.attachedTo!.offset.y * (y(1) - y(0)) } }),
		} : undefined;
		return { ...element, params, ...(animations && { animations }), ...(masks && { masks }), ...(attached && { attachedTo: attached }) };
	};
	const tracks = followersRefitted({ before: scene.tracks, after: mapClips(scene.tracks, change) });
	const [before, after] = ([[scene.tracks, from], [tracks, to]] as const).map(([of, { height }]) => ({ params: new Map(clipList(of).map(({ id, params }) => [id, params])), height }));
	const fields = template.fields.map((field) => refitLetters(field, before, after));
	return { ...scene, tracks, template: { ...template, fields, frame: { width: to.width, height: to.height } } };
}

/** The clip that shows a template, placed in another frame as it was in its own: as far across, and as large a part of it. */
export function fitClip<T extends Pick<CompoundElement, "params" | "animations" | "masks">>(clip: T, from: Frame, to: Frame): T {
	const scale = Math.min(to.width, to.height) / Math.min(from.width, from.height);
	const by = new Map([["transform.positionX", to.width / from.width], ["transform.positionY", to.height / from.height], ...[...IN_PIXELS].map((key): [string, number] => [key, scale])]);
	let animations: ElementAnimations | undefined = clip.animations;
	const params = { ...clip.params };
	for (const [key, factor] of by) {
		const value = params[key];
		if (typeof value === "number") params[key] = value * factor;
		animations = mapKeyValues({ animations, propertyPath: key, map: (number) => number * factor, slope: () => factor });
	}
	const masks = clip.masks?.map((mask) => {
		for (const key of MASK_PIXELS) animations = mapKeyValues({ animations, propertyPath: buildMaskParamPath({ maskId: mask.id, paramKey: key }), map: (number) => number * scale, slope: () => scale });
		return { ...mask, params: Object.fromEntries(Object.entries(mask.params).map(([key, value]) => [key, typeof value === "number" && MASK_PIXELS.includes(key) ? value * scale : value])) } as Mask;
	});
	return { ...clip, params, ...(animations && { animations }), ...(masks && { masks }) };
}

/** A mask counts in shares of its clip, or of the frame when it is locked to it; its soft edge and its line are in pixels. */
function maskIn<T extends Mask>(mask: T, { x, y, scale, from, to }: { x: (value: number) => number; y: (value: number) => number; scale: number; from: Frame; to: Frame }): { mask: T; maps: Map<string, { map: (value: number) => number; by: number }> } {
	const maps = new Map<string, { map: (value: number) => number; by: number }>();
	if (scale !== 1) for (const key of MASK_PIXELS) maps.set(key, { map: (value) => value * scale, by: scale });
	if (isCanvasLocked(mask)) {
		const [wide, high] = [(from.width * scale) / to.width, (from.height * scale) / to.height];
		maps.set("centerX", { map: (value) => x(value * from.width) / to.width, by: wide });
		maps.set("centerY", { map: (value) => y(value * from.height) / to.height, by: high });
		maps.set("width", { map: (value) => value * wide, by: wide });
		maps.set("height", { map: (value) => value * high, by: high });
	}
	const params = Object.fromEntries(Object.entries(mask.params).map(([key, value]) => [key, typeof value === "number" && maps.has(key) ? maps.get(key)!.map(value) : value]));
	return { mask: { ...mask, params } as T, maps };
}
