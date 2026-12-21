// Beats, bars and energy sections of the project's music, in its source and on the saved root timeline
// (`bun run agent beats`, MCP analyze_music), so agents put cuts and hits on the beat (#1242), and one file's
// beats for the marks the editor shows on its clips (#1988). Server only:
// ffmpeg decodes the sound once per file version; the result is kept in memory, nothing is written.
import { execFile } from "node:child_process";
import { ffmpegAudioMap } from "@/media/audio-track";
import { stat } from "node:fs/promises";
import { toolsFromEnv } from "@/retrieval/server";
import { analyzeMusic, BEAT_SAMPLE_RATE, type MusicAnalysis, type MusicSection } from "@/sounds/beats";
import type { TScene, TimelineElement } from "@/timeline";
import { clipSpeed } from "@/retime/curve";
import { TICKS_PER_SECOND } from "@/wasm";
import type { MediaBeats } from "@/media/beats";
import { fileInside } from "./inside";
import { readJsonLimited } from "./request-body";
import { readReviewableProject, timelineOf } from "./transcript-view-server";
import { inBackground } from "@/services/jobs/background";
import { withJobSlot } from "@/services/jobs/job-gate";

/** Only the first 20 minutes of a file are read. */
const MAX_SECONDS = 20 * 60;
/** At most this many files per request. */
const MAX_FILES = 6;
const CACHE_SIZE = 12;

/** Decodes one audio track of the file (`track`, 0-based among its audio tracks). */
export type DecodeMusic = (file: string, signal: AbortSignal, track?: number) => Promise<Float32Array>;

/** Mono samples at BEAT_SAMPLE_RATE from ffmpeg, video and other streams skipped. */
export function ffmpegMusic(env: Record<string, string | undefined> = process.env): DecodeMusic {
	const { ffmpeg } = toolsFromEnv(env);
	return (file, signal, track = 0) => withJobSlot(signal, () => new Promise((resolve, reject) => {
		inBackground(execFile(ffmpeg[0], [...ffmpeg.slice(1), "-hide_banner", "-nostats", "-loglevel", "error", "-i", file, ...ffmpegAudioMap(track),
			"-t", String(MAX_SECONDS), "-ac", "1", "-ar", String(BEAT_SAMPLE_RATE), "-f", "f32le", "pipe:1"],
		{ windowsHide: true, signal, encoding: "buffer", maxBuffer: MAX_SECONDS * BEAT_SAMPLE_RATE * 4 + 4096 }, (error, stdout, stderr) => {
			if (error) {
				if (signal.aborted) return reject(signal.reason);
				const code = (error as NodeJS.ErrnoException).code;
				return reject(new Error(code === "ENOENT" ? "ffmpeg was not found. Install it or set BOPENCUT_FFMPEG."
					: `ffmpeg could not read the sound: ${String(stderr).trim().split(/\r?\n/).slice(-2).join(" ")}`));
			}
			const bytes = stdout.subarray(0, stdout.length - (stdout.length % 4));
			// A copy, so the samples start on a 4-byte boundary.
			resolve(new Float32Array(Uint8Array.from(bytes).buffer));
		}));
	}));
}

const cache = new Map<string, Promise<MusicAnalysis>>();

/** The analysis of one file version (path, size and change time), made once and kept for the last few files. */
async function analysisOf(file: string, track: number, decode: DecodeMusic, signal: AbortSignal): Promise<{ analysis: MusicAnalysis; cached: boolean }> {
	const info = await stat(file);
	const key = `${file}\0${track}\0${info.size}\0${info.mtimeMs}`;
	const kept = cache.get(key);
	if (kept) {
		cache.delete(key);
		cache.set(key, kept);
		return { analysis: await kept, cached: true };
	}
	const made = decode(file, signal, track).then(analyzeMusic);
	cache.set(key, made);
	made.catch(() => cache.delete(key));
	while (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value as string);
	return { analysis: await made, cached: false };
}

type ClipBeats = {
	id: string; agentId?: string; track: string; start: number; end: number; rate?: number;
	beats: number[]; downbeats: number[]; sections: MusicSection[];
};

const r3 = (value: number) => Math.round(value * 1000) / 1000;

/**
 * Where the analysis lands on the timeline for each clip of the file: the beats, bars and sections
 * inside the part of the source the clip plays, in timeline seconds (a sped-up clip's beats come closer).
 */
export function beatsOnTimeline(analysis: MusicAnalysis, clips: { element: TimelineElement; track: string }[]): ClipBeats[] {
	return clips.map(({ element, track }) => {
		const speed = clipSpeed(element, TICKS_PER_SECOND);
		const start = element.startTime / TICKS_PER_SECOND;
		const end = (element.startTime + element.duration) / TICKS_PER_SECOND;
		const from = element.trimStart / TICKS_PER_SECOND;
		const to = from + speed.sourceAt(element.duration / TICKS_PER_SECOND);
		const place = (source: number) => r3(start + speed.clipAt(source - from));
		const inside = (times: number[]) => times.filter((time) => time >= from - 1e-6 && time < to - 1e-6).map(place);
		const sections = analysis.sections.filter((section) => section.end > from && section.start < to).map((section) => ({
			...section, start: place(Math.max(from, section.start)), end: place(Math.min(to, section.end)),
		}));
		return {
			id: element.id, ...(element.agentId && { agentId: element.agentId }), track, start: r3(start), end: r3(end),
			...(speed.constant !== 1 && { rate: speed.constant ?? r3((to - from) / (end - start)) }), beats: inside(analysis.beats), downbeats: inside(analysis.downbeats), sections,
		};
	});
}

function rootClips(root: TScene | null, mediaId: string) {
	if (!root) return [];
	return [...root.tracks.overlay, root.tracks.main, ...root.tracks.audio].flatMap((track) =>
		(track.elements as TimelineElement[]).filter((element) => (element as { mediaId?: unknown }).mediaId === mediaId).map((element) => ({ element, track: track.name })));
}

async function storedFile(dir: string, asset: { id: string; name: string; diskFile?: string }): Promise<string> {
	const file = asset.diskFile && /^[\w-]+\.[a-z0-9]{1,10}$/.test(asset.diskFile) && asset.diskFile.startsWith(`${asset.id}.`)
		? await fileInside(dir, "media", asset.diskFile) : null;
	if (!file) throw new Error(`The file of ${asset.name} is not stored with the project.`);
	return file;
}

/** The beats of one media file, as they are kept with it. */
export async function beatsOfMedia(projectId: string, id: string, signal: AbortSignal, { decode = ffmpegMusic() }: { decode?: DecodeMusic } = {}): Promise<MediaBeats> {
	const { media, dir } = await readReviewableProject(projectId, signal, { timeline: false, mediaIds: () => [id] });
	const asset = media.find((each) => each.id === id);
	if (!asset) throw new Error("The file is not in the project.");
	const { analysis } = await analysisOf(await storedFile(dir, asset), asset.audioTrack, decode, signal);
	return { at: analysis.beats, bar: Math.max(0, analysis.beats.indexOf(analysis.downbeats[0])) };
}

/** POST {projectId, mediaId}: {beats}, or {error}. */
export async function handleBeats(req: Request, options?: { decode?: DecodeMusic }): Promise<Response> {
	const answer = (value: unknown, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
	const { projectId, mediaId } = (await readJsonLimited(req, 4096) ?? {}) as { projectId?: unknown; mediaId?: unknown };
	if (typeof projectId !== "string" || !/^[\w-]{1,128}$/.test(projectId) || typeof mediaId !== "string" || !/^[\w-]{1,128}$/.test(mediaId)) {
		return answer({ error: "Pass projectId and mediaId." }, 400);
	}
	try {
		return answer({ beats: await beatsOfMedia(projectId, mediaId, req.signal, options) });
	} catch (error) {
		return answer({ error: error instanceof Error ? error.message : "The sound could not be read." }, 400);
	}
}

/**
 * The analysis of each named media file (names or IDs), or with no names, of every audio file without
 * stored words that a clip on the root timeline plays (music rather than voice).
 */
export async function readMusicBeats(projectId: string, names: string[], signal: AbortSignal,
	{ decode = ffmpegMusic(), sceneId }: { decode?: DecodeMusic; sceneId?: string } = {}) {
	const { root: saved, scenes, media, dir } = await readReviewableProject(projectId, signal);
	// Another Mix: the music on its timeline, and the beats in its seconds.
	const root = sceneId === undefined ? saved : timelineOf(saved, scenes, sceneId);
	const audible = media.filter((asset) => asset.hasAudio !== false && asset.type !== "image");
	let picked: typeof media;
	if (names.length) {
		picked = names.map((name) => {
			const found = audible.find((asset) => asset.id === name || asset.name === name) ??
				audible.find((asset) => asset.name.toLowerCase() === name.toLowerCase());
			if (!found) {
				const known = audible.filter((asset) => asset.type === "audio").map((asset) => asset.name).slice(0, 20);
				throw new Error(`No media with sound is called ${name}.${known.length ? ` Audio files: ${known.join(", ")}.` : ""}`);
			}
			return found;
		});
	} else {
		picked = audible.filter((asset) => asset.type === "audio" && !asset.words?.length && rootClips(root, asset.id).length);
		if (!picked.length) throw new Error("No music plays on the timeline (an audio file without stored words). Name the file with --media.");
	}
	picked = [...new Map(picked.map((asset) => [asset.id, asset])).values()];
	if (picked.length > MAX_FILES) throw new Error(`Name at most ${MAX_FILES} files with --media.`);
	const music = [];
	for (const asset of picked) {
		signal.throwIfAborted();
		const { analysis, cached } = await analysisOf(await storedFile(dir, asset), asset.audioTrack, decode, signal);
		music.push({
			media: { id: asset.id, name: asset.name }, ...analysis,
			...(analysis.duration >= MAX_SECONDS - 0.01 && { note: "Only the first 20 minutes were read." }),
			clips: beatsOnTimeline(analysis, rootClips(root, asset.id)),
			cached,
		});
	}
	return { music };
}
