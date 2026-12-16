import type { MediaAssetData } from "@/services/storage/types";
import type { MediaFile } from "@/media/media-file";

/** What a clip can show or play. */
export type ClipMediaType = "image" | "video" | "audio";

/** A project's files: those of clips, and the LUT files (`.cube`) its effects look colors up in, which are never a clip themselves. */
export type MediaType = ClipMediaType | "lut";

/** A referenced or stored media file that could not be read. */
export type MediaLoadFailure = {
	id: string;
	name: string;
	error: string;
	/** Audio presence recorded in the stored video metadata. */
	hasAudio?: boolean;
	/** Library audio is fetched by URL during mixdown. */
	sourceUrl?: string;
	/** A stored asset was present but could not be decoded. Retry by reading it again. */
	unreadable?: boolean;
};

export interface MediaAsset
	extends Omit<MediaAssetData, "size" | "lastModified"> {
	/** The file in memory, or a saved one read from the server in parts (see media/media-file.ts). */
	file: MediaFile;
	url?: string;
}

/** A file a clip can show or play. */
export type ClipMediaAsset = MediaAsset & { type: ClipMediaType };
