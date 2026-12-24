// What a recording sounds like where nobody says a word: silent, a laugh, or a voice the stored words do not
// have. An agent reads it before it cuts, so that a laugh or a shout is not taken for dead air.
// Pure: samples and words in, spans and text out. sound-map-server reads the samples with ffmpeg.
import type { SourceWord } from "@/media/words";
import { interval, MAX_CONTENT_BYTES, readOn } from "./packed-transcript";
import { pauseLevel, quietRuns } from "./quiet-floor";

/** Samples a second the sound is read at, one channel: enough for how high a voice is and how loud. */
export const SOUND_RATE = 8000;
/** Samples from one look to the next (20 ms), in one look, and the longest and shortest swing of a voice (80 to 500 Hz). */
const HOP = 160, LOOK = 240, SLOWEST = 100, FASTEST = 16;
/** From here on a sound swings evenly enough to be a voice; 1 is a pure tone. */
const VOICED = 0.55;
/** Hardly heard, in dB: nobody. */
const HARDLY = -50;
/** A voice is at most this much softer than the words of the recording, in dB, and a loud one this much louder. */
const SOFTER = 6, LOUDER = 5;
/** Seconds: a voice shorter than this is a breath or a click, breaks up to this long are part of it, and silence counts from here on. */
const SHORTEST = 0.6, BREAK = 0.2, SILENT = 1;
/** A laugh belongs to the word that says so when it is this near, in seconds. */
const NEAR = 1;

export type SoundSpan = { start: number; end: number; kind: "silent" | "laugh" | "voice"; /** Louder than they speak. */ loud?: true; /** The word that says it is a laugh. */ word?: string };

/** Written laughter, in Indonesian, English and what speech-to-text puts between brackets. */
const LAUGH = /^(?:w?a?(?:ha|he|hi){2,}h?|a?(?:hah|heh|hih){2,}|(?:wk){2,}w?|[[(*](?:[\p{L} ]+ )?(?:laugh(?:s|ter|ing)?|chuckl(?:e|es|ing)|giggl(?:e|es|ing)|tawa|tertawa|ketawa)(?: [\p{L} ]+)?[\])*])$/u;
export const isLaugh = (text: string): boolean => LAUGH.test(text.toLowerCase().trim().replace(/^[^\p{L}[(*]+|[^\p{L}\])*]+$/gu, ""));

/** How evenly the sound swings at `at`: 1 when a stretch of it comes back the same after some time a voice swings in. */
function evenness(samples: Float32Array, at: number): number {
	let own = 0, most = 0;
	for (let i = at; i < at + LOOK; i++) own += samples[i] * samples[i];
	if (own <= 0) return 0;
	let other = 0;
	for (let i = at + FASTEST; i < at + FASTEST + LOOK; i++) other += samples[i] * samples[i];
	for (let lag = FASTEST; lag <= SLOWEST; lag++) {
		let both = 0;
		for (let i = at; i < at + LOOK; i++) both += samples[i] * samples[i + lag];
		most = Math.max(most, both / Math.sqrt(own * other + 1e-12));
		other += samples[at + lag + LOOK] ** 2 - samples[at + lag] ** 2;
	}
	return most;
}

/** Hears a recording from second `from` on, sample by sample as they come (16 bits, SOUND_RATE, one channel), and keeps only how loud and even it was. */
export function soundListener(words: readonly Pick<SourceWord, "start" | "end">[], from = 0) {
	const said = [...words].sort((a, b) => a.start - b.start), need = LOOK + SLOWEST + 1;
	const levels: number[] = [], peaks: number[] = [], spoken: boolean[] = [], even: number[] = [];
	let rest = new Float32Array(0), odd: Uint8Array = new Uint8Array(0), next = 0, until = Number.NEGATIVE_INFINITY;
	return {
		add(bytes: Uint8Array) {
			const all = odd.length ? new Uint8Array(odd.length + bytes.length) : bytes;
			if (odd.length) { all.set(odd); all.set(bytes, odd.length); }
			const count = all.length >> 1, view = new DataView(all.buffer, all.byteOffset, all.byteLength), samples = new Float32Array(rest.length + count);
			samples.set(rest);
			for (let i = 0; i < count; i++) samples[rest.length + i] = view.getInt16(i * 2, true) / 32768;
			odd = all.slice(count * 2);
			let at = 0;
			for (; at + need <= samples.length; at += HOP) {
				let sum = 0, peak = 0;
				for (let i = at; i < at + HOP; i++) { sum += samples[i] * samples[i]; peak = Math.max(peak, Math.abs(samples[i])); }
				const time = from + ((levels.length + 0.5) * HOP) / SOUND_RATE;
				while (next < said.length && said[next].start - 0.05 <= time) until = Math.max(until, said[next++].end + 0.05);
				levels.push(10 * Math.log10(sum / HOP + 1e-12));
				peaks.push(20 * Math.log10(peak + 1e-9));
				spoken.push(time < until);
				// Under a word it is speech, and what is hardly heard is nobody: neither needs a closer look.
				even.push(time < until || levels[levels.length - 1] < HARDLY ? 0 : evenness(samples, at));
			}
			rest = samples.slice(at);
		},
		/** The spans it heard, in seconds of the recording; `music`: something swings evenly under most of it, so a voice cannot be told from it. */
		heard(): { spans: SoundSpan[]; music: boolean } {
			const step = HOP / SOUND_RATE, second = (index: number) => Math.round((from + index * step) * 1000) / 1000;
			const sorted = (list: number[]) => list.sort((a, b) => a - b), under = sorted(levels.filter((_, i) => spoken[i])), all = sorted([...levels]);
			const quiet = pauseLevel(peaks), speech = under.length * step >= 1 ? under[under.length >> 1] : (all[Math.floor(all.length * 0.9)] ?? 0);
			const spans: SoundSpan[] = quietRuns({ times: levels.map((_, i) => second(i)), peaks }, quiet, SILENT).map(([start, end]) => ({ start, end, kind: "silent" }));
			const voice = levels.map((level, i) => !spoken[i] && level > speech - SOFTER && even[i] > VOICED);
			let start = -1, last = -1, many = 0, sum = 0, free = 0, sung = 0;
			const close = () => {
				const long = last + 1 - start;
				if (start >= 0 && long * step >= SHORTEST && many / long >= 0.6) spans.push({ start: second(start), end: second(last + 1), kind: "voice", ...(sum / many > speech + LOUDER && { loud: true as const }) });
				start = -1; many = 0; sum = 0;
			};
			voice.forEach((is, i) => {
				if (!spoken[i] && levels[i] > HARDLY) free++;
				if (start >= 0 && (spoken[i] || (i - last) * step > BREAK + 1e-9)) close();
				if (!is) return;
				if (start < 0) start = i;
				last = i; many++; sum += levels[i]; sung++;
			});
			close();
			return { spans: spans.sort((a, b) => a.start - b.start), music: free * step > 20 && sung / free > 0.5 };
		},
	};
}

/** The laughs the words write out, each with the voice right beside it; what is left is a voice without words. */
export function withLaughs(spans: readonly SoundSpan[], words: readonly SourceWord[]): SoundSpan[] {
	const laughs: SoundSpan[] = [], rest = [...spans];
	for (const { start, end, text } of words) {
		if (!isLaugh(text)) continue;
		const last = laughs.at(-1);
		if (last && start - last.end < NEAR) last.end = Math.max(last.end, end);
		else laughs.push({ start, end, kind: "laugh", word: text.trim().slice(0, 24) });
	}
	for (const laugh of laughs) for (let i = rest.length - 1; i >= 0; i--) {
		const { kind, start, end, loud } = rest[i];
		if (kind !== "voice" || start > laugh.end + NEAR || end < laugh.start - NEAR) continue;
		Object.assign(laugh, { start: Math.min(laugh.start, start), end: Math.max(laugh.end, end), ...(loud && { loud }) });
		rest.splice(i, 1);
	}
	return [...rest, ...laughs].sort((a, b) => a.start - b.start || a.end - b.end);
}

/** The spans of one clip or file, in the seconds they are read in, with the words said around them. */
export type SoundPart = { name: string; spans: SoundSpan[]; words: { start: number; end: number; text: string }[]; music?: boolean };

const NAMES = { silent: "silent", laugh: "laugh", voice: "voice, no words" } as const;
/** One line for each span, in order, bounded as a transcript is. */
export function packSounds(parts: readonly SoundPart[], { mode, from = 0, to = Number.POSITIVE_INFINITY, notes = [] }: { mode: "timeline" | "source"; from?: number; to?: number; notes?: readonly string[] }): string {
	const several = new Set(parts.map(({ name }) => name)).size > 1, encoder = new TextEncoder();
	const found = parts.flatMap(({ name, spans, words }) => spans.filter(({ start, end }) => end > from && start < to).map((span) => ({ ...span, name, words }))).sort((a, b) => a.start - b.start || a.end - b.end);
	const many = (kind: SoundSpan["kind"]) => found.filter((span) => span.kind === kind).length;
	const lines = [`# ${mode} seconds | what is heard | the words before > after`, `# ${many("laugh")} laugh, ${many("voice")} voice without words, ${many("silent")} silent (${SILENT} s and longer)`];
	const ends = [...(many("voice") ? ["# voice, no words: a laugh, a shout, a gasp, or words that were missed. A cut there loses it."] : []),
		...[...new Set(parts.filter(({ music }) => music).map(({ name }) => name))].map((name) => `# ${several ? `${name}: ` : ""}Music or a hum runs under it, so much of "voice" can be that.`), ...notes.map((note) => `# ${note}`)];
	let size = encoder.encode([...lines, ...ends].join("\n")).length + 80;
	for (const [i, { start, end, kind, loud, word, name, words }] of found.entries()) {
		const around = kind === "silent" ? "" : ` | ${words.filter((each) => each.end <= start + 0.05).slice(-3).map(({ text }) => text.trim()).join(" ")} > ${words.filter((each) => each.start >= end - 0.05).slice(0, 3).map(({ text }) => text.trim()).join(" ")}`;
		const line = `${interval(start, end)} ${NAMES[kind]}${word ? ` ${JSON.stringify(word)}` : ""}${loud ? ", loud" : ""}${several ? ` (${name})` : ""}${around}`;
		size += encoder.encode(line).length + 1;
		if (size >= MAX_CONTENT_BYTES) return [...lines, ...ends, `# Cut at the output size limit, ${found.length - i} left. ${readOn(start)}`].join("\n") + "\n";
		lines.push(line);
	}
	return [...lines, ...ends].join("\n") + "\n";
}
