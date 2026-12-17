// The box a picture is shown in. Without one a clip takes the shape of its picture; with one it keeps its own
// shape and size whatever picture it shows, whole inside the box or covering it. So a wide logo in place of a
// tall one takes no more room, and a photo can be cropped to a square (pure).
import type { ParamDefinition, ParamValues } from "@/params";
import { isDrawnFile } from "./media-utils";

export const BOX_SHAPE = "box.shape", BOX_FIT = "box.fit";
export type PictureBox = { /** Its width over its height. */ shape: number; fit: "contain" | "cover" };
type Size = { width: number; height: number };

const FLATTEST = 20;

/** Settings of an image clip, stored only once set. */
export const BOX_PARAMS: readonly ParamDefinition[] = [
	{ key: BOX_SHAPE, labelKey: "params.boxShape", type: "number", default: 0, min: 0, max: FLATTEST, step: 0.0001, keyframable: false, slider: { max: 4, detent: 1 } },
	{
		key: BOX_FIT, labelKey: "params.boxFit", type: "select", default: "contain", keyframable: false,
		options: [{ value: "contain", labelKey: "properties.fit" }, { value: "cover", labelKey: "properties.fill" }],
		dependencies: [{ param: BOX_SHAPE, notEquals: 0 }],
	},
];
/** A picture longer or taller than a box can be. */
export const isBeyondBox = ({ width, height }: Size): boolean => Math.max(width / height, height / width) > FLATTEST;
export const boxParamDefinition = (key: string): ParamDefinition | undefined => BOX_PARAMS.find((param) => param.key === key);

/** The shape of a box for a picture of this size, as it is stored. */
export const shapeOf = ({ width, height }: Size): number => Math.round(Math.min(FLATTEST, Math.max(1 / FLATTEST, width / height)) * 1e4) / 1e4;

/** The box the clip has; undefined for one that takes the shape of its picture. */
export function readPictureBox(params: ParamValues): PictureBox | undefined {
	const shape = params[BOX_SHAPE];
	if (typeof shape !== "number" || !(shape > 0) || !Number.isFinite(shape)) return undefined;
	return { shape: Math.min(FLATTEST, Math.max(1 / FLATTEST, shape)), fit: params[BOX_FIT] === "cover" ? "cover" : "contain" };
}

/** The box in pixels of the picture: just around the whole of it, or the largest one inside it. */
export function boxedSize({ width, height }: Size, box: PictureBox | undefined): Size {
	if (!box) return { width, height };
	const wider = width / height > box.shape;
	return wider === (box.fit === "contain") ? { width, height: width / box.shape } : { width: height * box.shape, height };
}

/**
 * The size the picture of a clip counts as: that of its file, or of the box it is shown in. A file the editor draws
 * itself (a 3D model, a Lottie) has no box.
 */
export function shownMediaSize(clip: { type: string; params: ParamValues }, media: { width?: number; height?: number; file?: { name: string } } | null | undefined): Size | undefined {
	if (!media?.width || !media.height) return undefined;
	const size = { width: media.width, height: media.height };
	return clip.type === "image" && !(media.file && isDrawnFile(media.file)) ? boxedSize(size, readPictureBox(clip.params)) : size;
}
