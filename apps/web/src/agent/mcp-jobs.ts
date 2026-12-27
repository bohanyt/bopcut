import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseExportRequest } from "./export";
import type { launchBrowser } from "./hidden-browser";
import { fileInside } from "./inside";
import { renderFailed, runRender } from "./render-client";
import { parseFrameInput } from "./render-input";
import { waitingForRender } from "./render-timeout";
import { MAX_VOICE_TEXT, VOICE_NOT_SET_UP, voiceCommand, voiceName, type VoiceTool } from "./voice";
import { importRequested, requestedBundle } from "./bundle-import-server";
import type { DraftContext } from "./mcp-drafts";
import { type FolderUpdate, updateFromFolder } from "./update-folder-server";
import { separateCommand, separateName } from "./separate";
import { denoiseCommand, isDenoiseChoice } from "./denoise";
import { cutOutCharacter as cutOutCharacterOf, readArea, readPicked } from "./character-cutout";
import { cutoutCommand } from "./cutout";
import { isUpscaleFactor, upscaleCommand } from "./upscale";
import { imageTo3dCommand } from "./image-to-3d";
import { AUTO_RIG_MISSING, autoRigCommand } from "./auto-rig";
import { FILL_NAMES, isRemoveFill } from "@/editing/remove-area-fill";
import { removeAreaCommand } from "./remove-area";
import { reverseCommand } from "./reverse";
import { isStabilizeStrength, stabilizeCommand } from "./stabilize";
import { convertVideoCommand } from "./convert-video";
import { askForKey } from "@/transcription/key-request";
import { getStoredWords } from "@/transcription/stored-words-server";
import { type LinkTranscript, NEEDS_KEY, linkTranscript, linkTranscriptRequest, transcriptWords } from "@/transcription/link-transcript";
import { foldWord } from "@/media/find-moments/search";
import { packTranscript, sourceTranscript } from "./packed-transcript";
import { packMatches } from "./transcript-find";
import type { WordsOptions } from "@/transcription/hosted-words-server";
import type { Runner } from "@/retrieval/server";
import { act } from "./acting/act";
import { makeAnimation } from "./acting/make";
import { makeStory } from "./story/make";
import { hearSource, sourceOf } from "./story/source";
import { type JoinedRecording, joinRecordingCommand, PLANNED } from "./join-recording";

/**
 * Exports, frames, words, voices, voice separations, subject cutouts, upscales, removed areas, 3D models, skeletons, video conversions, bundle imports and updates from a folder of the MCP server run as jobs of this server. A tool starts one and answers
 * after a short wait, with the result or the job's ID, and get_job reads it later, so no call blocks for
 * minutes. Renders use the render route as the CLI does: an open editor tab renders, or a hidden browser
 * this server starts.
 */

type Args = Record<string, unknown>;
export type JobContext = {
	origin: string;
	workspace: string;
	/** AGENT_FILES_ROOT, where voices are saved. */
	filesRoot: string;
	/** The text-to-speech command (BOPENCUT_TTS), or the hosted voice of the key saved in Setup. */
	tts: VoiceTool | undefined;
	/** The voice separation command (BOPENCUT_SEPARATE). */
	separate: string | undefined;
	/** The subject cutout command (BOPENCUT_CUTOUT). */
	cutout: string | undefined;
	/** The upscaling command (BOPENCUT_UPSCALE). */
	upscale: string | undefined;
	/** The image to 3D command (BOPENCUT_IMAGE_TO_3D). */
	imageTo3d: string | undefined;
	/** The rigging command (BOPENCUT_AUTO_RIG). */
	autoRig: string | undefined;
	/** How words are heard: the server's speech-to-text service, unless a test stands in for it. */
	words?: Omit<WordsOptions, "workspace">;
	/** Runs yt-dlp and ffmpeg for read_link, in tests. */
	runner?: Runner;
	signal: AbortSignal;
	launch: typeof launchBrowser;
	/** How long export_video, get_frames and make_voice wait before they answer with the job's ID. */
	jobWaitMs: number;
	/**
	 * The draft tools for work that outlives its request: with a signal and a wait of its own. A job sends as itself
	 * (`as`): its drafts and the ones its agent sends beside it wait for each other, and neither replaces the other.
	 */
	drafts: (signal: AbortSignal, waitMs: number, job?: { as: string; onStays: (what: string) => void }) => DraftContext;
};
type Kind = "export" | "frames" | "words" | "link" | "voice" | "separate" | "denoise" | "cutout" | "upscale" | "remove" | "reverse" | "stabilize" | "model" | "rig" | "convert" | "join" | "import" | "update" | "animation" | "acting" | "story";
type Job = {
	id: string; kind: Kind; projectId: string | null; startedAt: number; finishedAt?: number; stage: string;
	status: "running" | "done" | "failed" | "cancelled"; result?: Record<string, unknown>; error?: string;
	controller: AbortController; finished: Promise<void>;
	/** cancel_job asked to stop an import: it ends cancelled if it stops, and done if its project was already made. */
	cancelRequested?: boolean;
	/** What it changed on the timeline, which stays when it is cancelled. */
	stays: string[];
};
export type JobAnswer = { value: Record<string, unknown>; isError?: boolean; pictures?: string[] };

const jobs = new Map<string, Job>();
const KEEP_FINISHED = 20;
/** A stage that has not moved on for this long stops the job, as the CLI's default --timeout does. */
const STALL_MS = 600_000;
export const MAX_JOB_WAIT_SECONDS = 50;
/** How long an update from a folder waits for the editor: it loads every new file first. */
const UPDATE_WAIT_MS = 30 * 60_000;
/** Frames also come back as pictures for the client to look at, up to this many and this size each. */
const MAX_PICTURES = 8;
const MAX_PICTURE_BYTES = 4 * 1024 * 1024;

function prune() {
	const finished = [...jobs.values()].filter((job) => job.finishedAt !== undefined).sort((a, b) => a.finishedAt! - b.finishedAt!);
	for (const job of finished.slice(0, Math.max(0, finished.length - KEEP_FINISHED))) jobs.delete(job.id);
}

/** Runs the work as a job: its stage, result or error stay readable by get_job. */
function track(kind: Kind, projectId: string | null, controller: AbortController, stage: string,
	work: (job: Job) => Promise<Record<string, unknown>>): Job {
	const job: Job = { id: `job-${randomUUID()}`, kind, projectId, startedAt: Date.now(), stage, status: "running", controller, finished: Promise.resolve(), stays: [] };
	job.finished = work(job).then((result) => {
		// A cancelled render, frames or voice stays cancelled even when its work came back.
		if (job.status !== "running") return;
		job.result = result;
		job.status = renderFailed(kind, result) ? "failed" : "done";
		if (job.status === "failed") job.error = String(result.error ?? "No requested frame could be rendered.");
	}, (error) => {
		if (job.status !== "running") return;
		const text = error instanceof Error ? error.message : String(error);
		if (job.cancelRequested) {
			job.status = "cancelled";
			// More than the cancel itself (what a stopped import could not delete) stays readable.
			const reason = job.controller.signal.reason;
			if (text !== (reason instanceof Error ? reason.message : String(reason))) job.error = text;
			return;
		}
		job.status = "failed";
		job.error = text;
	}).finally(() => {
		job.finishedAt = Date.now();
		prune();
	});
	jobs.set(job.id, job);
	return job;
}

async function startRender(kind: "export" | "frames", projectId: string, request: Args, context: JobContext): Promise<Job> {
	const controller = new AbortController();
	const target = new URL("/api/agent/cli/render", context.origin);
	target.searchParams.set("projectId", projectId);
	const response = await fetch(target, {
		method: "POST", cache: "no-store", redirect: "error", signal: controller.signal,
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ command: kind, request, timeoutMs: STALL_MS }),
	}).catch(() => {
		throw new Error(`Cannot reach the render route of the editor at ${context.origin}.`);
	});
	if (!response.ok || !response.body) {
		const body = await response.json().catch(() => null);
		throw new Error(body?.error ?? `The editor answered ${response.status}.`);
	}
	return track(kind, projectId, controller, waitingForRender, (job) => runRender(response, {
		signal: controller.signal, timeoutMs: STALL_MS, launch: context.launch,
		progress: (stage) => { job.stage = stage; },
	}));
}

async function waitFor(job: Job, ms: number, signal: AbortSignal) {
	if (ms > 0) await Promise.race([job.finished, sleep(ms, undefined, { signal }).catch(() => {})]);
}

/** A path of a result, relative to its folder, as an absolute path for the client to open. */
const absolute = (root: string, file: unknown) => typeof file === "string" ? path.resolve(root, ...file.split("/")) : null;

async function describe(job: Job, { workspace, filesRoot }: JobContext): Promise<JobAnswer> {
	const value: Args = {
		jobId: job.id, kind: job.kind, projectId: job.projectId, status: job.status, stage: job.stage,
		seconds: Math.round(((job.finishedAt ?? Date.now()) - job.startedAt) / 1000),
	};
	const result = job.result;
	if (job.status === "running") {
		value.message = `The ${job.kind} job is ${job.stage}. Call get_job with this jobId for its result.`;
		return { value };
	}
	if (result) value.result = result;
	if (job.status !== "done" || !result) {
		value.message = job.status === "cancelled" ? ["The job was cancelled.", ...(job.error ? [job.error] : []), ...job.stays].join(" ") : `The job failed: ${job.error}`;
		return { value, isError: job.status === "failed" };
	}
	if (job.kind === "export") {
		value.path = absolute(workspace, result.file);
		const subtitles = typeof result.subtitles === "string" ? ` Subtitles: ${absolute(workspace, result.subtitles)}.` : typeof result.subtitlesNote === "string" ? ` ${result.subtitlesNote}` : "";
		const light = Array.isArray(result.lightMedia) && result.lightMedia.length > 0
			? ` Shown in their light copy, as their full quality was not in yet: ${result.lightMedia.join(", ")}. Export again once it is, or tell the person.` : "";
		const empty = typeof result.emptyStart === "number" ? ` Its first ${result.emptyStart} s show nothing: unless that is meant, export again with start: ${result.emptyStart}.` : "";
		value.message = `Exported ${value.path}.${subtitles}${light}${empty}${typeof result.warning === "string" ? ` ${result.warning}` : ""}`;
		return { value };
	}
	if (job.kind === "import") {
		value.message = `The bundle is the project ${String(result.projectId)} (${String(result.name)}). Pass this projectId to the other tools.`;
		return { value };
	}
	if (job.kind === "update") {
		const { replaced, unchanged, added, unsure, failed, recordings, script, waiting, staged } = result as FolderUpdate;
		const count = (files: unknown[], what: string) => files.length ? [`${files.length} ${what}`] : [];
		value.message = `${[`${replaced.length} replaced`, `${unchanged.length} unchanged`, ...count(added, "not in the project yet (place them with submit_draft)"), ...count(unsure, "unsure (the project has several files of that name)"), ...count(failed, "failed")].join(", ")}. ` +
			`${recordings ? `${recordings === 1 ? "The recording" : `The ${recordings} recordings`} made in the editor ${recordings === 1 ? "was" : "were"} not touched.` : ""}${script ? ` Script: ${script.state}.` : ""}${staged ? " The person reviews the change in the editor first." : ""}${waiting ? ` ${waiting.message}` : ""}`.trim();
		return { value };
	}
	if (job.kind === "animation") {
		const { times } = result.look as { times: number[] };
		value.message = `The animation is on the timeline of ${String(result.projectId)}: ${String(result.seconds)} s in ${String(result.scenes)} ${result.scenes === 1 ? "scene" : "scenes"}. ` +
			`Look at it: get_frames with times ${JSON.stringify(times)}. To change something, call make_animation again with this projectId, the same name and the whole description: it takes the place of this one.` +
			`${Array.isArray(result.check) ? " check says what looks wrong in it, and when: put that right first." : ""}`;
		return { value };
	}
	if (job.kind === "story") {
		const need = result.need as unknown[] | undefined;
		value.message = `The story is on the timeline of ${String(result.projectId)}: ${String(result.seconds)} s. Look at it: get_frames with times ${JSON.stringify((result.look as { times: number[] }).times)}. ` +
			`To change something, call make_story again with this projectId, the same name and the whole plan: it takes the place of this one, and changes by hand stay.${need ? ` ${need.length === 1 ? "One picture is" : `${need.length} pictures are`} still to be found (need): give them a file, or ask the person.` : ""}`;
		return { value };
	}
	if (job.kind === "acting") {
		value.message = `${(result.acting as string[]).join(", ")} act in ${String(result.scene)} now. Look at it: get_frames with times ${JSON.stringify((result.look as { times: number[] }).times)}. To change something, call act again with everything they do: they act anew. ` +
			`One Undo takes it back.${Array.isArray(result.check) ? " check says what looks wrong in it, and when: put that right first." : ""}`;
		return { value };
	}
	if (job.kind === "words") {
		if (result.file) return { value };
		value.message = result.already
			? `${String(result.media)} already has its words (${String(result.words)}). Pass again: true to have them heard again.`
			: !result.words ? `Nobody speaks in ${String(result.media)}, as far as the service could hear.`
			: `${String(result.media)} has its ${String(result.words)} words now. Read or search them with read_transcript and its media.`;
		return { value };
	}
	if (job.kind === "link") {
		value.message = `${result.origin === "heard" ? "Heard by the speech-to-text service." : result.origin === "auto" ? "Automatic captions: their times can be off by a few seconds, so look at frames or listen before cutting." : "The video's own captions."} ` +
			"Take a part with a submit_draft add op whose asset is {url, start, end}, in the same seconds.";
		return { value };
	}
	if (job.kind === "voice") {
		value.path = absolute(filesRoot, result.path);
		value.message = `Saved ${value.path} (${String(result.duration)} s). Its asset goes into a submit_draft add op as it is.`;
		return { value };
	}
	if (job.kind === "separate") {
		value.paths = { voice: absolute(filesRoot, result.voice), background: absolute(filesRoot, result.background) };
		value.message = `Saved the voice and the background of ${String(result.start)}-${String(result.end)} s of ${String(result.source)} (second 0 of each is ${String(result.start)} s of the source). ` +
			"Their assets go into submit_draft add ops as they are." +
			(result.by === "pauses" ? " Made without a model: some music stays under the voice, most of all music that never comes back in a pause." : "");
		return { value };
	}
	if (job.kind === "denoise") {
		value.path = absolute(filesRoot, result.denoised);
		const noise = result.noise as { start: number; end: number } | null;
		const delay = result.delay as number | null | undefined;
		value.message = `Saved ${String(result.start)}-${String(result.end)} s of ${String(result.source)} with less noise (${String(result.strength)}; second 0 is ${String(result.start)} s of the source), ` +
			(result.strength === "ai"
				? (typeof delay === "number"
					? `with the voice model; its sound came ${Math.abs(delay)} s ${delay < 0 ? "early" : "late"} and was lined up. `
					: "with the voice model; its sound did not match the range clearly enough to line up, so it is kept as it came: listen for an echo. ")
				: noise ? `learning the noise from ${noise.start}-${noise.end} s of the range. ` : "with no pause to learn the noise from, so it followed the noise as it went (pass noiseStart and noiseEnd for a stretch with only noise). ") +
			"Its asset goes into a submit_draft add op as it is, in place of the clip's own sound.";
		return { value };
	}
	if (job.kind === "cutout") {
		value.path = absolute(filesRoot, result.cutout);
		value.message = (typeof result.start === "number"
			? `Saved the cutout of ${String(result.start)}-${String(result.end)} s of ${String(result.source)} (second 0 is ${String(result.start)} s of the source). `
			: `Saved the cutout of ${String(result.source)}, a picture of ${String(result.width)}x${String(result.height)} with a transparent background. `) +
			"Its asset goes into a submit_draft add op as it is, on a track above the clip it was cut from.";
		return { value };
	}
	if (job.kind === "upscale") {
		value.path = absolute(filesRoot, result.upscaled);
		const size = `${String(result.width)}x${String(result.height)}`;
		value.message = (typeof result.start === "number"
			? `Saved ${String(result.start)}-${String(result.end)} s of ${String(result.source)} ${String(result.scale)}x as large, at ${size} (second 0 is ${String(result.start)} s of the source). ` +
				`Its asset goes into a submit_draft add op as it is: a clip that played the source from trimStart T plays it from T minus ${String(result.start)}.`
			: `Saved ${String(result.source)} ${String(result.scale)}x as large, at ${size}. Its asset goes into a submit_draft add op as it is.`);
		return { value };
	}
	if (job.kind === "stabilize") {
		value.path = absolute(filesRoot, result.stabilized);
		const how = `${String(result.strength)}, ${result.crop ? "zoomed in to hide the edges" : "the whole picture"}${result.method === "deshake" ? ", with deshake: this FFmpeg has no vid.stab" : ""}`;
		value.message = `Saved ${String(result.start)}-${String(result.end)} s of ${String(result.source)} steadier (${how}; second 0 is ${String(result.start)} s of the source). ` +
			`Its asset goes into a submit_draft add op as it is: a clip that played the source from trimStart T plays it from T minus ${String(result.start)}.`;
		return { value };
	}
	if (job.kind === "reverse") {
		value.path = absolute(filesRoot, result.reversed);
		value.message = `Saved ${String(result.start)}-${String(result.end)} s of ${String(result.source)} backwards${result.sound ? ", its sound too" : ", without sound"} (second 0 is ${String(result.end)} s of the source). ` +
			`Its asset goes into a submit_draft add op as it is: a clip that played the source from trimStart T for D seconds plays the reversed file from trimStart ${String(result.end)} minus T minus D.`;
		return { value };
	}
	if (job.kind === "remove") {
		value.path = absolute(filesRoot, result.cleaned);
		const area = result.area as { x: number; y: number; width: number; height: number };
		const where = `${area.width}x${area.height} at ${area.x},${area.y} (${String(result.fill)})`;
		const moving = result.steady === false ? " The picture around the area moves, so the camera does not stand still: the background does not fit there. Use another fill." : "";
		if (result.preview) {
			value.message = `Saved the background that would go in the area ${where} of ${String(result.source)}. Look at it, then run it again without preview.${moving}`;
			return { value };
		}
		value.message = (typeof result.start === "number"
			? `Saved ${String(result.start)}-${String(result.end)} s of ${String(result.source)} with the area ${where} removed (second 0 is ${String(result.start)} s of the source). ` +
				`Its asset goes into a submit_draft add op as it is: a clip that played the source from trimStart T plays it from T minus ${String(result.start)}.`
			: `Saved ${String(result.source)} with the area ${where} removed. Its asset goes into a submit_draft add op as it is.`) + moving;
		return { value };
	}
	if (job.kind === "model") {
		value.path = absolute(filesRoot, result.model);
		value.message = `Saved a 3D model of ${String(result.source)}${typeof result.at === "number" ? ` (its frame at ${result.at} s)` : ""}. ` +
			"Its asset (type model) goes into a submit_draft add op as it is, with model3d params to turn, light and place it.";
		return { value };
	}
	if (job.kind === "rig") {
		value.path = absolute(filesRoot, result.model);
		value.message = `Saved ${String(result.source)} with a skeleton of ${String(result.bones)} ${result.bones === 1 ? "bone" : "bones"}. ` +
			"Its asset (type model) goes into a submit_draft add op as it is, and each name in boneNames is a part of the clip to pose and keyframe.";
		return { value };
	}
	if (job.kind === "convert") {
		value.path = absolute(filesRoot, result.path);
		const codec = result.codec ? ` (${String(result.codec)})` : "";
		value.message = (result.converted
			? `Converted ${String(result.source)}${codec} to ${String(result.path)}${result.hadAlpha ? ", keeping its transparency" : ""}. `
			: `${String(result.path)} is a conversion of ${String(result.source)} newer than it, so nothing was converted (pass replace: true to convert again). `) +
			"Its asset goes into a submit_draft add op as it is, in place of the source.";
		return { value };
	}
	if (job.kind === "join") {
		const recordings = (Array.isArray(result.recordings) ? result.recordings : []) as JoinedRecording[];
		const joined = recordings.filter((recording) => recording.joined);
		value.paths = joined.map((recording) => absolute(filesRoot, recording.path));
		const said = recordings.map((recording) => recording.joined
			? `${recording.parts[0]} and ${recording.parts.length - 1} more ${recording.converted ? "joined" : "were already joined"} as ${String(recording.path)}` +
				`${recording.realTime ? ` in real time (${recording.gaps} gaps filled)` : " back to back"}`
			: `${recording.parts[0]} and ${recording.parts.length - 1} more not joined: ${String(recording.reason)}`);
		const found = recordings.map((recording) => `${recording.parts[0]} and ${recording.parts.length - 1} more by ${recording.timing}, ` +
			(recording.reason === PLANNED ? `${recording.realTime ? "in real time" : "back to back"} (${recording.gaps} gaps)` : `not joined: ${String(recording.reason)}`));
		value.message = (!recordings.length ? "No files form a split recording, so nothing was joined. "
			: result.plan ? `Found ${recordings.length} recording(s): ${found.join("; ")}. Nothing was written. ` : `${said.join(". ")}. `) +
			(joined.length ? "Each joined asset goes into a submit_draft add op as it is, in place of its parts." : "");
		return { value };
	}
	const files = Array.isArray(result.files) ? result.files.filter((file): file is string => typeof file === "string") : [];
	value.paths = files.map((file) => absolute(workspace, file));
	const errors = Array.isArray(result.errors) ? result.errors.length : 0;
	const rendered = `Rendered ${files.length} frame${files.length === 1 ? "" : "s"}${errors ? `; ${errors} could not be rendered (see result.errors)` : ""}. `;
	const warning = typeof result.warning === "string" ? ` ${result.warning}` : "";
	// A PNG is a file to keep, at full size: looking at it costs far more than at a small JPEG of the same frame.
	if (files[0]?.endsWith(".png")) {
		value.message = `${rendered}Saved as PNG at paths, not attached: ask for the same frame without format to look at it.${warning}`;
		return { value };
	}
	const pictures: string[] = [];
	for (const file of files.slice(0, MAX_PICTURES)) {
		const found = await fileInside(workspace, ...file.split("/")).catch(() => null);
		const stat = found && await fs.stat(found).catch(() => null);
		if (found && stat && stat.size <= MAX_PICTURE_BYTES) pictures.push((await fs.readFile(found)).toString("base64"));
	}
	value.message = rendered +
		(pictures.length < files.length ? `The first ${pictures.length} are attached as pictures.` : "They are attached as pictures.") + warning;
	return { value, pictures };
}

/**
 * MCP renders from the saved project, which has no earlier states: a `state` or `compare` is refused rather
 * than dropped, so the timeline as it is now is never taken for another state. null counts as not sent.
 */
function refuseEarlierStates(tool: "get_frames" | "export_video", args: Args): void {
	const sent = (["state", "compare"] as const).filter((name) => args[name] != null);
	if (!sent.length) return;
	const named = sent.join(" and ");
	throw new Error(tool === "get_frames"
		? `get_frames renders the timeline as it is now, so ${named} cannot be used here. Earlier or before/after frames come from an open editor tab: ` +
			"write frames-request.json in the workspace and read frames-result.json (Notes and frames in the agent guide)."
		: `export_video exports the timeline as it is now and cannot export an earlier or before/after state: leave ${named} out. ` +
			"To look at an earlier state, ask an open editor tab for frames with frames-request.json (Notes and frames in the agent guide).");
}

export async function exportVideo(args: Args, projectId: string, context: JobContext): Promise<JobAnswer> {
	refuseEarlierStates("export_video", args);
	const parsed = parseExportRequest({ rev: "mcp", name: args.name, format: args.format, quality: args.quality, fps: args.fps, allowMissing: args.allowMissing,
		size: args.size, bitrate: args.bitrate, loudness: args.loudness, preview: args.preview, sceneId: args.sceneId, start: args.start, end: args.end, gif: args.gif, subtitles: args.subtitles, pace: args.pace });
	if (!parsed || typeof parsed === "string") throw new Error(parsed ?? "Invalid export.");
	const { rev: _rev, ...request } = parsed;
	const job = await startRender("export", projectId, request, context);
	await waitFor(job, context.jobWaitMs, context.signal);
	return describe(job, context);
}

export async function renderFrames(args: Args, projectId: string, context: JobContext): Promise<JobAnswer> {
	refuseEarlierStates("get_frames", args);
	const request = parseFrameInput({ times: args.times, elements: args.elements, noteId: args.noteId, sceneId: args.sceneId,
		width: args.width, area: args.area, angles: args.angles, format: args.format, transparent: args.transparent, allowMissing: args.allowMissing });
	const job = await startRender("frames", projectId, request, context);
	await waitFor(job, context.jobWaitMs, context.signal);
	return describe(job, context);
}

/** What is said in a file of the media folder that is in no project yet, or in a part of it, as read_link gives it. */
export async function getFileWords({ file, from, to, projectId, media, ...rest }: Args, context: JobContext): Promise<JobAnswer> {
	const time = (value: unknown) => value === undefined || (typeof value === "number" && Number.isFinite(value) && value >= 0);
	if (typeof file !== "string" || !file.trim()) throw new Error("Pass file as a path from find_media.");
	if (media !== undefined || Object.keys(rest).length) throw new Error(`file goes with from and to only: leave out ${[...(media !== undefined ? ["media"] : []), ...Object.keys(rest)].join(", ")}.`);
	if (!time(from) || !time(to)) throw new Error("Pass from and to as seconds of the file.");
	const controller = new AbortController(), { signal } = controller;
	const job = track("words", typeof projectId === "string" ? projectId : null, controller, "hearing the words", async () => {
		const source = await sourceOf(file, null, { filesRoot: context.filesRoot, signal });
		if (source.type === "image") throw new Error(`${file} is a picture: nobody speaks in it.`);
		if (!source.seconds) throw new Error(`How long ${file} is cannot be read.`);
		const start = (from as number | undefined) ?? 0, end = Math.min(source.seconds, (to as number | undefined) ?? Infinity);
		if (end <= start) throw new Error(`${file} is ${source.seconds.toFixed(1)} s long: nothing lies between ${start} and ${String(to ?? end)}.`);
		const { words, key, failed } = await hearSource(source, { from: start, to: end }, { ...context, signal });
		if (!words) throw new Error(key ?? `The words of ${file} could not be heard: ${failed}`);
		const clip = sourceTranscript({ id: file, name: source.name, duration: source.seconds, words: words.map((word) => ({ ...word, start: word.start + start, end: word.end + start })) });
		return { file, seconds: Math.round(source.seconds * 10) / 10, words: words.length, text: words.length ? packTranscript([clip], "source", clip.end, { from: start, to: end }) : "Nobody speaks there, as far as could be heard." };
	});
	await waitFor(job, context.jobWaitMs, context.signal);
	return describe(job, context);
}

/** Gets the words of a recording and stores them with it (see getStoredWords); its stage names the part being heard. */
export async function getWords(args: Args, projectId: string, context: JobContext): Promise<JobAnswer> {
	const controller = new AbortController();
	const job = track("words", projectId, controller, "hearing the words", (running) => getStoredWords({
		projectId, media: args.media, language: args.language, again: args.again, signal: controller.signal, onStage: (stage) => { running.stage = stage; },
	}, { ...context.words, workspace: context.workspace }));
	await waitFor(job, context.jobWaitMs, context.signal);
	return describe(job, context);
}

const CHAT_BYTES = 12_000;

/** A chat as lines: its busiest moments, or its messages (those with `find`) up to a size. */
function chatText(cues: LinkTranscript["cues"], find: unknown): string {
	const seconds = (value: number) => String(Math.round(value * 10) / 10);
	const wanted = typeof find === "string" ? find.split(/\s+/).map(foldWord).filter(Boolean) : [];
	const lines = cues.filter(({ text }) => {
		if (!wanted.length) return true;
		const said = text.split(/\s+/).map(foldWord);
		return wanted.every((word) => said.includes(word));
	}).map(({ start, end, people, times, text }) => (people ? `${seconds(start)}-${seconds(end)} ${people} people (${times}x usual): ${text}` : `${seconds(start)} ${text}`));
	if (!lines.length) return wanted.length ? "No message has these words." : cues.length || find !== undefined ? "Nothing was written there." : "No moment stands out: the chat was even. Read a part with from and to.";
	let size = 0, shown = 0;
	while (shown < lines.length && (size += Buffer.byteLength(lines[shown]) + 1) <= CHAT_BYTES) shown++;
	const left = lines.length - shown;
	return [...lines.slice(0, shown), ...(left ? [`${left} more: read on with from ${lines[shown].split(" ")[0]}`] : [])].join("\n");
}

/** What is said in an online video or a running stream (see linkTranscript), as read_transcript gives a file's words. */
export async function readLink(args: Args, context: JobContext): Promise<JobAnswer> {
	const { find, from, to } = args;
	// Words are looked for in all of a chat, not only in its busiest moments.
	const request = linkTranscriptRequest({ ...args, start: from ?? (args.chat === true && find !== undefined ? 0 : undefined), end: to });
	if ("error" in request) throw new Error(request.error);
	if (find !== undefined && (typeof find !== "string" || find.length > 200 || !find.split(/\s+/).some(foldWord))) throw new Error("Pass find as the words to look for, at most 200 characters.");
	const controller = new AbortController();
	const job = track("link", request.projectId ?? null, controller, "reading the link", async (running) => {
		const read = await linkTranscript(request, {
			env: context.words?.env, encode: context.words?.encode, hearImpl: context.words?.fetchImpl, runner: context.runner,
			workspace: context.workspace, filesRoot: context.filesRoot, signal: controller.signal, progress: (stage) => { running.stage = stage; },
		}).catch((error: unknown) => {
			throw error instanceof Error && error.message === NEEDS_KEY ? askForKey() : error;
		});
		if (read.origin === "chat") {
			return { title: read.source.title ?? read.source.pageUrl, url: read.source.pageUrl, origin: read.origin, ...(read.source.duration && { duration: read.source.duration }), text: chatText(read.cues, find) };
		}
		const words = transcriptWords(read), name = read.source.title ?? read.source.pageUrl;
		const range = request.range && { from: request.range.start, to: request.range.end };
		const clip = sourceTranscript({ id: read.source.id, name, words });
		return {
			title: name, url: read.source.pageUrl, origin: read.origin, ...(read.live && { live: true }), ...(read.origin === "heard" && read.coverage[0]),
			...(read.source.duration && { duration: read.source.duration }),
			text: find === undefined ? packTranscript([clip], "source", clip.end, range) : packMatches({ name, words, query: find, end: clip.end, ...range }),
		};
	});
	await waitFor(job, context.jobWaitMs, context.signal);
	return describe(job, context);
}

/** A voice that takes longer than the CLI's default --timeout is stopped; the previous take stays. */
const VOICE_TIMEOUT_MS = 600_000;

export async function makeVoice(args: Args, context: JobContext): Promise<JobAnswer> {
	const { name, text, replace, voice, style, speed } = args;
	if (typeof name !== "string" || !voiceName.test(name)) throw new Error("Pass a name of 1 to 64 letters, digits, - or _.");
	if (typeof text !== "string" || !text.trim()) throw new Error("Pass the words to speak as text.");
	if (text.length > MAX_VOICE_TEXT) throw new Error(`The text is longer than ${MAX_VOICE_TEXT} characters. Split it into parts.`);
	if (replace !== undefined && typeof replace !== "boolean") throw new Error("Pass replace as true or false.");
	if (voice !== undefined && typeof voice !== "string") throw new Error("Pass voice as a name, such as Kore.");
	if (style !== undefined && typeof style !== "string") throw new Error("Pass style as words, such as \"calm and slow\".");
	if (speed !== undefined && typeof speed !== "number") throw new Error("Pass speed as a number, such as 1.1.");
	if (!context.tts || (typeof context.tts === "string" && !context.tts.trim())) throw new Error(VOICE_NOT_SET_UP);
	if (replace !== true && await fs.lstat(path.join(context.filesRoot, "voice", `${name}.wav`)).then(() => true, () => false)) {
		throw new Error(`voice/${name}.wav already exists. Pass replace: true to make it again, or choose another name.`);
	}
	const controller = new AbortController();
	const deadline = AbortSignal.timeout(VOICE_TIMEOUT_MS);
	const job = track("voice", null, controller, "speaking", async () => {
		try {
			return await voiceCommand({ name, text, replace: replace === true, voice, style, speed }, context.filesRoot,
				AbortSignal.any([controller.signal, deadline]), context.tts);
		} catch (error) {
			if (deadline.aborted) throw new Error(`Timed out after ${VOICE_TIMEOUT_MS / 1000} s while making the voice; the previous file is unchanged.`);
			throw error;
		}
	});
	await waitFor(job, context.jobWaitMs, context.signal);
	return describe(job, context);
}

/** A separation, a noise reduction, a cutout, a 3D model or a skeleton that takes longer than the CLI's default --timeout is stopped; earlier files stay. */
const RANGE_TOOL_TIMEOUT_MS = 1_800_000;
/** An upscale runs a model on every frame, so the CLI gives it an hour. */
const UPSCALE_TIMEOUT_MS = 3_600_000;
/** Removing an area encodes every frame again, so the CLI gives it an hour too. */
const REMOVE_TIMEOUT_MS = 3_600_000;
const RANGE_TOOLS = {
	separate: { stage: "separating", doing: "separating the voice", run: separateCommand },
	cutout: { stage: "cutting out", doing: "cutting out the subject", missing: "Set BOPENCUT_CUTOUT to a subject cutout command first (see AGENT.md, subject cutout).", run: cutoutCommand },
};

export const separateVoice = (args: Args, context: JobContext) => {
	const input = rangeInput(args);
	const tool = RANGE_TOOLS.separate;
	return rangeJob("separate", input, tool.stage, tool.doing, (signal) => tool.run(input, context.filesRoot, signal, { setting: context.separate ?? "" }), context);
};
export const cutOutSubject = (args: Args, context: JobContext) => {
	const input = rangeInput(args);
	const tool = RANGE_TOOLS.cutout;
	const setting = context.cutout;
	if (!setting?.trim()) throw new Error(tool.missing);
	return rangeJob("cutout", input, tool.stage, tool.doing, (signal) => tool.run(input, context.filesRoot, signal, { setting }), context);
};

/** cut_out_character: the hidden browser runs the model, so it needs no setting; a slow graphics card gets an hour. */
export const cutOutCharacter = (args: Args, context: JobContext) => {
	const range = rangeInput(args), area = readArea(args.area);
	readPicked(args.at, { ...range, area });
	const input = { ...range, area, at: args.at as number | undefined };
	return rangeJob("cutout", input, "cutting out", "cutting out the character",
		(signal, says) => cutOutCharacterOf(input, context.filesRoot, signal, { origin: context.origin, launch: context.launch, stage: says }), context, UPSCALE_TIMEOUT_MS);
};

export const upscaleClip = (args: Args, context: JobContext) => {
	const input = rangeInput(args);
	const { scale } = args;
	if (scale !== undefined && !isUpscaleFactor(scale)) throw new Error("Pass scale as 2 or 4.");
	const setting = context.upscale;
	if (!setting?.trim()) throw new Error("Set BOPENCUT_UPSCALE to an upscaling command first (see AGENT.md, upscaling).");
	return rangeJob("upscale", input, "upscaling", "upscaling",
		(signal) => upscaleCommand({ ...input, ...(scale !== undefined && { scale }) }, context.filesRoot, signal, { setting }), context, UPSCALE_TIMEOUT_MS);
};

/** remove_area: FFmpeg's own filters, so it needs no setting. */
export const removeArea = (args: Args, context: JobContext) => {
	const input = rangeInput(args);
	const { x, y, width, height, fill, preview, follow } = args;
	const area = { x, y, width, height };
	for (const [key, value] of Object.entries(area)) {
		if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`Pass ${key} in pixels of the picture as it shows.`);
	}
	if (fill !== undefined && !isRemoveFill(fill)) throw new Error(`Pass fill as ${FILL_NAMES}.`);
	if (preview !== undefined && typeof preview !== "boolean") throw new Error("Pass preview as true or false.");
	if (follow !== undefined && (typeof follow !== "number" || !(follow >= 0))) throw new Error("Pass follow in seconds of the source.");
	return rangeJob("remove", input, "removing the area", "removing the area",
		(signal) => removeAreaCommand({ ...input, area: area as { x: number; y: number; width: number; height: number }, ...(fill !== undefined && { fill }), ...(preview === true && { preview }), ...(follow !== undefined && { follow }) }, context.filesRoot, signal),
		context, REMOVE_TIMEOUT_MS);
};

/** reverse_clip: FFmpeg writes every frame again, backwards, so it gets an hour too. */
export const reverseClip = (args: Args, context: JobContext) => {
	const input = rangeInput(args);
	const { sound } = args;
	if (sound !== undefined && typeof sound !== "boolean") throw new Error("Pass sound as true or false.");
	return rangeJob("reverse", input, "reversing", "reversing the clip",
		(signal) => reverseCommand({ ...input, ...(sound === false && { sound }) }, context.filesRoot, signal), context, REMOVE_TIMEOUT_MS);
};

/** stabilize_clip: FFmpeg reads every frame twice and writes it again, so it gets an hour too. */
export const stabilizeClip = (args: Args, context: JobContext) => {
	const input = rangeInput(args);
	const { strength, crop } = args;
	if (strength !== undefined && !isStabilizeStrength(strength)) throw new Error("Pass strength as light, medium or strong.");
	if (crop !== undefined && typeof crop !== "boolean") throw new Error("Pass crop as true or false.");
	return rangeJob("stabilize", input, "stabilizing", "steadying the clip",
		(signal) => stabilizeCommand({ ...input, ...(strength !== undefined && { strength }), ...(crop === false && { crop }) }, context.filesRoot, signal), context, REMOVE_TIMEOUT_MS);
};

/** image_to_3d: a picture, or a video's frame (`at`), to a GLB. */
export const imageTo3d = (args: Args, context: JobContext) => {
	const input = sourceInput(args);
	const { at } = args;
	if (at !== undefined && (typeof at !== "number" || !Number.isFinite(at) || at < 0)) throw new Error("Pass at in seconds of the video, from 0.");
	const setting = context.imageTo3d;
	if (!setting?.trim()) throw new Error("Set BOPENCUT_IMAGE_TO_3D to an image to 3D command first (see AGENT.md, 3D models from a picture).");
	return rangeJob("model", input, "making the model", "making the model",
		(signal) => imageTo3dCommand({ ...input, ...(typeof at === "number" && { at }) }, context.filesRoot, signal, { setting }), context);
};

/** rig_model: a 3D model without bones to a GLB with a skeleton. */
export const rigModel = (args: Args, context: JobContext) => {
	const input = sourceInput(args);
	const setting = context.autoRig;
	if (!setting?.trim()) throw new Error(AUTO_RIG_MISSING);
	return rangeJob("rig", input, "adding the skeleton", "adding the skeleton",
		(signal) => autoRigCommand(input, context.filesRoot, signal, { setting }), context);
};

/** reduce_noise: FFmpeg's own noise reduction, so it needs no setting; the "ai" strength runs BOPENCUT_DENOISE_AI. */
export const reduceNoise = (args: Args, context: JobContext) => {
	const input = rangeInput(args);
	const { strength, noiseStart, noiseEnd } = args;
	if (strength !== undefined && !isDenoiseChoice(strength)) throw new Error("Pass strength as light, medium, strong or ai.");
	for (const [key, value] of [["noiseStart", noiseStart], ["noiseEnd", noiseEnd]] as const) {
		if (value !== undefined && (typeof value !== "number" || !Number.isFinite(value))) throw new Error(`Pass ${key} in seconds from the range's start.`);
	}
	const full = { ...input, ...(strength !== undefined && { strength }), ...(typeof noiseStart === "number" && { noiseStart }), ...(typeof noiseEnd === "number" && { noiseEnd }) };
	return rangeJob("denoise", input, "reducing noise", "reducing the noise", (signal) => denoiseCommand(full, context.filesRoot, signal), context);
};

type SourceInput = { name: string; file?: string; projectId?: string; media?: string; replace: boolean };
type RangeInput = SourceInput & { start?: number; end?: number };

/** The name, the file or project media, and replace of a tool that makes a file from a source (all but the range). */
function sourceInput(args: Args): SourceInput {
	const { name, path: file, projectId, media, replace } = args;
	if (typeof name !== "string" || !separateName.test(name)) throw new Error("Pass a name of 1 to 64 letters, digits, - or _.");
	if ((file === undefined) === (media === undefined) || (file !== undefined && typeof file !== "string") ||
		(media !== undefined && (typeof media !== "string" || typeof projectId !== "string"))) {
		throw new Error("Pass a path under the agent files folder, or a projectId with media (a media name or ID).");
	}
	if (replace !== undefined && typeof replace !== "boolean") throw new Error("Pass replace as true or false.");
	return { name, ...(typeof file === "string" && { file }), ...(typeof media === "string" && { projectId: projectId as string, media }), replace: replace === true };
}

/** The arguments of a tool that reads a range of a file or a project's media (separate_voice, reduce_noise, cut_out_subject, upscale_clip). */
function rangeInput(args: Args): RangeInput {
	const input = sourceInput(args);
	const { start, end } = args;
	for (const [key, value] of [["start", start], ["end", end]] as const) {
		if (value !== undefined && (typeof value !== "number" || !Number.isFinite(value))) throw new Error(`Pass ${key} in seconds of the source.`);
	}
	return { ...input, ...(typeof start === "number" && { start }), ...(typeof end === "number" && { end }) };
}

/** Runs a tool on a source as a job; one that takes longer than the CLI's default --timeout is stopped, and earlier files stay. */
async function rangeJob(kind: "separate" | "denoise" | "cutout" | "upscale" | "remove" | "reverse" | "stabilize" | "model" | "rig", input: SourceInput, stage: string, doing: string,
	run: (signal: AbortSignal, says: (stage: string) => void) => Promise<Record<string, unknown>>, context: JobContext, timeoutMs = RANGE_TOOL_TIMEOUT_MS): Promise<JobAnswer> {
	const controller = new AbortController();
	const deadline = AbortSignal.timeout(timeoutMs);
	const job = track(kind, input.media !== undefined ? input.projectId ?? null : null, controller, stage, async (running) => {
		try {
			return await run(AbortSignal.any([controller.signal, deadline]), (now) => { running.stage = now; });
		} catch (error) {
			if (deadline.aborted) throw new Error(`Timed out after ${timeoutMs / 1000} s while ${doing}; earlier files are unchanged.`);
			throw error;
		}
	});
	await waitFor(job, context.jobWaitMs, context.signal);
	return describe(job, context);
}

/**
 * Converts a video under AGENT_FILES_ROOT that the browser cannot decode into one it can, next to it (see
 * convert-video). Its stage gives the share encoded; the encode stops after BOPENCUT_CONVERT_MAX_MINUTES.
 */
export async function convertVideoJob(args: Args, context: JobContext): Promise<JobAnswer> {
	const { path: file, replace } = args;
	if (typeof file !== "string" || !file.trim()) throw new Error("Pass the path of a video under the agent files folder.");
	if (replace !== undefined && typeof replace !== "boolean") throw new Error("Pass replace as true or false.");
	const controller = new AbortController();
	const job = track("convert", null, controller, "converting", (running) => convertVideoCommand({ file, replace: replace === true }, context.filesRoot, controller.signal, {
		onProgress: (fraction) => { running.stage = `converting (${Math.floor(fraction * 100)}%)`; },
		onStage: (stage) => { running.stage = stage === "waiting" ? "waiting for another conversion" : "converting"; },
	}));
	await waitFor(job, context.jobWaitMs, context.signal);
	return describe(job, context);
}

/**
 * Finds the split recordings among videos under AGENT_FILES_ROOT and joins each one into a video the browser
 * plays, beside its first part (see join-recording); with plan, only says what it would join. Its stage gives
 * the recording being joined and the share encoded; each encode stops after BOPENCUT_CONVERT_MAX_MINUTES.
 */
export async function joinRecordingJob(args: Args, context: JobContext): Promise<JobAnswer> {
	const { folder, paths, inOrder, plan, replace } = args;
	if (folder !== undefined && typeof folder !== "string") throw new Error("Pass folder as a path under the agent files folder.");
	if (paths !== undefined && (!Array.isArray(paths) || paths.some((file) => typeof file !== "string"))) throw new Error("Pass paths as a list of paths under the agent files folder.");
	for (const [name, flag] of Object.entries({ inOrder, plan, replace })) {
		if (flag !== undefined && typeof flag !== "boolean") throw new Error(`Pass ${name} as true or false.`);
	}
	const controller = new AbortController();
	let doing = "reading the videos";
	const job = track("join", null, controller, doing, (running) => joinRecordingCommand({
		...(typeof folder === "string" && { folder }), ...(Array.isArray(paths) && { files: paths as string[] }),
		inOrder: inOrder === true, plan: plan === true, replace: replace === true,
	}, context.filesRoot, controller.signal, {
		onProgress: (fraction) => { running.stage = `${doing} (${Math.floor(fraction * 100)}%)`; },
		onStage: (stage) => {
			doing = stage.doing === "joining" ? `joining recording ${stage.index} of ${stage.count}` : stage.doing === "waiting" ? "waiting for another conversion" : "reading the videos";
			running.stage = doing;
		},
	}));
	await waitFor(job, context.jobWaitMs, context.signal);
	return describe(job, context);
}

/**
 * Makes a bundle (inline, or a file under AGENT_FILES_ROOT) a new project in a hidden browser (#1158).
 * Imports run one at a time; each bundle waits under its own key, so several can be sent back to back.
 */
export async function importBundleJob(args: Args, context: JobContext): Promise<JobAnswer> {
	const source = await requestedBundle({ bundle: args.bundle, path: args.path, filesRoot: context.filesRoot });
	const controller = new AbortController();
	const job = track("import", null, controller, "waiting to import", async (running) => {
		const result = await importRequested({ source, workspace: context.workspace, origin: context.origin, launch: context.launch,
			signal: controller.signal, stage: (stage) => { running.stage = stage; } });
		running.projectId = result.projectId;
		return result;
	});
	await waitFor(job, context.jobWaitMs, context.signal);
	return describe(job, context);
}

/** Replaces the files of a project that changed in a folder; `check` only says which (then it is no job). */
export async function updateProjectJob(args: Args, projectId: string, context: JobContext): Promise<JobAnswer> {
	const { folder, check } = args;
	if (typeof folder !== "string" || !folder.trim()) throw new Error("Pass folder: the folder with the newer files, under AGENT_FILES_ROOT.");
	if (check !== undefined && typeof check !== "boolean") throw new Error("Pass check as true or false.");
	const update = (signal: AbortSignal, job?: Job) => updateFromFolder({ projectId, folder: folder.trim(), check: check === true, filesRoot: context.filesRoot, context: context.drafts(signal, UPDATE_WAIT_MS, job && sendsAs(job, folder)), stage: job && ((stage) => { job.stage = stage; }) });
	if (check === true) return { value: { check: true, ...await update(context.signal) } };
	const controller = new AbortController();
	const job = track("update", projectId, controller, "comparing the folder with the project", (running) => update(controller.signal, running));
	await waitFor(job, context.jobWaitMs, context.signal);
	return describe(job, context);
}

/** A job of the same kind and name that comes after it takes its place, as the thing it makes does. */
const sendsAs = (job: Job, name: unknown) => ({ as: `${job.kind} ${typeof name === "string" ? name : ""}`, onStays: (what: string) => { job.stays.push(what); } });

/** How long an animation waits for the editor: a tab loads the characters and places first. */
const ANIMATION_WAIT_MS = 5 * 60_000;

/** Makes characters act that stand in a 3D scene already (see acting/act). */
export async function actJob(args: Args, context: JobContext): Promise<JobAnswer> {
	const controller = new AbortController(), { signal } = controller;
	const job = track("acting", typeof args.projectId === "string" ? args.projectId : null, controller, "reading the timeline", (running) => act(args, {
		filesRoot: context.filesRoot, workspace: context.workspace, signal, drafts: context.drafts(signal, ANIMATION_WAIT_MS, sendsAs(running, args.scene)), stage: (stage) => { running.stage = stage; },
	}));
	await waitFor(job, context.jobWaitMs, context.signal);
	return describe(job, context);
}

/** Makes a whole blocky animation from names (see acting/make). */
export async function makeStoryJob(args: Args, context: JobContext): Promise<JobAnswer> {
	const controller = new AbortController(), { signal } = controller;
	const job = track("story", typeof args.projectId === "string" ? args.projectId : null, controller, "reading the plan", async (running) => {
		const result = await makeStory(args, {
			filesRoot: context.filesRoot, workspace: context.workspace, words: context.words, tts: context.tts, signal,
			drafts: context.drafts(signal, ANIMATION_WAIT_MS, sendsAs(running, args.name)), stage: (stage) => { running.stage = stage; },
		});
		running.projectId = result.projectId;
		return result;
	});
	await waitFor(job, context.jobWaitMs, context.signal);
	return describe(job, context);
}

export async function makeAnimationJob(args: Args, context: JobContext): Promise<JobAnswer> {
	const controller = new AbortController(), { signal } = controller;
	const job = track("animation", typeof args.projectId === "string" ? args.projectId : null, controller, "reading the description", async (running) => {
		const result = await makeAnimation(args, {
			filesRoot: context.filesRoot, workspace: context.workspace, words: context.words, runner: context.runner, signal,
			drafts: context.drafts(signal, ANIMATION_WAIT_MS, sendsAs(running, args.name)), stage: (stage) => { running.stage = stage; },
		});
		running.projectId = result.projectId;
		return result;
	});
	await waitFor(job, context.jobWaitMs, context.signal);
	return describe(job, context);
}

function findJob(args: Args): Job {
	const job = typeof args.jobId === "string" ? jobs.get(args.jobId) : undefined;
	if (!job) throw new Error("No job with this jobId. Jobs are kept while the editor server runs; a restart forgets them.");
	return job;
}

export async function jobStatus(args: Args, context: JobContext): Promise<JobAnswer> {
	const job = findJob(args);
	const { waitSeconds } = args;
	if (waitSeconds !== undefined && (typeof waitSeconds !== "number" || !(waitSeconds >= 0 && waitSeconds <= MAX_JOB_WAIT_SECONDS))) {
		throw new Error(`Pass waitSeconds from 0 to ${MAX_JOB_WAIT_SECONDS}.`);
	}
	await waitFor(job, waitSeconds === undefined ? context.jobWaitMs : waitSeconds * 1000, context.signal);
	return describe(job, context);
}

export async function cancelJob(args: Args, context: JobContext): Promise<JobAnswer> {
	const job = findJob(args);
	if (job.status === "running") {
		// An import's own end decides its status: one whose project is already made ends done. Other jobs
		// are cancelled at once.
		if (job.kind === "import") job.cancelRequested = true;
		else job.status = "cancelled";
		job.controller.abort(new Error("Cancelled by the MCP client."));
		await job.finished;
	}
	return describe(job, context);
}
