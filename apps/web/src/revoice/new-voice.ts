// Use as new voice: the sound clips a person picked take the place of the old voice that says the same words, and
// the edit follows (see replace-voice). One Undo step; what is worth a look is listed above the timeline.
import { toast } from "sonner";
import { create } from "zustand";
import type { ScriptLine } from "@/agent/script-lines";
import { buildEditItems } from "@/agent/snapshot";
import { ScenesChangeCommand } from "@/commands/timeline/element/compound";
import type { EditorCore } from "@/core";
import { localizeErrorDetail } from "@/i18n/error-details";
import type { createTranslator } from "@/i18n/translate";
import type { SourceWord } from "@/media/words";
import { linesOfTake } from "@/recording/script-store";
import { requestTakeWords, useTakeWordsRuns, useTakeWordsStatus, wordsServiceAvailable } from "@/recording/take-words";
import type { Command } from "@/commands/base-command";
import type { ElementRef, SceneTracks, TimelineElement, TScene, UploadAudioElement } from "@/timeline";
import { isLockedElement } from "@/timeline/lock";
import { TICKS_PER_SECOND } from "@/wasm";
import type { FrameRate } from "opencut-wasm";
import type { Recording } from "./lay-voice";
import { findOldVoice, hasOtherVoice, type OldVoice, voiceClips } from "./old-voice";
import { type ReplacedVoice, replaceVoice } from "./replace-voice";
import { wordsFromScript } from "./script-words";
import { VoiceError } from "./voice-error";

type Translate = ReturnType<typeof createTranslator>;
type WordsOf = Parameters<typeof replaceVoice>[0]["wordsOf"];
/** Words taken from the script, for recordings that have none of their own, by media id. */
type Guesses = ReadonlyMap<string, readonly SourceWord[]>;

/** Something to look at after the voice changed, at its place on the timeline (seconds). */
export type VoiceRow = { key: string; start: number; end: number } & (
	| { kind: "passage"; was: string; now: string }
	| { kind: "shortened" | "ranOut" | "shared" | "slowed"; clip: { id: string; sceneId: string }; name: string; speed?: number }
);
export type NewVoice = { projectId: string; rows: VoiceRow[]; morePassages: number; captionsGone: string[]; guessed: boolean; command: Command };
/** The voice a person just replaced, until its card is dismissed; and the question which of several voices it replaces. */
export const useNewVoice = create<{ done: NewVoice | null; asking: { clips: string[]; voices: OldVoice[]; guesses?: Guesses } | null }>(() => ({ done: null, asking: null }));

/** How many places there are to look at. */
export const placesToCheck = ({ rows, morePassages, captionsGone }: Pick<NewVoice, "rows" | "morePassages" | "captionsGone">) => rows.length + morePassages + captionsGone.length;

/** A passage is played this long (seconds), as where it ends is not told. */
const PASSAGE = 2;

/** What `replaceVoice` told, in the order of the timeline. */
export function voiceRows({ told, scenes, sceneId }: { told: ReplacedVoice; scenes: TScene[]; sceneId: string }): VoiceRow[] {
	const places = new Map(buildEditItems({ scenes, rootSceneId: sceneId, mediaName: new Map() }).map((item) => [item.id, item]));
	const clip = (kind: "shortened" | "ranOut" | "shared" | "slowed", id: string, speed?: number): VoiceRow[] => {
		const item = places.get(id);
		if (item?.rootStart === undefined || item.rootEnd === undefined) return [];
		const { rootStart: start, rootEnd: end } = item;
		// It ends too early: the end is the place to look at.
		return [{ key: `${kind} ${id}`, kind, start: kind === "ranOut" ? Math.max(start, end - 1) : start, end, clip: { id, sceneId: item.sceneId }, name: item.name, ...(speed !== undefined && { speed }) }];
	};
	return [
		...told.changed.map(({ at, was, now }, index): VoiceRow => ({ key: `passage ${index}`, kind: "passage", start: at, end: at + PASSAGE, was, now })),
		...told.shortened.flatMap((id) => clip("shortened", id)), ...told.slowed.flatMap(({ id, speed }) => clip("slowed", id, speed)),
		...told.ranOut.flatMap((id) => clip("ranOut", id)), ...told.shared.flatMap((id) => clip("shared", id)),
	].sort((a, b) => a.start - b.start);
}

/** A take nobody cut, sped up, keyframed or locked. */
const asRecorded = (clip: TimelineElement, tracks: SceneTracks, fps: FrameRate): clip is UploadAudioElement =>
	clip.type === "audio" && clip.sourceType === "upload" && clip.trimStart === 0 && clip.trimEnd <= (TICKS_PER_SECOND * fps.denominator) / fps.numerator
	&& !clip.retime && !Object.keys(clip.animations ?? {}).length && !tracks.audio.some((track) => isLockedElement(track, clip) && (track.elements as TimelineElement[]).includes(clip));

/**
 * The scenes with the sound clips `ids` as the new voice. A take that is as it was recorded is laid out where the old
 * voice was, with its long pauses; once any of them is cut, sped up or keyframed, all stay as the person has them.
 */
export function withNewVoice({ scenes, sceneId, ids, old, wordsOf, guessed, fps }: { scenes: TScene[]; sceneId: string; ids: ReadonlySet<string>; old: OldVoice; wordsOf: WordsOf; guessed?: boolean; fps: FrameRate }): { scenes: TScene[]; told: ReplacedVoice } {
	const { tracks } = scenes.find(({ id }) => id === sceneId)!;
	const clips = voiceClips(tracks, ids);
	const captions = tracks.overlay.flatMap((track): TimelineElement[] => track.elements).filter((clip) => clip.type === "text" && ids.has(clip.captionOf ?? "")).map(({ id }) => id);
	const whole = clips.filter((clip) => asRecorded(clip, tracks, fps));
	const recordings = !captions.length && whole.length === clips.length ? whole.map((clip): Recording => ({
		mediaId: clip.mediaId, duration: (clip.sourceDuration ?? clip.duration) / TICKS_PER_SECOND, words: wordsOf(clip.mediaId) ?? [], clip,
	})) : undefined;
	return replaceVoice({
		scenes, sceneId, fps, wordsOf, guessed, recordings, old: old.clips.map(({ id }) => id),
		...(!recordings && { placed: clips.map(({ id }) => id), keep: captions }),
	});
}

class NewVoiceCommand extends ScenesChangeCommand {
	constructor(private readonly changed: TScene[], voice: ElementRef[]) {
		super();
		this.selection = voice;
	}
	protected compute(): TScene[] {
		return this.changed;
	}
}

const wordsIn = (editor: EditorCore, guesses?: Guesses): WordsOf => {
	const words = new Map(editor.media.getAssets().map((asset) => [asset.id, asset.words]));
	return (id) => (words.get(id)?.length ? words.get(id) : guesses?.get(id) ?? words.get(id));
};
const nameOf = (editor: EditorCore, clip: TimelineElement) => ("mediaId" in clip && editor.media.getAssets().find(({ id }) => id === clip.mediaId)?.name) || clip.name;

/** A sound that says nothing and is no longer than this is an effect, not a voice. */
const SHORTEST_VOICE = 2;

/** Whether the clip menu offers it: only sound clips are chosen, and the timeline has another voice, or captions of one. */
export function canBeNewVoice({ editor, tracks, clips }: { editor: EditorCore; tracks: SceneTracks; clips: readonly TimelineElement[] }): boolean {
	if (!clips.length || clips.some((clip) => clip.type !== "audio")) return false;
	// A take named after lines of the script has their words.
	const wordsOf = wordsIn(editor, new Map(editor.media.getAssets().flatMap(({ id, name }) => (linesOfTake(name) ? [[id, [{ text: name, start: 0, end: 1 }]]] : []))));
	return hasOtherVoice(tracks, new Set(clips.map(({ id }) => id)), wordsOf)
		&& clips.some((clip) => clip.duration > SHORTEST_VOICE * TICKS_PER_SECOND || ("mediaId" in clip && !!wordsOf(clip.mediaId)?.length));
}

/**
 * After a take was kept: once every line of the script is recorded, an edit made before the voice, or for another one,
 * can follow the takes right away. They are the ones just kept, and those of the other lines beside them. A script
 * without codes is recorded when its last line is (`last`).
 */
export function offerNewVoice({ editor, script, last, t }: { editor: EditorCore; script: readonly ScriptLine[]; last: boolean; t: Translate }): void {
	const project = editor.project.getActiveOrNull(), tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
	if (!project || !tracks) return;
	const assets = new Map(editor.media.getAssets().map((asset) => [asset.id, asset]));
	const assetOf = (clip: TimelineElement) => ("mediaId" in clip && clip.mediaId ? assets.get(clip.mediaId) : undefined);
	const lines = (clip: TimelineElement) => linesOfTake(assetOf(clip)?.name ?? "")?.join();
	const { kept } = editor.voiceOver, recorded = new Set(voiceClips(tracks, kept).map(lines));
	const takes = tracks.audio.flatMap((track) => (track.elements.some(({ id }) => kept.has(id)) ? track.elements.flatMap((clip) =>
		(kept.has(clip.id) || (lines(clip) && !recorded.has(lines(clip)) && asRecorded(clip, tracks, project.settings.fps)) ? [{ trackId: track.id, elementId: clip.id }] : [])) : []));
	const clips = voiceClips(tracks, new Set(takes.map(({ elementId }) => elementId)));
	const codes = script.flatMap(({ code }) => code ?? []);
	const covered = new Set(clips.flatMap((clip) => {
		const at = linesOfTake(assetOf(clip)?.name ?? "")?.map((code) => codes.indexOf(code));
		return at && !at.includes(-1) ? codes.slice(Math.min(...at), Math.max(...at) + 1) : [];
	}));
	if (codes.length ? codes.some((code) => !covered.has(code)) : !last) return;
	const runs = useTakeWordsRuns.getState();
	const heard = clips.every((clip) => lines(clip) || assetOf(clip)?.words?.length || runs[assetOf(clip)?.id ?? ""]);
	if (!heard || !canBeNewVoice({ editor, tracks, clips })) return;
	toast.info(t("newVoice.offer"), { id: "new-voice-offer", duration: 60_000, action: { label: t("newVoice.follow"), onClick: () => useAsNewVoice({ editor, clips: takes, t }) } });
}

/** The clips become the new voice of what says the same words: at once, or after asking which of several voices it is. */
export function useAsNewVoice({ editor, clips, t }: { editor: EditorCore; clips: readonly ElementRef[]; t: Translate }): void {
	const ids = new Set(clips.map(({ elementId }) => elementId));
	const without = putWhereSaid({ editor, ids, t });
	if (without) void withScript({ editor, ids, clip: without.clip, t });
}

/** Puts the new voice in, or asks which voice it replaces. Gives why it could not, when words are missing: of `clip`, or of every other voice. */
function putWhereSaid({ editor, ids, guesses, t }: { editor: EditorCore; ids: ReadonlySet<string>; guesses?: Guesses; t: Translate }): { clip?: TimelineElement } | undefined {
	const { tracks } = editor.scenes.getActiveScene(), runs = useTakeWordsRuns.getState();
	const found = findOldVoice({ tracks, ids, wordsOf: wordsIn(editor, guesses), fetching: (mediaId) => !guesses?.has(mediaId) && !!runs[mediaId] });
	if ("refuse" in found) {
		if (found.refuse === "no-words") return { clip: found.clip };
		toast.info(t("newVoice.fetching", { name: nameOf(editor, found.clip) }));
		return;
	}
	const [voice, other] = found.voices;
	if (!voice) return {};
	if (other) useNewVoice.setState({ asking: { clips: [...ids], voices: found.voices, guesses } });
	else putNewVoice({ editor, ids, old: voice, guesses, t });
}

/** Words are missing: takes read from the script have them from there, when no service can hear them. Else it says what to do. */
async function withScript({ editor, ids, clip, t }: { editor: EditorCore; ids: ReadonlySet<string>; clip?: TimelineElement; t: Translate }): Promise<void> {
	const projectId = editor.project.getActiveOrNull()?.metadata.id, scene = editor.scenes.getActiveSceneOrNull();
	if (!projectId || !scene) return;
	const mediaId = clip && "mediaId" in clip ? clip.mediaId : undefined;
	const can = !!mediaId && await wordsServiceAvailable();
	let missing: { clip?: TimelineElement } | undefined = { clip };
	if (!can || useTakeWordsStatus.getState()[mediaId!] === "failed") {
		const used = new Set(scene.tracks.audio.flatMap((track) => track.elements.flatMap((each) => ("mediaId" in each ? [each.mediaId] : []))));
		const guesses = await wordsFromScript({ projectId, assets: editor.media.getAssets().filter(({ id }) => used.has(id)) });
		if (editor.project.getActiveOrNull()?.metadata.id !== projectId || editor.scenes.getActiveSceneOrNull()?.id !== scene.id) return;
		if (guesses.size) missing = putWhereSaid({ editor, ids, guesses, t });
	}
	if (!missing) return;
	if (!missing.clip) {
		toast.error(t("newVoice.none"), { description: t("newVoice.noneHint") });
		return;
	}
	const name = nameOf(editor, missing.clip), media = "mediaId" in missing.clip ? missing.clip.mediaId : undefined;
	toast.error(t("newVoice.noWords", { name }), can && media
		? { action: { label: t("assets.getWords"), onClick: () => void requestTakeWords(editor, { projectId, mediaId: media, name }) } }
		: { description: t("newVoice.noWordsHint") });
}

export function putNewVoice({ editor, ids, old, guesses, t }: { editor: EditorCore; ids: ReadonlySet<string>; old: OldVoice; guesses?: Guesses; t: Translate }): void {
	const project = editor.project.getActiveOrNull(), scene = editor.scenes.getActiveSceneOrNull();
	if (!project || !scene) return;
	const own = new Map(editor.media.getAssets().map((asset) => [asset.id, asset.words]));
	const guessed = voiceClips(scene.tracks, ids).some((clip) => "mediaId" in clip && !own.get(clip.mediaId)?.length);
	let result: ReturnType<typeof withNewVoice>;
	try {
		result = withNewVoice({ scenes: editor.scenes.getScenes(), sceneId: scene.id, ids, old, wordsOf: wordsIn(editor, guesses), guessed, fps: project.settings.fps });
	} catch (error) {
		const code = error instanceof VoiceError ? error.code : null, name = error instanceof VoiceError ? error.clip ?? "" : "";
		if (code === "locked") toast.error(t("newVoice.locked", { name }));
		else if (code === "other-script") toast.error(t("newVoice.otherScript"));
		else toast.error(t("newVoice.failed"), { description: localizeErrorDetail(error instanceof Error ? error.message : String(error), t) });
		return;
	}
	const { scenes, told } = result;
	const voice = scenes.find(({ id }) => id === scene.id)!.tracks.audio.flatMap((track) => track.elements.flatMap(({ id }) => (told.voice.includes(id) ? [{ trackId: track.id, elementId: id }] : [])));
	const command = new NewVoiceCommand(scenes, voice);
	editor.command.named("history.newVoice", () => editor.command.execute({ command }));
	const done: NewVoice = { projectId: project.metadata.id, rows: voiceRows({ told, scenes, sceneId: scene.id }), morePassages: told.moreChanged, captionsGone: told.captionsGone, guessed, command };
	if (placesToCheck(done)) useNewVoice.setState({ done });
	else {
		useNewVoice.setState({ done: null });
		toast.success(t("newVoice.done"), { description: [told.moved && t("newVoice.moved", { count: told.moved }), guessed && t("newVoice.guessed")].filter(Boolean).join(" ") || undefined });
	}
}
