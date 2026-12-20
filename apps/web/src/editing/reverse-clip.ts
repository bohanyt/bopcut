// Reverse a video clip in the editor: the server writes the clip's source range (with a second to spare on each
// side) backwards with FFmpeg, its sound too (agent/reverse), the result comes into Media, and one Undo step makes
// the clip play it, so the clip shows the same frames in the opposite order with its timing, speed and effects as
// they were. Undo plays the original again with its trim.
import { ReplaceClipSourceCommand } from "@/commands/timeline";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import type { ElementRef, TimelineElement, VideoElement } from "@/timeline/types";
import { mediaTimeFromSeconds } from "@/wasm";
import { runClipTool, safeFileName } from "./clip-tool";

/** Seconds of the source reversed on each side of the clip's range, so it can still be trimmed a little longer. */
export const REVERSE_HANDLES = 1;

type ReverseAnswer = { reversed: string; duration?: number };

export const isReversible = (element: TimelineElement): element is VideoElement => element.type === "video";

/** Makes a video clip play backwards, its sound too. */
export function reverseClip({ editor, clip, fetchImpl }: { editor: EditorCore; clip: ElementRef; fetchImpl?: typeof fetch }) {
	const t = getBrowserTranslator();
	return runClipTool<ReverseAnswer>({
		editor, clip, tool: "reverse", t, fetchImpl, accepts: isReversible, handles: REVERSE_HANDLES,
		files: (answer, name) => [{
			path: answer.reversed, name: `${name} · ${t("reverse.part")}`, fileName: `${safeFileName(name)} ${t("reverse.part")}.mp4`, type: "video/mp4",
		}],
		// The file is the range sent, backwards: it starts at the range's end.
		command: ([part], _answer, sent) => sent && new ReplaceClipSourceCommand({
			...clip, source: { mediaId: part.mediaId, duration: part.duration, from: mediaTimeFromSeconds({ seconds: sent.start }), reversed: true },
		}),
		texts: (name) => ({
			running: t("reverse.running", { name }), done: t("reverse.done", { name }), changed: t("reverse.clipChanged"),
			cancelled: t("reverse.cancelled"), failed: t("reverse.failed"), failedServer: t("separate.failedServer"), failedImport: t("reverse.failedImport"),
		}),
	});
}
