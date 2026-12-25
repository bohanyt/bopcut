import { keysOfMasks } from "@/masks/at-time";
import type { RectangleMask } from "@/masks/types";
import type { ElementRef, SceneTracks, TimelineTrack, VideoElement, VideoTrack } from "@/timeline/types";
import { generateUUID } from "@/utils/id";

/** A part of the source picture, in fractions of its width and height from its top left. */
export interface SourceRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** Shares of the canvas height the game may take: the rest is the facecam. */
export const SPLIT_LIMITS = { min: 0.3, max: 0.8, default: 0.6 } as const;

/** A box inside the picture, large enough to be a facecam. */
function isFacecamBox(rect: SourceRect | undefined): rect is SourceRect {
	if (!rect) return false;
	const { x, y, width, height } = rect;
	return [x, y, width, height].every(Number.isFinite) && x >= 0 && y >= 0 && width > 0.02 && height > 0.02 && x + width <= 1.0001 && y + height <= 1.0001;
}

/**
 * The facecam box of a layout made from the same media, in any scene, whose part of the source is nearest
 * to `source` (the clip's part, from its trim start, in ticks), or null. A stream keeps its facecam in one
 * place for long stretches, so the next layout of it starts from that box; by source time, a facecam that
 * moved during the stream is taken from the same stretch. The box is the clip's own (not a copy), so an
 * editor selector reading it stays the same until the clip changes. Speed changes are not counted: the
 * parts are measured as trim start plus timeline length.
 */
export function facecamOfMedia({ scenes, mediaId, source }: {
	scenes: readonly { tracks: SceneTracks }[];
	mediaId: string;
	source: { start: number; end: number };
}): SourceRect | null {
	let nearest: { box: SourceRect; distance: number } | null = null;
	for (const { tracks } of scenes) {
		for (const track of [tracks.main, ...tracks.overlay, ...tracks.audio]) {
			for (const element of track.elements) {
				if (element.type !== "video" || element.mediaId !== mediaId) continue;
				const box = element.reframe?.facecam;
				if (!isFacecamBox(box)) continue;
				const start = element.trimStart, end = element.trimStart + element.duration;
				const distance = source.end < start ? start - source.end : source.start > end ? source.start - end : 0;
				if (!nearest || distance < nearest.distance) nearest = { box, distance };
			}
		}
	}
	return nearest?.box ?? null;
}

/**
 * The CSS width of the picture the facecam box is drawn on: the dialog's width, or narrower so a tall
 * source is at most half the window high (dvh: the height a phone shows between its browser bars).
 */
export function pictureWidth(aspect: number): string {
	return `min(100%, ${Math.floor(50 * aspect * 100) / 100}dvh)`;
}

const clampShare = (split: number) => Math.min(SPLIT_LIMITS.max, Math.max(SPLIT_LIMITS.min, split));

/**
 * How much of the picture's width the game window shows when it keeps the whole height, as a fraction
 * (1 when the window is as wide as the picture or wider).
 */
export function gameCropWidth({ media, canvas, split = SPLIT_LIMITS.default }: {
	media: { width: number; height: number };
	canvas: { width: number; height: number };
	split?: number;
}): number {
	const windowHeight = Math.round(canvas.height * clampShare(split));
	return Math.min(1, (canvas.width / windowHeight) * (media.height / media.width));
}

/**
 * Where the game's crop starts (its left edge, in fractions of the picture) so that it leaves the
 * facecam out when it can: centred when that already misses it, else moved to the side away from it.
 */
export function gameCropX({ facecam, width }: { facecam: SourceRect; width: number }): number {
	if (width >= 1) return 0;
	const centred = (1 - width) / 2;
	if (centred >= facecam.x + facecam.width || centred + width <= facecam.x) return centred;
	const onTheRight = facecam.x + facecam.width / 2 > 0.5;
	return Math.min(1 - width, Math.max(0, onTheRight ? facecam.x - width : facecam.x + facecam.width));
}

/** The game's part of the picture: the whole height, the window's width, starting at `gameX` or away from the facecam. */
export function gameCrop({ media, canvas, split, facecam, gameX }: {
	media: { width: number; height: number };
	canvas: { width: number; height: number };
	split?: number;
	facecam: SourceRect;
	gameX?: number;
}): SourceRect {
	const width = gameCropWidth({ media, canvas, split });
	const x = Math.min(1 - width, Math.max(0, gameX ?? gameCropX({ facecam, width })));
	return { x, y: 0, width, height: 1 };
}

const TRANSFORM_KEYS = ["transform.positionX", "transform.positionY", "transform.scaleX", "transform.scaleY", "transform.rotate"];

function windowMask({ top, height, canvasHeight }: { top: number; height: number; canvasHeight: number }): RectangleMask {
	// Locked to the canvas, so the picture can move and zoom behind a still window.
	return {
		id: generateUUID(),
		type: "rectangle",
		params: {
			centerX: 0, centerY: (top + height / 2) / canvasHeight - 0.5, width: 1, height: height / canvasHeight,
			rotation: 0, scale: 1, feather: 0, inverted: false, strokeColor: "#ffffff", strokeWidth: 0, strokeAlign: "inside",
			canvasLocked: true,
		},
	};
}

/**
 * The scale and position that fill a window of the canvas with a part of the source: the part covers
 * the window (the rest of it is cut by the window's mask) and its centre sits at the window's centre.
 */
export function framePart({ part, window, media, canvas }: {
	part: SourceRect;
	window: { top: number; height: number };
	media: { width: number; height: number };
	canvas: { width: number; height: number };
}) {
	// The editor first fits the source inside the canvas, then applies the scale.
	const fit = Math.min(canvas.width / media.width, canvas.height / media.height);
	const shownWidth = media.width * fit, shownHeight = media.height * fit;
	const scale = Math.max(canvas.width / (part.width * shownWidth), window.height / (part.height * shownHeight));
	const partX = (part.x + part.width / 2 - 0.5) * shownWidth * scale;
	const partY = (part.y + part.height / 2 - 0.5) * shownHeight * scale;
	return {
		scale,
		positionX: -partX,
		positionY: window.top + window.height / 2 - canvas.height / 2 - partY,
	};
}

/** Whether the clip is flipped left to right (`x`) and top to bottom (`y`): its scale is below 0 there. */
export function flipsOf({ params }: Pick<VideoElement, "params">): { x: boolean; y: boolean } {
	return { x: Number(params["transform.scaleX"]) < 0, y: Number(params["transform.scaleY"]) < 0 };
}

/** The place at which a flipped clip shows at `centre` (from the canvas's middle) what it shows there unflipped at this place. */
export function flippedPlace<T extends { positionX: number; positionY: number }>(place: T, flips: { x: boolean; y: boolean }, centre: { x: number; y: number }): T {
	return {
		...place,
		positionX: flips.x ? 2 * centre.x - place.positionX : place.positionX,
		positionY: flips.y ? 2 * centre.y - place.positionY : place.positionY,
	};
}

function withoutTransformKeys(element: VideoElement): VideoElement["animations"] {
	if (!element.animations) return element.animations;
	const kept = Object.fromEntries(Object.entries(element.animations).filter(([path]) => !TRANSFORM_KEYS.includes(path)));
	return Object.keys(kept).length ? (kept as VideoElement["animations"]) : undefined;
}

function placed({ attachedTo: _, ...element }: VideoElement, unflipped: ReturnType<typeof framePart>, mask: RectangleMask, canvas: { width: number; height: number }): VideoElement {
	const flips = flipsOf(element);
	const frame = flippedPlace(unflipped, flips, { x: mask.params.centerX * canvas.width, y: mask.params.centerY * canvas.height });
	return {
		...element,
		params: {
			...element.params,
			"transform.positionX": frame.positionX,
			"transform.positionY": frame.positionY,
			"transform.scaleX": flips.x ? -frame.scale : frame.scale,
			"transform.scaleY": flips.y ? -frame.scale : frame.scale,
			"transform.rotate": 0,
		},
		// The layout's frames and windows replace any transform keys and those of the mask before; other keys (opacity, effects) stay.
		animations: keysOfMasks(withoutTransformKeys(element), [mask]),
		masks: [mask],
	};
}

/**
 * Splits a 16:9 clip into the vertical layout of stream clips: the game on top and the facecam below,
 * both from the same clip. The clip itself becomes the game (with its sound); a silent copy on a new
 * track above shows the facecam. Returns the new tracks and the two clips, or null when the clip is
 * not a video on these tracks.
 */
export function buildSplitLayout({ tracks, clip, facecam, split = SPLIT_LIMITS.default, game = { x: 0, y: 0, width: 1, height: 1 }, media, canvas, names, facecamAgentId }: {
	tracks: SceneTracks;
	clip: ElementRef;
	/** The facecam's part of the source. */
	facecam: SourceRect;
	/** The game's share of the canvas height. */
	split?: number;
	/** The game's part of the source (all of it by default). */
	game?: SourceRect;
	media: { width: number; height: number };
	canvas: { width: number; height: number };
	names: { facecamTrack: string; facecamClip: (name: string) => string };
	/** The facecam copy's agent ID, when an agent made the layout. */
	facecamAgentId?: string;
}): { tracks: SceneTracks; game: ElementRef; facecam: ElementRef } | null {
	const all: TimelineTrack[] = [...tracks.overlay, tracks.main, ...tracks.audio];
	const track = all.find(({ id }) => id === clip.trackId);
	const element = track?.elements.find(({ id }) => id === clip.elementId);
	if (!track || element?.type !== "video") return null;

	const share = clampShare(split);
	const top = { top: 0, height: Math.round(canvas.height * share) };
	const bottom = { top: top.height, height: canvas.height - top.height };
	// A facecam copy split again: its game half is not a facecam, so it does not keep the old box.
	const gameClip: VideoElement = { ...placed(element, framePart({ part: game, window: top, media, canvas }), windowMask({ ...top, canvasHeight: canvas.height }), canvas), reframe: undefined };
	const facecamPlaced = placed(element, framePart({ part: facecam, window: bottom, media, canvas }), windowMask({ ...bottom, canvasHeight: canvas.height }), canvas);
	const facecamClip: VideoElement = {
		...facecamPlaced,
		id: generateUUID(),
		name: names.facecamClip(element.name),
		// One sound: the game clip keeps it.
		params: { ...facecamPlaced.params, muted: true },
		reframe: { facecam: { ...facecam } },
		agentId: facecamAgentId,
		humanFields: undefined,
	};
	const facecamTrack: VideoTrack = { id: generateUUID(), name: names.facecamTrack, type: "video", muted: false, hidden: false, elements: [facecamClip] };

	const replace = <T extends TimelineTrack>(candidate: T): T =>
		candidate.id === track.id
			? { ...candidate, elements: candidate.elements.map((item) => (item.id === element.id ? gameClip : item)) } as T
			: candidate;
	return {
		tracks: {
			// On top of everything, so the facecam window is never covered by the game.
			overlay: [facecamTrack, ...tracks.overlay.map(replace)],
			main: replace(tracks.main),
			audio: tracks.audio.map(replace),
		},
		game: { trackId: track.id, elementId: element.id },
		facecam: { trackId: facecamTrack.id, elementId: facecamClip.id },
	};
}
