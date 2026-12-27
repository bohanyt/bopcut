import { readdir } from "node:fs/promises";
import path from "node:path";
import { audioTrackOf } from "@/media/audio-track";
import { projectDir, readJson } from "@/services/storage/server/files";
import { migrateProject } from "@/services/storage/project-migration";
import { isRecord } from "@/services/storage/migrations/transformers/utils";
import type { SerializedProject } from "@/services/storage/types";
import { calculateTotalDuration, type TScene } from "@/timeline";
import { getUserScenes } from "@/timeline/compound";
import { speedCurve } from "@/retime/curve";
import { TICKS_PER_SECOND } from "@/wasm";
import { fileInside } from "./inside";
import { getRootScene } from "./scene-graph";
import { packTranscript, sourceTranscript, timelineTranscript, type TranscriptClip, type TranscriptMedia, type TranscriptRange } from "./packed-transcript";
import { packSounds, type SoundPart } from "./sound-map";
import { listenTo, type ListenTo } from "./sound-map-server";
import { packMatches } from "./transcript-find";
import { parseSourceWords } from "@/media/words";
import { foldWord } from "@/media/find-moments/search";
import { pausesHeard, planSilenceCuts, type SilenceOptions } from "./silence-plan";
import { ffmpegPauses, type ReadPauses } from "./silence-audio-server";
import { refineWordEdges, type Silence } from "@/transcription/hosted-words";
import { frameRateToFloat } from "@/fps/utils";

function transcriptScenes(project: SerializedProject): TScene[] {
	const malformed = (field: string) => new Error(`The saved project has invalid ${field}. Open it in the editor and save it again.`);
	if (!Array.isArray(project.scenes)) throw malformed("scenes");
	return project.scenes.map((scene) => {
		if (!scene || typeof scene.id !== "string" || !scene.tracks || !Array.isArray(scene.tracks.overlay) ||
			!Array.isArray(scene.tracks.audio)) throw malformed("scene tracks");
		for (const track of [scene.tracks.main, ...scene.tracks.overlay, ...scene.tracks.audio]) {
			if (!track || !Array.isArray(track.elements)) throw malformed("track elements");
			for (const element of track.elements) {
				if (!element || typeof element.id !== "string" || typeof element.name !== "string" || typeof element.type !== "string" ||
					!Number.isSafeInteger(element.startTime) || !Number.isSafeInteger(element.duration) || element.duration < 0) {
					throw malformed("clip timing or identity");
				}
				if (element.type !== "audio" && element.type !== "video" && element.type !== "compound") continue;
				if (!Number.isSafeInteger(element.trimStart) || element.trimStart < 0) throw malformed("clip trim");
				if (element.type === "compound" && typeof element.sceneId !== "string") throw malformed("compound scene reference");
				// External writers may omit the parameter bag when they leave every parameter at its default.
				if (element.params == null) element.params = {};
				if (!isRecord(element.params)) throw malformed("clip parameters");
			}
		}
		return { ...scene, createdAt: new Date(scene.createdAt), updatedAt: new Date(scene.updatedAt) };
	});
}

export async function readReviewableProject(projectId: string, signal: AbortSignal, {
	includeStaged = true, timeline = true, mediaIds, directory,
}: { includeStaged?: boolean; timeline?: boolean; mediaIds?: (root: TScene | null) => string[]; directory?: string } = {}) {
	const dir = directory ?? projectDir(projectId);
	const projectFile = await fileInside(path.dirname(dir), projectId, "project.json");
	if (!projectFile) throw new Error("Project was not found on disk.");
	const stored: unknown = await readJson(projectFile);
	if (!isRecord(stored) || !isRecord(stored.metadata) || stored.metadata.id !== projectId || typeof stored.version !== "number") {
		throw new Error("The saved project is missing its identity or version.");
	}
	const project = await migrateProject(stored, projectId, stored.version);
	const navigation = await fileInside(dir, "navigation.json");
	const saved = navigation ? await readJson(navigation).catch(() => null) : null;
	const scenes = timeline ? transcriptScenes(project) : [];
	const active = typeof saved?.currentSceneId === "string" && scenes.some((scene) => scene.id === saved.currentSceneId)
		? saved.currentSceneId : project.currentSceneId ?? null;
	const root = getRootScene(scenes, active);
	const metadata = path.join(dir, "media", "_metadata");
	const files = mediaIds ? [...new Set(mediaIds(root))].map((id) => `${id}.json`) : await readdir(metadata).catch((error: NodeJS.ErrnoException) => {
		if (error.code === "ENOENT") return [];
		throw error;
	});
	const media: (TranscriptMedia & { diskFile?: string; width?: number; height?: number; fileType?: string; type?: string; audioTrack: number })[] = [];
	for (const file of files.sort()) {
		signal.throwIfAborted();
		if (!/^[\w-]{1,128}\.json$/.test(file)) continue;
		const safe = await fileInside(dir, "media", "_metadata", file);
		const record = safe && await readJson(safe);
		if (record && typeof record.name === "string" && (!record.staged || includeStaged)) {
			media.push({
				id: file.slice(0, -5), name: record.name,
				duration: Number.isFinite(record.duration) && record.duration >= 0 ? record.duration : undefined,
				hasAudio: typeof record.hasAudio === "boolean" ? record.hasAudio : undefined,
				words: record.words,
				type: typeof record.type === "string" ? record.type : undefined,
				diskFile: typeof record.diskFile === "string" ? record.diskFile : undefined,
				fileType: typeof record.fileType === "string" ? record.fileType : undefined,
					width: typeof record.width === "number" ? record.width : undefined,
				height: typeof record.height === "number" ? record.height : undefined,
				audioTrack: audioTrackOf(record),
			});
		}
	}
	return { project, projectFile, dir, activeSceneId: active, root, scenes, media };
}

/** The timeline a tool works on: a Mix by its ID (list_mixes), or the root timeline. */
export function timelineOf(root: TScene | null, scenes: TScene[], sceneId?: string): TScene {
	if (sceneId === undefined) {
		if (!root) throw new Error("No timeline was saved for this project.");
		return root;
	}
	const scene = scenes.find(({ id }) => id === sceneId);
	if (!scene) throw new Error(`No Mix ${JSON.stringify(sceneId)} in this project: list_mixes names them.`);
	return scene;
}

/** What to say when the timeline that was read has no clips and another Mix has: an empty answer looks like a finished one. */
export function clipsElsewhere(read: TScene, scenes: TScene[]): string | undefined {
	const seconds = (scene: TScene) => calculateTotalDuration({ tracks: scene.tracks }) / TICKS_PER_SECOND;
	if (seconds(read) > 0) return undefined;
	const filled = getUserScenes({ scenes }).filter((scene) => scene.id !== read.id && seconds(scene) > 0);
	if (!filled.length) return undefined;
	return `This timeline is empty. The clips are in ${filled.slice(0, 5).map((scene) => `${JSON.stringify(scene.name)}: pass sceneId ${JSON.stringify(scene.id)}`).join("; or ")}.`;
}

/** The one media file with this ID or name (a file name's ending may be there or not); two with the same name are told apart by ID. */
export function mediaNamed<T extends { id: string; name: string }>(media: readonly T[], name: string): T {
	const exact = media.find(({ id }) => id === name);
	const stem = (text: string) => text.trim().replace(/\.[a-z0-9]{1,5}$/i, "").toLowerCase();
	const same = media.filter((asset) => asset.name === name);
	const matches = exact ? [exact] : same.length ? same : media.filter((asset) => stem(asset.name) === stem(name));
	if (matches.length !== 1) throw new Error(matches.length
		? `More than one media file has this name. Use a media ID: ${matches.map(({ id }) => id).join(", ")}.`
		: `No project media matches this name or media ID. ${media.length
			? `The project has ${media.slice(0, 8).map((asset) => JSON.stringify(asset.name)).join(", ")}${media.length > 8 ? ` and ${media.length - 8} more` : ""}.`
			: "The project has no media yet: add the file to a timeline first (submit_draft, op add)."}`);
	return matches[0];
}

type Stored = Awaited<ReturnType<typeof readReviewableProject>>;
/** The file of a media record in the project's folder, or null when it is not stored there. */
export const fileOf = async (dir: string, { id, diskFile }: Stored["media"][number]) =>
	(diskFile && /^[\w-]+\.[a-z0-9]{1,10}$/.test(diskFile) && diskFile.startsWith(`${id}.`) ? await fileInside(dir, "media", diskFile) : null);

/** What is heard in clips where no word is stored: silence, laughs and voices, in the seconds the clips are read in. Each file is listened to once, only as far as it is used. */
async function soundsOf(clips: TranscriptClip[], { dir, media }: Stored, mode: "timeline" | "source", { from = 0, to = Infinity }: TranscriptRange, listen: ListenTo, signal: AbortSignal): Promise<string> {
	const parts: SoundPart[] = [], notes = new Set<string>(), used = new Map<string, { clip: TranscriptClip; at: (second: number) => number; range: [number, number] }[]>();
	for (const clip of clips) {
		if (!clip.mediaId || clip.end <= from || clip.start >= to) continue;
		const speed = speedCurve({ retime: clip.retime ?? { rate: (clip.sourceEnd - clip.sourceStart) / (clip.end - clip.start) }, trimStart: clip.sourceStart, unit: TICKS_PER_SECOND });
		const source = (second: number) => clip.sourceStart + speed.sourceAt(second - clip.start);
		used.set(clip.mediaId, [...(used.get(clip.mediaId) ?? []), { clip, at: (second) => clip.start + speed.clipAt(second - clip.sourceStart), range: [source(Math.max(from, clip.start)), source(Math.min(to, clip.end))] }]);
	}
	for (const [id, uses] of used) {
		const asset = media.find((each) => each.id === id), words = parseSourceWords(asset?.words) ?? [];
		if (!asset || asset.hasAudio === false) continue;
		const file = await fileOf(dir, asset);
		if (!file) { notes.add(`${asset.name} is not stored with the project, so it was not heard.`); continue; }
		if (!words.length) notes.add(`${asset.name} has no words, so only its silence is told: get_words first.`);
		try {
			const { spans, music } = await listen(file, words, { from: Math.min(...uses.map(({ range }) => range[0])), to: Math.max(...uses.map(({ range }) => range[1])), track: asset.audioTrack, signal });
			for (const { clip, at, range } of uses) parts.push({ name: asset.name, music: music && words.length > 0,
				words: clip.phrases.flatMap((phrase) => phrase.words ?? [phrase]),
				spans: spans.filter(({ kind, start, end }) => (kind === "silent" || words.length > 0) && end > range[0] && start < range[1])
					.map((span) => ({ ...span, start: at(Math.max(span.start, range[0])), end: at(Math.min(span.end, range[1])) })) });
		} catch (error) {
			signal.throwIfAborted();
			notes.add(`${asset.name} could not be heard: ${error instanceof Error ? error.message : String(error)}`);
		}
	}
	if (!parts.length && !notes.size) notes.add("Nothing with sound is there.");
	return packSounds(parts, { mode, from, to, notes: [...notes] });
}

/** A stored transcript: of the timeline, or of one media file; a part of it, or (of a file) where `find` is said. With `sounds`, what is heard between the words instead. */
export async function readTranscriptView(projectId: string, name: string | null, signal: AbortSignal,
	{ find, sceneId, sounds = false, listen = listenTo, ...range }: TranscriptRange & { find?: string; sceneId?: string; sounds?: boolean; listen?: ListenTo } = {}): Promise<string> {
	const { from = 0, to = Infinity } = range;
	if (sounds && find !== undefined) throw new Error("Pass sounds or find, not both.");
	if (!(from >= 0 && to > from)) throw new Error("Pass from and to as seconds, from 0 on, with to after from.");
	if (sceneId !== undefined && name !== null) throw new Error("Pass media or sceneId, not both: a recording's transcript is the same in every Mix.");
	if (find !== undefined && name === null) throw new Error("Pass media with find: the recording to search.");
	if (find !== undefined && (find.length > 200 || !find.split(/\s+/).some(foldWord))) throw new Error("Pass find as the words to look for, at most 200 characters.");
	const inside = (end: number) => {
		if (from > 0 && from >= end) throw new Error(`Nothing is there from ${from}s on: it ends at ${Number(end.toFixed(2))}s.`);
	};
	const stored = await readReviewableProject(projectId, signal, { includeStaged: name === null, timeline: name === null }), { root, scenes, media } = stored;
	if (name !== null) {
		const asset = mediaNamed(media, name);
		const clip = sourceTranscript(asset, media.some((other) => other.id !== asset.id && other.name === asset.name));
		inside(clip.end);
		if (sounds) return soundsOf([clip], stored, "source", range, listen, signal);
		if (find === undefined) return packTranscript([clip], "source", clip.end, range);
		return packMatches({ name: asset.name, words: parseSourceWords(asset.words) ?? [], query: find, end: clip.end, ...range });
	}
	const timeline = timelineOf(root, scenes, sceneId);
	const elsewhere = clipsElsewhere(timeline, scenes);
	if (elsewhere) return elsewhere;
	const end = calculateTotalDuration({ tracks: timeline.tracks }) / TICKS_PER_SECOND;
	inside(end);
	const clips = timelineTranscript(timeline, scenes, media);
	return sounds ? soundsOf(clips, stored, "timeline", range, listen, signal) : packTranscript(clips, "timeline", end, range);
}

/** Pauses shorter than this do not move a word's edge (as for recorded takes); shorter ones still keep voice out of cuts. */
const EDGE_PAUSE = 0.18;

/**
 * Dead-air and filler cuts for the saved root timeline, from the words stored with its media. With
 * `audioCheck` (the default), each source with words is read once for its pauses: they refine the
 * words' edges, as recorded takes get, and voice inside a planned cut stays (#1159). A source whose
 * pauses could not be heard (a loud floor) or read is listed under `audio` and planned from its words.
 */
export async function readSilencePlan(projectId: string, options: SilenceOptions, signal: AbortSignal,
	{ audioCheck = true, readPauses = ffmpegPauses(), sceneId }: { audioCheck?: boolean; readPauses?: ReadPauses; sceneId?: string } = {}) {
	const { project, root: saved, scenes, media, dir } = await readReviewableProject(projectId, signal);
	// Another Mix, such as a 9:16 one: its own timeline is planned, and its draft names it with sceneId.
	const root = timelineOf(saved, scenes, sceneId);
	const rate: unknown = project.settings?.fps;
	const fps = typeof rate === "number" && rate > 0 ? rate
		: isRecord(rate) && typeof rate.numerator === "number" && typeof rate.denominator === "number" && rate.numerator > 0 && rate.denominator > 0
			? frameRateToFloat({ numerator: rate.numerator, denominator: rate.denominator }) : 30;
	const found = new Map<string, Silence[]>();
	const checked: string[] = [], noisy: string[] = [], failed: { media: string; error: string }[] = [];
	if (audioCheck) {
		const ignored = new Set(options.ignoreMedia);
		const used = new Set(timelineTranscript(root, scenes, media, { groupWords: false })
			.flatMap((clip) => (clip.known && clip.mediaId ? [clip.mediaId] : [])));
		for (const asset of media) {
			if (!used.has(asset.id) || ignored.has(asset.id) || ignored.has(asset.name) || !asset.words?.length || asset.hasAudio === false) continue;
			signal.throwIfAborted();
			try {
				const file = await fileOf(dir, asset);
				if (!file) throw new Error("Its file is not stored with the project.");
				const pauses = await readPauses(file, signal, asset.audioTrack);
				if (pausesHeard(asset.words, pauses)) {
					found.set(asset.id, pauses);
					checked.push(asset.name);
				} else noisy.push(asset.name);
			} catch (error) {
				signal.throwIfAborted();
				failed.push({ media: asset.name, error: error instanceof Error ? error.message : String(error) });
			}
		}
	}
	const refined = media.map((asset) => {
		const pauses = found.get(asset.id);
		return pauses && asset.words ? { ...asset, words: refineWordEdges(asset.words, pauses.filter(([from, to]) => to - from >= EDGE_PAUSE)) } : asset;
	});
	const plan = planSilenceCuts({ clips: timelineTranscript(root, scenes, refined, { groupWords: false }),
		duration: calculateTotalDuration({ tracks: root.tracks }) / TICKS_PER_SECOND, fps, options, pauses: found });
	const elsewhere = clipsElsewhere(root, scenes);
	return {
		...plan, ...(sceneId !== undefined && { sceneId }), ...(elsewhere && { note: elsewhere }),
		audio: audioCheck ? { checked, ...(noisy.length && { noisy }), ...(failed.length && { failed }) } : "off" as const,
	};
}
