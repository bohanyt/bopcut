// Cut out subject from a video clip or a picture in the editor: the server cuts the person out of the clip's
// source range, or of the picture, with the matting command it has (BOPENCUT_CUTOUT), the cutout (a video or
// a PNG with a transparent background) comes into Media, and one Undo step lays it above the clip as a copy of it, so text on a
// track between the two goes behind the person. Without the command the menu item is not shown.
import { CutOutSubjectCommand } from "@/commands/timeline";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import type { ElementRef, ImageElement, TimelineElement, VideoElement } from "@/timeline/types";
import { runClipTool, safeFileName } from "./clip-tool";

type CutoutAnswer = { cutout: string; duration?: number };

export const hasSubject = (element: TimelineElement): element is VideoElement | ImageElement => element.type === "video" || element.type === "image";

/** Cuts the subject out of a video clip or a picture and lays the cutout above it. */
export function cutOutClipSubject({ editor, clip, fetchImpl }: { editor: EditorCore; clip: ElementRef; fetchImpl?: typeof fetch }) {
	const t = getBrowserTranslator();
	return runClipTool<CutoutAnswer>({
		editor, clip, tool: "cutout", t, fetchImpl, accepts: hasSubject,
		files: (answer, name) => {
			const picture = answer.cutout.endsWith(".png");
			return [{
				path: answer.cutout, name: `${name} · ${t("cutout.part")}`,
				fileName: `${safeFileName(name)} ${t("cutout.part")}.${picture ? "png" : "webm"}`, type: picture ? "image/png" : "video/webm",
			}];
		},
		command: ([cutout]) => new CutOutSubjectCommand({ ...clip, cutout }),
		texts: (name) => ({
			running: t("cutout.running", { name }), done: t("cutout.done", { name }), changed: t("cutout.clipChanged"), cancelled: t("cutout.cancelled"),
			failed: t("cutout.failed"), failedServer: t("separate.failedServer"), failedImport: t("cutout.failedImport"),
		}),
	});
}
