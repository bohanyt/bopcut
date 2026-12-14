// The tools the server can run on a clip's source range: the optional voice separation and subject cutout
// (whether the server has each one, asked once per page) and FFmpeg's noise reduction, which it always has;
// and a run that brings the tool's files into Media and changes the timeline in one Undo step if the clip is
// still the same. The person keeps editing meanwhile; the notice can cancel the run. One tool runs on a clip
// at a time, so its sound is never laid under the clip twice.
import { create } from "zustand";
import { toast } from "sonner";
import { dismissToast } from "@/utils/toast";
import { lockedRefs } from "@/timeline/lock";
import type { Command } from "@/commands/base-command";
import { clipSourceRange, type SeparableClip } from "@/commands/timeline/element/separate-voice";
import type { EditorCore } from "@/core";
import { localizeErrorDetail } from "@/i18n/error-details";
import type { createTranslator } from "@/i18n/translate";
import type { ElementRef, TimelineElement } from "@/timeline/types";
import { type MediaTime, mediaTimeFromSeconds, mediaTimeToSeconds } from "@/wasm";

export type ClipTool = "separate" | "cutout";
/** The server routes a clip tool runs on: the optional tools, and noise reduction. */
export type ClipToolRoute = ClipTool | "denoise";

/** Whether the server has each tool's command: null until asked (once per page). */
export const useClipTools = create<Record<ClipTool, boolean | null>>(() => ({ separate: null, cutout: null }));
const asked = new Map<ClipTool, Promise<void>>();

/** Asks the server once whether it has the tool; the menu shows the tool's item only then. */
export function loadClipTool(tool: ClipTool, fetchImpl: typeof fetch = fetch): Promise<void> {
	let asking = asked.get(tool);
	if (!asking) {
		asking = fetchImpl(`/api/agent/${tool}`, { cache: "no-store" })
			.then((response) => (response.ok ? response.json() : null))
			.then((answer: { available?: unknown } | null) => useClipTools.setState({ [tool]: answer?.available === true }))
			.catch(() => useClipTools.setState({ [tool]: false }));
		asked.set(tool, asking);
	}
	return asking;
}

/** The clips a tool is running on (element ids). */
export const useClipToolRuns = create<{ running: readonly string[] }>(() => ({ running: [] }));
const markRunning = (elementId: string, on: boolean) => useClipToolRuns.setState(({ running }) => ({
	running: on ? [...running, elementId] : running.filter((id) => id !== elementId),
}));

/** For tests: ask again. */
export function resetClipTools() {
	asked.clear();
	useClipTools.setState({ separate: null, cutout: null });
	useClipToolRuns.setState({ running: [] });
}

/** One file of the tool's answer, as it goes into Media. */
export type ClipToolFile = { path: string; name: string; fileName: string; type: string };
/** A file in Media: its media id, its clip name and its length (ticks). */
export type ImportedPart = { mediaId: string; name: string; duration: MediaTime };
type Translate = ReturnType<typeof createTranslator>;
/** What the notices say, for a clip of this name. */
export type ClipToolTexts = { running: string; done: string; changed: string; cancelled: string; failed: string; failedServer: string; failedImport: string };

/** File names in Media: no characters a file system refuses. */
export const safeFileName = (name: string) => name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "clip";

/**
 * Runs `tool` on the range of its file that a clip plays, imports the `files` of its answer into Media,
 * and executes `command` with them if the clip still plays the same range of the same media.
 */
export async function runClipTool<Answer extends { duration: number }>({ editor, clip, tool, t, accepts, files, command, fetchImpl = fetch, texts, options }: {
	editor: EditorCore; clip: ElementRef; tool: ClipToolRoute; t: Translate; fetchImpl?: typeof fetch;
	/** More for the server, beside the clip's range (Reduce noise's strength). */
	options?: Record<string, string | number>;
	accepts: (element: TimelineElement) => element is SeparableClip;
	files: (answer: Answer, clipName: string) => ClipToolFile[];
	command: (parts: ImportedPart[]) => Command;
	texts: (name: string) => ClipToolTexts;
}) {
	const find = () => {
		const element = editor.timeline.getElementsWithTracks({ elements: [clip] })[0]?.element;
		return element && accepts(element) ? element : null;
	};
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	const element = find();
	if (!projectId || !element) return;
	if (useClipToolRuns.getState().running.includes(clip.elementId)) {
		toast.info(t("clipTool.busy"), { duration: 4000 });
		return;
	}
	const say = texts(element.name);
	const mediaId = element.mediaId;
	const { start, span } = clipSourceRange(element);
	const from = mediaTimeToSeconds({ time: start });
	const sessionSignal = editor.project.getSessionSignal();
	const cancel = new AbortController();
	const signal = AbortSignal.any([cancel.signal, sessionSignal]);
	const id = toast.loading(say.running, {
		duration: Number.POSITIVE_INFINITY,
		action: { label: t("common.cancel"), onClick: () => cancel.abort() },
	});
	markRunning(clip.elementId, true);
	try {
		const response = await fetchImpl(`/api/agent/${tool}`, {
			method: "POST", headers: { "Content-Type": "application/json" }, signal,
			body: JSON.stringify({ ...options, projectId, mediaId, start: from, end: from + mediaTimeToSeconds({ time: span }) }),
		});
		const answer = (await response.json().catch(() => ({ error: say.failedServer }))) as Answer & { error?: string };
		if (!response.ok || answer.error !== undefined) throw new Error(answer.error ?? say.failedServer);
		// Into Media, as files the person could have dropped there.
		const session = { projectId, signal: sessionSignal };
		const parts: ImportedPart[] = [];
		for (const file of files(answer, element.name)) {
			const download = await fetchImpl(`/api/agent/file?p=${encodeURIComponent(file.path)}`, { signal });
			if (!download.ok) throw new Error(say.failedServer);
			const blob = await download.blob();
			const asset = await editor.media.importFile({ session, file: new File([blob], file.fileName, { type: file.type }), name: file.name });
			signal.throwIfAborted();
			if (!asset) throw new Error(say.failedImport);
			parts.push({ mediaId: asset.id, name: file.name, duration: mediaTimeFromSeconds({ seconds: asset.duration ?? answer.duration }) });
		}
		// The clip may have been trimmed, moved to another file or deleted meanwhile: the files stay in Media.
		const now = find();
		const range = now && clipSourceRange(now);
		// Locked meanwhile: the clip stays as it is too.
		const tracksNow = editor.scenes.getActiveSceneOrNull()?.tracks;
		const lockedNow = !!tracksNow && lockedRefs(tracksNow, [clip]).length > 0;
		if (!now || lockedNow || now.mediaId !== mediaId || range?.start !== start || range.span !== span) {
			toast.warning(say.changed, { id, duration: 8000, action: undefined });
			return;
		}
		editor.command.execute({ command: command(parts) });
		toast.success(say.done, { id, duration: 6000, action: undefined });
	} catch (error) {
		if (signal.aborted) {
			if (sessionSignal.aborted) dismissToast(id);
			else toast.info(say.cancelled, { id, duration: 4000, action: undefined });
			return;
		}
		toast.error(say.failed, { id, duration: 10_000, action: undefined, description: localizeErrorDetail(error instanceof Error ? error.message : String(error), t) });
	} finally {
		markRunning(clip.elementId, false);
	}
}
