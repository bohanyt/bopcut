// `clean-takes` (CLI) and `plan_clean_takes` (MCP): the clean-take plan of a project's narration
// takes against its script, from the saved timeline. Also checks the picked spans' audio for speech
// the words missed (sound outside the pauses, which are measured over a noisy take's background) and
// brings each line to a loudness target (ebur128, in the same pass), writes the plan to the workspace,
// and answers with the draft ops and the lines to check by ear. Asked to verify, it has speech-to-text
// hear the clean lines again as they will play.
import { execFile, spawn } from "node:child_process";
import { ffmpegAudioMap } from "@/media/audio-track";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { frameRateToFloat } from "@/fps/utils";
import { parseSourceWords, type SourceWord } from "@/media/words";
import { toolsFromEnv } from "@/retrieval/server";
import { atomicWrite, storedMediaFile } from "@/services/storage/server/files";
import { parseSilences } from "@/transcription/hosted-words";
import { hostedWordsConfig, requestHostedWords } from "@/transcription/hosted-words-server";
import { askForKey } from "@/transcription/key-request";
import { TICKS_PER_SECOND } from "@/wasm";
import { applyLineGains, type CleanLine, type CleanTakesOptions, DEFAULT_CLEAN_TAKES_OPTIONS, type LinePlacement, planCleanTakes, splitUnheard, type TakeSound, unwordedSpeech, VERIFY_CONTEXT, VERIFY_GAP, verifyLayout, verifyLine } from "./clean-takes";
import { noteId } from "./notes";
import { timelineTranscript } from "./packed-transcript";
import { scriptLines } from "./script-lines";
import { readProjectScript } from "./script-server";
import { PAUSE_LEVEL, PEAK_FILTERS, pauseLevel, peakCollector, quietRuns } from "./quiet-floor";
import { type FrameLoudness, frameCollector, loudnessGain, MONO_IN_STEREO, spanLoudness } from "./span-loudness";
import { readReviewableProject } from "./transcript-view-server";
import { inBackground } from "@/services/jobs/background";
import { withJobSlot } from "@/services/jobs/job-gate";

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

/** `pauseLevel`: the level (dBFS) the pauses are under, above PAUSE_LEVEL over a louder background. */
export type AudioScan = { pauses: [number, number][]; frames: FrameLoudness | null; pauseLevel?: number };
/** Reads one audio track of the file (`track`, 0-based among its audio tracks; the first by default), or of a `span` of it, whose times then start at 0. */
export type Scan = (file: string, options: { loudness: boolean; track?: number; span?: { from: number; to: number } }, signal: AbortSignal) => Promise<AudioScan>;

/**
 * A file's pauses of 0.1 s or more and, when asked, its loudness every 0.1 s as the editor's stereo mix
 * hears it (a mono recording plays on both channels): one ffmpeg pass, its log read line by line as it
 * comes. A pause is quieter than -40 dB (the level the words service is given); over a louder background
 * (a phone in a noisy room), it is within a few dB of the take's quietest tenth (`pauseLevel`).
 */
export const ffmpegScan: Scan = (file, options, signal) => scanOnce(file, options, signal, true).catch((error: unknown) =>
	// An older FFmpeg lacks the peak filters' options: its pauses are under -40 dB only, as before.
	error instanceof NoPeakFilters ? scanOnce(file, options, signal, false) : Promise.reject(error));

class NoPeakFilters extends Error {}

function scanOnce(file: string, { loudness, track = 0, span }: Parameters<Scan>[1], signal: AbortSignal, peaks: boolean): Promise<AudioScan> {
	const [exe, ...args] = toolsFromEnv().ffmpeg;
	const filter = `${peaks ? `${PEAK_FILTERS},` : ""}silencedetect=noise=${PAUSE_LEVEL}dB:d=0.1${loudness ? ",ebur128=peak=true:framelog=info" : ""}`;
	return withJobSlot(signal, () => new Promise((resolve, reject) => {
		const child = inBackground(spawn(exe, [...args, "-hide_banner", "-nostats", "-loglevel", "info", ...(span ? ["-ss", span.from.toFixed(3)] : []), "-i", file, ...(span ? ["-t", (span.to - span.from).toFixed(3)] : []), ...ffmpegAudioMap(track), "-af", filter, "-f", "null", "-"],
			{ windowsHide: true, signal, stdio: ["ignore", "ignore", "pipe"] }));
		const frames = frameCollector();
		const windows = peakCollector();
		let silences = "", rest = "", last = "";
		let mono: boolean | null = null, audioStreams = 0, oldAstats = false;
		const take = (line: string) => {
			if (frames.line(line) || windows.line(line)) return;
			if (/\bmeasure_(perchannel|overall)\b/.test(line) && /not found/i.test(line)) oldAstats = true;
			// The input's audio streams are listed in order, before the output's.
			if (mono === null && /\bStream #0:\d+.*: Audio: /.test(line) && audioStreams++ === track) mono = /, mono\b/.test(line);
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
			if (code !== 0) return reject(peaks && oldAstats ? new NoPeakFilters(last) : new Error(`ffmpeg failed: ${last}`));
			const level = peaks ? pauseLevel(windows.result().peaks) : undefined;
			resolve({
				pauses: level !== undefined && level > PAUSE_LEVEL ? quietRuns(windows.result(), level) : parseSilences(silences),
				...(level !== undefined && { pauseLevel: level }),
				frames: loudness ? frames.result(mono ? MONO_IN_STEREO : 0) : null,
			});
		});
	}));
}

/** A piece of a stored recording (source seconds), heard on its `track` (the first audio track by default). */
export type VerifyPiece = { file: string; start: number; end: number; track?: number };
/**
 * Speech-to-text of the clean lines (each a list of pieces) as they will play, back to back with
 * VERIFY_GAP between lines: the words in that audio's time, and the model that heard them.
 */
export type VerifyWords = (lines: VerifyPiece[][], signal: AbortSignal) => Promise<{ words: SourceWord[]; model: string }>;

/** At most this many pieces are rendered and heard in one request (the ffmpeg command stays short). */
const VERIFY_BATCH_PIECES = 40;
const roundTime = (value: number) => Math.round(value * 1000) / 1000;

/** The lines' pieces one after another, VERIFY_GAP of silence between lines, as mono 16 kHz MP3 (what the recogniser listens at). */
export async function renderVerifyAudio(lines: VerifyPiece[][], signal: AbortSignal, ffmpeg = toolsFromEnv().ffmpeg): Promise<Uint8Array<ArrayBuffer>> {
	const args = [...ffmpeg.slice(1), "-hide_banner", "-nostats", "-loglevel", "error", "-y"];
	const filters: string[] = [];
	const parts: string[] = [];
	const format = "aresample=16000,aformat=sample_fmts=s16:channel_layouts=mono";
	let input = 0;
	lines.forEach((pieces, index) => {
		if (index > 0) {
			filters.push(`aevalsrc=0:c=mono:s=16000:d=${VERIFY_GAP},${format}[g${index}]`);
			parts.push(`[g${index}]`);
		}
		for (const piece of pieces) {
			args.push("-ss", String(piece.start), "-t", String(roundTime(piece.end - piece.start)), "-i", piece.file);
			filters.push(`[${input}:a:${piece.track ?? 0}]${format}[a${input}]`);
			parts.push(`[a${input}]`);
			input++;
		}
	});
	filters.push(`${parts.join("")}concat=n=${parts.length}:v=0:a=1[out]`);
	const out = path.join(os.tmpdir(), `bopcut-verify-${randomUUID()}.mp3`);
	args.push("-filter_complex", filters.join(";"), "-map", "[out]", "-ac", "1", "-ar", "16000", "-b:a", "48k", out);
	try {
		await withJobSlot(signal, () => new Promise<void>((resolve, reject) => {
			inBackground(execFile(ffmpeg[0], args, { windowsHide: true, signal, maxBuffer: 4 * 1024 * 1024 }, (error, _stdout, stderr) => {
				if (!error) return resolve();
				const code = (error as NodeJS.ErrnoException).code;
				reject(new Error(code === "ENOENT" ? "ffmpeg was not found. Install it or set BOPENCUT_FFMPEG." : `ffmpeg failed: ${String(stderr).trim().split(/\r?\n/).slice(-1)[0]}`));
			}));
		}));
		return new Uint8Array(await fs.readFile(out));
	} finally {
		await fs.rm(out, { force: true }).catch(() => {});
	}
}

/** The hosted speech-to-text service, a batch of lines per request, with no script prompt to lean on. */
export function hostedVerifyWords(env: Record<string, string | undefined> = process.env): VerifyWords {
	return async (lines, signal) => {
		const config = hostedWordsConfig(env);
		if (!config) throw askForKey();
		const ffmpeg = toolsFromEnv(env).ffmpeg;
		const words: SourceWord[] = [];
		let offset = 0;
		for (let first = 0; first < lines.length;) {
			const batch: VerifyPiece[][] = [];
			for (let pieces = 0; first < lines.length && (!batch.length || pieces + lines[first].length <= VERIFY_BATCH_PIECES); first++) {
				batch.push(lines[first]);
				pieces += lines[first].length;
			}
			const heard = await requestHostedWords({ config, audio: await renderVerifyAudio(batch, signal, ffmpeg), signal });
			words.push(...heard.map((word) => ({ ...word, start: roundTime(word.start + offset), end: roundTime(word.end + offset) })));
			offset += batch.reduce((sum, pieces) => sum + pieces.reduce((total, piece) => total + piece.end - piece.start, 0) + VERIFY_GAP, 0);
		}
		return { words, model: config.model };
	};
}

export type CleanTakesRequest = Partial<Pick<CleanTakesOptions, "gap" | "track" | "breath">> & {
	/** Only clips of these media (names or IDs) are takes; default every audio clip with words. */
	media?: string[];
	/** No captions track. */
	noCaptions?: boolean;
	/** The integrated loudness (LUFS) each line is brought to (default CLEAN_TAKES_LOUDNESS); null keeps the takes' own levels. */
	loudness?: number | null;
	/** Have speech-to-text hear the clean lines again as they will play, and list what it heard wrong. */
	verify?: boolean;
	/** No timeline notes for the lines to check and the splices. */
	noNotes?: boolean;
	/** The reading to use for some lines, by line code, counted from 1 in time order. */
	takes?: Record<string, number>;
};

/** The text every clean-takes note starts with: a plan made again finds the last one's notes by it. */
export const CLEAN_TAKES_NOTE = "Clean takes · ";

/**
 * Timeline notes for the person to listen through: one over each line to check (on its pieces, with the
 * reasons) and one at each splice. A frame that keeps a note already (one note per frame) gets none.
 */
export function cleanTakesNotes(placements: readonly LinePlacement[], check: readonly { code: string; reasons: string[] }[],
	{ fps, taken }: { fps: number; taken: readonly number[] }) {
	const reasons = new Map(check.map((entry) => [entry.code, entry.reasons]));
	const frames = new Set(taken.map((seconds) => Math.round(seconds * fps)));
	const free = (seconds: number) => {
		const frame = Math.round(seconds * fps);
		if ([frame - 1, frame, frame + 1].some((each) => frames.has(each))) return false;
		frames.add(frame);
		return true;
	};
	return placements.flatMap((line) => [
		...(reasons.has(line.code) && free(line.start) ? [{ op: "note", text: `${CLEAN_TAKES_NOTE}${line.code}: ${reasons.get(line.code)!.join("; ")}`,
			start: line.start, end: line.end, match: line.agentIds.map((agentId) => ({ agentId })) }] : []),
		...line.splices.flatMap((at, index) => free(at) ? [{ op: "note", start: at,
			text: `${CLEAN_TAKES_NOTE}${line.code}: splice${line.splices.length > 1 ? ` ${index + 1} of ${line.splices.length}` : ""}, listen here` }] : []),
	]);
}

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

/**
 * What speech-to-text heard wrong in a verified line. Left out: a kept word heard as another word (most
 * often only how the recogniser spells it, `heard.differ`) and one not heard even with the audio
 * around it (too short for the recogniser, `heard.unclear`).
 */
function heardReasons(line: CleanLine): string[] {
	const heard = line.heard;
	if (!heard) return [];
	return [
		...(heard.repeats?.length ? [`heard twice: ${heard.repeats.join("; ")}`] : []),
		...(heard.extra?.length ? [`heard words the plan does not keep: ${heard.extra.join(" ")} (a leftover or a comment?)`] : []),
		...(heard.fillers?.length ? [`heard a filler: ${heard.fillers.join(" ")}`] : []),
		...(heard.missing?.length ? [`the cut clips: ${heard.missing.join(" ")} (heard with the audio around it, not in the cut)`] : []),
	];
}

export async function readCleanTakesPlan(projectId: string, workspace: string, request: CleanTakesRequest, signal: AbortSignal,
	{ scan = ffmpegScan, verifyWords = hostedVerifyWords() }: { scan?: Scan | null; verifyWords?: VerifyWords } = {}) {
	const script = await readProjectScript(workspace, projectId);
	if (script === null) throw new Error("The project has no script yet: write it with set_script or paste it in the Script panel.");
	const lines = scriptLines(script);
	if (!lines.length) throw new Error("The script has no lines.");
	const { project, root, scenes, media } = await readReviewableProject(projectId, signal);
	if (!root) throw new Error("No timeline was saved for this project.");
	const chosen = request.media?.length ? new Set(request.media) : null;
	const audio = new Map(media.filter((asset) => asset.type === "audio" && (!chosen || chosen.has(asset.id) || chosen.has(asset.name))).map((asset) => [asset.id, asset]));
	// The clean pieces and captions of a plan made before (their agent ids): this plan replaces them, so
	// they are no takes.
	const earlier = [...root.tracks.overlay, root.tracks.main, ...root.tracks.audio]
		.flatMap((track): { id: string; agentId?: string }[] => track.elements)
		.filter((element) => typeof element.agentId === "string" && /^clean-/.test(element.agentId));
	const earlierIds = new Set(earlier.map((element) => element.id));
	const clips = timelineTranscript(root, scenes, media, { groupWords: false }).filter((clip) => clip.mediaId && audio.has(clip.mediaId) && !earlierIds.has(clip.id));
	const withoutWords = [...new Set(clips.filter((clip) => !clip.known).map((clip) => clip.media))];
	const options: CleanTakesOptions = {
		...DEFAULT_CLEAN_TAKES_OPTIONS,
		...(request.gap !== undefined && { gap: request.gap }),
		...(request.track && { track: request.track }),
		...(request.noCaptions && { captionsTrack: "" }),
		...(request.takes && { takes: request.takes }),
		...(request.breath && { breath: request.breath }),
	};
	let plan = planCleanTakes({ lines, clips, options });

	// Speech the words missed, inside what the clean track will play, and each line's loudness.
	const target = request.loudness === undefined ? CLEAN_TAKES_LOUDNESS : request.loudness;
	const keepBreaths = options.breath === "keep";
	const checked: string[] = [];
	/** Takes whose background is over PAUSE_LEVEL: their pauses were measured at `pauseLevel`. */
	const noisy: { media: string; pauseLevel: number }[] = [];
	const byMedia = new Map<string, AudioScan | null>();
	if (scan) {
		for (const span of plan.lines.flatMap((line) => line.spans)) {
			if (byMedia.has(span.mediaId)) continue;
			const stored = await storedMediaFile(projectId, span.mediaId);
			byMedia.set(span.mediaId, stored ? await scan(stored.file, { loudness: target !== null || keepBreaths, track: stored.audioTrack }, signal).catch(() => null) : null);
		}
		// Breaths kept: the same readings, each line starting earlier in the same recording.
		if (keepBreaths) {
			const sound = new Map<string, TakeSound>([...byMedia].flatMap(([id, found]) => found ? [[id, found] as const] : []));
			plan = planCleanTakes({ lines, clips, options, sound });
		}
	}
	// A plan made again replaces the clean lines of the last one (same agent ids), in the same Undo step.
	plan.ops.unshift(...earlier.map((element) => ({ op: "delete", match: { agentId: element.agentId } })));
	if (scan) {
		for (const line of plan.lines) {
			line.spans.forEach((span, index) => {
				const found = byMedia.get(span.mediaId);
				if (!found) return;
				const words = parseSourceWords(audio.get(span.mediaId)?.words) ?? [];
				const breath = index === 0 ? line.breath : undefined;
				for (const piece of unwordedSpeech({ start: span.sourceStart, end: span.sourceEnd }, found.pauses, words)) {
					// The breath kept before the line is sound without words on purpose.
					if (breath && piece.at < breath.at + breath.seconds && piece.at + piece.seconds > breath.at) continue;
					(line.unworded ??= []).push({ media: span.media, ...piece });
				}
			});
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
		for (const [id, found] of byMedia) {
			if (found?.pauseLevel !== undefined && found.pauseLevel > PAUSE_LEVEL) noisy.push({ media: audio.get(id)?.name ?? id, pauseLevel: found.pauseLevel });
		}
		applyLineGains(plan.ops, plan.lines, options.track);
	}

	// Heard again as it will play: each line's words are the ones heard inside its place in the audio.
	let verified: { model: string; lines: number } | undefined;
	if (request.verify) {
		const layout = verifyLayout(plan.lines);
		const files = new Map<string, { file: string; track: number }>();
		for (const { line } of layout) {
			for (const span of line.spans) {
				if (files.has(span.mediaId)) continue;
				const stored = await storedMediaFile(projectId, span.mediaId);
				if (!stored) throw new Error(`The recording ${span.media} is not stored, so the plan cannot be heard again.`);
				files.set(span.mediaId, { file: stored.file, track: stored.audioTrack });
			}
		}
		const inside = (words: SourceWord[], start: number, end: number) => words.filter((word) => {
			const middle = (word.start + word.end) / 2;
			return middle >= start - VERIFY_GAP / 2 && middle < end + VERIFY_GAP / 2;
		});
		const { words, model } = await verifyWords(layout.map(({ line }) => line.spans.map((span) => ({ ...files.get(span.mediaId)!, start: span.sourceStart, end: span.sourceEnd }))), signal);
		for (const { line, start, end } of layout) line.heard = verifyLine(line.said ?? "", inside(words, start, end));
		// A kept word not heard: heard once more with the audio around each piece, a word the cut clips is
		// told from one the recogniser leaves out anyway (short and unstressed). One more request, only then.
		const unsure = layout.filter(({ line }) => line.heard?.missing?.length).map(({ line }) => ({
			line, pieces: line.spans.map((span) => {
				const length = audio.get(span.mediaId)?.duration;
				return { ...files.get(span.mediaId)!, start: roundTime(Math.max(0, span.sourceStart - VERIFY_CONTEXT)),
					end: roundTime(typeof length === "number" ? Math.min(length, span.sourceEnd + VERIFY_CONTEXT) : span.sourceEnd) };
			}),
		}));
		if (unsure.length) {
			const again = await verifyWords(unsure.map(({ pieces }) => pieces), signal);
			let time = 0;
			for (const { line, pieces } of unsure) {
				const length = pieces.reduce((sum, piece) => sum + piece.end - piece.start, 0);
				const heard = line.heard!;
				const { cut, unclear } = splitUnheard(heard.missing!, inside(again.words, time, time + length));
				if (cut.length) heard.missing = cut;
				else delete heard.missing;
				if (unclear.length) heard.unclear = unclear;
				time += length + VERIFY_GAP;
			}
		}
		verified = { model, lines: layout.length };
	}

	const check = plan.lines.flatMap((line) => {
		const reasons = [
			...(line.status === "missing" ? ["no reading found"] : []),
			...(line.status === "partial" ? [`incomplete: missing ${line.missing?.join(" ")}`] : []),
			...(line.status === "clean" && line.missing?.length ? [`words differ: ${line.missing.join(" ")}`] : []),
			...(line.repeats?.length ? [`cut a repeat: ${line.repeats.join("; ")}`] : []),
			...(line.unworded?.length ? [`sound without words at ${line.unworded.map((piece) => `${piece.at} s`).join(", ")} (a cut-off restart?)`] : []),
			...loudnessReasons(line.loudness, target),
			...heardReasons(line),
		];
		return reasons.length ? [{ code: line.code, reasons }] : [];
	});
	// Notes to listen through, in place of the last plan's (the agent's own, when the person has not answered them).
	let notes = 0;
	if (!request.noNotes) {
		const bookmarks = root.bookmarks ?? [];
		const ours = (bookmark: (typeof bookmarks)[number]) => bookmark.author === "agent" && bookmark.note?.startsWith(CLEAN_TAKES_NOTE) &&
			!bookmark.replies?.some((reply) => reply.author !== "agent");
		const rate: unknown = project.settings?.fps;
		const fps = typeof rate === "number" && rate > 0 ? rate
			: rate && typeof rate === "object" && "numerator" in rate && "denominator" in rate && typeof rate.numerator === "number" &&
				typeof rate.denominator === "number" && rate.numerator > 0 && rate.denominator > 0
				? frameRateToFloat({ numerator: rate.numerator, denominator: rate.denominator }) : 30;
		const added = cleanTakesNotes(plan.placements, check, { fps, taken: bookmarks.filter((bookmark) => !ours(bookmark)).map((bookmark) => bookmark.time / TICKS_PER_SECOND) });
		plan.ops.unshift(...bookmarks.filter(ours).map((bookmark) => ({ op: "delete-note", id: noteId(bookmark) })));
		plan.ops.push(...added);
		notes = added.length;
	}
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
		...(noisy.length && { noisyTakes: noisy }),
		...(keepBreaths && scan && { breaths: plan.lines.filter((line) => line.breath).length }),
		...(scan && target !== null && { loudness: { target, maxPeak: CLEAN_TAKES_PEAK, lines: plan.lines.filter((line) => line.loudness).length } }),
		...(verified && { verified }),
		...(!request.noNotes && { notes }),
		lineDetails: plan.lines, ops: plan.ops,
		next: "Check the listed lines by ear, then send ops with submit_draft (one Undo). The takes stay as they are; the clean lines go on their own track, each brought to the loudness target by its pieces' volume, with a timeline note over each line to check and at each splice.",
	};
	await atomicWrite(file, JSON.stringify(result, null, 1), signal);
	return result;
}
