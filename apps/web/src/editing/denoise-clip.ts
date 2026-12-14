// Reduce noise on a clip in the editor: the server cleans the clip's source range with FFmpeg, learning the
// noise from its quietest half second (agent/denoise), the clean sound comes into Media, and one Undo step lays
// it under the clip with the clip's timing, volume and audio effects and mutes the clip, as Separate voice does.
import { SeparateVoiceCommand } from "@/commands/timeline";
import type { SeparableClip } from "@/commands/timeline/element/separate-voice";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import type { ElementRef } from "@/timeline/types";
import { runClipTool, safeFileName } from "./clip-tool";
import { isSeparableClip } from "./separate-voice";

/** How hard the noise is taken down: 6, 12 or 20 dB at most (agent/denoise). */
export const DENOISE_STRENGTH_CHOICES = ["light", "medium", "strong"] as const;
export type DenoiseStrengthChoice = (typeof DENOISE_STRENGTH_CHOICES)[number];

type DenoiseAnswer = { denoised: string; duration: number; noise: { start: number; end: number; level: number } | null };

/** Takes the noise out of a clip's sound and lays the clean sound under it. */
export function denoiseClip({ editor, clip, strength, fetchImpl }: { editor: EditorCore; clip: ElementRef; strength: DenoiseStrengthChoice; fetchImpl?: typeof fetch }) {
	const t = getBrowserTranslator();
	const label = t(`denoise.${strength}`);
	return runClipTool<DenoiseAnswer>({
		editor, clip, tool: "denoise", t, fetchImpl, options: { strength },
		accepts: (element): element is SeparableClip => isSeparableClip(element, true),
		files: (answer, name) => {
			const part = t("denoise.part", { strength: label });
			return [{ path: answer.denoised, name: `${name} · ${part}`, fileName: `${safeFileName(name)} ${part}.wav`, type: "audio/wav" }];
		},
		command: (parts) => new SeparateVoiceCommand({ ...clip, parts: parts.slice(0, 1) }),
		texts: (name) => ({
			running: t("denoise.running", { name, strength: label }), done: t("denoise.done", { name }), changed: t("denoise.clipChanged"),
			cancelled: t("denoise.cancelled"), failed: t("denoise.failed"), failedServer: t("separate.failedServer"), failedImport: t("denoise.failedImport"),
		}),
	});
}
