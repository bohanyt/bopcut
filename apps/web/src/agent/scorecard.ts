// A scorecard for one edit pass: the leftover mistakes a reviewer would count in the saved timeline,
// from the stored words and the free checks. Two passes over the same recording (for example before and
// after a prompt or tool change) are compared side by side. Only lower is better: the length and the
// words played describe the edit, they do not grade it.
import { parseSourceWords, type SourceWord } from "@/media/words";
import { calculateTotalDuration, type TScene } from "@/timeline";
import { wordInside } from "@/timeline/word-cuts";
import { TICKS_PER_SECOND } from "@/wasm";
import { inspectDraft } from "./draft-check";
import type { PictureReport } from "./draft-check-pictures";
import { timelineTranscript, type TranscriptMedia } from "./packed-transcript";
import { DEFAULT_SILENCE_OPTIONS, isFiller, planSilenceCuts } from "./silence-plan";

/** A word said again within this many seconds of its first reading counts as a repeat. */
export const REPEAT_GAP = 1;
/** Longest phrase (in words) checked for a repeat: "I think I think". */
const REPEAT_WORDS = 3;
/** Places kept per kind in the JSON, so a reviewer can find them on the timeline. */
const EXAMPLES = 10;

export type Usage = { inputTokens?: number; outputTokens?: number; costUsd?: number };
export type Score = {
	seconds: number; words: number;
	clippedWords: number; repeats: number; fillers: number;
	deadAir: number; deadAirSeconds: number; soundWithoutWords: number;
	flashes: number; motion: number;
	/** Picture findings per kind, with `--pictures`; `incomplete` when not every shot was decoded. */
	pictures?: { findings: Record<string, number>; incomplete: boolean };
	usage?: Usage;
	/** Where the counted mistakes are, in timeline seconds (the first few of each kind). */
	places: {
		clippedWords: { at: number; word: string }[]; repeats: { at: number; text: string }[];
		fillers: { at: number; text: string }[]; deadAir: { start: number; end: number }[];
	};
};

const round = (value: number) => Math.round(value * 1000) / 1000;
const normal = (text: string) => text.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
type Played = { start: number; end: number; text: string; key: string };

/** Immediate repeats of one to three words in the played speech, fillers left out. */
export function findRepeats(words: Played[]) {
	const found: { at: number; text: string }[] = [];
	for (let index = 0; index < words.length; index++) {
		for (let size = 1; size <= REPEAT_WORDS && index + 2 * size <= words.length; size++) {
			const first = words.slice(index, index + size), second = words.slice(index + size, index + 2 * size);
			if (!first.every((word, at) => word.key && word.key === second[at].key)) continue;
			if (second[0].start - first[size - 1].end > REPEAT_GAP) continue;
			found.push({ at: round(second[0].start), text: second.map((word) => word.text).join(" ") });
			index += size - 1;
			break;
		}
	}
	return found;
}

export function scoreTimeline({ root, scenes, media, fps, canvas, signal, pictures, usage }: {
	root: TScene; scenes: TScene[]; media: (TranscriptMedia & { width?: number; height?: number })[];
	fps: number; canvas: { width: number; height: number }; signal: AbortSignal;
	pictures?: PictureReport; usage?: Usage;
}): Score {
	const duration = calculateTotalDuration({ tracks: root.tracks }) / TICKS_PER_SECOND;
	const clips = timelineTranscript(root, scenes, media, { groupWords: false });
	const sources = new Map<string, SourceWord[]>();
	const wordsOf = (id: string) => {
		if (!sources.has(id)) sources.set(id, parseSourceWords(media.find((asset) => asset.id === id)?.words) ?? []);
		return sources.get(id)!;
	};
	const clipped: Score["places"]["clippedWords"] = [];
	for (const clip of clips) {
		if (!clip.known || !clip.mediaId || clip.end <= clip.start) continue;
		const words = wordsOf(clip.mediaId);
		const start = wordInside(words, clip.sourceStart), end = wordInside(words, clip.sourceEnd);
		if (start) clipped.push({ at: round(clip.start), word: start.text.trim() });
		if (end && end !== start) clipped.push({ at: round(clip.end), word: end.text.trim() });
	}
	// The same speech on two audible tracks (a camera and a microphone) is one reading, not a repeat.
	const played: Played[] = [];
	for (const word of clips.filter((clip) => clip.known).flatMap((clip) => clip.phrases)
		.map((phrase) => ({ start: phrase.start, end: phrase.end, text: phrase.text, key: normal(phrase.text) }))
		.sort((a, b) => a.start - b.start || a.end - b.end)) {
		if (played.slice(-8).some((other) => other.key === word.key && word.start < other.end && other.start < word.end)) continue;
		played.push(word);
	}
	const fillers = played.filter((word) => isFiller(word.text));
	const spoken = played.filter((word) => !isFiller(word.text));
	const repeats = findRepeats(spoken);
	const plan = planSilenceCuts({ clips, duration, fps, options: { ...DEFAULT_SILENCE_OPTIONS, fillers: false } });
	const deadAir = plan.cuts.filter((cut) => cut.kind === "gap" || cut.kind === "lead");
	const draft = inspectDraft({ root, scenes, media, from: 0, to: duration, canvas, fps, signal });
	const findings: Record<string, number> = {};
	for (const finding of pictures?.findings ?? []) findings[finding.kind] = (findings[finding.kind] ?? 0) + 1;
	return {
		seconds: round(duration), words: spoken.length,
		clippedWords: clipped.length, repeats: repeats.length, fillers: fillers.length,
		deadAir: deadAir.length, deadAirSeconds: round(deadAir.reduce((sum, cut) => sum + cut.seconds, 0)),
		soundWithoutWords: plan.unchecked?.length ?? 0,
		flashes: draft.flashes.length, motion: draft.motion.length,
		...(pictures && { pictures: { findings,
			incomplete: pictures.timedOut || pictures.missingFfmpeg || pictures.limited > 0 || pictures.skipped > 0 } }),
		...(usage && { usage }),
		places: {
			clippedWords: clipped.slice(0, EXAMPLES), repeats: repeats.slice(0, EXAMPLES),
			fillers: fillers.slice(0, EXAMPLES).map((word) => ({ at: round(word.start), text: word.text })),
			deadAir: deadAir.slice(0, EXAMPLES).map((cut) => ({ start: round(cut.start), end: round(cut.end) })),
		},
	};
}

/** The rows of a scorecard: `lower` rows are mistakes, the others describe the edit. */
export function scoreRows(scores: Score[]) {
	const rows: { label: string; lower: boolean; values: (number | undefined)[]; decimals?: number }[] = [
		{ label: "seconds", lower: false, values: scores.map((score) => score.seconds), decimals: 2 },
		{ label: "words played", lower: false, values: scores.map((score) => score.words) },
		{ label: "clipped words", lower: true, values: scores.map((score) => score.clippedWords) },
		{ label: "repeats", lower: true, values: scores.map((score) => score.repeats) },
		{ label: "fillers", lower: true, values: scores.map((score) => score.fillers) },
		{ label: "dead air", lower: true, values: scores.map((score) => score.deadAir) },
		{ label: "dead air seconds", lower: true, values: scores.map((score) => score.deadAirSeconds), decimals: 2 },
		{ label: "sound without words", lower: true, values: scores.map((score) => score.soundWithoutWords) },
		{ label: "flashes", lower: true, values: scores.map((score) => score.flashes) },
		{ label: "motion jumps", lower: true, values: scores.map((score) => score.motion) },
	];
	const kinds = [...new Set(scores.flatMap((score) => Object.keys(score.pictures?.findings ?? {})))].sort();
	if (scores.some((score) => score.pictures)) {
		for (const kind of kinds) {
			rows.push({ label: `picture: ${kind}`, lower: true, values: scores.map((score) => score.pictures ? score.pictures.findings[kind] ?? 0 : undefined) });
		}
	}
	for (const [key, label, decimals] of [["inputTokens", "input tokens", 0], ["outputTokens", "output tokens", 0], ["costUsd", "cost (USD)", 4]] as const) {
		if (scores.some((score) => score.usage?.[key] !== undefined)) {
			rows.push({ label, lower: true, values: scores.map((score) => score.usage?.[key]), ...(decimals && { decimals }) });
		}
	}
	return rows;
}

/** Sums the scores of several recordings; picture and usage totals only when every score has them. */
export function totalScore(scores: Score[]): Score {
	const sum = (pick: (score: Score) => number) => round(scores.reduce((total, score) => total + pick(score), 0));
	const findings: Record<string, number> = {};
	for (const score of scores) for (const [kind, count] of Object.entries(score.pictures?.findings ?? {})) findings[kind] = (findings[kind] ?? 0) + count;
	const usage: Usage = {};
	for (const key of ["inputTokens", "outputTokens", "costUsd"] as const) {
		if (scores.length && scores.every((score) => score.usage?.[key] !== undefined)) usage[key] = sum((score) => score.usage![key]!);
	}
	return {
		seconds: sum((score) => score.seconds), words: sum((score) => score.words),
		clippedWords: sum((score) => score.clippedWords), repeats: sum((score) => score.repeats), fillers: sum((score) => score.fillers),
		deadAir: sum((score) => score.deadAir), deadAirSeconds: sum((score) => score.deadAirSeconds),
		soundWithoutWords: sum((score) => score.soundWithoutWords), flashes: sum((score) => score.flashes), motion: sum((score) => score.motion),
		...(scores.length && scores.every((score) => score.pictures) && {
			pictures: { findings, incomplete: scores.some((score) => score.pictures!.incomplete) } }),
		...(Object.keys(usage).length && { usage }),
		places: { clippedWords: [], repeats: [], fillers: [], deadAir: [] },
	};
}

const pad = (text: string, width: number, left = false) => left ? text.padEnd(width) : text.padStart(width);

/** One table: a column per score, and with two scores the change from the first to the second. */
export function formatScoreTable(names: string[], scores: Score[]): string {
	const rows = scoreRows(scores);
	const show = (value: number | undefined, decimals = 0) => value === undefined ? "-" : value.toFixed(decimals);
	const compare = scores.length === 2;
	const cells = rows.map((row) => {
		const values = row.values.map((value) => show(value, row.decimals));
		if (!compare) return [row.label, ...values];
		const [before, after] = row.values;
		if (before === undefined || after === undefined) return [row.label, ...values, "", ""];
		const change = round(after - before);
		const verdict = !row.lower || change === 0 ? "" : change < 0 ? "better" : "worse";
		return [row.label, ...values, `${change > 0 ? "+" : ""}${change.toFixed(row.decimals ?? 0)}`, verdict];
	});
	const header = ["", ...names, ...(compare ? ["change", ""] : [])];
	const widths = header.map((cell, column) => Math.max(cell.length, ...cells.map((row) => row[column].length)));
	const line = (row: string[]) => row.map((cell, column) => pad(cell, widths[column], column === 0 || column === row.length - 1 && compare)).join("  ").trimEnd();
	const notes = scores.flatMap((score, index) => score.pictures?.incomplete ? [`${names[index]}: not every shot was decoded, so its picture counts are partial.`] : []);
	return [line(header), ...cells.map(line), ...notes].join("\n") + "\n";
}

export function parseUsage(text: string, source: string): Map<string, Usage> {
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch (error) {
		throw new Error(`Could not read the usage in ${source}: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new Error(`The usage in ${source} must map project IDs to {"inputTokens", "outputTokens", "costUsd"}.`);
	}
	const usage = new Map<string, Usage>();
	for (const [projectId, entry] of Object.entries(parsed)) {
		if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error(`The usage of ${projectId} in ${source} is not an object.`);
		const value: Usage = {};
		for (const key of ["inputTokens", "outputTokens", "costUsd"] as const) {
			const number = (entry as Record<string, unknown>)[key];
			if (number === undefined) continue;
			if (typeof number !== "number" || !Number.isFinite(number) || number < 0) throw new Error(`Set ${key} of ${projectId} in ${source} to a nonnegative number.`);
			value[key] = number;
		}
		usage.set(projectId, value);
	}
	return usage;
}
