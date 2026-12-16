// Upscale a video clip or a picture in the editor: the server runs the clip's source range (with a second to
// spare on each side), or the picture, through the upscaling command it has (BOPENCUT_UPSCALE), the result
// comes into Media, and one Undo step makes the clip play it in place of its source. Without the command
// the menu item is not shown.
import { ReplaceClipSourceCommand } from "@/commands/timeline";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import type { ElementRef, ImageElement, TimelineElement, VideoElement } from "@/timeline/types";
import { mediaTimeFromSeconds } from "@/wasm";
import { runClipTool, safeFileName } from "./clip-tool";

/** The sizes the menu offers. */
export const UPSCALE_CHOICES = [2, 4] as const;
export type UpscaleChoice = (typeof UPSCALE_CHOICES)[number];
/** Seconds of the source upscaled on each side of the clip's range, so it can still be trimmed a little longer. */
export const UPSCALE_HANDLES = 1;

type UpscaleAnswer = { upscaled: string; duration?: number };

const isUpscalable = (element: TimelineElement): element is VideoElement | ImageElement => element.type === "video" || element.type === "image";

/** Upscales a video clip's range or a picture 2 or 4 times and makes the clip play the result. */
export function upscaleClip({ editor, clip, scale, fetchImpl }: { editor: EditorCore; clip: ElementRef; scale: UpscaleChoice; fetchImpl?: typeof fetch }) {
	const t = getBrowserTranslator();
	const label = t("upscale.label", { scale });
	return runClipTool<UpscaleAnswer>({
		editor, clip, tool: "upscale", t, fetchImpl, accepts: isUpscalable, options: { scale }, handles: UPSCALE_HANDLES,
		files: (answer, name) => {
			const picture = answer.upscaled.endsWith(".png");
			return [{
				path: answer.upscaled, name: `${name} · ${label}`,
				fileName: `${safeFileName(name)} ${label}.${picture ? "png" : "mp4"}`, type: picture ? "image/png" : "video/mp4",
			}];
		},
		// The file starts where the range sent starts, a handle before the clip's.
		command: ([part], _answer, sent) => new ReplaceClipSourceCommand({
			...clip,
			source: sent ? { mediaId: part.mediaId, duration: part.duration, from: mediaTimeFromSeconds({ seconds: sent.start }) } : { mediaId: part.mediaId },
		}),
		texts: (name) => ({
			running: t("upscale.running", { name, scale }), done: t("upscale.done", { name, scale }), changed: t("upscale.clipChanged"),
			cancelled: t("upscale.cancelled"), failed: t("upscale.failed"), failedServer: t("separate.failedServer"), failedImport: t("upscale.failedImport"),
		}),
	});
}
