// The tools the server can run on a clip's source range (or a picture): the optional voice separation,
// subject cutout, upscaling, image to 3D and rigging (whether the server has each one, asked once per page) and FFmpeg's noise reduction, which it always has;
// and a run that brings the tool's files into Media and changes the timeline in one Undo step if the clip is
// still the same. The person keeps editing meanwhile; the notice can cancel the run. One tool runs on a clip
// at a time, so its sound is never laid under the clip twice.
import { create } from "zustand";
import { toast } from "sonner";
import { dismissToast } from "@/utils/toast";
import { waitWithAbort } from "@/utils/abort";
import { whenPreviewEnds } from "@/agent/bridge-core";
import { lockedRefs } from "@/timeline/lock";
import type { Command } from "@/commands/base-command";
import { clipSourceRange, type SeparableClip } from "@/commands/timeline/element/separate-voice";
import type { EditorCore } from "@/core";
import { localizeErrorDetail } from "@/i18n/error-details";
import type { createTranslator } from "@/i18n/translate";
import type { ElementRef, ImageElement, TimelineElement } from "@/timeline/types";
import { type MediaTime, mediaTimeFromSeconds, mediaTimeToSeconds } from "@/wasm";

export type ClipTool = "separate" | "cutout" | "upscale" | "model3d" | "rig";
/** The server routes a clip tool runs on: the optional tools, and what FFmpeg does by itself. */
export type ClipToolRoute = ClipTool | "denoise" | "remove-area" | "reverse" | "stabilize" | "character" | "held";

/** Whether the server has each tool's command: null until asked (once per page). */
export const useClipTools = create<Record<ClipTool, boolean | null>>(() => ({ separate: null, cutout: null, upscale: null, model3d: null, rig: null }));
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

/** Runs a tool on the server and gives its answer; `failed` is the message when the server gives none. */
export async function askClipTool<Answer>({ tool, body, signal, failed, fetchImpl = fetch }: {
	tool: ClipToolRoute; body: Record<string, unknown>; signal?: AbortSignal; failed: string; fetchImpl?: typeof fetch;
}): Promise<Answer> {
	const response = await fetchImpl(`/api/agent/${tool}`, { method: "POST", headers: { "Content-Type": "application/json" }, signal, body: JSON.stringify(body) });
	const answer = (await response.json().catch(() => ({ error: failed }))) as Answer & { error?: string };
	if (!response.ok || answer.error !== undefined) throw new Error(answer.error ?? failed);
	return answer;
}

/** Reads a file a tool made. */
export async function readToolFile({ path, signal, failed, fetchImpl = fetch }: { path: string; signal?: AbortSignal; failed: string; fetchImpl?: typeof fetch }): Promise<Blob> {
	const download = await fetchImpl(`/api/agent/file?p=${encodeURIComponent(path)}`, { signal });
	if (!download.ok) throw new Error(failed);
	return download.blob();
}

/** The clips a tool is running on (element ids). */
export const useClipToolRuns = create<{ running: readonly string[] }>(() => ({ running: [] }));
const markRunning = (elementId: string, on: boolean) => useClipToolRuns.setState(({ running }) => ({
	running: on ? [...running, elementId] : running.filter((id) => id !== elementId),
}));

/** For tests: ask again. */
export function resetClipTools() {
	asked.clear();
	useClipTools.setState({ separate: null, cutout: null, upscale: null, model3d: null, rig: null });
	useClipToolRuns.setState({ running: [] });
}

/** One file of the tool's answer, as it goes into Media. */
export type ClipToolFile = { path: string; name: string; fileName: string; type: string };
/** A file in Media: its media id, its clip name and its length (ticks). */
export type ImportedPart = { mediaId: string; name: string; duration: MediaTime };
type Translate = ReturnType<typeof createTranslator>;
/** What the notices say, for a clip of this name. */
export type ClipToolTexts = {
	running: string; done: string; changed: string; cancelled: string; failed: string; failedServer: string; failedImport: string;
	/** Nothing in the files to put on the timeline (`command` gave null). */
	nothing?: string;
	/** After the reason of a failure: what the person still has. */
	failedDetail?: string;
};

/** File names in Media: no characters a file system refuses. */
export const safeFileName = (name: string) => name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "clip";

/** The source seconds sent to the tool: the clip's range, with any handles; none for a picture. */
export type SentRange = { start: number; end: number } | null;
/** The range of its file that a clip plays, with `handles` seconds on each side. */
export function sentRange(element: SeparableClip | ImageElement, handles = 0): SentRange {
	if (element.type === "image") return null;
	const { start, span } = clipSourceRange(element);
	const from = mediaTimeToSeconds({ time: start });
	return { start: Math.max(0, from - handles), end: from + mediaTimeToSeconds({ time: span }) + handles };
}

/**
 * Runs `tool` on the range of its file that a clip plays (a picture's whole file), imports the `files` of
 * its answer into Media, and executes `command` with them if the clip still plays the same range of the
 * same media. `command` may give null: the files hold nothing to put in.
 */
export async function runClipTool<Answer extends { duration?: number }>({ editor, clip, sceneId, tool, t, accepts, files, command, fetchImpl = fetch, texts, detail, options, handles = 0, follow }: {
	editor: EditorCore; clip: ElementRef; tool: ClipToolRoute; t: Translate; fetchImpl?: typeof fetch;
	/** The clip's scene, when the person may open another one meanwhile and `command` still changes this one. */
	sceneId?: string;
	/** More for the server, beside the clip's range (Reduce noise's strength, Upscale's scale). */
	options?: Record<string, string | number | boolean> | ((element: SeparableClip | ImageElement) => Record<string, unknown>);
	/** Seconds of the source to send on each side of the clip's range, so the clip can still be trimmed a little longer. */
	handles?: number;
	accepts: (element: TimelineElement) => element is SeparableClip | ImageElement;
	files: (answer: Answer, clipName: string) => ClipToolFile[];
	command: (parts: ImportedPart[], answer: Answer, sent: SentRange) => Command | null | Promise<Command | null>;
	texts: (name: string) => ClipToolTexts;
	/** What the person should look at in this answer, below the notice that it is done. */
	detail?: (answer: Answer) => string | null;
	/** For a run of minutes: what it is doing now, read this often while the server works; null leaves the notice as it is. */
	follow?: { everyMs: number; read: (name: string, signal: AbortSignal) => Promise<string | null> };
}) {
	const tracksOfClip = () => (sceneId ? editor.scenes.getScenes().find(({ id }) => id === sceneId) : editor.scenes.getActiveSceneOrNull())?.tracks;
	const find = () => {
		const tracks = tracksOfClip();
		const element = tracks && [...tracks.overlay, tracks.main, ...tracks.audio].find(({ id }) => id === clip.trackId)?.elements.find(({ id }) => id === clip.elementId);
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
	// A picture has no range: the server reads its whole file.
	const rangeOf = (each: SeparableClip | ImageElement) => (each.type === "image" ? null : clipSourceRange(each));
	const range = rangeOf(element);
	const sent = sentRange(element, handles);
	const sessionSignal = editor.project.getSessionSignal();
	const cancel = new AbortController();
	const signal = AbortSignal.any([cancel.signal, sessionSignal]);
	const notice = { duration: Number.POSITIVE_INFINITY, action: { label: t("common.cancel"), onClick: () => cancel.abort() } };
	const id = toast.loading(say.running, notice);
	markRunning(clip.elementId, true);
	let asking = true, reading = false;
	const followed = follow && setInterval(() => {
		if (reading) return;
		reading = true;
		void follow.read(element.name, signal).then((text) => { if (asking && text) toast.loading(text, { ...notice, id }); }, () => {}).finally(() => { reading = false; });
	}, follow.everyMs);
	try {
		const answer = await askClipTool<Answer>({ tool, body: { ...(typeof options === "function" ? options(element) : options), projectId, mediaId, ...sent }, signal, failed: say.failedServer, fetchImpl })
			.finally(() => { asking = false; clearInterval(followed); });
		// Into Media, as files the person could have dropped there.
		const session = { projectId, signal: sessionSignal };
		const parts: ImportedPart[] = [];
		for (const file of files(answer, element.name)) {
			const blob = await readToolFile({ path: file.path, signal, failed: say.failedServer, fetchImpl });
			const asset = await editor.media.importFile({ session, file: new File([blob], file.fileName, { type: file.type }), name: file.name });
			signal.throwIfAborted();
			if (!asset) throw new Error(say.failedImport);
			parts.push({ mediaId: asset.id, name: file.name, duration: mediaTimeFromSeconds({ seconds: asset.duration ?? answer.duration ?? 0 }) });
		}
		const change = await command(parts, answer, sent);
		// Not under the person's hands: a drag ends first.
		const free = await waitWithAbort(whenPreviewEnds({ timeoutMs: 60_000 }), signal);
		signal.throwIfAborted();
		// The clip may have been trimmed, moved to another file or deleted meanwhile: the files stay in Media.
		const now = find();
		const rangeNow = now && rangeOf(now);
		// Locked meanwhile: the clip stays as it is too.
		const tracksNow = tracksOfClip();
		const lockedNow = !!tracksNow && lockedRefs(tracksNow, [clip]).length > 0;
		if (!free || !now || lockedNow || now.mediaId !== mediaId || rangeNow?.start !== range?.start || rangeNow?.span !== range?.span) {
			toast.warning(say.changed, { id, duration: 8000, action: undefined });
			return;
		}
		if (!change) {
			toast.info(say.nothing ?? say.changed, { id, duration: 10_000, action: undefined });
			return;
		}
		editor.command.execute({ command: change });
		const look = detail?.(answer);
		toast.success(say.done, { id, duration: look ? 12_000 : 6000, action: undefined, ...(look && { description: look }) });
	} catch (error) {
		if (signal.aborted) {
			if (sessionSignal.aborted) dismissToast(id);
			else toast.info(say.cancelled, { id, duration: 4000, action: undefined });
			return;
		}
		const reason = localizeErrorDetail(error instanceof Error ? error.message : String(error), t);
		toast.error(say.failed, { id, duration: 10_000, action: undefined, description: say.failedDetail ? `${reason} ${say.failedDetail}` : reason });
	} finally {
		markRunning(clip.elementId, false);
	}
}
