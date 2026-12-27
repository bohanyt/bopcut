// Take a logo, a timestamp or other other text out of a video clip or a picture in the editor: the person
// draws a box over it (components/remove-area-dialog), the server takes the area out of the clip's source
// range (with a second to spare on each side) or of the picture with FFmpeg, the result comes into Media, and
// one Undo step makes the clip play it in place of its source.
import { ReplaceClipSourceCommand } from "@/commands/timeline";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import type { ElementRef, ImageElement, TimelineElement, VideoElement } from "@/timeline/types";
import { mediaTimeFromSeconds } from "@/wasm";
import { askClipTool, readToolFile, runClipTool, safeFileName, sentRange } from "./clip-tool";
import type { RemoveArea, RemoveFill } from "./remove-area-fill";

/** Seconds of the source cleaned on each side of the clip's range, so it can still be trimmed a little longer. */
const HANDLES = 1;

const hasPicture = (element: TimelineElement): element is VideoElement | ImageElement => element.type === "video" || element.type === "image";

/** What the fill background puts in the area, and whether the camera stands still enough for it. */
export type FoundBackground = { picture: ImageBitmap; steady: boolean };

/** Asks the server for the background of `area` in the range of its file that the clip plays; nothing changes. */
export async function findBackground({ editor, clip, area, signal, fetchImpl }: {
	editor: EditorCore; clip: ElementRef; area: RemoveArea; signal: AbortSignal; fetchImpl?: typeof fetch;
}): Promise<FoundBackground> {
	const failed = getBrowserTranslator()("separate.failedServer");
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	const element = editor.timeline.getElementsWithTracks({ elements: [clip] })[0]?.element;
	if (!projectId || element?.type !== "video") throw new Error(failed);
	const answer = await askClipTool<{ cleaned: string; steady: boolean }>({
		tool: "remove-area", signal, failed, fetchImpl,
		body: { x: area.x, y: area.y, width: area.width, height: area.height, fill: "background", preview: true, projectId, mediaId: element.mediaId, ...sentRange(element, HANDLES) },
	});
	return { picture: await createImageBitmap(await readToolFile({ path: answer.cleaned, signal, failed, fetchImpl })), steady: answer.steady };
}

/** Takes `area` (pixels of the clip's own picture) out of the clip's file, and makes the clip play the result. */
export function removeAreaFromClip({ editor, clip, area, fill, follow, fetchImpl }: {
	editor: EditorCore; clip: ElementRef; area: RemoveArea; fill: RemoveFill; fetchImpl?: typeof fetch;
	/** The second of the source the area was drawn at, when it goes along with what is in it. */
	follow?: number;
}) {
	const t = getBrowserTranslator();
	const label = t("removeArea.label");
	return runClipTool<{ cleaned: string; duration?: number; lost?: number }>({
		editor, clip, tool: "remove-area", t, fetchImpl, accepts: hasPicture, handles: HANDLES,
		options: { x: area.x, y: area.y, width: area.width, height: area.height, fill, ...(follow !== undefined && { follow }) },
		detail: ({ lost }) => (lost ? t("removeArea.lost", { seconds: lost }) : null),
		files: (answer, name) => {
			const picture = answer.cleaned.endsWith(".png");
			return [{
				path: answer.cleaned, name: `${name} · ${label}`,
				fileName: `${safeFileName(name)} ${label}.${picture ? "png" : "mp4"}`, type: picture ? "image/png" : "video/mp4",
			}];
		},
		// The file starts where the range sent starts, a handle before the clip's.
		command: ([part], _answer, sent) => new ReplaceClipSourceCommand({
			...clip,
			source: sent ? { mediaId: part.mediaId, duration: part.duration, from: mediaTimeFromSeconds({ seconds: sent.start }) } : { mediaId: part.mediaId },
		}),
		texts: (name) => ({
			running: t("removeArea.running", { name }), done: t("removeArea.done", { name }), changed: t("removeArea.clipChanged"),
			cancelled: t("removeArea.cancelled"), failed: t("removeArea.failed"), failedServer: t("separate.failedServer"), failedImport: t("removeArea.failedImport"),
		}),
	});
}
