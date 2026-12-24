// A file a tool reads before anything of it is on a timeline: a video, picture or sound of the media folder or of a
// project, how long and how big it is, and what is said in it.
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { candidateType } from "@/candidates/candidates";
import { probeMedia } from "@/candidates/find-media";
import { parseSourceWords } from "@/media/words";
import { runHeavyTool } from "@/retrieval/process";
import { fileProbeCommand, toolsFromEnv } from "@/retrieval/server";
import { atomicWrite } from "@/services/storage/server/files";
import { wordInside } from "@/timeline/word-cuts";
import { ffmpegSpeechEncoder, hearWords, hostedWordsConfig, type WordsOptions } from "@/transcription/hosted-words-server";
import { askForKey, refusesKey } from "@/transcription/key-request";
import type { Heard } from "../acting/said";
import { fingerprintFile } from "../asset-fingerprint";
import { probePicture, toolSourceFile } from "../tool-source";
import { mediaNamed, type readReviewableProject } from "../transcript-view-server";
import type { Ref } from "./build";

export type Source = { name: string; ref: Ref; file: string; track: number; type: "video" | "audio" | "image"; seconds?: number; size?: { width: number; height: number }; words: Heard[] | null };

type Hearing = { workspace: string; words?: Omit<WordsOptions, "workspace">; signal: AbortSignal };
/** What is said between two seconds of it, counted from the first: its own words, or heard once and kept. `key`: what to tell the person when hearing needs a key. */
export async function hearSource(source: Source, { from, to, projectId }: { from: number; to: number; projectId?: string }, context: Hearing): Promise<{ words: Heard[] | null; key?: string; failed?: string }> {
	if (source.words) return { words: source.words.filter((word) => word.start >= from - 0.05 && word.start < to && word.end <= to + 0.4).map((word) => ({ text: word.text, start: Math.max(0, word.start - from), end: Math.min(to, word.end) - from })).filter((word) => word.end > word.start) };
	const { signal, workspace } = context, env = context.words?.env ?? process.env, config = hostedWordsConfig(env);
	const kept = path.join(workspace, "story", "heard", `${createHash("sha256").update(`${await fingerprintFile(source.file)} ${source.track} ${from} ${to}`).digest("hex").slice(0, 24)}.json`);
	const before = parseSourceWords(await fs.readFile(kept, "utf8").then((text) => JSON.parse(text) as unknown, () => null));
	if (before) return { words: before };
	if (!config) return { words: null, key: askForKey({ env }).message };
	const encode = context.words?.encode ?? ffmpegSpeechEncoder(env);
	try {
		const { words } = await hearWords({
			file: source.file, track: source.track, duration: to - from, projectId, workspace, config, fetchImpl: context.words?.fetchImpl ?? fetch, signal,
			encode: (file, abort, track, range) => encode(file, abort, track, { start: from + (range?.start ?? 0), end: range ? from + range.end : to }),
		});
		await atomicWrite(kept, JSON.stringify(words));
		return { words };
	} catch (error) {
		signal.throwIfAborted();
		return { words: null, ...(refusesKey(error) ? { key: askForKey({ refused: true, env }).message } : { failed: (error as Error).message }) };
	}
}

/** The part of a recording that `from` and `to` mean, with no word cut in two: a word that is mostly in it is all in it, and the end of one before it is out. */
export function wholeWords(words: readonly Heard[], { from, to }: { from: number; to: number }): { from: number; to: number } {
	const at = (time: number, inside: (word: Heard) => number, keep: "start" | "end", leave: "start" | "end") => {
		const word = wordInside([...words], time);
		return !word ? time : inside(word) > (word.end - word.start) / 3 && Math.abs(word[keep] - time) < 0.8 ? word[keep] : word[leave];
	};
	const found = { from: at(from, (word) => word.end - from, "start", "end"), to: at(to, (word) => to - word.start, "end", "start") };
	return found.to - found.from < 0.3 ? { from, to } : found;
}

/** A file under the agent files folder, or a media of the project, with what is known of it. */
export async function sourceOf(file: string, project: { id: string; media: Awaited<ReturnType<typeof readReviewableProject>>["media"] } | null, { filesRoot, signal }: { filesRoot: string; signal: AbortSignal }): Promise<Source> {
	const stored = await toolSourceFile({ file }, filesRoot).then(({ file: found }) => found, (error: Error) => { if (!project) throw error; return null; });
	if (stored) {
		const type = candidateType(file), name = path.basename(file);
		if (!type) throw new Error(`${file} is no video, picture or sound`);
		const words = type === "image" ? null : parseSourceWords(await fs.readFile(`${stored}.words.json`, "utf8").then((text) => JSON.parse(text) as unknown, () => null));
		return { name, file: stored, track: 0, type, words: words ?? null, ref: { asset: { path: file, type, name, ...(words && { words }) } }, ...await measure(stored, type, filesRoot, signal) };
	}
	const item = mediaNamed(project!.media, file), { file: found, audioTrack } = await toolSourceFile({ projectId: project!.id, media: item.id }, filesRoot);
	const type = item.type === "audio" || item.type === "image" ? item.type : item.type === "video" ? "video" : null;
	if (!type) throw new Error(`${file} is no video, picture or sound`);
	return { name: item.name, file: found, track: audioTrack, type, words: parseSourceWords(item.words) ?? null, ref: { mediaId: item.id }, ...await measure(found, type, filesRoot, signal) };
}

async function measure(file: string, type: Source["type"], filesRoot: string, signal: AbortSignal): Promise<Pick<Source, "seconds" | "size">> {
	if (type === "image") {
		const picture = await probePicture(fileProbeCommand(toolsFromEnv().ffmpeg[0]), file, runHeavyTool, signal, filesRoot).catch(() => { signal.throwIfAborted(); return null; });
		return picture ? { size: { width: picture.width, height: picture.height } } : {};
	}
	const { duration, width, height } = await probeMedia(file, type);
	return { ...(duration && { seconds: duration }), ...(width && height && { size: { width, height } }) };
}
