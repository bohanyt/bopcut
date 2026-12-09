// Separate voice from a clip in the editor: the server splits the clip's source range with the voice
// separation command it has (BOPENCUT_SEPARATE), the two parts come into Media, and one Undo step lays
// them under the clip and mutes it. Without the command the menu item is not shown.
import { create } from "zustand";
import { toast } from "sonner";
import { SeparateVoiceCommand } from "@/commands/timeline";
import { clipSourceRange, type SeparableClip } from "@/commands/timeline/element/separate-voice";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import { localizeErrorDetail } from "@/i18n/error-details";
import type { ElementRef, TimelineElement } from "@/timeline/types";
import { mediaTimeFromSeconds, mediaTimeToSeconds } from "@/wasm";

/** Whether the server has a voice separation command: null until asked (once per page). */
export const useSeparateAvailable = create<{ available: boolean | null }>(() => ({ available: null }));
let asked: Promise<void> | null = null;

/** Asks the server once whether it can separate voices; the menu shows the item only then. */
export function loadSeparateAvailable(fetchImpl: typeof fetch = fetch): Promise<void> {
	asked ??= fetchImpl("/api/agent/separate", { cache: "no-store" })
		.then((response) => (response.ok ? response.json() : null))
		.then((answer: { available?: unknown } | null) => useSeparateAvailable.setState({ available: answer?.available === true }))
		.catch(() => useSeparateAvailable.setState({ available: false }));
	return asked;
}

/** For tests: ask again. */
export function resetSeparateAvailable() {
	asked = null;
	useSeparateAvailable.setState({ available: null });
}

/** An audio clip of a stored file, or a video clip that plays its own sound. */
export function isSeparableClip(element: TimelineElement, hasAudio: boolean): element is SeparableClip {
	if (element.type === "audio") return element.sourceType === "upload";
	return element.type === "video" && element.isSourceAudioEnabled !== false && hasAudio;
}

type SeparateAnswer = { voice: string; background: string; duration: number; error?: undefined } | { error: string };

/** The clip on the active scene, or null. */
function findClip(editor: EditorCore, ref: ElementRef): SeparableClip | null {
	const element = editor.timeline.getElementsWithTracks({ elements: [ref] })[0]?.element;
	return element && (element.type === "audio" || element.type === "video") && isSeparableClip(element, true) ? element : null;
}

/** The parts' file name in Media: the clip's name and which part. */
const partFile = (name: string, part: string) => `${name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "clip"} ${part}.wav`;

/**
 * Separates a clip's voice from its background and lays both under it. Runs until done or cancelled
 * (the toast's Cancel, or another project opened); the person keeps editing meanwhile.
 */
export async function separateClipVoice({ editor, clip, fetchImpl = fetch }: { editor: EditorCore; clip: ElementRef; fetchImpl?: typeof fetch }) {
	const t = getBrowserTranslator();
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	const element = findClip(editor, clip);
	if (!projectId || !element) return;
	const mediaId = element.mediaId;
	const { start, span } = clipSourceRange(element);
	const from = mediaTimeToSeconds({ time: start }), to = mediaTimeToSeconds({ time: start }) + mediaTimeToSeconds({ time: span });
	const sessionSignal = editor.project.getSessionSignal();
	const cancel = new AbortController();
	const signal = AbortSignal.any([cancel.signal, sessionSignal]);
	const id = toast.loading(t("separate.running", { name: element.name }), {
		duration: Number.POSITIVE_INFINITY,
		action: { label: t("common.cancel"), onClick: () => cancel.abort() },
	});
	try {
		const response = await fetchImpl("/api/agent/separate", {
			method: "POST", headers: { "Content-Type": "application/json" }, signal,
			body: JSON.stringify({ projectId, mediaId, start: from, end: to }),
		});
		const answer = (await response.json().catch(() => ({ error: t("separate.failedServer") }))) as SeparateAnswer;
		if (!response.ok || answer.error !== undefined) throw new Error(answer.error ?? t("separate.failedServer"));
		// Both parts into Media, as files the person could have dropped there.
		const session = { projectId, signal: sessionSignal };
		const parts = [];
		for (const [path, label] of [[answer.voice, t("separate.voicePart")], [answer.background, t("separate.backgroundPart")]] as const) {
			const file = await fetchImpl(`/api/agent/file?p=${encodeURIComponent(path)}`, { signal });
			if (!file.ok) throw new Error(t("separate.failedServer"));
			const blob = await file.blob();
			const name = `${element.name} · ${label}`;
			const asset = await editor.media.importFile({ session, file: new File([blob], partFile(element.name, label), { type: "audio/wav" }), name });
			signal.throwIfAborted();
			if (!asset) throw new Error(t("separate.failedImport"));
			parts.push({ mediaId: asset.id, name, duration: mediaTimeFromSeconds({ seconds: asset.duration ?? answer.duration }) });
		}
		// The clip may have been trimmed, moved to another file or deleted meanwhile: the parts stay in Media.
		const now = findClip(editor, clip);
		const range = now && clipSourceRange(now);
		if (!now || now.mediaId !== mediaId || range?.start !== start || range.span !== span) {
			toast.warning(t("separate.clipChanged"), { id, duration: 8000, action: undefined });
			return;
		}
		editor.command.execute({ command: new SeparateVoiceCommand({ ...clip, parts: [parts[0], parts[1]] }) });
		toast.success(t("separate.done", { name: element.name }), { id, duration: 6000, action: undefined });
	} catch (error) {
		if (signal.aborted) {
			if (sessionSignal.aborted) toast.dismiss(id);
			else toast.info(t("separate.cancelled"), { id, duration: 4000, action: undefined });
			return;
		}
		toast.error(t("separate.failed"), { id, duration: 10_000, action: undefined, description: localizeErrorDetail(error instanceof Error ? error.message : String(error), t) });
	}
}
