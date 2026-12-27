// Cut out character in the editor: an anime character or a VTuber, or anything that is picked, out of a video clip or a picture, with no green
// screen and nothing to set up. The server cuts it out of the clip's source range in a hidden browser on the graphics
// card (agent/character-cutout), and the cutout is laid above the clip as Cut out subject lays its own.
import { CutOutSubjectCommand } from "@/commands/timeline";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import { maskMode } from "@/masks/modes";
import type { ElementRef, TimelineElement } from "@/timeline/types";
import { generateUUID } from "@/utils/id";
import { hasSubject } from "./cut-out-subject";
import { runClipTool, safeFileName, sentRange } from "./clip-tool";
import type { SourceRect } from "@/reframe/split-layout";

type CharacterAnswer = { cutout: string; duration?: number };
type Translate = ReturnType<typeof getBrowserTranslator>;

/** What the server says it is doing, in the person's words; null for what needs no words of its own. */
export function characterStage(stage: string, name: string, t: Translate): string | null {
	const download = /\((\d+) of (\d+) MB\)/.exec(stage), percent = /\((\d+)%\)/.exec(stage);
	if (download) return t("character.downloading", { done: download[1], total: download[2] });
	if (percent) return t("character.percent", { name, percent: percent[1] });
	if (stage === "getting the clip ready") return t("character.preparing", { name });
	if (stage === "putting the cutout together") return t("character.joining", { name });
	return stage === "looking for the character" ? t("character.running", { name }) : null;
}

/** Whether a part of the picture is large enough to look for a character in. */
export const usableBox = ({ width, height }: { width: number; height: number }) => width >= 0.02 && height >= 0.02;

/**
 * The part of its picture that a clip shows through one upright rectangle mask, in fractions: the person framed the
 * character with it, so only what is in there is cut out. Undefined for any other clip.
 */
export function framedArea(element: TimelineElement) {
	if (element.type !== "video" && element.type !== "image") return undefined;
	const masks = (element.masks ?? []).filter((mask, index) => maskMode(mask, index) !== "none"), [mask] = masks;
	if (masks.length !== 1 || mask.type !== "rectangle" || mask.params.inverted || mask.mode === "subtract") return undefined;
	// A facecam's window moves over its picture: its layout remembers the part.
	const { centerX, centerY, width, height, rotation, canvasLocked } = mask.params;
	const facecam = element.type === "video" ? element.reframe?.facecam : undefined;
	if (canvasLocked) return facecam && { x: facecam.x, y: facecam.y, width: facecam.width, height: facecam.height };
	if (rotation % 360 !== 0 || Object.keys(element.animations ?? {}).some((path) => path.startsWith("masks."))) return undefined;
	const left = Math.max(0, 0.5 + centerX - width / 2), top = Math.max(0, 0.5 + centerY - height / 2);
	const area = { x: left, y: top, width: Math.min(1, 0.5 + centerX + width / 2) - left, height: Math.min(1, 0.5 + centerY + height / 2) - top };
	return usableBox(area) ? area : undefined;
}

/**
 * Cuts the character out of a video clip or a picture and lays the cutout above it. `picked`: only the character or thing that `area` (in
 * fractions of the picture) is around at the second `at` of the file, wherever they go in the clip.
 */
export function cutOutClipCharacter({ editor, clip, picked, fetchImpl = fetch, everyMs = 1500 }: {
	editor: EditorCore; clip: ElementRef; picked?: { area: SourceRect; at: number }; fetchImpl?: typeof fetch; everyMs?: number;
}) {
	const t = getBrowserTranslator(), run = generateUUID(), part = t(picked ? "character.pickPart" : "character.part");
	return runClipTool<CharacterAnswer>({
		editor, clip, tool: "character", t, fetchImpl, accepts: hasSubject, options: (element) => {
			if (picked) {
				// The clip may have been trimmed while the box was drawn.
				const range = sentRange(element);
				return { run, area: picked.area, at: range ? Math.min(range.end, Math.max(range.start, picked.at)) : 0 };
			}
			const area = framedArea(element);
			return { run, ...(area && { area }) };
		},
		files: (answer, name) => {
			const picture = answer.cutout.endsWith(".png");
			return [{
				path: answer.cutout, name: `${name} · ${part}`,
				fileName: `${safeFileName(name)} ${part}.${picture ? "png" : "webm"}`, type: picture ? "image/png" : "video/webm",
			}];
		},
		command: ([cutout]) => new CutOutSubjectCommand({ ...clip, cutout }),
		texts: (name) => ({
			running: t("character.running", { name }), done: t("character.done", { name }), changed: t("cutout.clipChanged"), cancelled: t("character.cancelled"),
			failed: t("character.failed"), failedServer: t("separate.failedServer"), failedImport: t("cutout.failedImport"),
		}),
		// Asked only while it runs: the model takes its time on every frame.
		follow: { everyMs, read: async (name, signal) => {
			const response = await fetchImpl(`/api/agent/character?run=${run}`, { cache: "no-store", signal });
			const { stage } = await response.json() as { stage: string | null };
			return stage && characterStage(stage, name, t);
		} },
	});
}
