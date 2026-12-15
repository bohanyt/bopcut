import type { MediaFile } from "@/media/media-file";
import { VisualNode, type ResolvedVisualSourceNodeState, type VisualNodeParams } from "./visual-node";

/** A Lottie clip: an image element whose file is a Lottie animation, drawn frame by frame (lottie/lottie-player.ts). */
export interface LottieNodeParams extends VisualNodeParams {
	mediaId: string;
	file: MediaFile;
	/** The animation's own size, from the import. */
	width: number;
	height: number;
}
export class LottieNode extends VisualNode<LottieNodeParams, ResolvedVisualSourceNodeState> {}
