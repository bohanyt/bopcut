import type { MediaAsset } from "@/media/types";
import { tracksShownBy } from "@/multicam/angles";
import { scenesToStored } from "@/sync/stored-scenes";
import { isEmptyPicture } from "@/timeline/element-media";
import type { SceneTracks, TScene, TimelineElement } from "@/timeline/types";
import { getVisualTracksBottomToTop } from "@/timeline/visual-tracks";
import type { TProjectSettings } from "./types";

/** Per project, the key of the thumbnail last drawn and saved from this browser (see thumbnailKey). */
const STORAGE_KEY = "thumbnail-keys";
const MAX_KEPT = 200;

/**
 * What a project's card thumbnail is drawn from: its scenes, its settings, its media files and the
 * app's version (drawing can change with it). Leaving a project draws its thumbnail again only when
 * the key changed; a picture drawn while a font or a medium was missing is not remembered (see
 * ProjectManager), so it is drawn again too. Includes more than the first frame needs (a clip later
 * on): such an edit only draws once more.
 */
export function thumbnailKey({ scenes, activeSceneId, settings, assets }: {
	scenes: TScene[];
	activeSceneId: string;
	settings: TProjectSettings;
	assets: readonly MediaAsset[];
}): string {
	const media = assets.map(({ id, type, width, height, duration, file }) =>
		[id, type, width, height, duration, file?.name, file?.size, file?.lastModified]);
	// Notes and edit times do not change the picture.
	const drawn = scenesToStored(scenes).map(({ bookmarks: _bookmarks, createdAt: _created, updatedAt: _updated, ...scene }) => scene);
	return hashText(JSON.stringify([process.env.NEXT_PUBLIC_BOPCUT_VERSION ?? "", drawn, activeSceneId, settings, media]));
}

/**
 * The clips the card's frame (time 0 of the active scene) shows, also inside compound clips seen then,
 * on the tracks the renderer draws (getVisualTracksBottomToTop). Their fonts and
 * media hold the card: a font used only later, or in another scene, does not.
 */
export function firstFrameElements(scenes: readonly TScene[], activeSceneId: string): TimelineElement[] {
	const byId = new Map(scenes.map((scene) => [scene.id, scene]));
	const shown: TimelineElement[] = [];
	// As the renderer does: a compound clip whose scene is missing, or already entered (`stack`), draws
	// nothing; two clips of one scene show it at their own times.
	const visit = (tracks: SceneTracks, time: number, stack: readonly string[]) => {
		for (const track of getVisualTracksBottomToTop(tracks)) {
			for (const element of track.elements) {
				if (("hidden" in element && element.hidden) || isEmptyPicture(element) || element.startTime > time || element.startTime + element.duration <= time) continue;
				if (element.type !== "compound") {
					shown.push(element);
					continue;
				}
				const scene = byId.get(element.sceneId);
				if (!scene || stack.includes(scene.id)) continue;
				shown.push(element);
				visit(tracksShownBy(scene, element), time - element.startTime + element.trimStart, [...stack, scene.id]);
			}
		}
	};
	const active = byId.get(activeSceneId);
	if (active) visit(active.tracks, 0, []);
	return shown;
}

/** Two 32-bit FNV-style hashes and the length: a collision would only keep an outdated card picture. */
function hashText(text: string): string {
	let a = 0x811c9dc5;
	let b = 0x9e3779b9;
	for (let index = 0; index < text.length; index++) {
		const code = text.charCodeAt(index);
		a = Math.imul(a ^ code, 0x01000193);
		b = Math.imul(b ^ code, 0x5bd1e995);
		b ^= b >>> 15;
	}
	return `${text.length.toString(36)}.${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
}

function readKeys(): Record<string, string> {
	try {
		const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
		return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, string> : {};
	} catch {
		return {};
	}
}

/** The key of the thumbnail last saved for the project from this browser, if any. */
export function savedThumbnailKey(projectId: string): string | undefined {
	const key = readKeys()[projectId];
	return typeof key === "string" ? key : undefined;
}

/**
 * Remembers the key of a thumbnail just saved (null: a picture not fully drawn, whose project is then
 * drawn again on its next Exit); the oldest projects' keys are let go past MAX_KEPT.
 */
export function rememberThumbnailKey(projectId: string, key: string | null): void {
	try {
		const keys = readKeys();
		delete keys[projectId];
		if (key !== null) keys[projectId] = key;
		const ids = Object.keys(keys);
		for (const id of ids.slice(0, Math.max(0, ids.length - MAX_KEPT))) delete keys[id];
		localStorage.setItem(STORAGE_KEY, JSON.stringify(keys));
	} catch {
		// Without browser storage, leaving a project draws its thumbnail every time.
	}
}
