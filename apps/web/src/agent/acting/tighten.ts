// The voice of an animation without its dead air: pauses and fillers go (as plan_silence_cuts finds them), and so do the
// words an agent leaves out. The rest plays back to back, and everything timed in the recording moves along (timeAfter).
import type { Silence } from "@/transcription/hosted-words";
import { pausesHeard, planSilenceCuts } from "../silence-plan";
import { findSaid, type Heard } from "./said";

export type Part = { from: number; to: number };
/** Kept next to each word, in seconds: more when only the words say where the voice is. */
const PAD = 0.1, UNSURE_PAD = 0.16, MIN_GAP = 0.35;

/** When a moment of the recording plays, once only `parts` of it are left. */
export const timeAfter = (parts: readonly Part[], time: number) => parts.reduce((sum, { from, to }) => sum + Math.max(0, Math.min(to, time) - from), 0);

/** What plays when `cuts` go, except where they lie in `keep`. */
function partsLeft(cuts: readonly Silence[], length: number, keep: readonly Part[]): Part[] {
	const gone = keep.reduce((left, { from, to }) => left.flatMap(([start, end]): Silence[] => [[start, Math.min(end, from)], [Math.max(start, to), end]]).filter(([start, end]) => end > start + 1e-6), [...cuts]).sort((a, b) => a[0] - b[0]);
	const parts: Part[] = [];
	let at = 0;
	for (const [start, end] of gone) { if (start > at + 1e-6) parts.push({ from: at, to: start }); at = Math.max(at, end); }
	if (length > at + 1e-6) parts.push({ from: at, to: length });
	return parts;
}

/** The same for a voice whose words nobody knows: only what is silent in the sound itself goes. */
export function tightenSilence({ length, pauses, fps, keep = [] }: { length: number; pauses: readonly Silence[]; fps: number; keep?: readonly Part[] }): Part[] {
	return partsLeft(pauses.flatMap(([from, to]): Silence[] => {
		const start = from <= 0.02 ? 0 : Math.ceil((from + UNSURE_PAD) * fps) / fps, end = to >= length - 0.02 ? length : Math.floor((to - UNSURE_PAD) * fps) / fps;
		return Math.min(to, length) - from >= MIN_GAP && end > start ? [[start, end]] : [];
	}), length, keep);
}

/** Where a voice sounds, between pauses long enough to tell sentences apart. */
export function soundsBetween(pauses: readonly Silence[], length: number): Part[] {
	return partsLeft(pauses.filter(([from, to]) => to - from >= 0.25).map(([from, to]): Silence => [Math.max(0, from), Math.min(length, to)]), length, []).filter(({ from, to }) => to - from >= 0.1);
}

const said = ({ from, to }: Part) => `${from.toFixed(1)}–${to.toFixed(1)}`;
export const listSounds = (sounds: readonly Part[]) => sounds.slice(0, 40).map(said).join(", ") + (sounds.length > 40 ? " …" : "");

/** What tells that the times of lines were guessed: another speaker in the middle of a sound, a line where it is quiet, a sound in no line. */
export function doubtfulTimes(lines: readonly { who: string; from: number; to: number }[], sounds: readonly Part[]): string[] {
	const shared = (a: Part, b: Part) => Math.max(0, Math.min(a.to, b.to) - Math.max(a.from, b.from));
	return [
		...lines.flatMap((line, i) => {
			const label = `lines[${i}] (${line.who}, ${said(line)} s)`, inside = sounds.find(({ from, to }) => line.from > from + 0.35 && line.from < to - 0.35);
			if (sounds.reduce((sum, sound) => sum + shared(line, sound), 0) < (line.to - line.from) * 0.4) return [`${label} is mostly where the voice is quiet`];
			return inside && i > 0 && lines[i - 1].who !== line.who ? [`${label} starts in the middle of a sound that goes from ${said(inside)} s`] : [];
		}),
		...sounds.filter((sound) => sound.to - sound.from >= 0.4 && lines.reduce((sum, line) => sum + shared(line, sound), 0) < (sound.to - sound.from) * 0.4).map((sound) => `the voice sounds from ${said(sound)} s, but no line is there`),
	];
}

/** `parts`: what plays; `words`: those that stay. Both in seconds of the recording. `keep`: what is not cut. */
export function tightenVoice({ words, length, pauses, fps, leaveOut = [], pauseAfter = [], cut = true, keep = [] }: {
	words: readonly Heard[]; length: number; pauses: readonly Silence[] | null; fps: number; leaveOut?: readonly string[]; pauseAfter?: readonly string[]; cut?: boolean; keep?: readonly Part[];
}): { parts: Part[]; words: Heard[]; problems: string[] } {
	const problems: string[] = [], out = new Set<number>(), gone: Silence[] = [], kept: Part[] = [];
	const find = (text: string, field: string) => {
		const found = findSaid(text, words);
		if (!found) problems.push(`voice.${field}: "${text}" is not said`);
		return found;
	};
	for (const text of leaveOut) {
		const found = find(text, "leaveOut");
		if (!found) continue;
		for (let i = found.first; i <= found.last; i++) out.add(i);
		gone.push([words[found.first - 1]?.end ?? 0, words[found.last + 1]?.start ?? length]);
	}
	for (const text of pauseAfter) {
		const found = find(text, "pauseAfter");
		if (found) kept.push({ from: words[found.last].end, to: words[found.last + 1]?.start ?? length });
	}
	const said = words.filter((_, i) => !out.has(i));
	if (!said.length) return { parts: [{ from: 0, to: length }], words: [...words], problems: [...problems, "voice.leaveOut leaves nothing said"] };
	const sure = pauses !== null && pausesHeard(words, pauses);
	const plan = planSilenceCuts({
		clips: [{ id: "voice", mediaId: "voice", media: "voice", name: "voice", start: 0, end: length, sourceStart: 0, sourceEnd: length, known: true, phrases: said.map((word) => ({ ...word, sourceStart: word.start, sourceEnd: word.end })) }],
		duration: length, fps, options: { minGap: MIN_GAP, pad: sure ? PAD : UNSURE_PAD, fillers: true, lead: true, tail: true, ignoreMedia: [] },
		...(sure && { pauses: new Map([["voice", [...pauses, ...gone].sort((a, b) => a[0] - b[0])]]) }),
	});
	const wanted = cut ? plan.cuts : plan.cuts.filter((each) => gone.some(([from, to]) => each.start < to && each.end > from));
	const cuts = wanted.filter((each) => !kept.some(({ from, to }) => each.start < to && each.end > from)).sort((a, b) => a.start - b.start);
	const fillers = cuts.flatMap((each) => ("fillers" in each && each.fillers ? [each] : []));
	const stay = said.filter((word) => !fillers.some(({ start, end }) => word.start >= start - 0.02 && word.end <= end + 0.02));
	return { parts: partsLeft(cuts.map(({ start, end }): Silence => [start, end]), length, keep), words: stay, problems };
}
