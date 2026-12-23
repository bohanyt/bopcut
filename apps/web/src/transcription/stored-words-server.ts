// A recording's words for an agent (#1977): heard on the server as Get words does, and stored with the
// media, so reading, searching, planning cuts and captions can use them with no editor tab open.
import path from "node:path";
import { WORDS_LANGUAGE } from "@/accounts/types";
import { mediaNamed, readReviewableProject } from "@/agent/transcript-view-server";
import { tellProjectTabs } from "@/agent/wake-server";
import { audioTrackOf } from "@/media/audio-track";
import { parseSourceWords } from "@/media/words";
import { atomicWrite, projectDir, readJson, storedMediaFile, withProjectLock } from "@/services/storage/server/files";
import { ffmpegSpeechEncoder, hearWords, hostedWordsConfig, type WordsOptions } from "./hosted-words-server";
import { askForKey, refusesKey } from "./key-request";

export type StoredWords = {
	media: string; mediaId: string;
	/** How many words the recording has now. */
	words: number;
	/** It had them already, so nothing was heard. */
	already?: true;
	/** How many parts a long recording was heard in, the words left out as made up on silence, and the glossary's fixes. */
	parts?: number; dropped?: number; fixed?: number; model?: string;
};

/** The recording meant when none is named: the only one with sound. */
function onlyRecording<T extends { name: string; type?: string; hasAudio?: boolean }>(media: readonly T[]): T {
	const heard = media.filter(({ type, hasAudio }) => (type === undefined || type === "video" || type === "audio") && hasAudio !== false);
	if (heard.length === 1) return heard[0];
	const names = heard.slice(0, 12).map(({ name }) => JSON.stringify(name)).join(", ");
	throw new Error(heard.length ? `Pass media: the name or ID of the recording, one of ${names}${heard.length > 12 ? ` and ${heard.length - 12} more` : ""}.` : "The project has no recording with sound yet.");
}

/**
 * Gets the words of a recording in the project and stores them with it. A recording that has words keeps
 * them, unless `again`. Open tabs of the project are told, and show them without a reload.
 */
export async function getStoredWords({ projectId, media: asked, language, again = false, signal, onStage }: {
	projectId: string; media: unknown; language?: unknown; again?: unknown; signal: AbortSignal; onStage?: (stage: string) => void;
}, { workspace, env = process.env, encode = ffmpegSpeechEncoder(env), fetchImpl = fetch }: WordsOptions): Promise<StoredWords> {
	if (asked !== undefined && (typeof asked !== "string" || !asked.trim())) throw new Error("Pass media: the name or ID of a recording in the project.");
	if (language !== undefined && (typeof language !== "string" || !WORDS_LANGUAGE.test(language))) throw new Error("Pass language as 2 or 3 lowercase letters, such as id.");
	if (typeof again !== "boolean") throw new Error("Pass again as true or false.");
	const { media } = await readReviewableProject(projectId, signal, { timeline: false, includeStaged: false });
	const { id, name, type, hasAudio, words: had } = asked === undefined ? onlyRecording(media) : mediaNamed(media, asked);
	if ((type !== undefined && type !== "video" && type !== "audio") || hasAudio === false) throw new Error(`${name} has no sound to hear words in.`);
	const before = parseSourceWords(had);
	if (before?.length && !again) return { media: name, mediaId: id, words: before.length, already: true };
	const config = hostedWordsConfig(env);
	/** Asks for the key: in the project's open tabs, and through the agent that called. */
	const needsKey = (refused: boolean) => {
		tellProjectTabs(projectId, "speech-key", { refused });
		return askForKey({ refused });
	};
	if (!config) throw needsKey(false);
	const stored = await storedMediaFile(projectId, id);
	if (!stored) throw new Error(`The file of ${name} is not in the project's folder.`);
	const heard = await hearWords({
		file: stored.file, track: stored.audioTrack, duration: stored.duration, projectId, name: name.slice(0, 200), workspace,
		config: typeof language === "string" ? { ...config, language } : config, encode, fetchImpl, signal,
		onPart: ({ part, parts }) => onStage?.(`hearing part ${part} of ${parts}`),
	}).catch((error: unknown) => {
		throw refusesKey(error) ? needsKey(true) : error;
	});
	await withProjectLock(projectId, async () => {
		signal.throwIfAborted();
		const file = path.join(projectDir(projectId), "media", "_metadata", `${id}.json`);
		const metadata = await readJson(file);
		if (!metadata) throw new Error(`${name} was removed from the project while its words were heard.`);
		if (audioTrackOf(metadata) !== stored.audioTrack) throw new Error(`Another audio track of ${name} was chosen while its words were heard. Get its words again.`);
		await atomicWrite(file, JSON.stringify({ ...metadata, words: heard.words }));
	});
	tellProjectTabs(projectId, "words", { mediaId: id });
	return {
		media: name, mediaId: id, words: heard.words.length, model: heard.model,
		...(heard.parts > 1 && { parts: heard.parts }), ...(heard.dropped > 0 && { dropped: heard.dropped }), ...(heard.fixed > 0 && { fixed: heard.fixed }),
	};
}
