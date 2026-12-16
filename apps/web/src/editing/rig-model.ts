// Add a skeleton to a 3D clip's model in the editor: the server runs the model through the rigging command it
// has (BOPENCUT_AUTO_RIG), the model with bones comes into Media, and one Undo step makes the clip show it, in
// the same place and time, with its bones as parts in the 3D tab. Without the command the menu item is not shown.
import { ReplaceClipSourceCommand } from "@/commands/timeline";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import type { ElementRef, ImageElement, TimelineElement } from "@/timeline/types";
import { runClipTool, safeFileName } from "./clip-tool";

type RigAnswer = { model: string; duration?: number };

/** A 3D clip is kept as an image clip; the server refuses media that is not a 3D model. */
const isModelClip = (element: TimelineElement): element is ImageElement => element.type === "image";

/** Gives a 3D clip's model a skeleton and makes the clip show it. */
export function addSkeletonToModel({ editor, clip, fetchImpl }: { editor: EditorCore; clip: ElementRef; fetchImpl?: typeof fetch }) {
	const t = getBrowserTranslator();
	return runClipTool<RigAnswer>({
		editor, clip, tool: "rig", t, fetchImpl, accepts: isModelClip,
		files: (answer, name) => [{
			path: answer.model, name: `${name} · ${t("rigTool.part")}`, fileName: `${safeFileName(name)} ${t("rigTool.part")}.glb`, type: "model/gltf-binary",
		}],
		command: ([part]) => new ReplaceClipSourceCommand({ ...clip, source: { mediaId: part.mediaId } }),
		texts: (name) => ({
			running: t("rigTool.running", { name }), done: t("rigTool.done", { name }), changed: t("rigTool.clipChanged"),
			cancelled: t("rigTool.cancelled"), failed: t("rigTool.failed"), failedServer: t("separate.failedServer"), failedImport: t("rigTool.failedImport"),
		}),
	});
}
