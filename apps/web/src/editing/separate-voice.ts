// Separate voice from a clip in the editor: the server splits the clip's source range with the voice
// separation command it has (BOPENCUT_SEPARATE), the two parts come into Media, and one Undo step lays
// them under the clip and mutes it. Without the command the menu item is not shown.
import { SeparateVoiceCommand } from "@/commands/timeline";
import type { SeparableClip } from "@/commands/timeline/element/separate-voice";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import type { ElementRef, TimelineElement } from "@/timeline/types";
import { runClipTool, safeFileName } from "./clip-tool";

/** An audio clip of a stored file, or a video clip that plays its own sound. */
export function isSeparableClip(element: TimelineElement, hasAudio: boolean): element is SeparableClip {
	if (element.type === "audio") return element.sourceType === "upload";
	return element.type === "video" && element.isSourceAudioEnabled !== false && hasAudio;
}

type SeparateAnswer = { voice: string; background: string; duration: number };

/** Separates a clip's voice from its background and lays both under it. */
export function separateClipVoice({ editor, clip, fetchImpl }: { editor: EditorCore; clip: ElementRef; fetchImpl?: typeof fetch }) {
	const t = getBrowserTranslator();
	return runClipTool<SeparateAnswer>({
		editor, clip, tool: "separate", t, fetchImpl,
		accepts: (element): element is SeparableClip => isSeparableClip(element, true),
		files: (answer, name) => [[answer.voice, t("separate.voicePart")], [answer.background, t("separate.backgroundPart")]].map(([path, label]) => (
			{ path, name: `${name} · ${label}`, fileName: `${safeFileName(name)} ${label}.wav`, type: "audio/wav" })),
		command: (parts) => new SeparateVoiceCommand({ ...clip, parts: [parts[0], parts[1]] }),
		texts: (name) => ({
			running: t("separate.running", { name }), done: t("separate.done", { name }), changed: t("separate.clipChanged"), cancelled: t("separate.cancelled"),
			failed: t("separate.failed"), failedServer: t("separate.failedServer"), failedImport: t("separate.failedImport"),
		}),
	});
}
