/**
 * Builds the first draft of a narrated video from its script: one voice clip per script line, back
 * to back, a caption per line from the words spoken in it, and the line's visual on the main track
 * (or a labelled placeholder where the plan has none yet), with the plan's sound effects, blocks and
 * music bed. The result is ordinary draft ops.
 */
import { type Segment, duckKeyframes } from "@/sounds/duck";
import { SCRIPT_LINE_CODE } from "./script-lines";

/** A script line: its code (`A01`) and its text. */
export type ScriptLine = { code: string; text: string };

/** A spoken word, in seconds of the voice file. */
export type VoiceWord = { text: string; start: number; end: number };

/** The voice of one line: a file, or a span of a longer take. */
export type LineVoice = { path: string; duration: number; start?: number; words?: VoiceWord[] };

/** What a line shows, from the plan. */
export type LineVisual = {
	/** What the shot is (`news`, `tech`, `footage`...): named on placeholders and in the result. */
	kind?: string;
	asset?: { path: string; type: "image" | "video"; name?: string };
	/** Seconds into a video asset. */
	trimStart?: number;
	/** What to find or make, shown on the placeholder. */
	note?: string;
	params?: Record<string, unknown>;
};

/** A sound effect of a line, `at` seconds after the line starts (a negative `at` leads into it). */
export type LineSound = { path: string; at?: number; volume?: number; duration?: number; name?: string };

/** Anything an `add` op adds (a title, a graphic, a card) with its `start` in seconds after the line starts. */
export type LineBlock = { track: { name: string; type?: string }; element: Record<string, unknown> };

export type LinePlan = {
	visual?: LineVisual;
	voice?: { path: string; start?: number; end?: number };
	sfx?: LineSound[];
	blocks?: LineBlock[];
};

export type AssemblePlan = Record<string, LinePlan>;

/** A music bed under the whole draft, lowered while the lines are spoken. */
export type MusicBed = {
	path: string;
	/** dB outside speech (default -10). */
	volume?: number;
	/** dB the music goes down while a line is spoken (default -12; 0 keeps it level). */
	duck?: number;
	trimStart?: number;
	fadeIn?: number;
	fadeOut?: number;
	name?: string;
};

const finite = (value: unknown) => typeof value === "number" && Number.isFinite(value);
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** Throws on a plan entry the draft could not use, naming its line. Other keys of an entry are left alone. */
export function checkPlanEntry(code: string, entry: unknown): asserts entry is LinePlan {
	const fail = (what: string) => { throw new Error(`Plan ${code}: ${what}.`); };
	if (!isObject(entry)) fail("must be an object");
	const { sfx, blocks } = entry as LinePlan;
	if (sfx !== undefined) {
		if (!Array.isArray(sfx)) fail("sfx must be a list");
		sfx.forEach((sound, i) => {
			if (!isObject(sound) || typeof sound.path !== "string" || !sound.path) fail(`sfx ${i + 1} needs a path`);
			for (const key of ["at", "volume"] as const) if (sound[key] !== undefined && !finite(sound[key])) fail(`sfx ${i + 1} ${key} must be a number`);
			if (sound.duration !== undefined && !(finite(sound.duration) && sound.duration > 0)) fail(`sfx ${i + 1} duration must be above 0`);
		});
	}
	if (blocks !== undefined) {
		if (!Array.isArray(blocks)) fail("blocks must be a list");
		blocks.forEach((block, i) => {
			if (!isObject(block) || !isObject(block.track) || typeof block.track.name !== "string" || !block.track.name) fail(`block ${i + 1} needs a track with a name`);
			if (!isObject(block.element)) fail(`block ${i + 1} needs an element`);
			for (const key of ["start", "duration"] as const) if (block.element[key] !== undefined && !finite(block.element[key])) fail(`block ${i + 1} ${key} must be a number`);
		});
	}
}

/** Throws on a music bed the draft could not use. */
export function checkMusicBed(music: unknown): asserts music is MusicBed {
	const fail = (what: string) => { throw new Error(`Plan music: ${what}.`); };
	if (!isObject(music) || typeof music.path !== "string" || !music.path) fail("needs a path");
	const bed = music as Record<string, unknown>;
	for (const key of ["volume", "duck", "trimStart", "fadeIn", "fadeOut"]) if (bed[key] !== undefined && !finite(bed[key])) fail(`${key} must be a number`);
	if ((bed.trimStart as number) < 0 || (bed.fadeIn as number) < 0 || (bed.fadeOut as number) < 0) fail("trimStart and fades must be 0 or more");
}

export type AssembleOptions = {
	/** Seconds of silence between lines (default 0: no gaps). */
	gap?: number;
	/** Where the first line starts on the timeline. */
	start?: number;
	/** A caption preset for every line's caption. */
	captionPreset?: string;
	/** A music bed under the lines. */
	music?: MusicBed;
	/** Track names. */
	tracks?: { voice?: string; captions?: string; visuals?: string; placeholders?: string; sfx?: string; music?: string };
};

const CODE = SCRIPT_LINE_CODE;

/** The lines of a script file: `A01. Text of the line`, one per line; other lines are left out. */
export function parseScript(text: string): ScriptLine[] {
	const lines: ScriptLine[] = [];
	const seen = new Set<string>();
	for (const raw of text.split(/\r?\n/)) {
		const match = CODE.exec(raw);
		if (!match) continue;
		const code = match[1].toUpperCase();
		if (seen.has(code)) throw new Error(`Line ${code} appears twice in the script.`);
		seen.add(code);
		lines.push({ code, text: match[2] });
	}
	return lines;
}

/** The duration of a PCM WAV file from its header, or null when it is not one. */
export function wavDuration(bytes: Uint8Array): number | null {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
	if (bytes.length < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;
	let byteRate = 0;
	for (let at = 12; at + 8 <= bytes.length;) {
		const id = tag(at), size = view.getUint32(at + 4, true);
		if (id === "fmt " && at + 16 <= bytes.length) byteRate = view.getUint32(at + 16, true);
		if (id === "data") return byteRate > 0 ? Math.min(size, bytes.length - at - 8) / byteRate : null;
		at += 8 + size + (size % 2);
	}
	return null;
}

const round = (value: number) => Math.round(value * 1000) / 1000;
const fileName = (file: string) => file.split(/[\\/]/).pop() || file;

/**
 * The draft ops for a script. Lines without a voice are left out (listed in `missing`); lines without
 * a visual get a placeholder that names the line and its kind.
 */
export function assembleDraft({ lines, voices, plan = {}, options = {}, lengths = new Map() }: {
	lines: ScriptLine[];
	voices: Map<string, LineVoice>;
	plan?: AssemblePlan;
	options?: AssembleOptions;
	/** Seconds of the sound files the plan names (sound effects, music), by path. */
	lengths?: ReadonlyMap<string, number>;
}) {
	const gap = options.gap ?? 0;
	const names = { voice: "VO", captions: "Captions", visuals: "Main", placeholders: "Placeholders", sfx: "SFX", music: "Music", ...options.tracks };
	const ops: Record<string, unknown>[] = [];
	const placed: { code: string; start: number; duration: number; visual: string }[] = [];
	/** Where footage for a placeholder line goes: a `propose_candidates` target, which a pick takes the placeholder's place in. */
	const targets: Record<string, { start: number; duration: number; track: string; replaces: string }> = {};
	const missing: { code: string; reason: string }[] = [];
	/** When the lines are spoken (their words, else the whole line), in timeline seconds: the music goes down there. */
	const speech: Segment[] = [];
	const sounds: { code: string; index: number; sound: LineSound; start: number; duration: number }[] = [];
	let blocks = 0;
	let time = options.start ?? 0;
	/** Takes whose words went out already: the editor imports a file once, with the words of any reference. */
	const sentWords = new Set<string>();
	for (const [index, line] of lines.entries()) {
		const voice = voices.get(line.code);
		if (!voice || !(voice.duration > 0)) {
			missing.push({ code: line.code, reason: "no voice take" });
			continue;
		}
		const trim = voice.start ?? 0;
		const duration = round(voice.duration);
		const start = round(time);
		const spoken = (voice.words ?? [])
			.filter((word) => word.end > trim && word.start < trim + duration && word.text.trim())
			.map((word) => ({ text: word.text.trim(), start: round(Math.max(0, word.start - trim)), end: round(Math.min(duration, word.end - trim)) }))
			.filter((word) => word.end > word.start);
		if (spoken.length) speech.push(...spoken.map((word) => ({ start: start + word.start, end: start + word.end })));
		else speech.push({ start, end: start + duration });
		const withWords = !!voice.words?.length && !sentWords.has(voice.path);
		if (withWords) sentWords.add(voice.path);
		ops.push({ op: "add", track: { name: names.voice, type: "audio" }, element: {
			agent_id: `vo-${line.code}`, name: line.code, start, duration, trimStart: round(trim),
			asset: { path: voice.path, type: "audio", name: line.code, ...(withWords && { words: voice.words }) },
		} });
		// A caption of the words as spoken (their text must match the timings), else the script line.
		const caption = spoken.length
			? { text: spoken.map((word) => word.text).join(" "), words: spoken }
			: { text: line.text };
		ops.push({ op: "add", track: { name: names.captions }, element: {
			agent_id: `cap-${line.code}`, name: line.code, start, duration, captionOf: `vo-${line.code}`,
			caption: { ...caption, ...(options.captionPreset && { preset: options.captionPreset }) },
		} });
		// The picture lasts until the next line starts, so no gap shows black.
		const last = index === lines.length - 1;
		const shown = round(duration + (last ? 0 : gap));
		const visual = plan[line.code]?.visual;
		if (visual?.asset) {
			ops.push({ op: "add", track: { name: names.visuals, type: "video" }, element: {
				agent_id: `vis-${line.code}`, name: `${line.code}${visual.kind ? ` ${visual.kind}` : ""}`, start, duration: shown,
				...(visual.trimStart !== undefined && { trimStart: visual.trimStart }),
				asset: { name: line.code, ...visual.asset },
				...(visual.params && { params: visual.params }),
			} });
			placed.push({ code: line.code, start, duration, visual: visual.asset.path });
		} else {
			const label = [`[${line.code}${visual?.kind ? ` · ${visual.kind}` : ""}]`, visual?.note].filter(Boolean).join(" ");
			ops.push({ op: "add", track: { name: names.placeholders }, element: {
				agent_id: `todo-${line.code}`, name: `${line.code} placeholder`, start, duration: shown, caption: { text: label },
			} });
			placed.push({ code: line.code, start, duration, visual: "placeholder" });
			targets[line.code] = { start, duration: shown, track: names.visuals, replaces: `todo-${line.code}` };
		}
		for (const [index, sound] of (plan[line.code]?.sfx ?? []).entries()) {
			const length = sound.duration ?? lengths.get(sound.path);
			if (!(length !== undefined && length > 0)) throw new Error(`Plan ${line.code}: the length of sfx ${index + 1} (${sound.path}) is unknown; give it a duration.`);
			sounds.push({ code: line.code, index, sound, start: round(Math.max(0, start + (sound.at ?? 0))), duration: round(length) });
		}
		for (const [index, block] of (plan[line.code]?.blocks ?? []).entries()) {
			const element = block.element;
			ops.push({ op: "add", track: block.track, element: {
				...element, agent_id: element.agent_id ?? `blk-${line.code}-${index + 1}`,
				start: round(start + ((element.start as number | undefined) ?? 0)), duration: (element.duration as number | undefined) ?? shown,
			} });
			blocks++;
		}
		time = start + duration + gap;
	}
	const duration = round(Math.max(0, time - gap - (options.start ?? 0)));

	// Sound effects that would play at once go on tracks of their own (SFX, SFX 2...), as a clip may not overlap another.
	const laneEnds: number[] = [];
	for (const { code, index, sound, start, duration: length } of sounds.sort((a, b) => a.start - b.start)) {
		let lane = laneEnds.findIndex((end) => end <= start + 1e-6);
		if (lane < 0) lane = laneEnds.push(0) - 1;
		laneEnds[lane] = start + length;
		ops.push({ op: "add", track: { name: lane ? `${names.sfx} ${lane + 1}` : names.sfx, type: "audio" }, element: {
			agent_id: `sfx-${code}-${index + 1}`, name: sound.name ?? `${code} sfx`, start, duration: length,
			asset: { path: sound.path, type: "audio", name: fileName(sound.path) },
			...(sound.volume !== undefined && { params: { volume: sound.volume } }),
		} });
	}

	let music: { duration: number; keyframes: number } | undefined;
	if (options.music && duration > 0) {
		const bed = options.music;
		const musicStart = options.start ?? 0;
		const trimStart = bed.trimStart ?? 0;
		const length = lengths.get(bed.path);
		if (length !== undefined && !(length - trimStart > 0)) throw new Error(`Plan music: trimStart ${trimStart} s is past the end of ${bed.path} (${round(length)} s).`);
		// As long as the lines, or until the music runs out.
		const shownFor = round(length === undefined ? duration : Math.min(duration, length - trimStart));
		const volume = bed.volume ?? -10;
		const keyframes = (bed.duck ?? -12) < 0
			? duckKeyframes(speech.map(({ start, end }) => ({ start: start - musicStart, end: end - musicStart })), { duration: shownFor, baseDb: volume, amountDb: bed.duck ?? -12 })
			: [];
		ops.push({ op: "add", track: { name: names.music, type: "audio" }, element: {
			agent_id: "music", name: bed.name ?? "Music", start: round(musicStart), duration: shownFor,
			...(trimStart > 0 && { trimStart }),
			asset: { path: bed.path, type: "audio", name: fileName(bed.path) },
			params: { volume, ...(bed.fadeIn !== undefined && { fadeIn: bed.fadeIn }), ...(bed.fadeOut !== undefined && { fadeOut: bed.fadeOut }) },
			...(keyframes.length && { keyframes }),
		} });
		music = { duration: shownFor, keyframes: keyframes.length };
	}
	return { ops, placed, targets, missing, duration, sfx: sounds.length, blocks, ...(music && { music }) };
}
