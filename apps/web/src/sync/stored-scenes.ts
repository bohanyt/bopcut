// Scenes as the editor holds them and as a project file stores them: Dates as ISO text, no decoded
// audio buffers, and bookmarks and human-edit marks normalized on the way in. Shared by the storage
// service (editor) and the server's op log, so both read and write the same shape.
import { normalizeTrackHumanFields } from "@/timeline/human-fields";
import { normalizeBookmarkBox } from "@/timeline/bookmarks/area";
import type { Bookmark, SceneTracks, TScene } from "@/timeline";
import type { SerializedScene } from "@/services/storage/types";
import { roundMediaTime } from "@/wasm";

export function normalizeBookmarks({ raw }: { raw: unknown }): Bookmark[] {
	if (!Array.isArray(raw)) return [];
	return raw
		.map((item): Bookmark | null => {
			if (typeof item === "number") {
				return { time: roundMediaTime({ time: item }) };
			}
			const obj = item as Record<string, unknown>;
			if (
				typeof obj !== "object" ||
				obj === null ||
				typeof obj.time !== "number"
			) {
				return null;
			}
			const box = normalizeBookmarkBox(obj.box);
			return {
				time: roundMediaTime({ time: obj.time }),
				...(box && { box }),
				...(typeof obj.id === "string" && { id: obj.id }),
				...((obj.author === "user" || obj.author === "agent") && { author: obj.author }),
				...(typeof obj.resolved === "boolean" && { resolved: obj.resolved }),
				...((obj.review === "open" || obj.review === "kept" || obj.review === "rejected") && { review: obj.review }),
				...(typeof obj.createdAt === "string" && { createdAt: obj.createdAt }),
				...(Array.isArray(obj.replies) && { replies: obj.replies.filter((r): r is NonNullable<Bookmark["replies"]>[number] => !!r && typeof r.id === "string" && typeof r.text === "string" && (r.author === "user" || r.author === "agent") && typeof r.createdAt === "string") }),
				...(Array.isArray(obj.elementIds) && { elementIds: obj.elementIds.filter((id): id is string => typeof id === "string") }),
				...(typeof obj.note === "string" && { note: obj.note }),
				...(typeof obj.color === "string" && { color: obj.color }),
				...(typeof obj.duration === "number" && {
					duration: roundMediaTime({ time: obj.duration }),
				}),
			};
		})
		.filter((b): b is Bookmark => b !== null);
}

/** Library sounds keep their decoded audio in memory only. */
export function stripAudioBuffers(tracks: SceneTracks): SceneTracks {
	return {
		...tracks,
		audio: tracks.audio.map((track) => ({
			...track,
			elements: track.elements.map((element) => {
				if (element.type !== "audio") return element;
				const { buffer: _buffer, ...rest } = element;
				return rest;
			}),
		})),
	};
}

/** A hand-written or older file can leave out the overlay or audio list; read it as empty. */
function completeTracks(tracks: SceneTracks): SceneTracks {
	const { overlay, audio } = tracks as Partial<SceneTracks>;
	return Array.isArray(overlay) && Array.isArray(audio)
		? tracks
		: { ...tracks, overlay: Array.isArray(overlay) ? overlay : [], audio: Array.isArray(audio) ? audio : [] };
}

/** A stored Mix canvas: two positive whole sides (anything else reads as the project's canvas). */
function storedCanvas(value: unknown): boolean {
	const { width, height } = (value ?? {}) as { width?: unknown; height?: unknown };
	return Number.isInteger(width) && Number.isInteger(height) && (width as number) > 0 && (height as number) > 0;
}

export function scenesFromStored(stored: SerializedScene[] | undefined): TScene[] {
	return stored?.map((scene) => ({
		id: scene.id,
		name: scene.name,
		isMain: scene.isMain,
		...(scene.kind && { kind: scene.kind }),
		...(scene.space === "3d" && { space: scene.space }),
		...(scene.compoundOrigin && { compoundOrigin: scene.compoundOrigin }),
		...(Array.isArray(scene.multicam?.angles) && { multicam: { angles: scene.multicam.angles } }),
		...(Array.isArray(scene.template?.fields) && { template: scene.template }),
		...(storedCanvas(scene.canvasSize) && { canvasSize: { width: scene.canvasSize!.width, height: scene.canvasSize!.height } }),
		tracks: normalizeTrackHumanFields(completeTracks(scene.tracks)),
		bookmarks: normalizeBookmarks({ raw: scene.bookmarks }),
		createdAt: new Date(scene.createdAt),
		updatedAt: new Date(scene.updatedAt),
	})) ?? [];
}

export function scenesToStored(scenes: TScene[]): SerializedScene[] {
	return scenes.map((scene) => ({
		id: scene.id,
		name: scene.name,
		isMain: scene.isMain,
		...(scene.kind && { kind: scene.kind }),
		...(scene.space === "3d" && { space: scene.space }),
		...(scene.compoundOrigin && { compoundOrigin: scene.compoundOrigin }),
		...(scene.multicam && { multicam: scene.multicam }),
		...(scene.template && { template: scene.template }),
		...(scene.canvasSize && { canvasSize: scene.canvasSize }),
		tracks: stripAudioBuffers(scene.tracks),
		bookmarks: scene.bookmarks,
		createdAt: scene.createdAt.toISOString(),
		updatedAt: scene.updatedAt.toISOString(),
	}));
}
