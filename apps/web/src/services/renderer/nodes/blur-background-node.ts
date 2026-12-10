import type { EffectPass } from "@/effects/types";
import type { RetimeConfig } from "@/timeline";
import { BaseNode } from "./base-node";
import type { MediaFile } from "@/media/media-file";

export type BlurBackgroundNodeParams = {
	mediaId: string;
	url: string;
	file: MediaFile;
	mediaType: "video" | "image";
	duration: number;
	timeOffset: number;
	trimStart: number;
	trimEnd: number;
	retime?: RetimeConfig;
	blurIntensity: number;
};

export type BackdropSource = {
	source: CanvasImageSource;
	width: number;
	height: number;
	/** Changes when the pixels change although `source` is the same object: video decoders reuse a small pool of canvases, so a new frame can arrive in the canvas of an earlier one. */
	version?: number;
};

export interface ResolvedBlurBackgroundNodeState {
	backdropSource: BackdropSource;
	passes: EffectPass[];
}

export class BlurBackgroundNode extends BaseNode<
	BlurBackgroundNodeParams,
	ResolvedBlurBackgroundNodeState
> {}
