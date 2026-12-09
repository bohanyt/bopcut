// Clean takes: from narration takes (the person reads the script, repeats lines that went wrong, and
// restarts inside sentences), one clean piece of speech per script line. Pure: the server reads the
// timeline's words and the script, and checks the audio for speech the words missed.
//
// For each coded script line, its takes are found in the words of the takes' kept spans (what the
// person cut out never comes back): a match that tolerates fillers, small paraphrases and suffixes,
// and prefers the later restart when a line is begun again. The last complete take of each line is
// picked; a word group said twice in a row inside it is cut to its last reading. The result is draft
// ops that lay the picked spans back to back on a new narration track, with captions of the words as
// spoken, plus a list of what to check by ear.
import type { ScriptLine } from "./script-lines";
import type { TranscriptClip } from "./packed-transcript";
import { narrationToken } from "./narration-alignment";
import { isFiller } from "./silence-plan";
import type { FrameLoudness } from "./span-loudness";

export type CleanTakesOptions = {
	/** Seconds between lines on the new track. */
	gap: number;
	/** Seconds kept before a line's first word and after its last (never into a neighbouring word). */
	lead: number;
	tail: number;
	/** Share of a line's words a take must have to count as complete. */
	complete: number;
	/** The track the clean lines go on, and the captions track (empty: no captions). */
	track: string;
	captionsTrack: string;
	/** The reading to use for some lines, by line code, counted from 1 in time order (default: the last complete one). */
	takes?: Readonly<Record<string, number>>;
	/**
	 * keep: a line starts with the breath right before its first word, when the takes' sound was checked;
	 * cut (the default): it starts just before the first word.
	 */
	breath?: "cut" | "keep";
};

export const DEFAULT_CLEAN_TAKES_OPTIONS: CleanTakesOptions = { gap: 0.3, lead: 0.08, tail: 0.15, complete: 0.85, track: "Narration", captionsTrack: "Captions" };

/** A spoken word of a take, in timeline order. */
type Spoken = { text: string; token: string; clip: number; start: number; end: number; sourceStart: number; sourceEnd: number };
/** A kept piece of one clip's source. */
export type CleanSpan = { clip: string; mediaId: string; media: string; sourceStart: number; sourceEnd: number };
export type CleanLine = {
	code: string;
	text: string;
	/** clean: a complete take; partial: the best take misses words; missing: no take found. */
	status: "clean" | "partial" | "missing";
	/** How many readings of the line were found (more than one: the earlier ones are left out). */
	takes: number;
	/** With more than one reading: the one used, counted from 1 in time order, and each reading (another is used with `takes`). */
	reading?: number;
	readings?: { reading: number; at: number; complete: boolean; said: string }[];
	/** What the picked take says. */
	said?: string;
	/** Script words the picked take does not say. */
	missing?: string[];
	/** Words said twice in a row inside the take, cut to the last reading. */
	repeats?: string[];
	spans: CleanSpan[];
	/** Root-timeline seconds of the picked take in the takes as they are now. */
	at?: number;
	/** The breath kept before the first word (source seconds, in the first span's recording), with `breath: "keep"`. */
	breath?: { at: number; seconds: number };
	/** Sound inside the picked spans that no word covers (source seconds): often a cut-off restart. */
	unworded?: { media: string; at: number; seconds: number }[];
	/** The picked spans' loudness (LUFS) and true peak (dBTP), and the gain (dB) its pieces get to reach the target. */
	loudness?: { integrated: number; truePeak: number | null; gain: number };
	/** What speech-to-text heard in the line as it will play (when the plan was verified). */
	heard?: HeardLine;
};

/**
 * What speech-to-text heard in a clean line, against what the plan keeps of it (`said`): a word group
 * heard twice in a row, words heard on top of it (a leftover fragment or a comment), fillers, kept
 * words the cut clips (heard with the audio around the pieces, not in the cut), kept words not heard
 * even with that audio (`unclear`: most often too short for the recogniser), and kept words heard as
 * another word (often only how the recogniser spells it).
 */
export type HeardLine = {
	said: string;
	repeats?: string[];
	extra?: string[];
	fillers?: string[];
	missing?: string[];
	unclear?: string[];
	differ?: { kept: string; heard: string }[];
};

/** Fades (seconds) on each side of a splice inside a line, and at a line's outer edges (in its lead and tail). */
export const SPLICE_FADE = 0.02;
export const EDGE_FADE = 0.01;

/** At most this many words and lines are planned in one go. */
export const MAX_CLEAN_TAKES_WORDS = 20_000;
export const MAX_CLEAN_TAKES_LINES = 400;

const round = (value: number) => Math.round(value * 1000) / 1000;
/** Suffixes that do not change what a line says (Indonesian particles and possessive). */
const SUFFIXES = ["nya", "lah", "kah", "pun", "tah"];

function sameWord(a: string, b: string): boolean {
	if (a === b) return true;
	const [short, long] = a.length <= b.length ? [a, b] : [b, a];
	if (short.length >= 3 && SUFFIXES.some((suffix) => long === short + suffix)) return true;
	// A small slip in a long word ("organisation"/"organization") is the same word.
	if (short.length >= 6 && long.length - short.length <= 1) {
		let edits = 0;
		for (let i = 0, j = 0; i < short.length || j < long.length;) {
			if (short[i] === long[j]) { i++; j++; continue; }
			if (++edits > 1) return false;
			if (short.length === long.length) { i++; j++; } else j++;
		}
		return true;
	}
	return false;
}

/** The words of a line or of speech, compared by: lower case, numbers as digits, fillers dropped. */
const tokens = (text: string) => text.split(/\s+/).filter((word) => !isFiller(word)).map(narrationToken).filter(Boolean);
/** A word without the punctuation around it. */
const bare = (word: string) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

/** The script words of `text` that none of the `said` tokens matches (fillers aside). */
function unsaid(text: string, said: Iterable<string>): string[] {
	const heard = [...new Set(said)];
	return text.split(/\s+/).filter((word) => {
		const token = narrationToken(word);
		return token && !isFiller(word) && !heard.some((each) => sameWord(token, each));
	}).map(bare);
}

/** The words of speech as the aligner reads them (fillers left out). */
function spokenWords(heard: readonly { text: string }[]): Spoken[] {
	return heard.flatMap((word, index) => {
		const token = isFiller(word.text) ? "" : narrationToken(word.text);
		return token ? [{ text: word.text, token, clip: 0, start: index, end: index, sourceStart: index, sourceEnd: index }] : [];
	});
}

/**
 * A reading of a line: the words it spans, the words that match the line's, and on the way through
 * the words said in place of a line word (`swapped`: line index, word index) and the line words not
 * said (`unsaid`, line indexes).
 */
type Take = { from: number; to: number; matched: number[]; swapped: [number, number][]; unsaid: number[]; score: number };

/**
 * The best reading of `line` in `words[lo..hi)`: the line aligned whole against a stretch of speech
 * (match +2, a missing or extra word -1). Among equal scores the later end, and on the way back the
 * extra word before the unsaid one, so a line begun again is taken from its last start.
 */
function bestTake(line: string[], words: Spoken[], lo: number, hi: number): Take | null {
	const m = line.length, n = hi - lo;
	if (!m || n <= 0) return null;
	const width = n + 1;
	const score = new Float64Array((m + 1) * width);
	const move = new Uint8Array((m + 1) * width); // 1 diagonal, 2 up (script word not said), 3 left (extra word)
	for (let i = 1; i <= m; i++) {
		score[i * width] = -i;
		move[i * width] = 2;
		for (let j = 1; j <= n; j++) {
			const diagonal = score[(i - 1) * width + j - 1] + (sameWord(line[i - 1], words[lo + j - 1].token) ? 2 : -1);
			const up = score[(i - 1) * width + j] - 1;
			const left = score[i * width + j - 1] - 1;
			let best = diagonal, how = 1;
			if (left > best) { best = left; how = 3; }
			if (up > best) { best = up; how = 2; }
			score[i * width + j] = best;
			move[i * width + j] = how;
		}
	}
	let end = 0;
	for (let j = 1; j <= n; j++) if (score[m * width + j] >= score[m * width + end]) end = j;
	const matched: number[] = [];
	const swapped: [number, number][] = [];
	const unsaid: number[] = [];
	let i = m;
	for (let k = end; i > 0 && k > 0;) {
		const how = move[i * width + k];
		if (how === 1) {
			if (sameWord(line[i - 1], words[lo + k - 1].token)) matched.push(lo + k - 1);
			else swapped.push([i - 1, lo + k - 1]);
			i--; k--;
		} else if (how === 2) unsaid.push(--i);
		else k--;
	}
	while (i > 0) unsaid.push(--i);
	if (!matched.length) return null;
	matched.reverse();
	return { from: matched[0], to: matched.at(-1)!, matched, swapped: swapped.reverse(), unsaid: unsaid.reverse(), score: score[m * width + end] };
}

/** Every reading of `line`: the best one, then the best ones before and after it, and so on. */
function findTakes(line: string[], words: Spoken[], minMatched: number): Take[] {
	const takes: Take[] = [];
	const search = (lo: number, hi: number, depth: number) => {
		if (hi - lo < minMatched || depth > 64) return;
		const take = bestTake(line, words, lo, hi);
		if (!take || take.matched.length < minMatched) return;
		takes.push(take);
		search(lo, take.from, depth + 1);
		search(take.to + 1, hi, depth + 1);
	};
	search(0, words.length, 0);
	return takes.sort((a, b) => a.from - b.from);
}

/** Whether `script` says the tokens `run` in a row itself ("no, no"): then saying it twice is no mistake. */
function scriptSays(script: string[], run: string[]): boolean {
	for (let at = 0; at + run.length <= script.length; at++) {
		if (run.every((token, index) => sameWord(token, script[at + index]))) return true;
	}
	return false;
}

/**
 * Inside a take, a word group said twice in a row ("doesn't have, doesn't have an Xbox"): the first
 * reading is cut, unless the script says it twice too. Returns the words kept and the repeats cut.
 */
function dropRepeats(words: Spoken[], from: number, to: number, script: string[]): { kept: number[]; repeats: string[] } {
	const kept: number[] = [];
	const repeats: string[] = [];
	for (let i = from; i <= to; i++) kept.push(i);
	for (let changed = true; changed;) {
		changed = false;
		for (let size = 4; size >= 1 && !changed; size--) {
			for (let at = 0; at + 2 * size <= kept.length; at++) {
				const first = kept.slice(at, at + size), second = kept.slice(at + size, at + 2 * size);
				if (first.every((word, index) => sameWord(words[word].token, words[second[index]].token)) &&
					!scriptSays(script, [...first, ...second].map((word) => words[word].token))) {
					repeats.push(first.map((word) => words[word].text).join(" "));
					kept.splice(at, size);
					changed = true;
					break;
				}
			}
		}
	}
	return { kept, repeats };
}

/** A take's pauses (source seconds) and its loudness every 0.1 s, from the server's sound check. */
export type TakeSound = { pauses: readonly [number, number][]; frames: FrameLoudness | null };

/**
 * A breath kept before a line: sound of BREATH_MIN to BREATH_MAX seconds that no word covers, ending at
 * most BREATH_REACH before the first word, with its loudest true peak BREATH_BELOW dB or more under the
 * line's speech. Louder sound there is speech the recogniser missed (a cut-off restart): never kept.
 */
export const BREATH_MIN = 0.15;
export const BREATH_MAX = 0.8;
export const BREATH_REACH = 0.35;
export const BREATH_BELOW = 10;
/** Kept clear of the word before the breath, and kept before the breath (its soft start). */
const BREATH_CLEAR = 0.15;
const BREATH_ROOM = 0.05;
const FRAME = 0.1;

/** The true peaks of the 0.1 s frames centred inside `start..end`. */
function framePeaks(frames: FrameLoudness, start: number, end: number): number[] {
	return frames.times.flatMap((time, index) => time - FRAME / 2 >= start - 1e-6 && time - FRAME / 2 <= end + 1e-6 ? [frames.peaks[index]] : []);
}

/**
 * The breath right before a word that starts at `wordStart` (source seconds), or null: the last sound
 * after `from` (where the clip starts, or clear of the word before) that no pause and no word covers,
 * within BREATH_MAX of the word and ending at most BREATH_REACH before it, and quiet next to the line's
 * speech (`speechPeak`, the median true peak of its words). Sound already going at `from` is no breath.
 */
export function breathBefore({ wordStart, from, pauses, words, frames, speechPeak }: {
	wordStart: number;
	from: number;
	pauses: readonly [number, number][];
	words: readonly { start: number; end: number }[];
	frames: FrameLoudness;
	speechPeak: number;
}): { start: number; end: number } | null {
	const window = Math.max(from, wordStart - BREATH_MAX);
	const piece = soundPieces({ start: window, end: wordStart }, pauses, words).at(-1);
	if (!piece || piece.start <= window + 1e-6 || piece.end - piece.start < BREATH_MIN - 1e-6 || wordStart - piece.end > BREATH_REACH + 1e-6) return null;
	const peaks = framePeaks(frames, piece.start, piece.end);
	if (!peaks.length || Math.max(...peaks) > speechPeak - BREATH_BELOW) return null;
	return { start: round(Math.max(window, piece.start - BREATH_ROOM)), end: round(piece.end) };
}

/** The median true peak of the 0.1 s frames inside `words`, or null without one. */
function speechPeakOf(frames: FrameLoudness, words: readonly { sourceStart: number; sourceEnd: number }[]): number | null {
	const peaks = words.flatMap((word) => framePeaks(frames, word.sourceStart, word.sourceEnd)).filter(Number.isFinite).sort((a, b) => a - b);
	return peaks.length ? peaks[Math.floor(peaks.length / 2)] : null;
}

/**
 * The picked words as source spans, a new span where words were cut out or the clip changes. With
 * `breath: "keep"` and the takes' sound, the first span starts with the breath before its first word.
 */
function spansOf(words: Spoken[], kept: number[], clips: TranscriptClip[], { lead, tail, breath }: CleanTakesOptions,
	sound?: ReadonlyMap<string, TakeSound>): { spans: CleanSpan[]; breath?: { at: number; seconds: number } } {
	const spans: CleanSpan[] = [];
	let keptBreath: { at: number; seconds: number } | undefined;
	let open: { clip: number; first: number; last: number } | null = null;
	const close = () => {
		if (!open) return;
		const clip = clips[open.clip];
		const first = words[open.first], last = words[open.last];
		// Never into the word before or after in the same clip: at most halfway to it.
		const before = open.first > 0 && words[open.first - 1].clip === open.clip ? words[open.first - 1].sourceEnd : clip.sourceStart;
		const after = open.last + 1 < words.length && words[open.last + 1].clip === open.clip ? words[open.last + 1].sourceStart : clip.sourceEnd;
		let start = Math.max(clip.sourceStart, first.sourceStart - lead, (before + first.sourceStart) / 2);
		const end = Math.min(clip.sourceEnd, last.sourceEnd + tail, (last.sourceEnd + after) / 2);
		const heard = breath === "keep" && !spans.length ? sound?.get(clip.mediaId!) : undefined;
		if (heard?.frames) {
			// Every word of the clip (fillers too) is sound that is no breath; the breath stays clear of the one before.
			const said = clip.phrases.map((phrase) => ({ start: phrase.sourceStart, end: phrase.sourceEnd }));
			const earlier = said.filter((phrase) => phrase.start < first.sourceStart - 1e-6).at(-1);
			const speechPeak = speechPeakOf(heard.frames, words.slice(open.first, open.last + 1));
			const found = speechPeak === null ? null : breathBefore({ wordStart: first.sourceStart, from: earlier ? Math.max(clip.sourceStart, earlier.end + BREATH_CLEAR) : clip.sourceStart,
				pauses: heard.pauses, words: said, frames: heard.frames, speechPeak });
			if (found && found.start < start) {
				start = found.start;
				keptBreath = { at: round(found.start), seconds: round(found.end - found.start) };
			}
		}
		spans.push({ clip: clip.id, mediaId: clip.mediaId!, media: clip.media, sourceStart: round(Math.min(start, first.sourceStart)), sourceEnd: round(Math.max(end, last.sourceEnd)) });
		open = null;
	};
	for (const index of kept) {
		const word = words[index];
		if (open && open.clip === word.clip && open.last === index - 1) open.last = index;
		else {
			close();
			open = { clip: word.clip, first: index, last: index };
		}
	}
	close();
	return { spans, ...(keptBreath && { breath: keptBreath }) };
}

/**
 * The clean-take plan for `lines` (the script's coded lines) over `clips` (the timeline's audio clips
 * with words, as the transcript reads them: kept spans only).
 */
export function planCleanTakes({ lines, clips, options = DEFAULT_CLEAN_TAKES_OPTIONS, sound }: {
	lines: ScriptLine[];
	clips: TranscriptClip[];
	options?: CleanTakesOptions;
	/** The takes' pauses and loudness by media id, for `breath: "keep"`. */
	sound?: ReadonlyMap<string, TakeSound>;
}) {
	if (lines.length > MAX_CLEAN_TAKES_LINES) throw new Error(`The script has more than ${MAX_CLEAN_TAKES_LINES} lines: plan it in parts.`);
	const usable = clips.filter((clip) => clip.known && clip.mediaId);
	const words: Spoken[] = usable.flatMap((clip, index) => clip.phrases.flatMap((phrase) => {
		const token = isFiller(phrase.text) ? "" : narrationToken(phrase.text);
		return token ? [{ text: phrase.text, token, clip: index, start: phrase.start, end: phrase.end, sourceStart: phrase.sourceStart, sourceEnd: phrase.sourceEnd }] : [];
	}));
	if (words.length > MAX_CLEAN_TAKES_WORDS) throw new Error(`The takes hold more than ${MAX_CLEAN_TAKES_WORDS} words: plan fewer at a time (--media).`);
	const codes = new Set(lines.map((line, index) => line.code ?? String(index + 1)));
	const unknown = Object.keys(options.takes ?? {}).filter((code) => !codes.has(code));
	if (unknown.length) throw new Error(`The script has no line ${unknown.join(", ")}: name a line by its code.`);
	const result: CleanLine[] = [];
	for (const line of lines) {
		const code = line.code ?? String(result.length + 1);
		const script = tokens(line.text);
		const takes = findTakes(script, words, Math.max(1, Math.ceil(script.length * 0.5)));
		const chosen = options.takes?.[code];
		if (chosen !== undefined && !(Number.isInteger(chosen) && chosen >= 1 && chosen <= takes.length)) {
			throw new Error(takes.length ? `Line ${code} has ${takes.length} reading${takes.length > 1 ? "s" : ""}: choose ${code}=1${takes.length > 1 ? ` to ${code}=${takes.length}` : ""}.` : `Line ${code} has no reading in the takes.`);
		}
		if (!takes.length) {
			result.push({ code, text: line.text, status: "missing", takes: 0, spans: [] });
			continue;
		}
		const isComplete = (take: Take) => take.matched.length >= Math.ceil(script.length * options.complete);
		const take = chosen !== undefined ? takes[chosen - 1]
			: takes.filter(isComplete).at(-1) ?? [...takes].sort((a, b) => b.matched.length - a.matched.length || b.from - a.from)[0];
		const { kept, repeats } = dropRepeats(words, take.from, take.to, script);
		const missing = unsaid(line.text, take.matched.map((index) => words[index].token));
		const { spans, breath } = spansOf(words, kept, usable, options, sound);
		result.push({
			code, text: line.text, status: isComplete(take) ? "clean" : "partial", takes: takes.length,
			...(takes.length > 1 && {
				reading: takes.indexOf(take) + 1,
				readings: takes.map((each, index) => ({ reading: index + 1, at: round(words[each.from].start), complete: isComplete(each),
					said: words.slice(each.from, each.to + 1).map((word) => word.text).join(" ") })),
			}),
			said: kept.map((index) => words[index].text).join(" "),
			...(missing.length && { missing }),
			...(repeats.length && { repeats }),
			...(breath && { breath }),
			spans,
			at: round(words[take.from].start),
		});
	}
	return { lines: result, ...draftOps(result, words, usable, options) };
}

/** Where a line lands on the new track (root seconds): its span, the splices between its pieces, and its pieces' agent ids. */
export type LinePlacement = { code: string; start: number; end: number; splices: number[]; agentIds: string[] };

/** Draft ops: each line's spans back to back on the narration track, with captions of the words said. */
function draftOps(lines: CleanLine[], words: Spoken[], clips: TranscriptClip[], options: CleanTakesOptions) {
	const ops: Record<string, unknown>[] = [];
	const placements: LinePlacement[] = [];
	const byClip = new Map(clips.map((clip, index) => [clip.id, index]));
	let time = 0;
	for (const line of lines) {
		if (!line.spans.length) continue;
		const start = time;
		const caption: { text: string; start: number; end: number }[] = [];
		const placement: LinePlacement = { code: line.code, start: round(start), end: 0, splices: [], agentIds: [] };
		line.spans.forEach((span, index) => {
			const duration = round(span.sourceEnd - span.sourceStart);
			// Short fades where pieces meet, so a splice never clicks; softer ones at the line's own edges.
			const fadeIn = index > 0 ? SPLICE_FADE : EDGE_FADE;
			const fadeOut = index < line.spans.length - 1 ? SPLICE_FADE : EDGE_FADE;
			const agentId = line.spans.length > 1 ? `clean-${line.code}-${index + 1}` : `clean-${line.code}`;
			if (index > 0) placement.splices.push(round(time));
			placement.agentIds.push(agentId);
			ops.push({ op: "add", track: { name: options.track, type: "audio" }, element: {
				agent_id: agentId,
				name: line.code, start: round(time), duration, trimStart: span.sourceStart, mediaId: span.mediaId,
				params: { fadeIn, fadeOut },
			} });
			const clip = byClip.get(span.clip);
			for (const word of words) {
				if (word.clip !== clip || word.sourceStart < span.sourceStart - 1e-6 || word.sourceEnd > span.sourceEnd + 1e-6) continue;
				caption.push({ text: word.text, start: round(time - start + word.sourceStart - span.sourceStart), end: round(time - start + word.sourceEnd - span.sourceStart) });
			}
			time += duration;
		});
		placement.end = round(time);
		placements.push(placement);
		if (options.captionsTrack && caption.length) {
			// A kept breath is heard before the caption shows: it starts with the first word's lead.
			const shift = line.breath ? Math.max(0, round(caption[0].start - options.lead)) : 0;
			ops.push({ op: "add", track: { name: options.captionsTrack }, element: {
				agent_id: `clean-cap-${line.code}`, name: line.code, start: round(start + shift), duration: round(time - start - shift),
				caption: { text: caption.map((word) => word.text).join(" "),
					words: shift ? caption.map((word) => ({ ...word, start: round(word.start - shift), end: round(word.end - shift) })) : caption },
			} });
		}
		time += options.gap;
	}
	return { ops, placements, duration: round(Math.max(0, time - options.gap)) };
}

/** Seconds of silence between lines in the audio that speech-to-text hears again to verify a plan. */
export const VERIFY_GAP = 1;
/** Seconds of audio around each piece when a line with kept words not heard is heard once more. */
export const VERIFY_CONTEXT = 0.3;

/**
 * Kept words not heard in a clean line, against what was heard with the audio around its pieces: heard
 * there, the cut clips them; not heard there either, the recogniser leaves them out anyway.
 */
export function splitUnheard(missing: readonly string[], widened: readonly { text: string }[]): { cut: string[]; unclear: string[] } {
	const heard = spokenWords(widened).map((word) => word.token);
	const cut: string[] = [], unclear: string[] = [];
	for (const word of missing) (heard.some((token) => sameWord(narrationToken(word), token)) ? cut : unclear).push(word);
	return { cut, unclear };
}

/** Where each line with spans sits in the verification audio: its spans back to back, VERIFY_GAP between lines. */
export function verifyLayout(lines: readonly CleanLine[]): { line: CleanLine; start: number; end: number }[] {
	let time = 0;
	return lines.filter((line) => line.spans.length).map((line) => {
		const start = time;
		const duration = line.spans.reduce((sum, span) => sum + span.sourceEnd - span.sourceStart, 0);
		time += duration + VERIFY_GAP;
		return { line, start: round(start), end: round(start + duration) };
	});
}

/**
 * What speech-to-text heard in a clean line (its words, in order), against what the plan keeps of the
 * line (`kept`, its `said`). The script was already compared when the take was picked; here only what
 * the cut itself got wrong counts.
 */
export function verifyLine(kept: string, heard: readonly { text: string }[]): HeardLine {
	const keptWords = kept.split(/\s+/).filter((word) => !isFiller(word) && narrationToken(word));
	const reference = keptWords.map(narrationToken);
	const words = spokenWords(heard);
	const { kept: left, repeats } = words.length ? dropRepeats(words, 0, words.length - 1, reference) : { kept: [], repeats: [] };
	const said = left.map((index) => words[index]);
	const take = bestTake(reference, said, 0, said.length);
	const aligned = new Set([...(take?.matched ?? []), ...(take?.swapped.map(([, word]) => word) ?? [])]);
	const extra = said.filter((_, index) => !aligned.has(index)).map((word) => bare(word.text));
	const fillers = heard.filter((word) => isFiller(word.text)).map((word) => bare(word.text));
	const missing = (take ? take.unsaid : reference.map((_, index) => index)).map((index) => bare(keptWords[index]));
	const differ = (take?.swapped ?? []).map(([index, word]) => ({ kept: bare(keptWords[index]), heard: bare(said[word].text) }));
	return {
		said: heard.map((word) => word.text).join(" "),
		...(repeats.length && { repeats }), ...(extra.length && { extra }), ...(fillers.length && { fillers }),
		...(missing.length && { missing }), ...(differ.length && { differ }),
	};
}

/** Gives each line's pieces on the narration track its gain (`line.loudness.gain`, dB) as their volume. */
export function applyLineGains(ops: Record<string, unknown>[], lines: readonly CleanLine[], track: string) {
	const gains = new Map(lines.flatMap((line) => (line.loudness ? [[line.code, line.loudness.gain] as const] : [])));
	for (const op of ops) {
		const element = op.element as { name?: unknown; mediaId?: unknown; params?: Record<string, unknown> } | undefined;
		if (op.op !== "add" || (op.track as { name?: unknown } | undefined)?.name !== track || !element || typeof element.mediaId !== "string") continue;
		const gain = typeof element.name === "string" ? gains.get(element.name) : undefined;
		if (gain) element.params = { ...element.params, volume: gain };
	}
}

/**
 * Sound inside `span` (source seconds) that no word covers: what is outside every pause and outside
 * every word (a little wider, recognisers' edges are loose), in pieces of at least `min` seconds.
 * Cut-off restarts ("ex—") are often dropped by speech recognition and show up here.
 */
export function unwordedSpeech(span: { start: number; end: number }, pauses: readonly [number, number][], words: readonly { start: number; end: number }[], min = 0.15) {
	return soundPieces(span, pauses, words).filter((piece) => piece.end - piece.start >= min).map((piece) => ({ at: round(piece.start), seconds: round(piece.end - piece.start) }));
}

/** What of `span` is outside every pause and every word (a little wider), in time order. */
function soundPieces(span: { start: number; end: number }, pauses: readonly [number, number][], words: readonly { start: number; end: number }[]) {
	let pieces = [{ start: span.start, end: span.end }];
	const remove = (from: number, to: number) => {
		pieces = pieces.flatMap((piece) => to <= piece.start || from >= piece.end ? [piece] : [
			...(from > piece.start ? [{ start: piece.start, end: from }] : []),
			...(to < piece.end ? [{ start: to, end: piece.end }] : []),
		]);
	};
	for (const [from, to] of pauses) remove(from, to);
	for (const word of words) remove(word.start - 0.08, word.end + 0.08);
	return pieces;
}
