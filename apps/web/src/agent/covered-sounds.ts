// Short sounds (a boom, a ding, a line of a meme) that nobody hears because what plays over them is louder. An agent has
// no ears: it lays a sound at a volume that worked elsewhere, and only somebody who listens finds out. The `check` tool
// measures them. A sound is heard where it is louder than all the rest in its own part of the scale: a deep boom comes
// through a voice that is louder as a whole, so it is compared band by band and moment by moment.
import { execFile } from "node:child_process";
import { isPathAnimated } from "@/animation/rule-edits";
import { ffmpegAudioMap } from "@/media/audio-track";
import { toolsFromEnv } from "@/retrieval/server";
import { inBackground } from "@/services/jobs/background";
import type { TimelineElement, TScene } from "@/timeline";
import { VOLUME_DB_MAX } from "@/timeline/audio-constants";
import { audibleSounds, type AudibleSound, type ReviewMedia } from "./review-checks";
import { orderedTracks } from "./scene-graph";

const RATE = 16_000;
/** How finely the levels are compared, in seconds. */
const STEP = 0.05;
/** A sound counts as a short one up to this long, from a file up to `SHORT_FILE` long: no music, no recording cut into pieces. */
const SHORT = 6, SHORT_FILE = 10;
/**
 * The share of a sound's energy that is louder than the rest where it lies. Under `LOST` hardly anything of it is heard
 * (in finished clips that people approved by ear, the softest effect had 0.25); the fix brings it to `HEARD`.
 */
const LOST = 0.2, HEARD = 0.5;
/** The bands, in hertz. */
const EDGES = [60, 200, 500, 1200, 2800, 7000];
/** A sound whose loudest moment is softer than this (-60 dB) is as good as silent by itself. */
const SILENT = 1e-6;
/** Never more than this is asked for, in dB. */
const MAX_RAISE = 40;
export const LOST_LINES = 6;
/** How many short sounds one check listens to: each is read with all that plays with it. */
const MAX_SOUNDS = 100;
/** How many files are read at a time. */
const AT_ONCE = 4;

/** Mono samples (`RATE` a second) of a file's audio track, from `start` for `duration` seconds. */
export type ReadSound = (input: { file: string; track: number; start: number; duration: number }, signal: AbortSignal) => Promise<Float32Array>;

export const readSound: ReadSound = ({ file, track, start, duration }, signal) => new Promise((resolve, reject) => {
	const [exe, ...args] = toolsFromEnv().ffmpeg;
	inBackground(execFile(exe, [...args, "-hide_banner", "-loglevel", "error", "-ss", start.toFixed(3), "-t", duration.toFixed(3), "-i", file, ...ffmpegAudioMap(track), "-ac", "1", "-ar", String(RATE), "-f", "f32le", "-"],
		{ encoding: "buffer", maxBuffer: 64 * 1024 * 1024, windowsHide: true, signal }, (error, stdout) => {
			if (error) return reject(error);
			resolve(new Float32Array(new Uint8Array(stdout.subarray(0, stdout.byteLength - (stdout.byteLength % 4))).buffer));
		}));
});

/** A low or high pass of 12 dB an octave (RBJ), over the samples in place. */
function pass(samples: Float32Array, hertz: number, high: boolean) {
	const turn = (2 * Math.PI * hertz) / RATE, slope = Math.sin(turn) / Math.SQRT2, cosine = Math.cos(turn), whole = 1 + slope;
	const outer = (high ? 1 + cosine : 1 - cosine) / 2 / whole, inner = (high ? -2 : 2) * outer, back1 = (-2 * cosine) / whole, back2 = (1 - slope) / whole;
	let [x1, x2, y1, y2] = [0, 0, 0, 0];
	for (let i = 0; i < samples.length; i++) {
		const x = samples[i], y = outer * (x + x2) + inner * x1 - back1 * y1 - back2 * y2;
		[x2, x1, y2, y1] = [x1, x, y1, y];
		samples[i] = y;
	}
}

/** Per band, the energy up to each sample: the mean over any piece is one subtraction. */
const bandEnergy = (samples: Float32Array): Float64Array[] => EDGES.slice(1).map((top, band) => {
	const part = samples.slice(), sums = new Float64Array(samples.length + 1);
	for (let twice = 0; twice < 2; twice++) {
		pass(part, EDGES[band], true);
		pass(part, top, false);
	}
	for (let i = 0; i < part.length; i++) sums[i + 1] = sums[i] + part[i] ** 2;
	return sums;
});

/** Energies by band and step, one after another. */
type Cells = number[];

/** The share of the energy in `own` that is louder than `rest` in the same place, with `own` raised by `gain` (energy). */
function heardShare(own: Cells, rest: Cells, gain = 1): number {
	let over = 0, all = 0;
	own.forEach((value, i) => {
		all += value;
		if (value * gain > rest[i]) over += value;
	});
	return all > 0 ? over / all : 1;
}

const same = (a: AudibleSound, b: AudibleSound) => a.element.id === b.element.id && a.from === b.from;

type FileOf = (mediaId: string) => Promise<{ file: string; track: number } | null>;

/** Its volume at a moment of the timeline, as a factor: its own, that of the compound clips it is in, and its fades. */
const gainAt = (sound: AudibleSound, time: number) => sound.minimumGain(time - sound.from, time - sound.from);

/** How many steps there are from `from` to `to`; the last can be a part of one. */
const stepsIn = (from: number, to: number) => Math.ceil((to - from) / STEP - 1e-6);

/** The energy of `sound` in each band and step from `from` to `to`, as it plays there: its place in the file, its speed, its volume and fades. */
async function energies(sound: AudibleSound, from: number, to: number, fileOf: FileOf, read: ReadSound, signal: AbortSignal): Promise<Cells | null> {
	const source = await fileOf(sound.mediaId);
	if (!source) return null;
	const inFile = (time: number) => sound.src + sound.speed.sourceAt(Math.min(sound.to, Math.max(sound.from, time)) - sound.from);
	const start = Math.max(0, inFile(from)), end = inFile(to), steps = stepsIn(from, to);
	if (!(end > start)) return null;
	const bands = bandEnergy(await read({ ...source, start, duration: end - start }, signal));
	const at = (time: number) => Math.min(bands[0].length - 1, Math.max(0, Math.round((inFile(time) - start) * RATE)));
	return bands.flatMap((sums) => Array.from({ length: steps }, (_, i) => {
		// The part of the step in which it plays.
		const begin = Math.max(sound.from, from + i * STEP), stop = Math.min(sound.to, to, from + (i + 1) * STEP), a = at(begin), b = at(stop);
		if (b <= a) return 0;
		return ((sums[b] - sums[a]) / (b - a)) * ((stop - begin) / STEP) * gainAt(sound, (begin + stop) / 2) ** 2;
	}));
}

export type LostSound = { element: TimelineElement; at: number; /** How much louder (dB) it has to be to be heard. */ raise: number; /** Its volume can go up that far. */ fits: boolean };

/** The short sounds from `from` to `to` (seconds) that what plays with them covers. */
export async function lostSounds({ root, scenes, media, from, to, fileOf, read = readSound, signal }: {
	root: TScene; scenes: TScene[]; media: readonly ReviewMedia[]; from: number; to: number; fileOf: FileOf; read?: ReadSound; signal: AbortSignal;
}): Promise<{ lost: LostSound[]; /** From here on nothing was listened to: there were too many. */ until?: number }> {
	const lengths = new Map(media.map(({ id, duration }) => [id, duration]));
	const all = audibleSounds(root, scenes, [...media], from, to).filter(({ element, mediaId, from: start, to: end }) => element.type === "audio" && end - start <= SHORT && (lengths.get(mediaId) ?? Infinity) <= SHORT_FILE).sort((a, b) => a.from - b.from);
	const short = all.slice(0, MAX_SOUNDS);
	if (!short.length) return { lost: [] };
	// One that begins before the asked part, or ends after it, is judged by all of it.
	const sounds = audibleSounds(root, scenes, [...media], Math.min(from, short[0].from), Math.max(to, ...short.map((sound) => sound.to)));
	// A clip inside a compound clip comes with the compound's volume added and its id before its own: the draft changes the clip itself.
	const clips = new Map([...scenes, root].flatMap(({ tracks }) => orderedTracks(tracks).flatMap((track) => track.elements.map((element: TimelineElement) => [element.id, element] as const))));
	const found: LostSound[] = [], left = [...short];
	const next = async () => {
		for (let sound = left.shift(); sound; sound = left.shift()) {
			signal.throwIfAborted();
			const { from: start, to: end } = sound;
			const others = sounds.filter((other) => !same(other, sound) && other.from < end && other.to > start);
			if (!others.length) continue;
			try {
				const own = await energies(sound, start, end, fileOf, read, signal);
				if (!own) continue;
				const rest = own.map(() => 0);
				for (const other of others) (await energies(other, start, end, fileOf, read, signal).catch(() => { signal.throwIfAborted(); return null; }))?.forEach((value, i) => { rest[i] += value; });
				if (Math.max(...own) < SILENT || heardShare(own, rest) >= LOST) continue;
				let raise = 1;
				while (raise < MAX_RAISE && heardShare(own, rest, 10 ** (raise / 10)) < HEARD) raise++;
				const loudest = Math.max(...Array.from({ length: stepsIn(start, end) }, (_, i) => gainAt(sound, (start + i * STEP + Math.min(end, start + (i + 1) * STEP)) / 2)));
				found.push({ element: clips.get(sound.element.id.split("/").at(-1)!) ?? sound.element, at: start, raise, fits: 20 * Math.log10(loudest) + raise <= VOLUME_DB_MAX + 0.05 });
			} catch {
				// A file that cannot be read is told where it is used, not here.
				signal.throwIfAborted();
			}
		}
	};
	await Promise.all(Array.from({ length: AT_ONCE }, next));
	return { lost: found.sort((a, b) => a.at - b.at), ...(all.length > MAX_SOUNDS && { until: all[MAX_SOUNDS].from }) };
}

/** What to do about them, a line each. */
export function lostSoundLines({ lost, until }: { lost: readonly LostSound[]; until?: number }): string[] {
	const lines = lost.map(({ element, at, raise, fits }) => {
		const volume = typeof element.params.volume === "number" ? element.params.volume : 0, set = Math.round((volume + raise) * 10) / 10;
		const match = element.agentId ? `{agentId: ${JSON.stringify(element.agentId)}}` : `{id: ${JSON.stringify(element.id)}}`;
		const moves = isPathAnimated({ animations: element.animations, propertyPath: "volume" });
		const fix = !fits || (!moves && set > VOLUME_DB_MAX) ? `lower what plays with it there by ${raise} dB` : moves ? `raise its volume keyframes by ${raise} dB` : `set params.volume ${set}`;
		return `The sound ${JSON.stringify(element.name)} ${match} at ${Math.round(at * 100) / 100} s is hardly heard under what plays with it: ${fix}, unless it is meant to stay in the background.`;
	});
	const said = lines.length <= LOST_LINES ? lines : [...lines.slice(0, LOST_LINES - 1), `${lines.length - LOST_LINES + 1} more sounds are covered like that, the next at ${Math.round(lost[LOST_LINES - 1].at * 100) / 100} s.`];
	return until === undefined ? said : [...said, `Only the first ${MAX_SOUNDS} short sounds were listened to: check again with from ${Math.floor(until * 100) / 100} for the others.`];
}
