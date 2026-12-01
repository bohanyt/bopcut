// `clean-takes` (CLI) and `plan_clean_takes` (MCP): the clean-take plan of a project's narration
// takes against its script, from the saved timeline. Also checks the picked spans' audio for speech
// the words missed (ffmpeg's silencedetect), writes the plan to the workspace, and answers with the
// draft ops and the lines to check by ear.
import { execFile } from "node:child_process";
import path from "node:path";
import { parseSourceWords } from "@/media/words";
import { toolsFromEnv } from "@/retrieval/server";
import { atomicWrite, storedMediaFile } from "@/services/storage/server/files";
import { parseSilences } from "@/transcription/hosted-words";
import { type CleanTakesOptions, DEFAULT_CLEAN_TAKES_OPTIONS, planCleanTakes, unwordedSpeech } from "./clean-takes";
import { timelineTranscript } from "./packed-transcript";
import { scriptLines } from "./script-lines";
import { readProjectScript } from "./script-server";
import { readReviewableProject } from "./transcript-view-server";

export type Pauses = (file: string, signal: AbortSignal) => Promise<[number, number][]>;

/** A file's pauses: quieter than -40 dB for 0.1 s, the level the words service is given. */
export const ffmpegPauses: Pauses = (file, signal) => {
	const [exe, ...args] = toolsFromEnv().ffmpeg;
	return new Promise((resolve, reject) => {
		execFile(exe, [...args, "-hide_banner", "-nostats", "-loglevel", "info", "-i", file, "-vn", "-af", "silencedetect=noise=-40dB:d=0.1", "-f", "null", "-"],
			{ windowsHide: true, signal, maxBuffer: 16 * 1024 * 1024 }, (error, _stdout, stderr) => {
				if (!error) return resolve(parseSilences(String(stderr)));
				const code = (error as NodeJS.ErrnoException).code;
				reject(new Error(code === "ENOENT" ? "ffmpeg was not found. Install it or set BOPENCUT_FFMPEG." : `ffmpeg failed: ${String(stderr).trim().split(/\r?\n/).slice(-1)[0]}`));
			});
	});
};

export type CleanTakesRequest = Partial<Pick<CleanTakesOptions, "gap" | "track">> & {
	/** Only clips of these media (names or IDs) are takes; default every audio clip with words. */
	media?: string[];
	/** No captions track. */
	noCaptions?: boolean;
};

export async function readCleanTakesPlan(projectId: string, workspace: string, request: CleanTakesRequest, signal: AbortSignal,
	{ pauses = ffmpegPauses }: { pauses?: Pauses | null } = {}) {
	const script = await readProjectScript(workspace, projectId);
	if (script === null) throw new Error("The project has no script yet: write it with set_script or paste it in the Script panel.");
	const lines = scriptLines(script);
	if (!lines.length) throw new Error("The script has no lines.");
	const { root, scenes, media } = await readReviewableProject(projectId, signal);
	if (!root) throw new Error("No timeline was saved for this project.");
	const chosen = request.media?.length ? new Set(request.media) : null;
	const audio = new Map(media.filter((asset) => asset.type === "audio" && (!chosen || chosen.has(asset.id) || chosen.has(asset.name))).map((asset) => [asset.id, asset]));
	const clips = timelineTranscript(root, scenes, media, { groupWords: false }).filter((clip) => clip.mediaId && audio.has(clip.mediaId));
	const withoutWords = [...new Set(clips.filter((clip) => !clip.known).map((clip) => clip.media))];
	const options: CleanTakesOptions = {
		...DEFAULT_CLEAN_TAKES_OPTIONS,
		...(request.gap !== undefined && { gap: request.gap }),
		...(request.track && { track: request.track }),
		...(request.noCaptions && { captionsTrack: "" }),
	};
	const plan = planCleanTakes({ lines, clips, options });
	// A plan made again replaces the clean lines of the last one (same agent ids), in the same Undo step.
	const earlier = [...root.tracks.overlay, root.tracks.main, ...root.tracks.audio]
		.flatMap((track): { agentId?: string }[] => track.elements)
		.map((element) => element.agentId)
		.filter((id): id is string => typeof id === "string" && /^clean-/.test(id));
	plan.ops.unshift(...earlier.map((agentId) => ({ op: "delete", match: { agentId } })));

	// Speech the words missed, inside what the clean track will play.
	const checked: string[] = [];
	if (pauses) {
		const byMedia = new Map<string, [number, number][] | null>();
		for (const line of plan.lines) {
			for (const span of line.spans) {
				if (!byMedia.has(span.mediaId)) {
					const stored = await storedMediaFile(projectId, span.mediaId);
					byMedia.set(span.mediaId, stored ? await pauses(stored.file, signal).catch(() => null) : null);
				}
				const found = byMedia.get(span.mediaId);
				if (!found) continue;
				const words = parseSourceWords(audio.get(span.mediaId)?.words) ?? [];
				for (const piece of unwordedSpeech({ start: span.sourceStart, end: span.sourceEnd }, found, words)) {
					(line.unworded ??= []).push({ media: span.media, ...piece });
				}
			}
		}
		checked.push(...[...byMedia].filter(([, found]) => found).map(([id]) => audio.get(id)?.name ?? id));
	}

	const check = plan.lines.flatMap((line) => {
		const reasons = [
			...(line.status === "missing" ? ["no reading found"] : []),
			...(line.status === "partial" ? [`incomplete: missing ${line.missing?.join(" ")}`] : []),
			...(line.status === "clean" && line.missing?.length ? [`words differ: ${line.missing.join(" ")}`] : []),
			...(line.repeats?.length ? [`cut a repeat: ${line.repeats.join("; ")}`] : []),
			...(line.unworded?.length ? [`sound without words at ${line.unworded.map((piece) => `${piece.at} s`).join(", ")} (a cut-off restart?)`] : []),
		];
		return reasons.length ? [{ code: line.code, reasons }] : [];
	});
	const file = path.join(workspace, "clean-takes", `${projectId}.json`);
	const summary = {
		lines: plan.lines.length,
		clean: plan.lines.filter((line) => line.status === "clean").length,
		partial: plan.lines.filter((line) => line.status === "partial").length,
		missing: plan.lines.filter((line) => line.status === "missing").map((line) => line.code),
		duration: plan.duration,
	};
	const result = {
		projectId, file: path.relative(workspace, file).split(path.sep).join("/"), ...summary, check,
		...(withoutWords.length && { withoutWords }),
		...(pauses && { soundChecked: checked }),
		lineDetails: plan.lines, ops: plan.ops,
		next: "Check the listed lines by ear, then send ops with submit_draft (one Undo). The takes stay as they are; the clean lines go on their own track.",
	};
	await atomicWrite(file, JSON.stringify(result, null, 1), signal);
	return result;
}
