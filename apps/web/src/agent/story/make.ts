// The MCP tool make_story: a narrated video from its script. The plan says what the narrator says, what is seen on
// which word and which real clips play in between; the times, captions, loudness and music follow from the files. Made
// again under the same name, it takes the place of the one before.
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { sceneCanvas } from "@/timeline/mixes";
import type { WordsOptions } from "@/transcription/hosted-words-server";
import type { Args } from "../acting/make";
import { earlierVersion, few, keepEdits, sent } from "../acting/remake";
import { type Heard, laidOver, type Line, momentOf, spreadWords, timeLines, writtenAt } from "../acting/said";
import { CLEAN_TAKES_LOUDNESS, CLEAN_TAKES_PEAK, ffmpegScan, type Scan } from "../clean-takes-server";
import type { DraftContext } from "../mcp-drafts";
import { createProject, SHAPES } from "../new-project";
import { loudnessGain, spanLoudness } from "../span-loudness";
import { readReviewableProject } from "../transcript-view-server";
import { agentFilesFolder, voiceCommand, type VoiceTool } from "../voice";
import { barsOf, cropOf } from "./bars";
import { buildStory, SHORTEST, shotLengths, type StoryMusic, type StoryPart, type StoryShot } from "./build";
import { framed } from "./framing";
import { type ClipPlan, type Framing, type PartPlan, readParts, type SayPlan } from "./plan";
import { hearSource, type Source, sourceOf, wholeWords } from "./source";

export type StoryContext = {
	filesRoot: string; workspace: string; tts?: VoiceTool; words?: Omit<WordsOptions, "workspace">; drafts: DraftContext; signal: AbortSignal; stage: (text: string) => void;
	/** Stands in for ffmpeg in tests. */ scan?: Scan;
};
/** How much softer than the voice the music is (LU). */
const MUSIC_UNDER = 16;
/** Seconds of a song that tell how loud it is. */
const MUSIC_HEARD = 300;
/** The slowest a video too short for its place is played, to last until the next picture. */
const SLOWEST = 0.6;
/** Letters a second somebody says, for a line nobody has spoken yet. */
const LETTERS = 14;
/** Seconds kept around the words of a recorded line. */
const AIR = [0.08, 0.15] as const;

export const storyId = (name: string) => `story-${name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 34) || "1"}`;
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isText = (value: unknown): value is string => typeof value === "string" && !!value.trim();
const refused = (problems: readonly string[], projectId?: string) => new Error(`Nothing was placed. Change ${problems.length === 1 ? "this" : `these ${problems.length} things`} and call make_story again${projectId ? ` with projectId ${projectId}` : ""}:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
const tenth = (seconds: number) => Math.round(seconds * 10) / 10;

export async function makeStory(args: Args, context: StoryContext) {
	const { signal, stage, filesRoot, workspace } = context, { name = "Story", shape, start = 0, captions = true } = args, notes: string[] = [];
	const { parts, problems } = readParts(args.parts), given = typeof args.projectId === "string" ? args.projectId : undefined;
	if (!isText(name) || name.length > 100) problems.push("name: up to 100 letters");
	if (!isNumber(start) || start < 0) problems.push("start: seconds of the timeline");
	if (typeof captions !== "boolean") problems.push("captions: true or false");
	if (args.keepEdits !== undefined && typeof args.keepEdits !== "boolean") problems.push("keepEdits: true or false");
	if (args.projectId !== undefined && !given) problems.push("projectId: from list_projects, or leave it out for a new project");
	if (args.voice !== undefined && !isText(args.voice)) problems.push("voice: one recording with every line of the narrator in it, from find_media");
	const reader = readReader(args.reader), music = readMusic(args.music);
	problems.push(...reader.problems, ...music.problems);
	const project = given ? await readReviewableProject(given, signal, { includeStaged: false }) : null;
	if (project && !project.root) throw new Error("The project has no timeline.");
	let canvas: { width: number; height: number } = SHAPES.tall;
	if (shape !== undefined && !(typeof shape === "string" && Object.hasOwn(SHAPES, shape))) problems.push(`shape: ${Object.keys(SHAPES).join(", ")}`);
	else if (shape !== undefined) canvas = SHAPES[shape as keyof typeof SHAPES];
	if (project) {
		const own = sceneCanvas({ scenes: project.scenes, sceneId: project.root!.id, projectCanvas: project.project.settings.canvasSize });
		if (shape !== undefined && Math.abs(own.width / own.height - canvas.width / canvas.height) > 0.01) problems.push(`shape: this project is ${own.width} × ${own.height}, and stays so; leave shape out`);
		canvas = own;
	}
	const fps = project ? project.project.settings.fps.numerator / project.project.settings.fps.denominator : 30;

	// Every file once, whatever uses it.
	stage("reading the files");
	const sources = new Map<string, Source>();
	const open = async (file: string, label: string, types: readonly Source["type"][]): Promise<Source | null> => {
		try {
			const source = sources.get(file) ?? await sourceOf(file, project ? { id: given!, media: project.media } : null, context);
			sources.set(file, source);
			if (types.includes(source.type)) return source;
			problems.push(`${label}: ${file} is ${source.type === "image" ? "a picture" : source.type === "audio" ? "a sound" : "a video"}, and this takes ${types.map((type) => ({ video: "a video", audio: "a sound", image: "a picture" })[type]).join(" or ")}`);
		} catch (error) {
			signal.throwIfAborted();
			problems.push(`${label}: ${(error as Error).message}`);
		}
		return null;
	};
	const whole = isText(args.voice) ? await open(args.voice, "voice", ["audio", "video"]) : null, song = music.file ? await open(music.file, "music", ["audio", "video"]) : null;
	for (const [i, part] of parts.entries()) {
		if (part.kind === "clip") {
			const source = await open(part.clip, `parts[${i}].clip`, ["video"]);
			if (source?.seconds && part.to > source.seconds + 0.05) problems.push(`parts[${i}].to: ${source.name} is ${source.seconds.toFixed(1)} s long`);
			continue;
		}
		if (part.voice) await open(part.voice, `parts[${i}].voice`, ["audio", "video"]);
		for (const [j, { file }] of part.show.entries()) if (file) await open(file, `parts[${i}].show[${j}]`, ["video", "image"]);
	}
	if (problems.length) throw refused(problems, given);

	// Who speaks when.
	let needsKey: string | null = null;
	const hear = async (source: Source, from: number, to: number): Promise<Heard[] | null> => {
		const { words, key, failed } = await hearSource(source, { from, to, projectId: given }, context);
		needsKey ??= key ?? null;
		if (failed) notes.push(`The words of ${source.name} could not be heard: ${failed}`);
		return words;
	};
	const says = parts.filter((part): part is SayPlan => part.kind === "say"), spoken = new Map<SayPlan, { source: Source; from: number; to: number; words: Heard[]; loudAs: string }>();
	if (whole && says.some((part) => !part.voice)) {
		stage("hearing the narrator");
		const length = whole.seconds ?? 0, mine = says.filter((part) => !part.voice), heard = await hear(whole, 0, length);
		if (!heard?.length) problems.push(`voice: its words are not known, so nobody can tell where each line is in it. ${needsKey ?? "None were heard in it."} Or give each say a voice of its own.`);
		else {
			const { lines, problems: unsaid } = timeLines(mine.map(({ say }) => ({ who: "", says: say })), heard, length, [""]);
			problems.push(...unsaid.map((problem) => problem.replace(/^lines\[(\d+)\]/, (_, i) => `parts[${parts.indexOf(mine[Number(i)])}].say`)));
			if (!unsaid.length) for (const [i, line] of lines.entries()) {
				const from = Math.max(0, line.from - AIR[0], i ? (lines[i - 1].to + line.from) / 2 : 0), to = Math.min(length, line.to + AIR[1], lines[i + 1] ? (line.to + lines[i + 1].from) / 2 : length);
				spoken.set(mine[i], { source: whole, from, to, words: line.words.map((word) => ({ ...word, start: Math.max(0, word.start - from), end: word.end - from })), loudAs: whole.file });
			}
		}
	}
	for (const [i, part] of parts.entries()) {
		if (part.kind !== "say" || spoken.has(part) || (whole && !part.voice)) continue;
		let source = part.voice ? sources.get(part.voice)! : null;
		if (!source && context.tts) {
			stage(`speaking line ${says.indexOf(part) + 1} of ${says.length}`);
			try { source = await speak(part.say, reader.how, context); } catch (error) { signal.throwIfAborted(); problems.push(`parts[${i}].say: ${(error as Error).message}`); break; }
		}
		if (!source) continue;
		stage("hearing the narrator");
		const length = source.seconds ?? 0, heard = await hear(source, 0, length), own = heard?.length ? timeLines([{ who: "", says: part.say }], heard, length, [""]) : null, line = own?.lines[0];
		if (!(length > 0)) { problems.push(`parts[${i}].voice: how long ${source.name} is cannot be read`); continue; }
		if (!line) notes.push(`${heard?.length ? `"${part.say.slice(0, 40)}" is not what is said in ${source.name}` : `The words of ${source.name} are not known`}, so its captions and pictures come at guessed times.`);
		const from = line ? Math.max(0, line.from - AIR[0]) : 0, to = line ? Math.min(length, line.to + AIR[1]) : length;
		spoken.set(part, { source, from, to, words: (line?.words ?? spreadWords(part.say, 0, length)).map((word) => ({ ...word, start: Math.max(0, word.start - from), end: word.end - from })), loudAs: part.voice ? source.file : "spoken" });
	}
	const silent = says.filter((part) => !spoken.has(part));
	if (silent.length && !problems.length) notes.unshift(`${silent.length === says.length ? "Nobody speaks yet" : `${silent.length} lines have no voice yet`}: the times are a guess from how long the lines are. The person can record them over this, or read them all in one take: pass it as voice and make it again.`);

	const measured: { part: ClipPlan; source: Source; said: { who: string; words: Heard[] }[] }[] = [], edges: string[] = [];
	for (const [i, part] of parts.entries()) {
		if (part.kind !== "clip") continue;
		const source = sources.get(part.clip)!, label = `parts[${i}].said`, quiet = !captions || (!!part.said && !part.said.length), timed = part.said?.every((line) => isNumber(line.from));
		if (!timed && !quiet) stage(`hearing ${source.name}`);
		// A little more of it than is seen: a word at its edge is then known whole.
		const first = Math.max(0, part.from - 1), around = (timed || quiet) && !source.words ? null : (await hear(source, first, Math.min(source.seconds ?? Infinity, part.to + 1)))?.map((word) => ({ ...word, start: word.start + first, end: word.end + first })) ?? null;
		if (around) {
			// Where it goes on in the next part, nothing is cut.
			const goesOn = (other: PartPlan | undefined, gap: (clip: ClipPlan) => number) => other?.kind === "clip" && other.clip === part.clip && Math.abs(gap(other)) < 0.05, whole = wholeWords(around, part), was = `${part.from}–${part.to}`;
			if (!goesOn(parts[i - 1], (other) => other.to - part.from)) part.from = Math.round(whole.from * 1000) / 1000;
			if (!goesOn(parts[i + 1], (other) => other.from - part.to)) part.to = Math.round(whole.to * 1000) / 1000;
			if (was !== `${part.from}–${part.to}`) edges.push(`${source.name} ${part.from}–${part.to} s (not ${was})`);
		}
		if (quiet) { measured.push({ part, source, said: [] }); continue; }
		const length = part.to - part.from, heard = around?.filter((word) => word.start >= part.from - 0.05 && word.end <= part.to + 0.05).map((word) => ({ text: word.text, start: Math.max(0, word.start - part.from), end: Math.min(length, word.end - part.from) })) ?? null;
		if (!part.said) {
			if (heard?.length) measured.push({ part, source, said: [{ who: "", words: heard }] });
			else { measured.push({ part, source, said: [] }); if (!heard) notes.push(`What is said in ${source.name} at ${part.from} s has no captions: give it as said, each {who, says, from}.`); }
			continue;
		}
		const lines = timeLines(part.said.map((line) => ({ who: line.who ?? "", says: line.says, ...(line.from !== undefined && { from: line.from - part.from }), ...(line.to !== undefined && { to: line.to - part.from }) })), heard, length, []);
		// Heard wrong, as names and mumbled words often are: what the plan says is right, and when somebody speaks is known.
		if (lines.problems.length && heard?.length && part.said.every(({ from }) => from === undefined)) {
			notes.push(`Not every word of said in parts[${i}] was heard so (heard: "${heard.map(({ text }) => text).join(" ").slice(0, 120)}"), so its captions go over the time somebody speaks: look at them.`);
			measured.push({ part, source, said: laidOver(part.said.map(({ who = "", says: text }) => ({ who, says: text })), heard) });
			continue;
		}
		if (lines.problems.length) problems.push(...(heard?.length ? lines.problems.map((problem) => problem.replace(/^lines\[(\d+)\]/, `${label}[$1]`)) : [`${label}: the words of ${source.name} are not known. Give each line from: the second of the video it is said at, which must lie between ${part.from} and ${part.to}.${needsKey ? ` Never guess it. ${needsKey}` : ""}`]));
		// Nobody has heard them: they are said about as fast as people speak, not until the next line.
		const spread = (line: Line, j: number) => (heard?.length || part.said![j].to !== undefined ? line.words : spreadWords(part.said![j].says, line.from, Math.min(line.to, line.from + part.said![j].says.length / LETTERS + 0.3)));
		measured.push({ part, source, said: lines.lines.map((line, j) => ({ who: line.who, words: spread(line, j) })) });
	}
	if (problems.length) throw refused(problems, given);

	stage("measuring how loud everything is");
	const scan = context.scan ?? ffmpegScan, aim = (under = 0) => ({ target: CLEAN_TAKES_LOUDNESS - under, ceiling: CLEAN_TAKES_PEAK });
	const loudness = async (pieces: readonly { source: Source; from: number; to: number }[]) => {
		const read = [];
		for (const { source, from, to } of pieces) {
			const { frames } = await scan(source.file, { loudness: true, track: source.track, span: { from, to } }, signal).catch((error: Error) => { signal.throwIfAborted(); notes.push(`How loud ${source.name} is could not be measured: ${error.message}`); return { frames: null }; });
			if (frames) read.push({ frames, start: 0, end: to - from });
		}
		return read.length ? spanLoudness(read) : { integrated: null, truePeak: null };
	};
	// One recording keeps one volume: a line said softly stays soft.
	const voices = new Map<string, number>();
	for (const key of new Set([...spoken.values()].map(({ loudAs }) => loudAs))) voices.set(key, loudnessGain(await loudness([...spoken.values()].filter(({ loudAs }) => loudAs === key)), aim()) ?? 0);

	const speakers = [...new Set(measured.flatMap(({ said }) => said.map(({ who }) => who)).filter(Boolean))], story: StoryPart[] = [], wrong: string[] = [], slowed: string[] = [];
	stage("looking for black bars");
	const barred = new Set<string>(), bars = new Map<object, NonNullable<Framing["crop"]>>();
	await Promise.all(parts.flatMap((part): [Framing, string | undefined, number][] => (part.kind === "clip" ? [[part, part.clip, part.from]] : part.show.map((shot) => [shot, shot.file, shot.from ?? 0]))).map(async ([framing, file, from]) => {
		const source = file ? sources.get(file)! : null;
		if (!source?.size || source.type !== "video" || framing.whole) return;
		const found = await barsOf(source.file, source.size, from, context).catch(() => { signal.throwIfAborted(); return {}; });
		if (Object.keys(found).length) { bars.set(framing, found); barred.add(source.name); }
	}));
	const place = (source: Source, framing: Framing) => {
		if (!source.size) return {};
		const { params, seen } = framed(source.size, canvas, { ...framing, crop: cropOf(framing.crop ?? {}, bars.get(framing)) });
		if (seen < 0.55 && !framing.at) narrow.set(source.name, seen);
		return params;
	}, narrow = new Map<string, number>();
	for (const [i, part] of parts.entries()) {
		if (part.kind === "clip") {
			const { source, said } = measured.find((each) => each.part === part)!, { from, to } = part, gain = loudnessGain(await loudness([{ source, from, to }]), aim());
			if (gain === null) notes.push(`${source.name} is silent at ${from}–${to} s.`);
			story.push({ kind: "clip", name: source.name, ref: source.ref, from, to, volume: Math.round(((gain ?? 0) + part.volume) * 10) / 10, said, params: place(source, part) });
			continue;
		}
		const voice = spoken.get(part), length = voice ? voice.to - voice.from : Math.max(1.2, part.say.length / LETTERS), words = voice?.words ?? spreadWords(part.say, 0, length);
		let after = 0;
		const shots = part.show.map((shot, j): StoryShot => {
			const source = shot.file ? sources.get(shot.file)! : null, trim = shot.from ?? 0;
			let at = 0;
			if (j) {
				const written = isText(shot.when) ? writtenAt(shot.when, words, after) : [];
				if (written.length > 1) notes.push(`"${String(shot.when)}" is said ${written.length} times in parts[${i}], and ${source?.name ?? "the picture"} comes on the first: give more of the words for a later one.`);
				const found = written.length ? { time: written[0] } : momentOf(shot.when, `parts[${i}].show[${j}].when`, words, { after, end: length });
				if ("problem" in found) wrong.push(found.problem); else { at = found.time; after = at + 0.01; }
			}
			return { name: source?.name ?? shot.need!.slice(0, 60), ...(source ? { ref: source.ref, params: place(source, shot) } : { need: shot.need, params: {} }), trim: source?.type === "video" ? trim : 0, at };
		});
		const made: StoryPart = { kind: "say", words, length, ...(voice && { voice: { ref: voice.source.ref, name: `Line ${says.indexOf(part) + 1}`, from: voice.from, volume: voices.get(voice.loudAs)! } }), shots, pause: part.pause, ...(part.music !== undefined && { music: part.music }) };
		story.push(made);
		for (const [j, needed] of shotLengths(made, fps).entries()) {
			const source = part.show[j].file ? sources.get(part.show[j].file!)! : null, label = `parts[${i}].show[${j}]`;
			if (needed < SHORTEST - 1e-6) wrong.push(`${label}: it is seen for ${Math.max(0, needed).toFixed(2)} s, too short to see. Its words come ${j ? "too soon after the one before" : "too early"}: leave one picture out, or take a later word`);
			else if (source?.type === "video" && source.seconds && shots[j].trim + needed > source.seconds + 0.05) {
				const speed = Math.floor(((source.seconds - shots[j].trim - 0.02) / needed) * 100) / 100;
				if (speed >= SLOWEST) { shots[j].speed = speed; slowed.push(`${source.name} at ${Math.round(speed * 100)}%`); continue; }
				wrong.push(`${label}: it is seen for ${needed.toFixed(1)} s, and ${source.name} has ${Math.max(0, source.seconds - shots[j].trim).toFixed(1)} s${shots[j].trim ? ` after its second ${shots[j].trim}` : ""}. Take an earlier from, a longer video, or let another picture take over on a word`);
			}
		}
	}
	if (wrong.length) throw refused(wrong, given);
	if (edges.length) notes.push(`No word is cut in two: ${few(edges)}.`);
	if (slowed.length) notes.push(`Too short for the time they are seen, so played slower: ${few(slowed)}.`);
	for (const [file, seen] of narrow) notes.push(`${file} fills the picture, so only ${Math.round(seen * 100)}% of it is seen, from its middle: at: [x, y] in percent picks another spot, whole: true shows all of it.`);
	if (barred.size) notes.push(`Black bars in the picture are cut off: ${few([...barred])}. whole: true keeps them.`);
	let bed: StoryMusic | undefined;
	if (song?.seconds) bed = { ref: song.ref, name: song.name, length: song.seconds, from: Math.min(music.from, Math.max(0, song.seconds - 1)), volume: Math.round(((loudnessGain(await loudness([{ source: song, from: music.from, to: Math.min(song.seconds, music.from + MUSIC_HEARD) }]), aim(MUSIC_UNDER)) ?? -MUSIC_UNDER) + music.volume) * 10) / 10 };

	const projectId = given ?? (await createProject({ name, shape: shape ?? "tall" })).projectId, id = storyId(name as string), begin = start as number;
	const now = await readReviewableProject(projectId, signal, { includeStaged: false }), root = now.root!;
	const mine = new RegExp(`^${id}-(shot|clip|need|voice|caption|music)-`), earlier = await earlierVersion({ projectId, id, mine, root, scenes: now.scenes });
	const built = buildStory(story, { id, canvas, fps, start: begin, speakers, captions: captions as boolean, music: bed }), onMain = begin === 0 && earlier.mainIsFree;
	const on = (elements: readonly object[], track: object) => elements.map((element) => ({ op: "add", element, track }));
	stage("placing it on the timeline");
	const { failed, staged } = await sent([
		...earlier.gone, ...on(built.main, { name: onMain ? "Main" : "Story", type: "video" }), ...on(built.voice, { name: "Voice", type: "audio" }),
		...on(built.music, { name: "Music", type: "audio" }), ...on(built.captions, { name: "Captions", type: "text", index: 0 }),
	], `Story ${String(name)}`, projectId, root.id, context);
	const kept = await keepEdits(earlier, { name: String(name), keep: args.keepEdits !== false, notes, context });

	const at = (time: number) => Math.round((time + begin) * 100) / 100, moments = built.times.flatMap(({ from, to, shots }) => (shots.length ? shots.map((shot) => (shot.at + shot.to) / 2) : [(from + to) / 2])), step = Math.max(1, moments.length / 8);
	const need = story.flatMap((part, i) => (part.kind === "say" ? part.shots.flatMap((shot, j) => { const { at: from, to } = built.times[i].shots[j]; return shot.ref ? [] : [{ at: at(from), seconds: tenth(to - from), what: shot.need! }]; }) : []));
	return {
		projectId, name: String(name), start: begin, seconds: Math.round(built.length * 100) / 100, captions: built.captions.length,
		...(earlier.old.length && { replaced: true }), ...(staged && { staged: true }), ...(kept.length && { kept: few(kept) }),
		parts: story.map((part, i) => `${at(built.times[i].from)} ${part.kind === "clip" ? `${part.name} ${part.from}–${part.to}` : `${part.shots.map(({ name: shot }, j) => `${j ? `, ${at(built.times[i].shots[j].at)} ` : ""}${shot}`).join("")}`}`),
		...(need.length && { need }), look: { times: Array.from({ length: Math.min(8, moments.length) }, (_, i) => at(moments[Math.floor(i * step)])) },
		...((notes.length || failed.length) && { notes: [...notes, ...failed] }),
	};
}

type Reader = { voice?: string; style?: string; speed?: number };
function readReader(value: unknown): { how: Reader; problems: string[] } {
	if (value === undefined) return { how: {}, problems: [] };
	const raw = (value && typeof value === "object" && !Array.isArray(value) ? value : { "": 0 }) as Args, { voice, style, speed } = raw;
	const fine = Object.keys(raw).every((key) => ["voice", "style", "speed"].includes(key)) && [voice, style].every((each) => each === undefined || isText(each)) && (speed === undefined || isNumber(speed));
	return fine ? { how: raw as Reader, problems: [] } : { how: {}, problems: ["reader: {voice, style, speed}, as in make_voice"] };
}

function readMusic(value: unknown): { file?: string; from: number; volume: number; problems: string[] } {
	const raw = (isText(value) ? { file: value } : value ?? {}) as Args, { file, from = 0, volume = 0 } = raw, none = { from: 0, volume: 0 };
	if (value === undefined) return { ...none, problems: [] };
	if (typeof raw !== "object" || Array.isArray(raw) || !isText(file) || !isNumber(from) || from < 0 || !isNumber(volume) || Object.keys(raw).some((key) => !["file", "from", "volume"].includes(key))) return { ...none, problems: ["music: a song from find_media, or {file, from: seconds into it, volume: dB louder or softer than bopcut makes it}"] };
	return { file, from, volume, problems: [] };
}

/** A line read aloud. The same words in the same voice are spoken once. */
async function speak(text: string, how: Reader, { filesRoot, signal, tts }: StoryContext): Promise<Source> {
	const name = `story-${createHash("sha256").update(JSON.stringify([text, how, typeof tts === "string" ? tts : ""])).digest("hex").slice(0, 16)}`, { folder } = await agentFilesFolder(filesRoot, "voice"), file = path.join(folder, `${name}.wav`);
	if (!await fs.stat(file).catch(() => null)) await voiceCommand({ name, text, replace: true, ...how }, filesRoot, signal, tts);
	return sourceOf(`voice/${name}.wav`, null, { filesRoot, signal });
}
