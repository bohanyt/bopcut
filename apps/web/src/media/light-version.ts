// The small copy of an online video that is edited while its full quality downloads (#2053). The media item
// is marked with where the full version comes from; the mark goes when the full version has taken its place.
import type { MediaAssetData } from "@/services/storage/types";

export type LightVersion = {
	/** The video's page. */
	url: string;
	/** The picture and frame rate of the full version. */
	larger: { width: number; height: number; fps?: number };
	/** The person stopped the download: it waits for them to ask for it again. */
	stopped?: true;
};

const positive = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;

/** A stored media item's mark, or undefined when it has none or it is not one. */
export function readLightVersion(value: unknown): LightVersion | undefined {
	const { url, larger, stopped } = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
	const { width, height, fps } = (larger && typeof larger === "object" ? larger : {}) as Record<string, unknown>;
	if (typeof url !== "string" || !/^https?:\/\//i.test(url) || !positive(width) || !positive(height)) return undefined;
	return { url, larger: { width, height, ...(positive(fps) && { fps }) }, ...(stopped === true && { stopped }) };
}

/** Files fetched as a light version, from the fetch until they are imported. */
const fetched = new WeakMap<object, LightVersion>();
export function markLight(file: File, light: LightVersion): void {
	fetched.set(file, light);
}
export const lightVersionOf = (file: object): LightVersion | undefined => fetched.get(file);

/**
 * The picture size and frame rate a project is set up for: the full version's while the media is still
 * light, so the canvas and the project's frame rate are right from the start.
 */
export function finalPicture({ width, height, fps, light }: Pick<MediaAssetData, "width" | "height" | "fps" | "light">): Pick<MediaAssetData, "width" | "height" | "fps"> {
	return light ? { fps, ...light.larger } : { width, height, fps };
}
