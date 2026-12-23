// The voice of an animation without its dead air: pauses and fillers go (as plan_silence_cuts finds them), and so do the
// words an agent leaves out. The rest plays back to back, and every word moves along.
import type { Silence } from "@/transcription/hosted-words";
import { pausesHeard, planSilenceCuts } from "../silence-plan";
import { findSaid, type Heard } from "./said";

type Part = { from: number; to: number };
/** Kept next to each word, in seconds: more when only the words say where the voice is. */
const PAD = 0.1, UNSURE_PAD = 0.16, MIN_GAP = 0.35;

/** `parts`: what plays, in seconds of the voice before; `words` and `length`: of the voice after. */
export function tightenVoice({ words, length, pauses, fps, leaveOut = [], pauseAfter = [], cut = true }: {
	words: readonly Heard[]; length: number; pauses: readonly Silence[] | null; fps: number; leaveOut?: readonly string[]; pauseAfter?: readonly string[]; cut?: boolean;
}): { parts: Part[]; words: Heard[]; length: number; problems: string[] } {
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
	if (!said.length) return { parts: [{ from: 0, to: length }], words: [...words], length, problems: [...problems, "voice.leaveOut leaves nothing said"] };
	const sure = pauses !== null && pausesHeard(words, pauses);
	const plan = planSilenceCuts({
		clips: [{ id: "voice", mediaId: "voice", media: "voice", name: "voice", start: 0, end: length, sourceStart: 0, sourceEnd: length, known: true, phrases: said.map((word) => ({ ...word, sourceStart: word.start, sourceEnd: word.end })) }],
		duration: length, fps, options: { minGap: MIN_GAP, pad: sure ? PAD : UNSURE_PAD, fillers: true, lead: true, tail: true, ignoreMedia: [] },
		...(sure && { pauses: new Map([["voice", [...pauses, ...gone].sort((a, b) => a[0] - b[0])]]) }),
	});
	const wanted = cut ? plan.cuts : plan.cuts.filter((each) => gone.some(([from, to]) => each.start < to && each.end > from));
	const cuts = wanted.filter((each) => !kept.some(({ from, to }) => each.start < to && each.end > from)).sort((a, b) => a.start - b.start);
	const parts: Part[] = [];
	let at = 0;
	for (const { start, end } of cuts) { if (start > at + 1e-6) parts.push({ from: at, to: start }); at = Math.max(at, end); }
	if (length > at + 1e-6) parts.push({ from: at, to: length });
	const after = (time: number) => parts.reduce((sum, { from, to }) => sum + Math.max(0, Math.min(to, time) - from), 0);
	const fillers = cuts.flatMap((each) => ("fillers" in each && each.fillers ? [each] : []));
	const moved = said.filter((word) => !fillers.some(({ start, end }) => word.start >= start - 0.02 && word.end <= end + 0.02))
		.map(({ text, start, end }) => ({ text, start: after(start), end: Math.max(after(start) + 0.04, after(end)) }));
	return { parts, words: moved, length: after(length), problems };
}
