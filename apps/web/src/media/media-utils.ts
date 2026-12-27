import type { ClipMediaAsset, ClipMediaType, MediaAsset, MediaType } from "@/media/types";

export const SUPPORTS_AUDIO: readonly MediaType[] = ["audio", "video"];
export const GIF_SOURCE_FPS_HEADER = "X-Bopencut-GIF-FPS";
export const GIF_VARIABLE_DELAY_HEADER = "X-Bopencut-GIF-Variable-Delay";
/** Sent to the video conversion: "vp9" when the browser cannot decode H.264 either. */
export const VIDEO_TARGET_HEADER = "X-Bopencut-Video-Target";
/** Answered by the video conversion when the video kept its transparency. */
export const VIDEO_ALPHA_HEADER = "X-Bopencut-Video-Alpha";

export function mediaSupportsAudio({
	media,
}: {
	media: MediaAsset | null | undefined;
}): boolean {
	if (!media) return false;
	return SUPPORTS_AUDIO.includes(media.type);
}

/**
 * 3D model files the editor draws: glTF (GLB, a self-contained glTF, and VRM avatars, which are GLB),
 * FBX, OBJ, COLLADA (DAE), STL and PLY, each read as one file.
 */
export const MODEL_EXTENSIONS = ["glb", "gltf", "vrm", "fbx", "obj", "dae", "stl", "ply"] as const;
/** How a model file is read: a VRM is a GLB. */
export type ModelFormat = "glb" | "gltf" | "fbx" | "obj" | "dae" | "stl" | "ply";
/** The model extensions for a file picker, with the buildings that become models. */
export const MODEL_ACCEPT = MODEL_EXTENSIONS.map((extension) => `.${extension}`).join(",") + ",.litematic,.schem,.schematic,.nbt";
const MODEL_FILE = new RegExp(`\\.(${MODEL_EXTENSIONS.join("|")})$`, "i");

export const isModelFile = (file: { name: string }): boolean => MODEL_FILE.test(file.name);

/** What a building saved in Minecraft ends in: Litematica's, WorldEdit's (newer and older) and the structure block's. */
const BUILDING_FILE = /\.(?:litematic|schem|schematic|nbt)$/i, BUILDING_PLACE = /\.(?:litematic|schem|schematic|nbt)(?=(?: [^ .\\/]+)?$)/i;
/** A building saved in Minecraft: it becomes a GLB when it is imported (see processing). */
export const isBuildingFile = (file: { name: string }): boolean => BUILDING_FILE.test(file.name);
/** Whether the place of a scene is a building: its file, or its file and an area (`house.schem inside`). */
export const isBuildingPlace = (place: string): boolean => BUILDING_PLACE.test(place);
/** What such a place is called: without the folder and the ending. */
export const placeTitle = (place: string): string => place.replace(/^.*[\\/]/, "").replace(BUILDING_PLACE, "");

/** How a model file is read, by its name; null for a file that is not a model. */
export function modelFormat(name: string): ModelFormat | null {
	const extension = MODEL_FILE.exec(name)?.[1]?.toLowerCase();
	if (!extension) return null;
	return extension === "vrm" ? "glb" : (extension as ModelFormat);
}

/**
 * The grey cube every 3D model had as its picture before it was drawn (an SVG kept at import): none of its own.
 * A picture of a model is a JPEG.
 */
export const isModelCube = ({ name, thumbnailUrl }: { name: string; thumbnailUrl?: unknown }): boolean =>
	typeof thumbnailUrl === "string" && thumbnailUrl.startsWith("data:image/svg+xml,") && isModelFile({ name });

/** A Lottie animation: Lottie JSON (from After Effects through Bodymovin) or a dotLottie (`.lottie`). */
export const isLottieFile = (file: { name: string }): boolean => /\.(json|lottie)$/i.test(file.name);

/**
 * Media kept as an "image" that the editor draws itself, frame by frame: a 3D model or a Lottie. The
 * browser cannot decode it as a picture. A Lottie's thumbnail is made when it is imported, a model's when it
 * first comes into view (model3d/picture.ts).
 */
export const isDrawnFile = (file: { name: string }): boolean => isModelFile(file) || isLottieFile(file);

/** A table of colors for the LUT effect (effects/lut). It is kept with the project's files, but is never a clip. */
export const isLutFile = (file: { name: string }): boolean => /\.cube$/i.test(file.name);

/** Whether an asset can be a clip: any file but a LUT. */
export const isClipMedia = (asset: MediaAsset): asset is ClipMediaAsset => asset.type !== "lut";

const MEDIA_EXTENSIONS: Record<ClipMediaType, RegExp> = {
	video: /\.(mp4|m4v|mov|webm|mkv|ts|m2ts)$/i,
	audio: /\.(mp3|m4a|wav|ogg|oga|opus|flac|aac)$/i,
	// A HEIC photo is made a JPEG when it is imported (see processing).
	image: /\.(png|jpe?g|webp|avif|gif|heic|heif|hif)$/i,
};

export function hasGenericMediaMimeType({ type }: Pick<File, "type">): boolean {
	return type === "" || type === "application/octet-stream";
}

export const getMediaTypeFromFile = ({
	file,
}: {
	file: Pick<File, "name" | "type">;
}): MediaType | null => {
	const { type } = file;

	if (isDrawnFile(file)) return "image";
	if (isLutFile(file)) return "lut";
	if (isBuildingFile(file)) return "image";

	if (type.startsWith("image/")) {
		return "image";
	}
	if (type.startsWith("video/")) {
		return "video";
	}
	if (type.startsWith("audio/")) {
		return "audio";
	}

	if (hasGenericMediaMimeType(file)) {
		for (const kind of ["video", "audio", "image"] as const) {
			if (MEDIA_EXTENSIONS[kind].test(file.name)) return kind;
		}
	}

	return null;
};

export function extractMediaFilesFromClipboard({
	clipboardData,
}: {
	clipboardData: DataTransfer | null;
}): File[] {
	if (!clipboardData?.items) return [];

	const files: File[] = [];
	for (const item of clipboardData.items) {
		if (item.kind !== "file") continue;
		const file = item.getAsFile();
		if (file && (getMediaTypeFromFile({ file }) || /^(image|video|audio)\//.test(item.type))) {
			files.push(file);
		}
	}
	return files;
}
