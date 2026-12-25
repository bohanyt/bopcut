// A free 3D character from the Stickers tab: its model goes into Media, once, and onto the timeline as a 3D clip.
import type { EditorCore } from "@/core";
import { toast } from "sonner";
import { getBrowserTranslator } from "@/i18n/browser";
import { type FreeCharacterName, freeCharacterUrl } from "@/model3d/free-characters";
import { DEFAULT_NEW_ELEMENT_DURATION } from "@/timeline/creation";
import { buildElementFromMedia } from "@/timeline/element-utils";

/** The same each time, so a character added twice is one file in Media. */
const MADE = Date.UTC(2026, 0, 1);

/** False when it did not go in: another project or scene is open now, or the file said itself what was wrong. */
export async function addFreeCharacter({ editor, character, name, fetchImpl = fetch }: { editor: EditorCore; character: FreeCharacterName; name: string; fetchImpl?: typeof fetch }): Promise<boolean> {
	const session = editor.media.startImport();
	if (!session) return false;
	const startTime = editor.playback.getCurrentTime();
	const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
	const answer = await fetchImpl(freeCharacterUrl(character, "glb"), { signal: session.signal });
	if (!answer.ok) throw new Error(`The character could not be made (${answer.status})`);
	const file = new File([await answer.arrayBuffer()], `${name}.glb`, { type: "model/gltf-binary", lastModified: MADE });
	const asset = editor.media.reuseImportedFile({ session, file }) ?? await editor.media.importFile({ session, file, ratchetFps: false, namesProject: false });
	if (!asset || asset.type !== "image" || session.signal.aborted) return false;
	if (editor.scenes.getActiveSceneOrNull()?.id !== sceneId) {
		toast.info(getBrowserTranslator()("media.sceneChanged"));
		return false;
	}
	editor.timeline.insertElement({ placement: { mode: "auto" }, element: buildElementFromMedia({ mediaId: asset.id, mediaType: asset.type, name, duration: DEFAULT_NEW_ELEMENT_DURATION, startTime }) });
	return true;
}
