// The MCP tool make_animation: finds or makes the project, puts the voice in it and hears its words, builds the
// characters and places, and sends the animation (script.ts) as one draft. Made again under the same name, it takes the
// place of the one before.
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { findMedia, pathWords } from "@/candidates/find-media";
import { isBuildingFile, placeTitle } from "@/media/media-utils";
import { parseSourceWords } from "@/media/words";
import { buildBlockyCharacter, skinOfCharacter } from "@/model3d/blocky-character";
import { buildingGlb } from "@/minecraft/building-glb";
import { buildPlace, buildSky, PLACE_NAMES } from "@/model3d/blocky-place";
import type { PropName } from "@/model3d/blocky-props";
import { freeCharacterFile } from "@/model3d/free-character-file";
import { FREE_CHARACTERS, isFreeCharacter } from "@/model3d/free-characters";
import { isGlb, type OwnCharacter, readOwnCharacter } from "@/model3d/own-character";
import { type OwnThing, readOwnThing } from "@/model3d/own-thing";
import { partNamed, partsOf as partsOfFile } from "@/model3d/named-parts";
import { trianglesOf } from "@/model3d/surface";
import { type CharacterLook, drawSkin } from "@/model3d/draw-skin";
import { hasSlimArms, readSkin } from "@/model3d/skin-face";
import { runHeavyTool } from "@/retrieval/process";
import { fileProbeCommand, type Runner, toolsFromEnv } from "@/retrieval/server";
import { renameWithRetry, storedMediaFile } from "@/services/storage/server/files";
import type { TimelineElement } from "@/timeline";
import { sceneCanvas } from "@/timeline/mixes";
import { TICKS_PER_SECOND } from "@/wasm";
import type { WordsOptions } from "@/transcription/hosted-words-server";
import { NeedsSpeechKey } from "@/transcription/key-request";
import { getStoredWords } from "@/transcription/stored-words-server";
import { fingerprintBytes, fingerprintFile, FINGERPRINT_EDGE } from "../asset-fingerprint";
import { type OpenBuilding, openBuilding } from "../building";
import { skinBytes } from "../character";
import type { AgentAsset, AgentElement } from "../elements";
import type { DraftContext } from "../mcp-drafts";
import { createProject, SHAPES } from "../new-project";
import { ffmpegScan } from "../clean-takes-server";
import { ffmpegPauses, type ReadPauses } from "../silence-audio-server";
import { toolSourceFile } from "../tool-source";
import { mediaNamed, readReviewableProject } from "../transcript-view-server";
import { agentFilesFolder, relativeOut } from "../voice";
import { actingLines } from "./check-timeline";
import { LIGHTS, type LightName, moodOf } from "./lights";
import { movesFor } from "./moves-server";
import { lightsFor } from "./lights-server";
import { heldVideo, measureHeldFields } from "../held-field";
import { heldOfVideo } from "../held-measure";
import type { Heard } from "./said";
import { type OwnPlace, readOwnPlace } from "./own-place";
import { earlierVersion, few, keepEdits, sent } from "./remake";
import { type Animation, type AnimationInput, buildAnimation, MAX_SECONDS, propsUsed, readAnimation, readCharacters, readThings, wardrobeOf, silentScenes, squeezeAnimation, thingsHeld } from "./script";
import { doubtfulTimes, listSounds, type Part, soundsBetween, tightenSilence, tightenVoice, timeAfter } from "./tighten";

export type Args = Record<string, unknown>;
/** Over a noisy background, a pause is measured against that background. */
const scanPauses: ReadPauses = async (file, signal, track) => (await ffmpegScan(file, { loudness: false, track }, signal)).pauses;
export type Context = { filesRoot: string; workspace: string; words?: Omit<WordsOptions, "workspace">; drafts: DraftContext; signal: AbortSignal; stage: (text: string) => void; runner?: Runner; /** Stands in for ffmpeg in tests. */ pauses?: ReadPauses };
/** Colors for people described without one, so that no two look the same. */
const SHIRTS = ["blue", "red", "green", "yellow", "purple", "orange"];

const plainName = (name: string) => name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
export const slug = (name: string) => plainName(name).slice(0, 40) || "animation";
/**
 * The id of what is made under a name, up to `most` letters: making it again replaces it, so two names never share
 * one. A name that is too long, or in letters an id cannot have, gets a mark of its own at the end.
 */
export function nameId(name: string, most = 40, without = "animation"): string {
	const plain = plainName(name), whole = name.trim().toLowerCase().normalize("NFC");
	if (plain && plain.length <= most && !/(?![a-z0-9])[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(whole.normalize("NFKD"))) return plain;
	return `${plain.slice(0, most - 7).replace(/-+$/, "") || without}-${createHash("sha256").update(whole).digest("hex").slice(0, 6)}`;
}
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** Everything wrong, in one answer, with where to go on. */
const refused = (problems: readonly string[], projectId?: string) => new Error(`Nothing was placed. Change ${problems.length === 1 ? "this" : `these ${problems.length} things`} and call make_animation again${projectId ? ` with projectId ${projectId}` : ""}:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);

async function soundSeconds(file: string, context: Context): Promise<number> {
	const probe = fileProbeCommand(toolsFromEnv().ffmpeg[0]);
	const { stdout } = await (context.runner ?? runHeavyTool)(probe[0], [...probe.slice(1), "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=codec_type:format=duration", "-of", "json", file], context.signal, context.filesRoot);
	const { streams, format } = JSON.parse(stdout) as { streams?: unknown[]; format?: { duration?: string } }, seconds = Number(format?.duration);
	if (!streams?.length || !(seconds > 0)) throw new Error("it has no sound");
	return seconds;
}

/** How long the sounds are that are heard as a hit lands, by their paths; and which of them cannot be read, by the action that asks for it. */
export async function hitSounds(animation: Pick<Animation, "scenes">, context: Context): Promise<{ seconds: Map<string, number>; problems: string[] }> {
	const seconds = new Map<string, number>(), problems: string[] = [];
	for (const { sound, label } of animation.scenes.flatMap((scene) => scene.actions)) {
		if (!sound || seconds.has(sound)) continue;
		try { seconds.set(sound, await soundSeconds((await toolSourceFile({ file: sound }, context.filesRoot)).file, context)); } catch (error) {
			context.signal.throwIfAborted();
			seconds.set(sound, 0);
			problems.push(`${label}.sound: ${(error as Error).message.replace(/\.$/, "")}. Give a sound file of the agent files folder (find_media type audio), or leave sound out`);
		}
	}
	return { seconds, problems };
}

/** The project's media that is this file already, by its name and bytes. */
async function sameMedia(projectId: string, name: string, print: string, signal: AbortSignal): Promise<string | undefined> {
	const { media } = await readReviewableProject(projectId, signal, { timeline: false });
	for (const item of media.filter((each) => each.name === name)) {
		const stored = await storedMediaFile(projectId, item.id);
		if (stored && await fingerprintFile(stored.file).catch(() => null) === print) return item.id;
	}
	return undefined;
}

type VoiceInput = { path?: string; media?: string; from: number; to?: number; leaveOut: string[]; pauseAfter: string[]; pauses: "cut" | "keep" };
function readVoice(value: unknown): { voice?: VoiceInput; problems: string[] } {
	if (value === undefined) return { problems: [] };
	const raw = (value && typeof value === "object" && !Array.isArray(value) ? value : {}) as Args, { path: file, media, from = 0, to, leaveOut = [], pauseAfter = [], pauses = "cut" } = raw;
	const problems = Object.keys(raw).filter((key) => !["path", "media", "from", "to", "leaveOut", "pauseAfter", "pauses"].includes(key)).map((key) => `voice has no ${key}: it takes path or media, from, to, leaveOut, pauseAfter, pauses`);
	const texts = (list: unknown): list is string[] => Array.isArray(list) && list.every((text) => typeof text === "string" && text.trim());
	if (!texts(leaveOut) || !texts(pauseAfter)) problems.push("voice: leaveOut and pauseAfter are lists of words that are said");
	if (pauses !== "cut" && pauses !== "keep") problems.push("voice.pauses: cut or keep");
	if ((typeof file === "string" && !!file) === (typeof media === "string" && !!media)) problems.push("voice: {path: a sound file under the agent files folder} or {media: its name in the project}");
	if (!isNumber(from) || from < 0 || (to !== undefined && !(isNumber(to) && to > from))) problems.push("voice: from and to are seconds of the recording, to after from");
	return problems.length ? { problems } : { voice: { ...(typeof file === "string" && { path: file }), ...(typeof media === "string" && { media }), from: from as number, ...(to !== undefined && { to: to as number }), leaveOut: leaveOut as string[], pauseAfter: pauseAfter as string[], pauses: pauses as "cut" | "keep" }, problems };
}

/** A model as an element takes it: media the project has already, or a new file. */
export async function modelSource(projectId: string, label: string, glb: Uint8Array, { signal, filesRoot }: Pick<Context, "signal" | "filesRoot">): Promise<{ mediaId: string } | { asset: AgentAsset }> {
	signal.throwIfAborted();
	const edge = 2 * FINGERPRINT_EDGE, print = glb.length <= edge ? fingerprintBytes(glb.length, glb, new Uint8Array()) : fingerprintBytes(glb.length, glb.subarray(0, FINGERPRINT_EDGE), glb.subarray(-FINGERPRINT_EDGE));
	const mediaId = await sameMedia(projectId, label, print, signal);
	if (mediaId) return { mediaId };
	// Named by what is in it, so one animation never changes the file of another.
	const { base, folder } = await agentFilesFolder(filesRoot, "animation"), file = path.join(folder, `${slug(label)}-${createHash("sha256").update(glb).digest("hex").slice(0, 10)}.glb`);
	if (!await fs.stat(file).catch(() => null)) {
		const staged = `${file}.${randomUUID()}.tmp`;
		try {
			await fs.writeFile(staged, glb);
			await renameWithRetry(staged, file);
		} finally {
			await fs.rm(staged, { force: true });
		}
	}
	return { asset: { path: relativeOut(base, file), type: "model", name: label } };
}

/** The models of one's own that are the place of a scene, by the files as they were given; null for one that cannot be read, which is told. */
async function ownPlacesOf(scenes: unknown, projectId: string | undefined, filesRoot: string, problems: string[]): Promise<Map<string, (OwnPlace & { glb: Uint8Array }) | null>> {
	const found = new Map<string, (OwnPlace & { glb: Uint8Array }) | null>();
	for (const [i, scene] of (Array.isArray(scenes) ? scenes as unknown[] : []).entries()) {
		const file = (scene as Args | null)?.place;
		if (typeof file !== "string" || !/\.(glb|gltf)$/i.test(file) || found.has(file)) continue;
		found.set(file, await glbOf(file, projectId, filesRoot).then((glb) => ({ ...readOwnPlace(glb, path.basename(file).replace(/\.[^.]+$/, "")), glb }), (error: Error) => { problems.push(`scenes[${i}].place: ${error.message}`); return null; }));
	}
	return found;
}

/** The buildings that are the place of a scene, by the files as they were given; null for one that cannot be read, which is told. */
async function buildingsOf(scenes: unknown, filesRoot: string, problems: string[]): Promise<Map<string, OpenBuilding | null>> {
	const found = new Map<string, OpenBuilding | null>();
	for (const [i, scene] of (Array.isArray(scenes) ? scenes as unknown[] : []).entries()) {
		const file = (scene as Args | null)?.place;
		if (typeof file !== "string" || !isBuildingFile({ name: file }) || found.has(file)) continue;
		found.set(file, await openBuilding(file, filesRoot).catch((error: Error) => { problems.push(`scenes[${i}].place: ${error.message}`); return null; }));
	}
	return found;
}

/** Where a voice fits on the track Voice, beside what is there but for one clip: at its start, or else behind it all. */
export function freeVoiceStart({ tracks, but, start, length }: { tracks: readonly { name: string; elements: readonly Pick<TimelineElement, "agentId" | "startTime" | "duration">[] }[]; but: string; start: number; length: number }): number {
	const there = tracks.filter(({ name }) => name === "Voice").flatMap(({ elements }) => elements).filter(({ agentId }) => agentId !== but)
		.map(({ startTime, duration }) => ({ from: startTime / TICKS_PER_SECOND, to: (startTime + duration) / TICKS_PER_SECOND }));
	return there.every(({ from, to }) => to <= start || from >= start + length) ? start : Math.ceil(Math.max(...there.map(({ to }) => to)));
}

/** The pauses in seconds of the part that is used. Null when they are not known, also when all of it seems quiet: a sound that never changes is measured as its own background, and cutting it would leave nothing. */
export function pausesOf(quiet: readonly (readonly [number, number])[] | null | undefined, start: number, length: number): [number, number][] | null {
	const pauses = quiet?.map(([from, to]): [number, number] => [Math.max(0, from - start), to - start]).filter(([from, to]) => to > 0 && from < length);
	return !pauses || pauses.some(([from, to]) => from < 0.1 && to > length - 0.1) ? null : pauses;
}

export async function makeAnimation(args: Args, context: Context) {
	const { signal, stage, filesRoot } = context, { name = "Animation", shape, start = 0 } = args;
	const input: AnimationInput = args, people = readCharacters(args.characters), { voice, problems } = readVoice(args.voice);
	problems.push(...people.problems);
	if (typeof name !== "string" || !name.trim() || name.length > 100) problems.push("name: up to 100 letters");
	if (!isNumber(start) || start < 0) problems.push("start: seconds of the timeline");
	if (args.keepEdits !== undefined && typeof args.keepEdits !== "boolean") problems.push("keepEdits: true or false");
	if (args.projectId !== undefined && typeof args.projectId !== "string") problems.push("projectId: from list_projects, or leave it out for a new project");
	if (shape !== undefined && !(typeof shape === "string" && Object.hasOwn(SHAPES, shape))) problems.push(`shape: ${Object.keys(SHAPES).join(", ")}`);
	else if (shape !== undefined && typeof args.projectId === "string") {
		const wanted = SHAPES[shape as keyof typeof SHAPES], { width, height } = (await readReviewableProject(args.projectId, signal, { timeline: false })).project.settings.canvasSize;
		if (Math.abs(width / height - wanted.width / wanted.height) > 0.01) problems.push(`shape: this project is ${width} × ${height}, and stays so; leave shape out`);
	}
	const names = people.characters.map((each) => each.name);
	const skins = new Map<string, Uint8Array>(), owns = new Map<string, OwnCharacter>();
	const given = typeof args.projectId === "string" ? args.projectId : undefined;
	for (const [i, character] of people.characters.entries()) {
		try {
			const skin = character.skin === undefined ? drawSkin({ shirt: SHIRTS[i % SHIRTS.length], ...character.look } as CharacterLook) : await skinOf(character.skin, character.parts, given, filesRoot);
			if (skin instanceof Uint8Array) skins.set(character.name, skin); else owns.set(character.name, skin);
		} catch (error) {
			// What is wrong with a look is told already.
			if (character.skin !== undefined) problems.push(`characters[${i}].skin: ${(error as Error).message}`);
		}
	}
	const given3d = readThings(args.things, names), thingFiles = new Map<string, Uint8Array>(), stateFiles = new Map<string, Uint8Array>();
	problems.push(...given3d.problems);
	for (const [i, thing] of given3d.things.entries()) {
		try {
			const glb = await glbOf(thing.model, given, filesRoot);
			readOwnThing(glb);
			thingFiles.set(thing.name, glb);
		} catch (error) { problems.push(`things[${i}].model: ${(error as Error).message}`); }
		// Its other looks: another file each, or parts of its own by their names, however they are written.
		const own = thingFiles.get(thing.name), parts = own ? [...partsOfFile(own).keys()] : [];
		for (const [state, look] of Object.entries(thing.states ?? {})) {
			if (look.model) try {
				const glb = await glbOf(look.model, given, filesRoot);
				readOwnThing(glb);
				stateFiles.set(`${thing.name} ${state}`, glb);
			} catch (error) { problems.push(`things[${i}].states.${state}.model: ${(error as Error).message}`); }
			for (const key of ["hide", "show"] as const) { const listed = look[key]; if (listed && own) look[key] = listed.flatMap((asked) => { const part = partNamed(parts, asked); if (!part) problems.push(`things[${i}].states.${state}.${key}: ${thing.model} has no part ${JSON.stringify(asked)}. Its parts: ${parts.slice(0, 30).join(", ") || "none has a name"}`); return part ?? []; }); }
		}
	}
	const things = given3d.things.map((each) => each.name);
	const wardrobe = (who: string) => wardrobeOf(owns.get(who)), partsOf = (thing: string) => { const glb = thingFiles.get(thing); return glb ? [...partsOfFile(glb).keys()] : []; };
	const opened = await buildingsOf(args.scenes, filesRoot, problems), buildings = new Map([...opened].map(([file, found]) => [file, found && found.areas.map((area) => ({ ...area, light: area.inside ? "room" : "day" }))]));
	const statesOf = (thing: string) => Object.keys(given3d.things.find(({ name }) => name === thing)?.states ?? {});
	const ownPlaces = await ownPlacesOf(args.scenes, given, filesRoot, problems), places = new Map([...ownPlaces].map(([file, found]) => [file, found && found.setting]));
	const { moves, problems: moveProblems, keep } = await movesFor(args.moves, { workspace: context.workspace, projectId: given, signal });
	problems.push(...moveProblems);
	// A camera held by hand like a video: its movement is measured now, and the scene carries the curve.
	if (Array.isArray(args.scenes) && args.scenes.some((scene) => heldVideo((scene as Args | null)?.held))) {
		const scenes = args.scenes as Args[];
		args.scenes = await measureHeldFields(scenes, (_, at) => `scenes[${at}]`, (asked) => heldOfVideo(asked, { filesRoot, projectId: given, signal }, context.runner && { runner: context.runner })).catch((error: Error) => {
			if (signal.aborted) throw error;
			problems.push(error.message);
			return scenes.map((scene) => (heldVideo(scene.held) ? { ...scene, held: undefined } : scene));
		});
	}
	const { lights, problems: lightProblems, keep: keepLights } = await lightsFor(args.lights, context.workspace, args.scenes);
	problems.push(...lightProblems);
	// Without a voice nothing waits for its words: everything is told before a project is made.
	if (!voice && args.voice === undefined) problems.push(...readAnimation(input, names, { heard: null, length: null, wardrobe, things, partsOf, moves, lights, buildings, places, statesOf }).problems);
	let sound: { file: string; seconds: number } | undefined;
	if (voice?.path) {
		try {
			const { file } = await toolSourceFile({ file: voice.path }, filesRoot);
			sound = { file, seconds: await soundSeconds(file, context) };
		} catch (error) { problems.push(`voice.path: ${(error as Error).message}`); }
	}
	if (voice?.media && !given) problems.push("voice.media: only with the projectId it is in; use path for a file");
	if (problems.length) throw refused(problems, given);

	const id = nameId(name as string);
	const projectId = given ?? (await createProject({ name, shape: shape ?? "tall" })).projectId;
	const before = await readReviewableProject(projectId, signal, { includeStaged: false });
	if (!before.root) throw new Error("The project has no timeline.");
	const sceneId = before.root.id;
	let heard: Heard[] | null = null, length: number | null = null, voiceElements: AgentElement[] = [];
	/** What is left of the voice, given the parts nobody may cut; and the clips that play it. */
	let tighten = (_keep: readonly Part[]): Part[] => [], clipsOf = (_parts: readonly Part[]): AgentElement[] => [];
	const notes: string[] = [], voiceProblems: string[] = [];
	let unheard: string | undefined, needsKey = false, sounds: Part[] | undefined;
	if (voice) {
		let mediaId: string, seconds: number | undefined;
		if (sound) {
			seconds = sound.seconds;
			const label = path.basename(voice.path!);
			const known = await sameMedia(projectId, label, await fingerprintFile(sound.file), signal);
			if (!known) {
				stage("adding the voice");
				const own = before.root.tracks.audio.flatMap(({ elements }) => elements).filter(({ agentId }) => agentId === `${id}-voice`);
				// Only here until its words are heard. The voice of the version before stays where it is meanwhile, so this one goes behind it.
				const length = Math.max(0.1, Math.min(seconds, voice.to ?? seconds) - voice.from), free = freeVoiceStart({ tracks: before.root.tracks.audio, but: `${id}-voice`, start: start as number, length });
				await sent([...own.map(() => ({ op: "delete", match: { agentId: `${id}-voice` } })), { op: "add", element: { agent_id: `${id}-voice`, name: label, asset: { path: voice.path, type: "audio", name: label }, start: free, duration: length, trimStart: voice.from }, track: { name: "Voice", type: "audio" } }], `Voice of ${String(name)}`, projectId, sceneId, context);
			}
			mediaId = known ?? await sameMedia(projectId, label, await fingerprintFile(sound.file), signal) ?? "";
			if (!mediaId) throw new Error(`The voice is in the project ${projectId}, but not saved yet. Call make_animation again with this projectId.`);
		} else {
			const found = mediaNamed((await readReviewableProject(projectId, signal, { timeline: false, includeStaged: false })).media, voice.media!);
			mediaId = found.id;
			seconds = found.duration;
		}
		stage("hearing the words");
		await getStoredWords({ projectId, media: mediaId, signal, onStage: stage }, { ...context.words, workspace: context.workspace }).catch((error: Error) => {
			signal.throwIfAborted();
			unheard = error.message;
			needsKey = error instanceof NeedsSpeechKey;
		});
		const media = (await readReviewableProject(projectId, signal, { timeline: false })).media.find((each) => each.id === mediaId);
		const all = parseSourceWords(media?.words), end = Math.min(voice.to ?? Number.POSITIVE_INFINITY, seconds ?? media?.duration ?? all?.at(-1)?.end ?? MAX_SECONDS);
		if (end - voice.from < 0.5) throw refused([`voice.from: the recording ends at ${end.toFixed(1)} s`], projectId);
		length = end - voice.from;
		heard = all?.filter((word) => word.start >= voice.from - 0.02 && word.start < end).map((word) => ({ text: word.text, start: Math.max(0, word.start - voice.from), end: Math.min(length!, word.end - voice.from) })) ?? null;
		stage("cutting the pauses");
		const file = await storedMediaFile(projectId, mediaId), fps = before.project.settings.fps.numerator / before.project.settings.fps.denominator, cut = voice.pauses === "cut", words = heard, whole = length;
		const quiet = file && await (context.pauses ?? (words?.length ? ffmpegPauses() : scanPauses))(file.file, signal, file.audioTrack).catch(() => { signal.throwIfAborted(); return null; });
		const pauses = pausesOf(quiet, voice.from, whole);
		if (words?.length) {
			const tight = (keep: readonly Part[]) => tightenVoice({ words, length: whole, fps, leaveOut: voice.leaveOut, pauseAfter: voice.pauseAfter, cut, pauses, keep });
			const first = tight([]);
			voiceProblems.push(...first.problems);
			heard = first.words;
			tighten = (keep) => tight(keep).parts;
		} else {
			if (voice.leaveOut.length || voice.pauseAfter.length) voiceProblems.push("voice.leaveOut and pauseAfter need the words of the voice");
			tighten = (keep) => tightenSilence({ length: whole, fps, pauses: (cut && pauses) || [], keep });
			sounds = pauses ? soundsBetween(pauses, whole) : undefined;
			const timed = Array.isArray(input.lines) && input.lines.length > 0 && input.lines.every((line: Args | null) => isNumber(line?.from));
			if (timed) notes.push(`The lines go by your from and to, each line's words spread evenly over it: the words of the voice are not known (${needsKey ? "speech-to-text has no working key" : unheard ?? "it has none"}).`);
			else {
				const missing = needsKey ? `are not known yet. ${unheard} If they do not want a key, ask` : `are not known: ${unheard ?? "none were heard."} Ask the person`;
				voiceProblems.push(`The words of the voice (${whole.toFixed(1)} s long) ${missing} for the seconds each line starts and ends, and give them as from and to. Never guess them.${sounds?.length ? ` The voice sounds at ${listSounds(sounds)} s and is quiet in between.` : ""}`);
			}
		}
		clipsOf = (parts) => parts.map(({ from, to }, i) => ({ agent_id: `${id}-voice-${i + 1}`, name: media?.name ?? "Voice", mediaId, start: (start as number) + timeAfter(parts, from), duration: to - from, trimStart: voice.from + from }));
	}
	const read = readAnimation(input, names, { heard, length, wardrobe, things, partsOf, moves, lights, buildings, places, statesOf });
	// Without words every line lacks its time: told once, above.
	const heardAt = await hitSounds(read.animation, context);
	const wrong = [...(voiceProblems.length && !heard?.length && voice ? read.problems.filter((problem) => !/^lines\[\d+\]: give from and to/.test(problem)) : read.problems), ...heardAt.problems];
	if (wrong.length + voiceProblems.length) throw refused([...notes, ...voiceProblems, ...wrong], projectId);
	let { animation } = read;
	if (length !== null) {
		const doubts = sounds ? doubtfulTimes(animation.lines, sounds) : [];
		if (doubts.length) notes.unshift(`The times of the lines do not fit the voice, so the wrong one may be seen talking: ${doubts.join("; ")}. The voice sounds at ${listSounds(sounds!)} s. If the times are a guess, ask the person for them, or to set up speech-to-text.`);
		const parts = tighten(silentScenes(animation)), cut = length - timeAfter(parts, length);
		animation = squeezeAnimation(animation, parts, !heard?.length);
		voiceElements = clipsOf(parts);
		if (cut > 0.2) notes.push(`${cut.toFixed(1)} s of pauses${voice?.leaveOut.length ? " and left out words" : ""} are cut from the voice. The numbers you give stay seconds of the recording; the times in this answer are on the timeline.`);
		else if (voice?.pauses === "cut" && !heard?.length) notes.push("No pauses were cut: the voice is never quiet for long enough.");
	}

	notes.push(...await keep(), ...await keepLights());
	stage("building the characters and places");
	const props = propsUsed(animation), models = new Map<string, Partial<AgentElement>>();
	const add = async (key: string, label: string, glb: Uint8Array) => { models.set(key, await modelSource(projectId, label, glb, context)); };
	const cast = new Set(animation.scenes.flatMap((scene) => scene.cast.map(({ who }) => who)));
	for (const { name: who, slim } of people.characters) {
		if (!cast.has(who)) { notes.push(`${who} is in no scene's cast, so nobody sees them.`); continue; }
		const own = owns.get(who), holds = props.get(who) as PropName[] | undefined;
		if (own) {
			if (own.missing.length) notes.push(`The model of ${who} has no ${own.missing.join(", ")}, so these stay still. Called otherwise in the file? Say so with parts.`);
			if (holds && !own.joints.has("HandR")) notes.push(`${who} has no HandR, so nobody sees them hold the ${holds.join(", ")}.`);
			await add(`character ${who}`, who, own.build(holds));
			continue;
		}
		const skin = skins.get(who)!, picture = readSkin(skin);
		await add(`character ${who}`, who, buildBlockyCharacter(skin, { slim: slim ?? (picture !== null && hasSlimArms(picture)), props: holds }));
	}
	const thingLooks = new Map<string, Record<string, { model?: Partial<AgentElement> & { own: OwnThing }; hide?: string[]; show?: string[] }>>();
	const held = thingsHeld(animation), ownThings = new Map<string, OwnThing>(), shapes = new Map<string, Float32Array | null>(), solids = new Map<string, readonly Float32Array[]>();
	for (const { name: thing, model: _, ...how } of given3d.things) {
		const { size } = how;
		if (!held.has(thing) && !animation.scenes.some((scene) => scene.things.some(({ what }) => what === thing))) { notes.push(`${thing} is in no scene: give it to somebody with holds or take-out, or put it in things of a scene.`); continue; }
		const glb = thingFiles.get(thing)!, own = readOwnThing(glb, { ...how, stands: !held.has(thing) });
		ownThings.set(thing, own);
		if (own.scale !== 1 && size === undefined) notes.push(`${thing} is made ${Math.max(...own.size).toFixed(2)} long, as its file is in other units. Give it a size to change that: a person is 1.9 tall, a phone 0.38.`);
		if (!held.has(thing)) shapes.set(`thing ${thing}`, trianglesOf(glb));
		await add(`thing ${thing}`, thing, glb);
		const looks: Record<string, { model?: Partial<AgentElement> & { own: OwnThing }; hide?: string[]; show?: string[] }> = {};
		for (const [state, look] of Object.entries(how.states ?? {})) {
			const other = stateFiles.get(`${thing} ${state}`);
			if (!other) { looks[state] = { hide: look.hide, show: look.show }; continue; }
			await add(`thing ${thing} ${state}`, `${thing} ${state}`, other);
			looks[state] = { model: { ...models.get(`thing ${thing} ${state}`)!, own: readOwnThing(other, { size: how.size, front: how.front, stands: true }) } };
		}
		if (Object.keys(looks).length) thingLooks.set(thing, looks);
	}
	/** A building's own light goes with the light of the scene: in another light it is another model. */
	const placeKey = (place: string, light: LightName) => (PLACE_NAMES.some((name) => name === place) ? place : `${place} ${light}`);
	for (const [key, { place, light }] of new Map(animation.scenes.map((scene) => [placeKey(scene.place, scene.light), scene]))) {
		const own = PLACE_NAMES.find((name) => name === place), triangles = own && buildPlace(own);
		if (triangles) { solids.set(key, [trianglesOf(triangles)!]); await add(`place ${key}`, `Place ${place}`, triangles); continue; }
		const mine = ownPlaces.get(place);
		if (mine) {
			solids.set(key, mine.triangles ? [mine.triangles] : []);
			await add(`place ${key}`, `Place ${placeTitle(place)}`, mine.glb);
			const named = [...mine.parts, ...mine.empties], told = `${place}: ${named.length ? `its spots are ${few(named.slice(0, 24))}, beside ${few(Object.keys(mine.setting.spots).filter((spot) => !named.includes(spot) && !spot.startsWith("off-")))}` : "none of its parts or empties has a name, so it has the usual spots only"}.`;
			if (!notes.includes(told)) notes.push(told);
			continue;
		}
		// Working out its light takes seconds: whoever cancelled meanwhile does not wait for the next one.
		await new Promise((resolve) => setImmediate(resolve));
		signal.throwIfAborted();
		const [file, found] = [...opened].find(([file]) => place.startsWith(`${file} `))!, { building, looks, areas } = found!, made = buildingGlb(building, looks, areas.find(({ name }) => place === `${file} ${name}`), LIGHTS[light].lamps[0].at);
		solids.set(key, made.solids);
		await add(`place ${key}`, `Place ${placeTitle(place)} ${light}`, made.glb);
		const left = Object.keys(made.left);
		const without = `${file}: the looks of ${few(left)} are not known, so ${left.length > 1 ? "they are" : "it is"} left out.`;
		if (left.length && !notes.includes(without)) notes.push(without);
	}
	for (const [file, found] of opened) if (found && found.areas.length > 1 && !(args.scenes as Args[]).some((scene) => scene.place === file && scene.area !== undefined)) notes.push(`${file}: seen from the front. It has other areas: ${found.areas.slice(1).map(({ name, what }) => `${name} (${what})`).join("; ")}.`);
	for (const sky of new Set(animation.scenes.map((scene) => (scene.lit ? moodOf(scene.lit) : LIGHTS[scene.light]).sky))) await add(`sky ${sky}`, `Sky ${sky}`, buildSky(sky));

	const now = await readReviewableProject(projectId, signal, { includeStaged: false }), root = now.root!;
	const canvas = sceneCanvas({ scenes: now.scenes, sceneId: root.id, projectCanvas: now.project.settings.canvasSize });
	const built = buildAnimation(animation, { canvas, id, start: start as number, assets: { character: (who) => ({ ...models.get(`character ${who}`)!, ...(owns.has(who) && { own: owns.get(who) }) }), place: (place, light) => ({ ...models.get(`place ${placeKey(place, light)}`)!, shape: solids.get(placeKey(place, light)) }), thing: (thing) => ({ ...models.get(`thing ${thing}`)!, own: ownThings.get(thing)!, shape: shapes.get(`thing ${thing}`), states: thingLooks.get(thing) }), sky: (sky) => models.get(`sky ${sky}`)!, sound: (file) => heardAt.seconds.get(file) ?? 0 } });
	const mine = new RegExp(`^${id}-(voice(-\\d+)?|scene-\\d+|caption-\\d+)$`), earlier = await earlierVersion({ projectId, id, mine, root, scenes: now.scenes }), onMain = start === 0 && earlier.mainIsFree;
	const ops: Args[] = [
		...earlier.gone,
		...built.scenes.map((element) => ({ op: "add", element, track: { name: onMain ? "Main" : "Animation", type: "video" } })),
		...voiceElements.map((element) => ({ op: "add", element, track: { name: "Voice", type: "audio" } })),
		...built.captions.map((element) => ({ op: "add", element, track: { name: "Captions", type: "text", index: 0 } })),
	];
	stage("placing it on the timeline");
	const { failed, staged } = await sent(ops, `Animation ${String(name)}`, projectId, root.id, context);
	const said = Object.fromEntries(animation.scenes.map((scene, i) => [`${id}-scene-${i + 1}`, animation.lines.filter(({ from }) => from >= scene.from - 0.05 && from < scene.to - 0.05).map(({ words }) => words.map(({ text }) => text).join(" ")).join(" / ")]));
	const changes = await keepEdits(earlier, { name: String(name), said, keep: args.keepEdits !== false, notes, context });
	stage("looking over the acting");
	const check = [...await drawnInstead(people.characters, context), ...built.unseen, ...await lookOver()];
	const at = (time: number) => Math.round((time + (start as number)) * 100) / 100;

	/** What still looks wrong in it. It is made by then: what goes wrong here takes nothing away. */
	async function lookOver(): Promise<string[]> {
		try {
			const { root: scene, scenes } = await readReviewableProject(projectId, signal);
			return scene ? await actingLines({ projectId, scene, scenes, canvas, from: start as number, to: (start as number) + animation.length, measure: textMeasure(), signal }) : [];
		} catch (error) {
			signal.throwIfAborted();
			console.warn("The acting was not looked over.", error);
			return [];
		}
	}
	return {
		projectId, name: String(name), start, seconds: Math.round(animation.length * 100) / 100, scenes: animation.scenes.length, captions: built.captions.length,
		...(earlier.old.length && { replaced: true }), ...(staged && { staged: true }), ...(changes.length && { kept: few(changes) }),
		lines: animation.lines.map(({ who, from, to, words }) => ({ who, from: at(from), to: at(to), says: words.map(({ text }) => text).join(" ") })),
		shots: built.shots.map(({ at: from, shot, on }) => `${at(from)} ${shot}${on.length ? ` ${on.join("+")}` : ""}`),
		look: { times: framesToSee(built.shots.map(({ at: from }) => from), animation.length).map(at) },
		...(check.length && { check }),
		...((notes.length || built.notes.length || failed.length) && { notes: [...notes, ...built.notes, ...failed] }),
	};
}

export const textMeasure = () => createCanvas(1, 1).getContext("2d") as unknown as CanvasRenderingContext2D;

/** Who was drawn though the files have a character of that name, and what to send for it. */
export async function drawnInstead(characters: ReturnType<typeof readCharacters>["characters"], { filesRoot, workspace }: Pick<Context, "filesRoot" | "workspace">): Promise<string[]> {
	const lines = await Promise.all(characters.filter((each) => each.skin === undefined).map(async ({ name }) => {
		const words = pathWords(name).length, { results } = await findMedia({ filesRoot, workspace, input: { query: name, type: "model" } });
		const file = results.find((each) => each.acts && each.matched === words);
		return file ? [`${name} is a drawn, blocky character without fingers, and the files have ${file.path}. Send ${JSON.stringify({ name, skin: file.path })} in characters`] : [];
	}));
	return lines.flat();
}

/** Up to six moments, one inside each of the shots that tell most. */
function framesToSee(starts: readonly number[], length: number): number[] {
	const middles = starts.map((from, i) => (from + (starts[i + 1] ?? length)) / 2), step = Math.max(1, middles.length / 6);
	return Array.from({ length: Math.min(6, middles.length) }, (_, i) => Math.round(middles[Math.floor(i * step)] * 100) / 100);
}

/** The GLB of a thing: a file, or a media of the project. */
export async function glbOf(model: string, projectId: string | undefined, filesRoot: string): Promise<Uint8Array> {
	const { file } = await toolSourceFile({ file: model }, filesRoot).catch((error: Error) => { if (!projectId) throw error; return toolSourceFile({ projectId, media: model }, filesRoot); });
	const glb = new Uint8Array(await fs.readFile(file));
	if (!isGlb(glb)) throw new Error(`${model} is no GLB. Export it as one`);
	return glb;
}

/** A free character by its name, a skin's PNG, or a model that acts as it is, when the file is one. */
async function skinOf(skin: string, parts: Record<string, string> | undefined, projectId: string | undefined, filesRoot: string): Promise<Uint8Array | OwnCharacter> {
	if (isFreeCharacter(skin)) {
		const free = FREE_CHARACTERS[skin];
		return "look" in free ? drawSkin(free.look) : readOwnCharacter(await freeCharacterFile(skin, "glb"));
	}
	const source = await toolSourceFile({ file: skin }, filesRoot).then(() => ({ file: skin }), (error: Error) => {
		if (!projectId) throw error;
		return { projectId, media: skin };
	});
	const { file } = await toolSourceFile(source, filesRoot), handle = await fs.open(file);
	const start = new Uint8Array(24);
	try { await handle.read(start, 0, 24, 0); } finally { await handle.close(); }
	if (!isGlb(start)) {
		if (/\.(gltf|fbx|obj|dae|stl|ply)$/i.test(skin)) throw new Error(`${skin}: a model has to be a GLB to act. Export it as one`);
		return (await skinBytes(source, filesRoot)).png;
	}
	const glb = new Uint8Array(await fs.readFile(file));
	return skinOfCharacter(glb) ?? readOwnCharacter(glb, parts);
}
