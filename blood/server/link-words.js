// What is said in a video that nobody wrote captions for, and in a stream that still runs: the sound of the seconds that
// are asked for is fetched and a service writes down the words (speak.js). What was heard once is kept for a while, so
// that the next minutes of a stream cost only those minutes.
import { Refusal } from "./refusal.js";

const cant = (why) => new Refusal("call", why);
/** The most that is heard at once, in seconds, and the end of a stream when no part is named. */
const LONGEST = 3600;
const LAST = 600;
/** One question to the service, in seconds, and how much is heard on both sides of it: a word that is cut is not understood. */
const PIECE = 600;
const LAP = 2;
/** What was heard of so many links is kept, and for so long, in milliseconds. */
const MOST = 8;
const KEPT = 7200000;

/** What is not yet in `spans`, a list of `[from, to]`, between two moments. Less than a second is not worth a question. */
export function gapsIn(spans, from, to) {
	const out = [];
	let at = from;
	for (const [start, end] of [...spans].sort((a, b) => a[0] - b[0])) {
		if (end <= at) continue;
		if (start >= to) break;
		if (start - at >= 1) out.push([at, start]);
		at = end;
	}
	if (to - at >= 1) out.push([at, to]);
	return out;
}

const inPieces = ([from, to]) => {
	const count = Math.ceil((to - from) / PIECE);
	return Array.from({ length: count }, (_, i) => [from + ((to - from) * i) / count, from + ((to - from) * (i + 1)) / count]);
};

export class LinkWords {
	#kept = new Map();

	/**
	 * `info(url)` says what a link is, `sound({ url, live, start, end }, { signal, told })` fetches a part (links.js), and
	 * `hear(wav, { language, signal })` writes down what is said in it (speak.js).
	 */
	constructor({ info, sound, hear }) {
		Object.assign(this, { info, sound, hear });
	}

	/**
	 * The words from `from` to `to`, in seconds of the video or of the whole stream, as `[{ text, start, end }]`. Of a stream
	 * that runs also the `last` so many seconds. `clean({ segments, from, until })` takes out what nobody said, as
	 * `text.heard` does, and answers the words as `[[text, from, to]]`.
	 */
	async words(url, { from, to, last, language = "" }, { clean, signal, told = () => {} }) {
		const about = await this.info(url);
		if (about.live) {
			if (about.to === undefined) throw cant("This stream does not say when it began, so nobody knows when something is said in it. Fetch its last minutes, and have them heard.");
			to ??= about.to;
			from ??= Math.max(about.from, to - (last ?? LAST));
		} else {
			from ??= 0;
			to = Math.min(to ?? Infinity, about.duration ?? Infinity);
		}
		if (!(to > from)) throw cant("There is nothing between these seconds.");
		if (to - from > LONGEST) throw cant("An hour is the most that is heard at once. Pick a shorter part.");
		const one = this.#of(`${language} ${url}`);
		// Two that ask at the same time do not have the same minutes heard twice.
		const before = one.turn;
		let done;
		one.turn = new Promise((resolve) => (done = resolve));
		try {
			await before;
			const pieces = gapsIn(one.spans, from, to).flatMap(inPieces);
			for (const [i, [start, end]] of pieces.entries()) {
				const far = (share) => told({ part: (i + share) / pieces.length });
				const got = await this.sound({ url, live: about.live, start: Math.max(0, start - LAP), end: end + LAP }, { signal, told: ({ part = 0 }) => far(part / 2) });
				far(0.5);
				const { segments } = await this.hear(got.sound, { language, signal });
				// The stream may have let go of its beginning meanwhile, and has no more than until now.
				const [a, b] = [Math.max(start, got.start), Math.min(end, got.end)];
				if (b <= a) continue;
				for (const [text, s, e] of await clean({ segments, from: a - got.start, until: b - got.start })) one.words.push({ text, start: got.start + s, end: got.start + e });
				one.spans.push([a, b]);
				one.words.sort((x, y) => x.start - y.start);
			}
		} finally {
			done();
		}
		one.at = Date.now();
		return one.words.filter((word) => word.end > from && word.start < to);
	}

	#of(key) {
		for (const [old, { at }] of this.#kept) if (Date.now() - at > KEPT) this.#kept.delete(old);
		const one = this.#kept.get(key) ?? { spans: [], words: [], turn: null };
		// The one that was asked for last stands last.
		this.#kept.delete(key);
		this.#kept.set(key, Object.assign(one, { at: Date.now() }));
		if (this.#kept.size > MOST) this.#kept.delete(this.#kept.keys().next().value);
		return one;
	}
}
