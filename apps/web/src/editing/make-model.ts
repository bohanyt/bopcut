// Make a 3D model of a picture in the editor: the server runs the picture through the image to 3D command
// it has (BOPENCUT_IMAGE_TO_3D), the model comes into Media, and one Undo step makes the picture's clip a 3D
// clip of it, in the same place and time, ready to turn and keyframe in the 3D tab. Without the command
// the menu item is not shown.
import { ReplaceClipSourceCommand } from "@/commands/timeline";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import type { ElementRef, ImageElement, TimelineElement } from "@/timeline/types";
import { runClipTool, safeFileName } from "./clip-tool";

type ModelAnswer = { model: string; duration?: number };

const isPicture = (element: TimelineElement): element is ImageElement => element.type === "image";

/** Makes a 3D model of a picture clip and makes the clip show it. */
export function makeModelFromPicture({ editor, clip, fetchImpl }: { editor: EditorCore; clip: ElementRef; fetchImpl?: typeof fetch }) {
	const t = getBrowserTranslator();
	return runClipTool<ModelAnswer>({
		editor, clip, tool: "model3d", t, fetchImpl, accepts: isPicture,
		files: (answer, name) => [{
			path: answer.model, name: `${name} · ${t("model3dTool.part")}`, fileName: `${safeFileName(name)} ${t("model3dTool.part")}.glb`, type: "model/gltf-binary",
		}],
		command: ([part]) => new ReplaceClipSourceCommand({ ...clip, source: { mediaId: part.mediaId } }),
		texts: (name) => ({
			running: t("model3dTool.running", { name }), done: t("model3dTool.done", { name }), changed: t("model3dTool.clipChanged"),
			cancelled: t("model3dTool.cancelled"), failed: t("model3dTool.failed"), failedServer: t("separate.failedServer"), failedImport: t("model3dTool.failedImport"),
		}),
	});
}
