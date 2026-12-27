import { DEFAULT_CHUNK_LENGTH_SECONDS, DEFAULT_TRANSCRIPTION_SAMPLE_RATE } from "./audio";

/** How many windows of a long recording are heard for its language: each one costs about as much as hearing it. */
export const LANGUAGE_WINDOWS = 3;
/** The person's own language wins from this share of the best one's: small models take Indonesian for Malay, for example. */
const OWN_LANGUAGE_SHARE = 1 / 3;

/** The loudest windows of the recording's parts, up to `count`: the ones most likely to hold speech, not an intro or a pause. */
export function loudestWindows(parts: readonly Float32Array[], { count = LANGUAGE_WINDOWS, size = DEFAULT_CHUNK_LENGTH_SECONDS * DEFAULT_TRANSCRIPTION_SAMPLE_RATE } = {}): Float32Array[] {
	const windows: { window: Float32Array; power: number }[] = [];
	for (const audio of parts) {
		for (let start = 0; start < Math.max(1, audio.length); start += size) {
			const window = audio.subarray(start, start + size);
			let power = 0;
			// Every eighth sample is enough to tell loud from quiet.
			for (let i = 0; i < window.length; i += 8) power += window[i] ** 2;
			windows.push({ window, power });
		}
	}
	return windows.sort((a, b) => b.power - a.power).slice(0, count).map(({ window }) => window);
}

/**
 * The language of a Whisper model's first answer to each window. `logits` has a number per token of the model,
 * `languages` the token of each language (`<|id|>` and so on). `own` is the language of the page.
 */
export function likeliestLanguage({ logits, languages, own }: { logits: ArrayLike<number>[]; languages: Record<string, number>; own?: string }): string | null {
	const tokens = Object.entries(languages).map(([token, id]) => ({ code: token.replace(/^<\||\|>$/g, ""), id, share: 0 }));
	for (const scores of logits) {
		const best = Math.max(...tokens.map(({ id }) => scores[id]));
		const weights = tokens.map(({ id }) => Math.exp(scores[id] - best));
		const sum = weights.reduce((total, weight) => total + weight, 0);
		tokens.forEach((token, i) => { token.share += weights[i] / sum; });
	}
	const [first] = tokens.sort((a, b) => b.share - a.share);
	if (!first || !Number.isFinite(first.share) || first.share === 0) return null;
	const mine = tokens.find(({ code }) => code === own);
	return mine && mine.share >= first.share * OWN_LANGUAGE_SHARE ? mine.code : first.code;
}
