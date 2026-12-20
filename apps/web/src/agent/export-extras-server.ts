// Beside an agent's export (#1983): the subtitle file it asked for, from the captions of the saved timeline the
// export showed, and the chapter lines its `Chapter:` notes give. Either missing leaves the video as it is.
import { promises as fs } from "node:fs";
import path from "node:path";
import { SUBTITLE_FORMATS, type SubtitleFormat } from "@/export/subtitle-format";
import { captionLines, subtitleFile, timelineChapters } from "@/export/subtitle-file";
import { readReviewableProject, timelineOf } from "./transcript-view-server";

export type ExportExtras = { subtitles?: string; subtitlesNote?: string; chapters?: string; chapterWarnings?: string[] };

/**
 * `file` is the video's path in the workspace (`exports/name.mp4`); the subtitle file takes its name. The result
 * names it, or says why there is none.
 */
export async function exportExtras({ workspace, file, projectId, sceneId, subtitles, signal }: {
	workspace: string; file: string; projectId: unknown; sceneId: unknown; subtitles: unknown; signal: AbortSignal;
}): Promise<ExportExtras> {
	const format = SUBTITLE_FORMATS.includes(subtitles as SubtitleFormat) ? subtitles as SubtitleFormat : undefined;
	if (typeof projectId !== "string" || !/^[\w-]{1,128}$/.test(projectId)) return format ? { subtitlesNote: "No subtitles: the export names no project." } : {};
	try {
		const { root, scenes } = await readReviewableProject(projectId, signal, { mediaIds: () => [] });
		const timeline = timelineOf(root, scenes, typeof sceneId === "string" ? sceneId : undefined);
		const extras: ExportExtras = {};
		const chapters = timelineChapters(timeline, "Intro");
		if (chapters) Object.assign(extras, { chapters: chapters.text }, chapters.warnings.length > 0 && { chapterWarnings: chapters.warnings });
		if (format) {
			const lines = captionLines(timeline, scenes);
			if (lines.length === 0) extras.subtitlesNote = "No subtitles: the timeline has no captions.";
			else {
				const name = `${file.replace(/\.[^./]+$/, "")}.${format}`;
				await fs.writeFile(path.join(workspace, ...name.split("/")), subtitleFile(lines, format), { signal });
				extras.subtitles = name;
			}
		}
		return extras;
	} catch (error) {
		return format ? { subtitlesNote: `No subtitles: ${error instanceof Error ? error.message : String(error)}` } : {};
	}
}
