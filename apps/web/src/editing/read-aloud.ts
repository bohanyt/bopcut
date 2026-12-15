// Read aloud (#1716): the selected text clips are spoken by the server's text-to-speech command (BOPENCUT_TTS,
// agent/voice-route); each spoken file comes into Media, and one Undo step lays each under its text, starting
// with it. When the command reports word times that match the text, the text's words light up with the voice.
import { create } from "zustand";
import { toast } from "sonner";
import { AddMediaAssetCommand, BatchCommand } from "@/commands";
import type { Command } from "@/commands/base-command";
import { InsertElementCommand } from "@/commands/timeline";
import { UpdateElementsCommand } from "@/commands/timeline/element/update-elements";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import { localizeErrorDetail } from "@/i18n/error-details";
import { captionTokens, makeCaption, type CaptionData } from "@/text/caption";
import { buildElementFromMedia } from "@/timeline/element-utils";
import { lockedRefs } from "@/timeline/lock";
import type { ElementRef, TextElement } from "@/timeline/types";
import { dismissToast } from "@/utils/toast";
import { mediaTimeFromSeconds, mediaTimeToSeconds } from "@/wasm";
import { safeFileName, useClipToolRuns } from "./clip-tool";

/** Whether the server has a text-to-speech command: null until asked (once per page). */
export const useReadAloud = create<{ available: boolean | null }>(() => ({ available: null }));
let asked: Promise<void> | null = null;

/** Asks the server once whether it can read aloud; the menu shows Read aloud only then. */
export function loadReadAloud(fetchImpl: typeof fetch = fetch): Promise<void> {
	asked ??= fetchImpl("/api/agent/voice", { cache: "no-store" })
		.then((response) => (response.ok ? response.json() : null))
		.then((answer: { available?: unknown } | null) => useReadAloud.setState({ available: answer?.available === true }))
		.catch(() => useReadAloud.setState({ available: false }));
	return asked;
}

/** For tests: ask again. */
export function resetReadAloud() {
	asked = null;
	useReadAloud.setState({ available: null });
}

type SpokenWord = { text: string; start: number; end: number };
type SpeechAnswer = { path: string; duration: number; words?: SpokenWord[]; error?: string };

/** A text clip's words, for comparing them with the spoken ones. */
const wordKey = (text: string) => text.normalize("NFKC").toLocaleLowerCase().replace(/[\p{P}\p{S}]/gu, "");

/** The shortest a spoken word lasts in a caption (a command may report a mark with no length). */
const SHORTEST_WORD = 0.01;

/**
 * The text's words timed by the voice: when the command's words are the text's (punctuation and case aside)
 * and all of them are spoken while the clip shows. Words the command reports with no length, or a little
 * over the one before, are moved just after it. Emphasised words stay emphasised. Null otherwise (the text
 * keeps its timing).
 */
export function spokenCaption(text: TextElement, words: SpokenWord[] | undefined): CaptionData | null {
	const content = String(text.params.content ?? "");
	const tokens = captionTokens(content);
	if (!words?.length || words.length !== tokens.length || words.some((word, i) => wordKey(word.text) !== wordKey(tokens[i]))) return null;
	const from = mediaTimeToSeconds({ time: text.trimStart });
	const shown = from + mediaTimeToSeconds({ time: text.duration });
	const before = text.caption?.words.length === tokens.length ? text.caption.words : undefined;
	let previous = from;
	const timed = words.map((word, i) => {
		const start = Math.max(from + word.start, previous);
		const end = Math.max(from + word.end, start + SHORTEST_WORD);
		previous = end;
		return { text: tokens[i], start, end, ...(before?.[i]?.highlight && { highlight: true }) };
	});
	try {
		return makeCaption(content, shown, timed);
	} catch {
		return null;
	}
}

/** The text clips among `clips` that have words to read, in timeline order. */
function textsToRead(editor: EditorCore, clips: readonly ElementRef[]) {
	return editor.timeline.getElementsWithTracks({ elements: [...clips] })
		.flatMap(({ track, element }) => element.type === "text" && String(element.params.content ?? "").trim()
			? [{ ref: { trackId: track.id, elementId: element.id }, element }]
			: [])
		.sort((a, b) => a.element.startTime - b.element.startTime);
}

/**
 * Reads the text clips among `clips` aloud. Each spoken file comes into Media; one Undo step then lays each
 * under its text, from the text's start, and times the text's words by the voice when they match. A text
 * deleted, moved or changed meanwhile gets nothing on the timeline (its file stays in Media).
 */
export async function readAloud({ editor, clips, fetchImpl = fetch }: { editor: EditorCore; clips: readonly ElementRef[]; fetchImpl?: typeof fetch }) {
	const t = getBrowserTranslator();
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
	const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
	if (!projectId || !sceneId || !tracks) return;
	const locked = new Set(lockedRefs(tracks, clips).map(({ elementId }) => elementId));
	const texts = textsToRead(editor, clips).filter(({ ref }) => !locked.has(ref.elementId));
	if (!texts.length) return;
	const ids = texts.map(({ ref }) => ref.elementId);
	if (ids.some((id) => useClipToolRuns.getState().running.includes(id))) {
		toast.info(t("clipTool.busy"), { duration: 4000 });
		return;
	}
	const sessionSignal = editor.project.getSessionSignal();
	const cancel = new AbortController();
	const signal = AbortSignal.any([cancel.signal, sessionSignal]);
	const id = toast.loading(texts.length > 1 ? t("readAloud.runningMany", { count: texts.length }) : t("readAloud.running", { name: texts[0].element.name }), {
		duration: Number.POSITIVE_INFINITY,
		action: { label: t("common.cancel"), onClick: () => cancel.abort() },
	});
	useClipToolRuns.setState(({ running }) => ({ running: [...running, ...ids] }));
	try {
		const spoken: { text: (typeof texts)[number]; mediaId: string; duration: number; words?: SpokenWord[] }[] = [];
		const session = { projectId, signal: sessionSignal };
		for (const text of texts) {
			const content = String(text.element.params.content).trim();
			const response = await fetchImpl("/api/agent/voice", {
				method: "POST", headers: { "Content-Type": "application/json" }, signal, body: JSON.stringify({ text: content }),
			});
			const answer = (await response.json().catch(() => ({ error: t("separate.failedServer") }))) as SpeechAnswer;
			if (!response.ok || answer.error !== undefined) throw new Error(answer.error ?? t("separate.failedServer"));
			const download = await fetchImpl(`/api/agent/file?p=${encodeURIComponent(answer.path)}`, { signal });
			if (!download.ok) throw new Error(t("separate.failedServer"));
			const blob = await download.blob();
			const name = `${text.element.name} · ${t("readAloud.part")}`;
			const asset = await editor.media.importFile({
				session, name, file: new File([blob], `${safeFileName(name)}.wav`, { type: "audio/wav" }),
				...(answer.words?.length && { words: answer.words }),
			});
			signal.throwIfAborted();
			if (!asset) throw new Error(t("readAloud.failedImport"));
			spoken.push({ text, mediaId: asset.id, duration: asset.duration ?? answer.duration, words: answer.words });
		}
		// The texts may have been deleted, moved, trimmed, edited or locked meanwhile, or another scene opened: those stay.
		const scene = editor.scenes.getActiveSceneOrNull();
		const lockedNow = scene ? new Set(lockedRefs(scene.tracks, texts.map(({ ref }) => ref)).map(({ elementId }) => elementId)) : new Set<string>();
		const now = new Map(textsToRead(editor, texts.map(({ ref }) => ref)).map(({ element }) => [element.id, element]));
		const placed = scene?.id !== sceneId ? [] : spoken.filter(({ text }) => {
			const current = now.get(text.ref.elementId);
			return current && !lockedNow.has(current.id) && current.startTime === text.element.startTime && current.trimStart === text.element.trimStart &&
				current.duration === text.element.duration && current.params.content === text.element.params.content;
		});
		if (!placed.length) {
			toast.warning(t("readAloud.changed"), { id, duration: 8000, action: undefined });
			return;
		}
		const commands: Command[] = [];
		const timed: { trackId: string; elementId: string; patch: { caption: CaptionData } }[] = [];
		for (const { text, mediaId, duration, words } of placed) {
			commands.push(new AddMediaAssetCommand({ projectId, assetId: mediaId }));
			commands.push(new InsertElementCommand({
				element: buildElementFromMedia({
					mediaId, mediaType: "audio", name: `${text.element.name} · ${t("readAloud.part")}`,
					duration: mediaTimeFromSeconds({ seconds: duration }), startTime: text.element.startTime,
				}),
				placement: { mode: "auto", trackType: "audio" },
			}));
			const caption = spokenCaption(text.element, words);
			if (caption) timed.push({ ...text.ref, patch: { caption } });
		}
		if (timed.length) commands.push(new UpdateElementsCommand({ updates: timed }));
		editor.command.execute({ command: new BatchCommand(commands) });
		toast.success(placed.length < spoken.length ? t("readAloud.donePartly", { count: placed.length, total: spoken.length }) : t("readAloud.done"), { id, duration: 6000, action: undefined });
	} catch (error) {
		if (signal.aborted) {
			if (sessionSignal.aborted) dismissToast(id);
			else toast.info(t("readAloud.cancelled"), { id, duration: 4000, action: undefined });
			return;
		}
		toast.error(t("readAloud.failed"), { id, duration: 10_000, action: undefined, description: localizeErrorDetail(error instanceof Error ? error.message : String(error), t) });
	} finally {
		useClipToolRuns.setState(({ running }) => ({ running: running.filter((running) => !ids.includes(running)) }));
	}
}
