// The saved timeline for Premiere Pro or DaVinci Resolve (#415, #1879): a download for the person (the project
// menu), a file in `exports/` for an agent (CLI `editor-timeline`, MCP `save_editor_timeline`). The project's media
// files are named where they are on this computer; nothing is copied and the project does not change.
import { promises as fs } from "node:fs";
import path from "node:path";
import { type EditorTarget, type HandoffLeft, LEFT_REASONS } from "@/export/editor-targets";
import { editorTimeline, type HandoffMedia } from "@/export/editor-timeline";
import { captionLines, subtitleFile } from "@/export/subtitle-file";
import { floatToFrameRate } from "@/fps/utils";
import { fileProbeCommand, type Runner, toolsFromEnv } from "@/retrieval/server";
import { runProcess } from "@/retrieval/process";
import { audioTrackOf } from "@/media/audio-track";
import { atomicWrite } from "@/services/storage/server/files";
import { usedMediaIds } from "@/services/storage/server/project-move";
import { storedMedia } from "@/services/storage/server/stored-media";
import { safeName } from "./export";
import { readReviewableProject, timelineOf } from "./transcript-view-server";

const AT_ONCE = 4;
const PROBE_MS = 20_000;
const positive = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined);

/** The channels of each sound track of a file, or null when it cannot be read (no ffprobe here). */
async function soundTracks(file: string, { runner, ffprobe, signal }: { runner: Runner; ffprobe: string[]; signal: AbortSignal }): Promise<number[] | null> {
	try {
		const args = [...ffprobe.slice(1), "-v", "error", "-select_streams", "a", "-show_entries", "stream=channels", "-of", "json", file];
		const { stdout } = await runner(ffprobe[0], args, AbortSignal.any([signal, AbortSignal.timeout(PROBE_MS)]));
		const { streams } = JSON.parse(stdout) as { streams?: { channels?: unknown }[] };
		return (streams ?? []).map(({ channels }) => positive(channels) ?? 2);
	} catch {
		signal.throwIfAborted();
		return null;
	}
}

type Where = { projectId: string; sceneId?: string; target: EditorTarget; signal: AbortSignal; runner?: Runner; ffprobe?: string[] };
export type EditorTimelineFile = { fileName: string; xml: string; left: HandoffLeft[]; srt: string | null };

/** The file for `target`, what stays behind, and the captions as a subtitle file (null without captions). */
export async function readEditorTimeline({ projectId, sceneId, target, signal, runner = runProcess, ffprobe = fileProbeCommand(toolsFromEnv().ffmpeg[0]) }: Where): Promise<EditorTimelineFile> {
	const { project, root, scenes } = await readReviewableProject(projectId, signal, { mediaIds: () => [] });
	const timeline = timelineOf(root, scenes, sceneId);
	const used = usedMediaIds(scenes);
	const waiting = (await storedMedia(projectId)).filter(({ mediaId }) => used.has(mediaId));
	const media: HandoffMedia[] = [];
	await Promise.all(Array.from({ length: AT_ONCE }, async () => {
		for (let next = waiting.pop(); next; next = waiting.pop()) {
			const { mediaId, file, stored } = next;
			const type = String(stored.type ?? "");
			const silent = type === "image" || (type === "video" && stored.hasAudio === false);
			const fps = positive(stored.fps);
			media.push({
				id: mediaId, name: String(stored.name ?? mediaId), path: path.resolve(file), type,
				width: positive(stored.width), height: positive(stored.height), seconds: positive(stored.duration),
				...(fps && { fps: floatToFrameRate(fps) }),
				sound: silent ? [] : await soundTracks(file, { runner, ffprobe, signal }) ?? [2],
				audioTrack: audioTrackOf(stored),
			});
		}
	}));
	const projectName = project.metadata.name || projectId;
	const name = scenes.length > 1 && !timeline.isMain && timeline.name ? `${projectName} - ${timeline.name}` : projectName;
	const { xml, left } = editorTimeline({
		target, name, root: timeline, scenes, media, fps: project.settings.fps, canvas: timeline.canvasSize ?? project.settings.canvasSize,
		background: project.settings.background,
	});
	const captions = captionLines(timeline, scenes);
	return { fileName: safeName(`${name} ${target}`) || target, xml, left, srt: captions.length ? subtitleFile(captions, "srt") : null };
}

/** Writes them to `exports/` in the agent workspace; the answer says in words what stayed behind. */
export async function saveEditorTimeline({ workspace, ...where }: Where & { workspace: string }): Promise<{ file: string; subtitles?: string; left: { what: string; count: number; clips: string[] }[]; next: string }> {
	const { fileName, xml, left, srt } = await readEditorTimeline(where);
	await fs.mkdir(path.join(workspace, "exports"), { recursive: true });
	const file = `exports/${fileName}.xml`, subtitles = `exports/${fileName}.srt`;
	await atomicWrite(path.join(workspace, ...file.split("/")), xml);
	if (srt) await atomicWrite(path.join(workspace, ...subtitles.split("/")), srt);
	return {
		file, ...(srt && { subtitles }),
		left: left.map(({ reason, count, names }) => ({ what: LEFT_REASONS[reason], count, clips: names })),
		next: where.target === "premiere" ? "In Premiere Pro: File > Import, on this computer." : "In DaVinci Resolve: File > Import > Timeline, on this computer.",
	};
}
