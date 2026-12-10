import {
	VisualNode,
	type ResolvedVisualSourceNodeState,
	type VisualNodeParams,
} from "./visual-node";
import type { MediaFile } from "@/media/media-file";

export interface VideoNodeParams extends VisualNodeParams {
	url: string;
	file: MediaFile;
	mediaId: string;
}

export class VideoNode extends VisualNode<
	VideoNodeParams,
	ResolvedVisualSourceNodeState & { source: OffscreenCanvas }
> {}
