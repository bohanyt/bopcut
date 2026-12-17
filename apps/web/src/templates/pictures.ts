// The pictures of a template as media of the project: a template file carries its own, and a clip shows one of Media.
import { AddMediaAssetCommand } from "@/commands";
import type { EditorCore } from "@/core";
import { wholeMediaFile } from "@/media/media-file";
import { isDrawnFile } from "@/media/media-utils";
import type { MediaAsset } from "@/media/types";
import type { TemplateFile } from "./file";
import { pictureBytes, type TemplatePicture } from "./picture-data";

const ENDINGS = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp" } as const;

/** A picture of a template as a file, named as it was (or after the template) with the ending of what it is. */
export function pictureFile({ type, name, data }: TemplatePicture, fallback: string): File {
	return new File([pictureBytes({ data })], `${(name ?? fallback).replace(/\.(png|jpe?g|webp)$/i, "")}${ENDINGS[type]}`, { type });
}

/** The picture in Media with exactly these bytes; not one that does not say whom to credit when this one does. */
async function samePicture({ assets, file, credit, signal }: { assets: readonly MediaAsset[]; file: File; credit: TemplatePicture["credit"]; signal: AbortSignal }): Promise<MediaAsset | undefined> {
	const alike = assets.filter((asset) => asset.type === "image" && asset.file.size === file.size && !isDrawnFile(asset.file) && (!credit || asset.credit));
	if (alike.length === 0) return undefined;
	const bytes = new Uint8Array(await file.arrayBuffer());
	for (const asset of alike) {
		// One that cannot be read now is no match: the template then brings its own.
		const stored = await wholeMediaFile(asset.file, signal).then((whole) => whole.arrayBuffer()).then((buffer) => new Uint8Array(buffer), () => null);
		signal.throwIfAborted();
		if (stored?.every((byte, index) => byte === bytes[index])) return asset;
	}
	return undefined;
}

/**
 * Puts the pictures of a template in the project, so its clips can show them: `media` is their media ids by their
 * name in the file, for buildOwnTemplate. A picture the project has already is used again. With `stagedIds` (an
 * agent's draft) the new ones are only staged. `added` are the steps for the Undo step that uses them, and `drop`
 * takes them out again when nothing will. Throws when one cannot be added; none of them stays then.
 */
export async function addTemplatePictures({ editor, file, stagedIds }: { editor: EditorCore; file: Pick<TemplateFile, "name" | "pictures">; stagedIds?: string[] }): Promise<{
	media: Record<string, string>; added: AddMediaAssetCommand[]; drop: () => void;
}> {
	const media: Record<string, string> = {};
	const added: AddMediaAssetCommand[] = [];
	const pictures = Object.entries(file.pictures ?? {});
	if (pictures.length === 0) return { media, added, drop: () => {} };
	const session = editor.media.startImport();
	if (!session) throw new Error("The project cannot take media now");
	const { projectId, signal } = session;
	const byData = new Map<string, string>();
	const imported: string[] = [];
	const drop = () => {
		if (editor.project.getActiveOrNull()?.metadata.id !== projectId) return;
		for (const id of imported) editor.media.discardUnusedAsset({ projectId, id });
	};
	try {
		for (const [key, picture] of pictures) {
			const before = byData.get(picture.data);
			if (before) {
				media[key] = before;
				continue;
			}
			const source = pictureFile(picture, file.name);
			const known = await samePicture({ assets: editor.media.getAssets(), file: source, credit: picture.credit, signal });
			let reason = "it could not be read";
			const asset = known ?? await editor.media.importFile({
				session, file: source, credit: picture.credit, ratchetFps: false, namesProject: false, quiet: true, onFailure: (why) => { reason = why; }, ...(stagedIds && { stagedIds }),
			});
			if (!asset) throw new Error(`The picture ${picture.name ?? key} of ${file.name} was not added: ${reason}`);
			if (!known && !stagedIds) {
				imported.push(asset.id);
				added.push(new AddMediaAssetCommand({ projectId, assetId: asset.id, ratchetFps: false }));
			}
			media[key] = asset.id;
			byData.set(picture.data, asset.id);
		}
	} catch (error) {
		drop();
		throw error;
	}
	return { media, added, drop };
}
