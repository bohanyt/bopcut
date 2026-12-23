import type { ElementAnimations } from "@/animation/types";
import type { Attachment } from "@/attach/follow";
import type { Effect } from "@/effects/types";
import type { Mask } from "@/masks/types";
import type { ParamValues } from "@/params";
import type { MediaTime } from "@/wasm";
import type { FrameRate } from "opencut-wasm";

export type ElementRef = {
	trackId: string;
	elementId: string;
};

export interface Bookmark {
	box?: import("./bookmarks/area").BookmarkBox;
	id?: string;
	author?: "user" | "agent";
	resolved?: boolean;
	/**
	 * A note an agent staged for review (bookmarks/review.ts): "open" until the person answers it, then
	 * "kept" (resolved) or "rejected" (left open for the agent to undo the edit). While open, agents may
	 * not change what it covers.
	 */
	review?: "open" | "kept" | "rejected";
	createdAt?: string;
	elementIds?: string[];
	replies?: { id: string; text: string; author: "user" | "agent"; createdAt: string }[];
	time: MediaTime;
	note?: string;
	color?: string;
	duration?: MediaTime;
}

export interface TScene {
	id: string;
	name: string;
	isMain: boolean;
	/** "compound" = content of a compound clip; hidden from the scene list. Unset = regular user scene. */
	kind?: "compound";
	/** "3d" = a 3D scene: its clips stand in one space, seen by its camera (see space3d/). Unset = flat layers. */
	space?: "3d";
	/** Compound content only: where its tracks came from in the host, so ungroup can put them back. */
	compoundOrigin?: CompoundOrigin;
	/** Content of a multicam clip: the ids of its angles' tracks, in number order (see multicam/angles.ts). */
	multicam?: { angles: string[] };
	/** Content of a graphics template: what can be filled in, and which parts keep their length (see templates/). */
	template?: import("@/templates/types").SceneTemplate;
	/** A Mix's own frame (a user scene that is not the main one). Unset = the project's canvas. */
	canvasSize?: { width: number; height: number };
	tracks: SceneTracks;
	bookmarks: Bookmark[];
	createdAt: Date;
	updatedAt: Date;
}

export interface CompoundOrigin {
	/** Host track ids in display order (overlay top to bottom, main, audio) when the clip was created. */
	hostTrackOrder: string[];
	/** Nested track id → id of the host track its elements came from. */
	trackSources: Record<string, string>;
}

export type TrackType = "video" | "text" | "audio" | "graphic" | "effect";

interface BaseTrack {
	/** Locked: its clips are not moved, trimmed, split, deleted or changed by drafts until it is unlocked. */
	locked?: boolean;
	id: string;
	name: string;
}

export interface VideoTrack extends BaseTrack {
	type: "video";
	elements: (VideoElement | ImageElement | CompoundElement)[];
	muted: boolean;
	/** The sound effects all its clips go through together (media/track-sound), as a clip's sound settings. */
	audioFx?: ParamValues;
	hidden: boolean;
}

export interface TextTrack extends BaseTrack {
	type: "text";
	elements: TextElement[];
	hidden: boolean;
}

export interface AudioTrack extends BaseTrack {
	type: "audio";
	elements: (AudioElement | CompoundElement)[];
	muted: boolean;
	/** As on a video track. */
	audioFx?: ParamValues;
}

export interface GraphicTrack extends BaseTrack {
	type: "graphic";
	elements: (StickerElement | GraphicElement)[];
	hidden: boolean;
}

export interface EffectTrack extends BaseTrack {
	type: "effect";
	elements: EffectElement[];
	hidden: boolean;
}

export type TimelineTrack =
	| VideoTrack
	| TextTrack
	| AudioTrack
	| GraphicTrack
	| EffectTrack;

export type OverlayTrack = VideoTrack | TextTrack | GraphicTrack | EffectTrack;

export interface SceneTracks {
	overlay: OverlayTrack[];
	main: VideoTrack;
	audio: AudioTrack[];
}

/** How the speed goes from one point of a speed ramp on to the next: evenly, slow at both ends, or not until the next point. */
export type SpeedEasing = "smooth" | "linear" | "hold";

/** A point of a speed ramp: how fast the clip plays at one moment of its media. */
export interface SpeedPoint {
	/** The moment of the media, in ticks from its start: a trim or a split leaves it where it is. */
	time: MediaTime;
	rate: number;
	/** The way to the next point (default "smooth"). */
	easing?: SpeedEasing;
}

export interface RetimeConfig {
	/** The speed of the whole clip; with `points`, the speed it goes back to without them. */
	rate: number;
	maintainPitch?: boolean;
	/** A speed ramp, in time order: before the first point and after the last one the speed stays that point's (see retime/curve.ts). */
	points?: SpeedPoint[];
	/** Silent where the ramp plays at another speed than `rate`. */
	muteRamp?: boolean;
}

interface BaseAudioElement extends BaseTimelineElement {
	type: "audio";
	buffer?: AudioBuffer;
	retime?: RetimeConfig;
}

export interface UploadAudioElement extends BaseAudioElement {
	sourceType: "upload";
	mediaId: string;
}

export interface LibraryAudioElement extends BaseAudioElement {
	sourceType: "library";
	sourceUrl: string;
}

export type AudioElement = UploadAudioElement | LibraryAudioElement;

interface BaseTimelineElement {
	id: string;
	/** Stable id given by an agent (bundle/draft `agent_id`), used to find the element again. */
	agentId?: string;
	humanFields?: string[];
	/**
	 * On a transition part (a crossfade or slide continuation, a flash or dip shape): the id of the
	 * clip it leads into. Deleting, trimming or moving that clip carries over to the part, and hiding
	 * it hides the part (timeline/transition-link.ts). Copies do not keep it.
	 */
	transitionOf?: string;
	/**
	 * On a crossfade or slide continuation: the id of the clip before the cut, whose footage it goes
	 * on showing. Deleting that clip, or moving its end off the cut, removes the part; trimming its end
	 * or changing its speed while it still ends at the cut makes the part go on from its new end
	 * (timeline/transition-link.ts). Copies do not keep it.
	 */
	transitionFrom?: string;
	/**
	 * On a caption: the id of the voice clip whose words it shows. Moving, trimming, splitting or
	 * deleting that clip carries over to the caption (timeline/caption-link.ts). Copies do not keep it.
	 */
	captionOf?: string;
	/** The clip this one follows: its position, rotation and scale are on top of this clip's own (attach/follow.ts). */
	attachedTo?: Attachment;
	groupId?: string;
	/** Locked: not moved, trimmed, split, deleted or changed by drafts until it is unlocked. */
	locked?: boolean;
	name: string;
	duration: MediaTime;
	startTime: MediaTime;
	trimStart: MediaTime;
	trimEnd: MediaTime;
	sourceDuration?: MediaTime;
	animations?: ElementAnimations;
	params: ParamValues;
}

export interface VideoElement extends BaseTimelineElement {
	type: "video";
	mediaId: string;
	/** A split layout's facecam copy: the facecam's part of the picture, which a face follow keeps the window inside. */
	reframe?: { facecam: { x: number; y: number; width: number; height: number } };
	isSourceAudioEnabled?: boolean;
	hidden?: boolean;
	retime?: RetimeConfig;
	effects?: Effect[];
	masks?: Mask[];
}

export interface ImageElement extends BaseTimelineElement {
	type: "image";
	mediaId: string;
	hidden?: boolean;
	effects?: Effect[];
	masks?: Mask[];
}

export interface TextElement extends BaseTimelineElement {
	type: "text";
	caption?: import("@/text/caption").CaptionData;
	hidden?: boolean;
	effects?: Effect[];
	masks?: Mask[];
}

export interface StickerElement extends BaseTimelineElement {
	type: "sticker";
	stickerId: string;
	/** Natural dimensions of the sticker asset, stored at insert time. Used by renderer and preview bounds to avoid split-brain geometry. */
	intrinsicWidth?: number;
	intrinsicHeight?: number;
	hidden?: boolean;
	effects?: Effect[];
	masks?: Mask[];
}

export interface GraphicElement extends BaseTimelineElement {
	type: "graphic";
	definitionId: string;
	hidden?: boolean;
	effects?: Effect[];
	masks?: Mask[];
}

export interface EffectElement extends BaseTimelineElement {
	type: "effect";
	effectType: string;
}

/**
 * Compound clip: references another scene (`kind: "compound"`) and renders all of its tracks
 * as one layer. Nested local time = t - startTime + trimStart; sourceDuration = nested scene duration.
 * Params: transform/opacity/blendMode (like video) + volume/muted applied to the nested audio.
 */
export interface CompoundElement extends BaseTimelineElement {
	type: "compound";
	sceneId: string;
	/** A piece of a multicam clip: the id of the nested track that shows. Unset or unknown = the first angle. */
	angle?: string;
	hidden?: boolean;
	masks?: Mask[];
}

export type ElementUpdatePatch = { params?: Partial<ParamValues> };

export type TimelineElement =
	| AudioElement
	| VideoElement
	| ImageElement
	| TextElement
	| StickerElement
	| GraphicElement
	| EffectElement
	| CompoundElement;

export type ElementType = TimelineElement["type"];

function elementTypes<T extends ElementType[]>(...types: T): T {
	return types;
}

export const MASKABLE_ELEMENT_TYPES = elementTypes("video", "image", "graphic", "text", "sticker", "compound");

export type MaskableElement = Extract<
	TimelineElement,
	{ type: (typeof MASKABLE_ELEMENT_TYPES)[number] }
>;

export const RETIMABLE_ELEMENT_TYPES = elementTypes("video", "audio");

export type RetimableElement = Extract<
	TimelineElement,
	{ type: (typeof RETIMABLE_ELEMENT_TYPES)[number] }
>;

export const VISUAL_ELEMENT_TYPES = elementTypes(
	"video",
	"image",
	"text",
	"sticker",
	"graphic",
);

export type VisualElement = Extract<
	TimelineElement,
	{ type: (typeof VISUAL_ELEMENT_TYPES)[number] }
>;

export type CreateUploadAudioElement = Omit<UploadAudioElement, "id">;
export type CreateLibraryAudioElement = Omit<LibraryAudioElement, "id">;
export type CreateAudioElement =
	| CreateUploadAudioElement
	| CreateLibraryAudioElement;
export type CreateVideoElement = Omit<VideoElement, "id">;
export type CreateImageElement = Omit<ImageElement, "id">;
export type CreateTextElement = Omit<TextElement, "id">;
export type CreateStickerElement = Omit<StickerElement, "id">;
export type CreateGraphicElement = Omit<GraphicElement, "id">;
export type CreateEffectElement = Omit<EffectElement, "id">;
export type CreateCompoundElement = Omit<CompoundElement, "id">;
export type CreateTimelineElement =
	| CreateAudioElement
	| CreateVideoElement
	| CreateImageElement
	| CreateTextElement
	| CreateStickerElement
	| CreateGraphicElement
	| CreateEffectElement
	| CreateCompoundElement;

export interface ElementDragState {
	isDragging: boolean;
	elementId: string | null;
	dragElementIds: string[];
	dragTimeOffsets: Record<string, MediaTime>;
	trackId: string | null;
	startMouseX: number;
	startMouseY: number;
	startElementTime: MediaTime;
	clickOffsetTime: MediaTime;
	currentTime: MediaTime;
	currentMouseY: number;
}

export type ElementDragView =
	| { readonly kind: "idle" }
	| {
			readonly kind: "dragging";
			readonly anchorElementId: string;
			readonly trackId: string;
			readonly sourceTrackIds: ReadonlySet<string>;
			readonly memberTimeOffsets: ReadonlyMap<string, MediaTime>;
			readonly startMouseX: number;
			readonly startMouseY: number;
			readonly startElementTime: MediaTime;
			readonly clickOffsetTime: MediaTime;
			readonly currentTime: MediaTime;
			readonly currentMouseY: number;
			readonly dropTarget: DropTarget | null;
	  };

export interface DropTarget {
	trackIndex: number;
	isNewTrack: boolean;
	insertPosition: "above" | "below" | null;
	xPosition: MediaTime;
	targetElement: { elementId: string; trackId: string } | null;
	/** A dragged transition: `xPosition` is the cut it goes to, `targetElement` the clip after it. */
	atCut?: boolean;
}

export interface ComputeDropTargetParams {
	elementType: ElementType;
	/**
	 * The track type the element needs, when its element type does not tell (a compound clip whose
	 * content is only audio belongs on audio tracks). Defaults to the element type's track.
	 */
	trackType?: TrackType;
	mouseX: number;
	mouseY: number;
	tracks: SceneTracks;
	playheadTime: MediaTime;
	isExternalDrop: boolean;
	elementDuration: MediaTime;
	pixelsPerSecond: number;
	zoomLevel: number;
	verticalDragDirection?: "up" | "down" | null;
	startTimeOverride?: MediaTime;
	frameRate?: FrameRate | null;
	excludeElementId?: string;
	excludeElementIds?: ReadonlySet<string>;
	targetElementTypes?: string[];
	/** Height of a track's expanded keyframe lanes, below its row (ordered track index). */
	getTrackExtraHeight?: (trackIndex: number) => number;
}

export interface ClipboardItem {
	trackId: string;
	trackType: TrackType;
	element: CreateTimelineElement;
}
