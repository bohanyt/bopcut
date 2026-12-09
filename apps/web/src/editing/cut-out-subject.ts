// Cut out subject from a video clip in the editor: the server cuts the person out of the clip's source
// range with the matting command it has (BOPENCUT_CUTOUT), the cutout (a video with a transparent
// background) comes into Media, and one Undo step lays it above the clip as a copy of it, so text on a
// track between the two goes behind the person. Without the command the menu item is not shown.
import { CutOutSubjectCommand } from "@/commands/timeline";
import type { SeparableClip } from "@/commands/timeline/element/separate-voice";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import type { ElementRef, TimelineElement, VideoElement } from "@/timeline/types";
import { runClipTool, safeFileName } from "./clip-tool";

type CutoutAnswer = { cutout: string; duration: number };

const isVideo = (element: TimelineElement): element is SeparableClip & VideoElement => element.type === "video";

/** Cuts the subject out of a video clip and lays the cutout above it. */
export function cutOutClipSubject({ editor, clip, fetchImpl }: { editor: EditorCore; clip: ElementRef; fetchImpl?: typeof fetch }) {
	const t = getBrowserTranslator();
	return runClipTool<CutoutAnswer>({
		editor, clip, tool: "cutout", t, fetchImpl, accepts: isVideo,
		files: (answer, name) => [{ path: answer.cutout, name: `${name} · ${t("cutout.part")}`, fileName: `${safeFileName(name)} ${t("cutout.part")}.webm`, type: "video/webm" }],
		command: ([cutout]) => new CutOutSubjectCommand({ ...clip, cutout }),
		texts: (name) => ({
			running: t("cutout.running", { name }), done: t("cutout.done", { name }), changed: t("cutout.clipChanged"), cancelled: t("cutout.cancelled"),
			failed: t("cutout.failed"), failedServer: t("separate.failedServer"), failedImport: t("cutout.failedImport"),
		}),
	});
}
