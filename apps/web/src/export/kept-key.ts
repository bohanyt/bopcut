import type { MediaAsset } from "@/media/types";
import { scenesToStored } from "@/sync/stored-scenes";
import type { TScene } from "@/timeline/types";

/**
 * What an export's picture is made from, as one name: two exports with the same name draw and encode the same
 * frames, so one can go on where the other stopped (see kept-frames.ts). It holds the whole timeline, the media
 * files, the settings, the app's version and the browser. Anything more than the picture needs (a sound's
 * volume) only means that an export starts over.
 */
export async function keptFramesKey({ projectId, sceneId, scenes, assets, settings }: {
	projectId: string;
	sceneId: string;
	scenes: TScene[];
	/** The media the export reads (without those it goes on without). */
	assets: readonly MediaAsset[];
	/** The canvas, the video's size, rate, format and bitrate, the background and the like. */
	settings: object;
}): Promise<string> {
	// Notes and edit times do not change the picture.
	const drawn = JSON.stringify(scenesToStored(scenes).map(({ bookmarks: _bookmarks, createdAt: _created, updatedAt: _updated, ...scene }) => scene));
	const media = assets.filter(({ id }) => drawn.includes(id))
		.map(({ id, type, width, height, duration, file }) => [id, type, width, height, duration, file.name, file.size, file.lastModified]);
	const text = JSON.stringify([process.env.NEXT_PUBLIC_BOPCUT_VERSION ?? "", navigator.userAgent, projectId, sceneId, settings, media, drawn]);
	const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
	return Array.from(digest.subarray(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
