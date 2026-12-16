// Reduce noise on a clip in the editor: the server cleans the clip's source range with FFmpeg, learning the
// noise from its quietest half second (agent/denoise), or with its voice model for the "ai" strength when it has
// one; the clean sound comes into Media, and one Undo step lays it under the clip with the clip's timing, volume
// and audio effects and mutes the clip, as Separate voice does.
import { create } from "zustand";
import { SeparateVoiceCommand } from "@/commands/timeline";
import type { SeparableClip } from "@/commands/timeline/element/separate-voice";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import type { ElementRef } from "@/timeline/types";
import { runClipTool, safeFileName } from "./clip-tool";
import { isSeparableClip } from "./separate-voice";

/** How hard the noise is taken down: 6, 12 or 20 dB at most (agent/denoise). */
export const DENOISE_STRENGTH_CHOICES = ["light", "medium", "strong"] as const;
/** FFmpeg's strengths, and the server's voice model (BOPENCUT_DENOISE_AI) when it has one. */
export type DenoiseStrengthChoice = (typeof DENOISE_STRENGTH_CHOICES)[number] | "ai";

/** Whether the server has a voice model for the "ai" strength: null until asked (once per page). */
export const useDenoiseAi = create<{ available: boolean | null }>(() => ({ available: null }));
let askedAi: Promise<void> | null = null;

/** Asks the server once whether it has a voice model; the "AI (voice)" choice shows only then. */
export function loadDenoiseAi(fetchImpl: typeof fetch = fetch): Promise<void> {
	askedAi ??= fetchImpl("/api/agent/denoise", { cache: "no-store" })
		.then((response) => (response.ok ? response.json() : null))
		.then((answer: { ai?: unknown } | null) => useDenoiseAi.setState({ available: answer?.ai === true }))
		.catch(() => useDenoiseAi.setState({ available: false }));
	return askedAi;
}

/** For tests: ask again. */
export function resetDenoiseAi() {
	askedAi = null;
	useDenoiseAi.setState({ available: null });
}

type DenoiseAnswer = { denoised: string; duration: number; noise: { start: number; end: number; level: number } | null; delay?: number | null };

/** Takes the noise out of a clip's sound and lays the clean sound under it. */
export function denoiseClip({ editor, clip, strength, fetchImpl }: { editor: EditorCore; clip: ElementRef; strength: DenoiseStrengthChoice; fetchImpl?: typeof fetch }) {
	const t = getBrowserTranslator();
	// "AI" in the file name and notices, so they do not read "(AI (voice))".
	const label = strength === "ai" ? t("denoise.aiLabel") : t(`denoise.${strength}`);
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
