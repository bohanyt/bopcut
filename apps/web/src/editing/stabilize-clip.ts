// Stabilize a video clip in the editor: the server steadies the clip's source range (with a second to spare on each
// side) with FFmpeg (agent/stabilize), the result comes into Media, and one Undo step makes the clip play it in place
// of its source, with its timing, speed and effects. Undo plays the original again.
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { ReplaceClipSourceCommand } from "@/commands/timeline";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import type { ElementRef, TimelineElement, VideoElement } from "@/timeline/types";
import { mediaTimeFromSeconds } from "@/wasm";
import { runClipTool, safeFileName } from "./clip-tool";

/** The strengths the menu offers, as the server takes them. */
export const STABILIZE_CHOICES = ["light", "medium", "strong"] as const;
export type StabilizeChoice = (typeof STABILIZE_CHOICES)[number];
/** Seconds of the source steadied on each side of the clip's range, so it can still be trimmed a little longer. */
export const STABILIZE_HANDLES = 1;

/** Whether the picture is zoomed in to hide the moving edges: the person's last choice, for every project. */
export const useStabilizeCrop = create<{ crop: boolean; setCrop: (crop: boolean) => void }>()(persist(
	(set) => ({ crop: true, setCrop: (crop) => set({ crop }) }),
	{ name: "bopcut-stabilize", partialize: ({ crop }) => ({ crop }) },
));

type StabilizeAnswer = { stabilized: string; duration?: number };

export const isStabilizable = (element: TimelineElement): element is VideoElement => element.type === "video";

/** Makes a video clip play a steadier copy of its range. */
export function stabilizeClip({ editor, clip, strength, crop = useStabilizeCrop.getState().crop, fetchImpl }: {
	editor: EditorCore; clip: ElementRef; strength: StabilizeChoice; crop?: boolean; fetchImpl?: typeof fetch;
}) {
	const t = getBrowserTranslator();
	return runClipTool<StabilizeAnswer>({
		editor, clip, tool: "stabilize", t, fetchImpl, accepts: isStabilizable, handles: STABILIZE_HANDLES,
		options: { strength, ...(!crop && { crop }) },
		files: (answer, name) => [{
			path: answer.stabilized, name: `${name} · ${t("stabilize.part")}`, fileName: `${safeFileName(name)} ${t("stabilize.part")}.mp4`, type: "video/mp4",
		}],
		// The file starts where the range sent starts, a handle before the clip's.
		command: ([part], _answer, sent) => sent && new ReplaceClipSourceCommand({
			...clip, source: { mediaId: part.mediaId, duration: part.duration, from: mediaTimeFromSeconds({ seconds: sent.start }) },
		}),
		texts: (name) => ({
			running: t("stabilize.running", { name }), done: t("stabilize.done", { name }), changed: t("stabilize.clipChanged"),
			cancelled: t("stabilize.cancelled"), failed: t("stabilize.failed"), failedServer: t("separate.failedServer"), failedImport: t("stabilize.failedImport"),
		}),
	});
}
