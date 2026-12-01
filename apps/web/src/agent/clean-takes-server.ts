// `clean-takes` (CLI) and `plan_clean_takes` (MCP): the clean-take plan of a project's narration
// takes against its script, from the saved timeline. Also checks the picked spans' audio for speech
// the words missed (ffmpeg's silencedetect) and brings each line to a loudness target (ebur128, in the
// same pass), writes the plan to the workspace, and answers with the draft ops and the lines to check
// by ear.
import { spawn } from "node:child_process";
import path from "node:path";
import { parseSourceWords } from "@/media/words";
import { toolsFromEnv } from "@/retrieval/server";
import { atomicWrite, storedMediaFile } from "@/services/storage/server/files";
import { parseSilences } from "@/transcription/hosted-words";
import { applyLineGains, type CleanLine, type CleanTakesOptions, DEFAULT_CLEAN_TAKES_OPTIONS, planCleanTakes, unwordedSpeech } from "./clean-takes";
import { timelineTranscript } from "./packed-transcript";
import { scriptLines } from "./script-lines";
import { readProjectScript } from "./script-server";
import { type FrameLoudness, frameCollector, loudnessGain, MONO_IN_STEREO, spanLoudness } from "./span-loudness";
import { readReviewableProject } from "./transcript-view-server";

/** The integrated loudness (LUFS) each line is brought to by default. */
export const CLEAN_TAKES_LOUDNESS = -16;
/**
 * The highest true peak (dBTP) a line's gain may push it to. Speech peaks some 20 dB over its loudness,
 * so gain alone often takes a peak over -1 dBTP; the editor's master limiter (in the preview and the
 * export) catches it, and a line is held back only when its loudest peak would need more than 4 dB of it.
 */
export const CLEAN_TAKES_PEAK = 3;
/** A line that needs more gain than this (dB) is listed: its background noise comes up too. */
const QUIET_GAIN = 12;

export type AudioScan = { pauses: [number, number][]; frames: FrameLoudness | null };
export type Scan = (file: string, options: { loudness: boolean }, signal: AbortSignal) => Promise<AudioScan>;

/**
 * A file's pauses (quieter than -40 dB for 0.1 s, the level the words service is given) and, when
 * asked, its loudness every 0.1 s as the editor's stereo mix hears it (a mono recording plays on both
 * channels): one ffmpeg pass, its log read line by line as it comes.
 */
export const ffmpegScan: Scan = (file, { loudness }, signal) => {
	const [exe, ...args] = toolsFromEnv().ffmpeg;
	const filter = `silencedetect=noise=-40dB:d=0.1${loudness ? ",ebur128=peak=true:framelog=info" : ""}`;
	return new Promise((resolve, reject) => {
		const child = spawn(exe, [...args, "-hide_banner", "-nostats", "-loglevel", "info", "-i", file, "-vn", "-af", filter, "-f", "null", "-"],
			{ windowsHide: true, signal, stdio: ["ignore", "ignore", "pipe"] });
		const frames = frameCollector();
		let silences = "", rest = "", last = "";
		let mono: boolean | null = null;
		const take = (line: string) => {
			if (frames.line(line)) return;
			// The first audio stream listed is the input's.
			if (mono === null && /\bStream #.*: Audio: /.test(line)) mono = /, mono\b/.test(line);
			if (line.includes("silence_")) silences += `${line}\n`;
			else if (line.trim()) last = line.trim();
		};
		child.stderr.setEncoding("utf8");
		child.stderr.on("data", (chunk: string) => {
			const lines = (rest + chunk).split(/\r\n|\r|\n/);
			rest = lines.pop() ?? "";
			for (const line of lines) take(line);
		});
		child.on("error", (error: NodeJS.ErrnoException) => reject(new Error(error.code === "ENOENT" ? "ffmpeg was not found. Install it or set BOPENCUT_FFMPEG." : error.message)));
		child.on("close", (code) => {
			take(rest);
			if (code === 0) resolve({ pauses: parseSilences(silences), frames: loudness ? frames.result(mono ? MONO_IN_STEREO : 0) : null });
			else reject(new Error(`ffmpeg failed: ${last}`));
		});
	});
};

export type CleanTakesRequest = Partial<Pick<CleanTakesOptions, "gap" | "track">> & {
	/** Only clips of these media (names or IDs) are takes; default every audio clip with words. */
	media?: string[];
	/** No captions track. */
	noCaptions?: boolean;
	/** The integrated loudness (LUFS) each line is brought to (default CLEAN_TAKES_LOUDNESS); null keeps the takes' own levels. */
	loudness?: number | null;
};

/** Why a line does not reach the loudness target, or comes up so far that its noise does too. */
function loudnessReasons(loudness: CleanLine["loudness"], target: number | null): string[] {
	if (!loudness || target === null) return [];
	const { integrated, truePeak, gain } = loudness;
	const ends = Math.round((integrated + gain) * 10) / 10;
	const short = ends < target - 1;
	if (gain > QUIET_GAIN) return [`quiet take: +${gain} dB brings its background noise up too${short ? `, and it still ends at ${ends} LUFS` : ""}`];
	if (short && truePeak !== null && CLEAN_TAKES_PEAK - truePeak < target - integrated) {
		return [`a peak holds it at ${ends} LUFS, under the ${target} target: its loudest peak would need over 4 dB of limiting (a pop or a knock?)`];
	}
	return [];
}

export async function readCleanTakesPlan(projectId: string, workspace: string, request: CleanTakesRequest, signal: AbortSignal,
	{ scan = ffmpegScan }: { scan?: Scan | null } = {}) {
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

	// Speech the words missed, inside what the clean track will play, and each line's loudness.
	const target = request.loudness === undefined ? CLEAN_TAKES_LOUDNESS : request.loudness;
	const checked: string[] = [];
	if (scan) {
		const byMedia = new Map<string, AudioScan | null>();
		for (const line of plan.lines) {
			for (const span of line.spans) {
				if (!byMedia.has(span.mediaId)) {
					const stored = await storedMediaFile(projectId, span.mediaId);
					byMedia.set(span.mediaId, stored ? await scan(stored.file, { loudness: target !== null }, signal).catch(() => null) : null);
				}
				const found = byMedia.get(span.mediaId);
				if (!found) continue;
				const words = parseSourceWords(audio.get(span.mediaId)?.words) ?? [];
				for (const piece of unwordedSpeech({ start: span.sourceStart, end: span.sourceEnd }, found.pauses, words)) {
					(line.unworded ??= []).push({ media: span.media, ...piece });
				}
			}
			// The line as it will be heard, all its pieces together, brought to the target (a peak holds the gain back).
			const pieces = line.spans.flatMap((span) => {
				const frames = byMedia.get(span.mediaId)?.frames;
				return frames ? [{ frames, start: span.sourceStart, end: span.sourceEnd }] : [];
			});
			if (target === null || !pieces.length || pieces.length < line.spans.length) continue;
			const measured = spanLoudness(pieces);
			const gain = loudnessGain(measured, { target, ceiling: CLEAN_TAKES_PEAK });
			if (measured.integrated !== null && gain !== null) line.loudness = { integrated: measured.integrated, truePeak: measured.truePeak, gain };
		}
		checked.push(...[...byMedia].filter(([, found]) => found).map(([id]) => audio.get(id)?.name ?? id));
		applyLineGains(plan.ops, plan.lines, options.track);
	}

	const check = plan.lines.flatMap((line) => {
		const reasons = [
			...(line.status === "missing" ? ["no reading found"] : []),
			...(line.status === "partial" ? [`incomplete: missing ${line.missing?.join(" ")}`] : []),
			...(line.status === "clean" && line.missing?.length ? [`words differ: ${line.missing.join(" ")}`] : []),
			...(line.repeats?.length ? [`cut a repeat: ${line.repeats.join("; ")}`] : []),
			...(line.unworded?.length ? [`sound without words at ${line.unworded.map((piece) => `${piece.at} s`).join(", ")} (a cut-off restart?)`] : []),
			...loudnessReasons(line.loudness, target),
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
		...(scan && { soundChecked: checked }),
		...(scan && target !== null && { loudness: { target, maxPeak: CLEAN_TAKES_PEAK, lines: plan.lines.filter((line) => line.loudness).length } }),
		lineDetails: plan.lines, ops: plan.ops,
		next: "Check the listed lines by ear, then send ops with submit_draft (one Undo). The takes stay as they are; the clean lines go on their own track, each brought to the loudness target by its pieces' volume.",
	};
	await atomicWrite(file, JSON.stringify(result, null, 1), signal);
	return result;
}
