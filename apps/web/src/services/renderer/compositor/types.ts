import type { BlendMode } from "@/rendering";
import type { EffectPass } from "@/effects/types";
import type { EffectTable } from "@/effects/table";
import type { MaskMode } from "@/masks/types";

/** The canvas a frame shows, in its own pixels, and the size it is drawn at. */
export type FrameSize = { width: number; height: number; outputWidth: number; outputHeight: number; renderScale: number };

/** An effect pass as a frame holds it: a table of colors is uploaded once (`TableDescriptor`) and named here. */
export type FramePass = Omit<EffectPass, "table"> & { table?: string };

export type FrameDescriptor = {
	width: number;
	height: number;
	clear: {
		color: [number, number, number, number];
	};
	items: FrameItemDescriptor[];
};

export type FrameItemDescriptor =
	| {
			type: "layer";
			textureId: string;
			transform: QuadTransformDescriptor;
			opacity: number;
			blendMode: BlendMode;
			effectPassGroups: FramePass[][];
			/** What cuts the layer, in order. */
			masks: LayerMaskDescriptor[];
			/** Motion blur: the layer at each moment of the frame, drawn averaged in place of the layer as it is here. */
			motion?: LayerMoment[];
	  }
	| {
			type: "sceneEffect";
			effectPassGroups: FramePass[][];
	  }
	| {
			/** Two clips mixed by a transition's shader, drawn where `to` would be drawn (services/renderer/transition-mix.ts). */
			type: "transition";
			/** The clip before the cut (a mixed transition part), as it would be drawn alone. */
			from: LayerDescriptor;
			/** The clip after the cut, as it would be drawn alone. */
			to: LayerDescriptor;
			kind: string;
			/** 0 on the transition's first frame, 1 on its last, eased. */
			progress: number;
			params: number[];
	  };

/** A layer as a transition item holds it. */
export type LayerDescriptor = Omit<Extract<FrameItemDescriptor, { type: "layer" }>, "type">;

/** A layer at one of the moments it is averaged over. */
export type LayerMoment = Omit<LayerDescriptor, "motion">;

export type QuadTransformDescriptor = {
	centerX: number;
	centerY: number;
	width: number;
	height: number;
	rotationDegrees: number;
	flipX: boolean;
	flipY: boolean;
};

export type LayerMaskDescriptor = {
	textureId: string;
	/** Where the mask texture, drawn in the clip's own frame, sits on the frame: the clip's transform. */
	transform: QuadTransformDescriptor;
	feather: number;
	inverted: boolean;
	/** What it does to what the masks before it leave; the first one leaves its shape, or with `subtract` the rest. */
	mode: Exclude<MaskMode, "none">;
};

export type TextureCanvasDrawFn = (
	ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
) => void;

/**
 * A layer texture whose pixels come from somewhere outside the renderer —
 * typically a decoded video/image frame or a sticker. Cached by reference
 * identity of the source object.
 */
export type ExternalTextureDescriptor = {
	kind: "external";
	id: string;
	source: CanvasImageSource;
	width: number;
	height: number;
	/** Changes when the pixels change although `source` is the same object: video decoders reuse a small pool of canvases, so a new frame can arrive in the canvas of an earlier one. */
	version?: number | string;
};

/**
 * A layer texture that the renderer rasterizes from scene state (color fill,
 * text layout, mask shape, blur backdrop). Cached by `contentHash`: when it
 * matches the previous frame's hash for this id, the upload is skipped
 * entirely and the persistent canvas is not even cleared.
 */
export type RenderedTextureDescriptor = {
	kind: "rendered";
	id: string;
	contentHash: string;
	width: number;
	height: number;
	/** Mask passes use the original channel values for feathering. */
	isMask?: boolean;
	draw: TextureCanvasDrawFn;
};

/**
 * A texture the compositor drew itself (the picture of a compound clip). It is already on the GPU, so
 * nothing is uploaded. `contentKey` changes exactly when its pixels change.
 */
export type CompositedTextureDescriptor = {
	kind: "composited";
	id: string;
	contentKey: string;
	width: number;
	height: number;
};

/** The colors an effect pass looks up (a LUT, curves). Another table has another id. */
export type TableDescriptor = {
	kind: "table";
	/** `effect-table:` and the table's own id, which the passes name. */
	id: string;
	table: EffectTable;
};

export type TextureUploadDescriptor =
	| ExternalTextureDescriptor
	| RenderedTextureDescriptor
	| CompositedTextureDescriptor
	| TableDescriptor;
