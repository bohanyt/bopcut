import { elementsById, followOf } from "@/attach/follow";
import { settled } from "@/attach/settle";
import { getBrowserTranslator } from "@/i18n/browser";
import { toast } from "sonner";
import { PasteCommand } from "@/commands/timeline";
import { collectCompoundScenes } from "@/timeline/compound";
import { trackAudioFx, trackHasEffects } from "@/media/track-sound";
import { elementMediaIds, withElementMedia } from "@/timeline/element-media";
import { partsCarriedWith, transitionLinksIn } from "@/timeline/transition-link";
import type { CreateTimelineElement, TScene } from "@/timeline";
import { importedFileOf } from "@/media/imported-file";
import type { MediaAsset } from "@/media/types";
import type { ImportedFile } from "@/services/storage/types";
import type { ClipboardHandler } from "../types";

/** Media ids the copied clips use, inside copied compound clips too. */
function getReferencedMediaIds({
	elements,
	scenes,
}: {
	elements: CreateTimelineElement[];
	scenes: TScene[];
}): Set<string> {
	const nested = scenes.flatMap((scene) =>
		[...scene.tracks.overlay, scene.tracks.main, ...scene.tracks.audio].flatMap(
			(track): CreateTimelineElement[] => track.elements,
		),
	);
	const ids = new Set<string>();
	for (const element of [...elements, ...nested]) {
		for (const id of elementMediaIds(element)) ids.add(id);
	}
	return ids;
}

/** The file an asset was made from, as chosen on disk (the original of a conversion). */
function fileOfAsset(asset: MediaAsset): ImportedFile | undefined {
	return asset.importedFrom ?? (asset.file ? importedFileOf(asset.file) : undefined);
}

const isSameFile = ({ file, other }: { file: ImportedFile | undefined; other: ImportedFile }) =>
	!!file && file.name === other.name && file.size === other.size && file.lastModified === other.lastModified;

function trackWithMedia<T extends { elements: CreateTimelineElement[] }>({ track, ids }: { track: T; ids: Map<string, string> }): T {
	return { ...track, elements: track.elements.map((element) => withElementMedia(element, ids)) };
}

function scenesWithMedia({ scenes, ids }: { scenes: TScene[]; ids: Map<string, string> }): TScene[] {
	return scenes.map((scene) => ({
		...scene,
		tracks: {
			...scene.tracks,
			main: trackWithMedia({ track: scene.tracks.main, ids }),
			overlay: scene.tracks.overlay.map((track) => trackWithMedia({ track, ids })),
			audio: scene.tracks.audio.map((track) => trackWithMedia({ track, ids })),
		},
	}));
}

export const ElementsClipboardHandler = {
	type: "elements",

	canCopy({ selectedElements }) {
		return selectedElements.length > 0;
	},

	copy({ editor, selectedElements }) {
		if (selectedElements.length === 0) {
			return null;
		}

		const tracks = editor.scenes.getActiveScene().tracks;
		// The transitions of the copied clips go with them (a crossfade only with the clip before it too).
		const results = editor.timeline.getElementsWithTracks({
			elements: [...selectedElements, ...partsCarriedWith({ tracks, selected: selectedElements })],
		});
		const linksOf = transitionLinksIn(tracks);
		const { overlay, main, audio } = tracks;
		const trackIds = [...overlay, main, ...audio].map((track) => track.id);
		const copied = new Set(results.map(({ element }) => element.id));
		const space = editor.scenes.getActiveScene().space === "3d";
		const items = results.map(({ track, element }) => {
			const { id: copiedId, ...elementWithoutId } = element;
			const alone = element.attachedTo && !element.attachedTo.to.some((id) => copied.has(id));
			const free = alone && settled(element, { follow: followOf(element, () => elementsById(tracks)), space });
			// A transition part is copied with the ids of its clips (also one named before the links
			// existed), so a paste of them all links the copies.
			return {
				trackId: track.id,
				trackType: track.type,
				layer: overlay.length - trackIds.indexOf(track.id),
				...(trackHasEffects(track) && { trackFx: trackAudioFx(track) }),
				element: { ...elementWithoutId, ...linksOf(element) },
				copiedId,
				...(free && { free: { params: free.params, animations: free.animations } }),
			};
		});

		if (items.length === 0) {
			return null;
		}

		const scenes = collectCompoundScenes({
			scenes: editor.scenes.getScenes(),
			elements: results.map(({ element }) => element),
		});
		const used = getReferencedMediaIds({ elements: items.map((item) => item.element), scenes });
		const files: Record<string, ImportedFile> = {};
		for (const asset of editor.media.getAssets()) {
			const file = used.has(asset.id) ? fileOfAsset(asset) : undefined;
			if (file) files[asset.id] = file;
		}
		return { type: "elements", items, scenes, files };
	},

	paste({ entry, context }) {
		if (entry.items.length === 0) {
			return null;
		}

		// Media is per project: clips copied in another project use this project's import of the same file
		// (same name, size and modification time); without one they would paste as missing content.
		const assets = context.editor.media.getAssets();
		const available = new Set(assets.map((asset) => asset.id));
		const missing = [
			...getReferencedMediaIds({
				elements: entry.items.map((item) => item.element),
				scenes: entry.scenes,
			}),
		].filter((mediaId) => !available.has(mediaId));
		const ids = new Map<string, string>();
		for (const mediaId of missing) {
			const file = entry.files?.[mediaId];
			const here = file && assets.find((asset) => isSameFile({ file: fileOfAsset(asset), other: file }));
			if (here) ids.set(mediaId, here.id);
		}
		if (ids.size < missing.length) {
			toast.error(
				getBrowserTranslator()("clipboard.missingMedia"),
			);
			return null;
		}

		return new PasteCommand({
			time: context.time,
			clipboardItems: ids.size
				? entry.items.map((item) => ({ ...item, element: withElementMedia(item.element, ids) }))
				: entry.items,
			scenes: ids.size ? scenesWithMedia({ scenes: entry.scenes, ids }) : entry.scenes,
		});
	},
} satisfies ClipboardHandler<"elements">;
