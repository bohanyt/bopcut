import type { PresetSettings } from "@/animation/presets";
import type { Follow } from "@/attach/follow";
import { BaseNode } from "./base-node";
import type { Effect, EffectPass } from "@/effects/types";
import type { LutFile } from "@/effects/lut/lut-file";
import type { Mask } from "@/masks/types";
import type { BlendMode, Transform } from "@/rendering";
import type { RetimeConfig, VisualElement } from "@/timeline";
import type { HeldSettings } from "@/rendering/held";
import type { ShakeSettings } from "@/rendering/shake";
import type { Place3d } from "@/space3d/place";
import type { ClipMoment } from "../motion-moments";
import type { Pose } from "../space-moments";
import type { ParamValues } from "@/params";

/** An effect as it is drawn: one that uses a LUT comes with the LUT's file. */
export type DrawnEffect = Effect & { lut?: LutFile };

export interface VisualNodeParams {
	duration: number;
	timeOffset: number;
	trimStart: number;
	trimEnd: number;
	retime?: RetimeConfig;
	transform: Transform;
	animations?: VisualElement["animations"];
	opacity: number;
	blendMode?: BlendMode;
	effects?: DrawnEffect[];
	masks?: Mask[];
	/** Camera shake added on top of the transform (see rendering/shake.ts). */
	shake?: ShakeSettings;
	/** The movement of a camera held by hand, on top of the transform or, for a scene's camera, of where it looks (see rendering/held.ts). */
	held?: HeldSettings;
	/** In and out animation presets drawn on top (see animation/presets.ts). */
	presets?: PresetSettings;
	/** Where the clip is in its 3D scene, beyond its transform; unset in a flat scene. */
	place3d?: Place3d;
	/** What the clip is attached to: that moves, turns and scales it too. */
	follow?: Follow;
	/** Motion blur: how much of a frame the shutter is open, in degrees (360 is all of it); unset when off. */
	shutterAngle?: number;
}

/**
 * A clip's place in its 3D scene at a moment: in canvas pixels from the middle (y down), turned in degrees.
 * `grow`: how much larger than its resolved (flat) picture the card is, for one larger than the canvas.
 * `width` and `height`: the card's own, in the scene.
 */
export interface ResolvedPlace3d extends Place3d {
	x: number;
	y: number;
	rotate: number;
	grow: number;
	width: number;
	height: number;
}

/** A clip of a 3D scene at one moment of a frame with motion blur. */
export interface SpaceMoment extends Pick<ResolvedVisualNodeState, "localTime" | "transform" | "opacity" | "place3d"> {
	/** A 3D model, or the letters of a 3D text; `seconds` as in ResolvedSpaceModelState. */
	pose?: Pose & { seconds: number };
	/** The settings of a camera. */
	params?: ParamValues;
}

export interface ResolvedVisualNodeState {
	localTime: number;
	transform: Transform;
	opacity: number;
	effectPasses: EffectPass[][];
	/** Motion blur: the clip at each moment it is drawn at, for one that moves in this frame. */
	moments?: ClipMoment[];
	/** In a 3D scene: where the clip is. Its `transform` is then flat, in the middle of the canvas. */
	place3d?: ResolvedPlace3d;
	/** Motion blur in a 3D scene: the clip at a share (0 to 1) of the time the shutter is open. */
	atShare?: (share: number) => SpaceMoment | null;
}

export interface ResolvedVisualSourceNodeState extends ResolvedVisualNodeState {
	source: CanvasImageSource;
	sourceWidth: number;
	sourceHeight: number;
	/** Changes when the pixels change although `source` is the same object: video decoders reuse a small pool of canvases, so a new frame can arrive in the canvas of an earlier one. */
	sourceVersion?: number;
}

export abstract class VisualNode<
	Params extends VisualNodeParams = VisualNodeParams,
	Resolved extends ResolvedVisualNodeState = ResolvedVisualNodeState,
> extends BaseNode<Params, Resolved> {}
