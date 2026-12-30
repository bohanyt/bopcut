// The clicks of a keyboard, made in code: the same keys always sound the same.

/** Seconds the last key is heard; the rules of `sound.typing` count on it. */
export const TAIL = 0.13;
/** The loudest key is this strong: -10 dB. */
const TOP = 10 ** (-10 / 20);

/** What a key sounds like: how loud, its wood and its plastic in hertz, and how much of it is a tick. */
const KINDS = {
	letter: { level: 1, wood: 240, plastic: 1900, tick: 0.55 },
	space: { level: 1, wood: 130, plastic: 950, tick: 0.35 },
	back: { level: 0.6, wood: 300, plastic: 2500, tick: 0.5 },
};

/** Numbers from -1 to 1 that look like chance and are the same for the same seed. */
function dice(seed) {
	let state = (Math.imul(seed + 1, 0x9e3779b1) ^ 0x5bd1e995) | 0;
	return () => {
		state ^= state << 13;
		state ^= state >>> 17;
		state ^= state << 5;
		return (state >>> 0) / 2 ** 31 - 1;
	};
}

/** Adds one stroke of a key at a second: the way down, or the softer way up. */
function stroke(out, rate, at, { wood, plastic, tick }, level, next) {
	const first = Math.round(at * rate);
	const count = Math.min(Math.round(0.05 * rate), out.length - first);
	let was = 0;
	for (let i = 0; i < count; i++) {
		const t = i / rate;
		const now = next();
		// The tick is noise without its low part.
		const high = now - was;
		was = now;
		const begins = Math.min(1, t / 0.0004);
		const sound = tick * 0.5 * high * Math.exp(-t / 0.0018) + 0.45 * Math.sin(2 * Math.PI * plastic * t) * Math.exp(-t / 0.004) + 0.5 * Math.sin(2 * Math.PI * wood * t) * Math.exp(-t / 0.011);
		out[first + i] += level * begins * sound;
	}
}

/** What plays over a word that nobody is to hear: 1000 Hz for so many seconds, a little under a voice. */
function tone(seconds, rate) {
	const out = new Float32Array(Math.round(Math.max(0, Math.min(60, seconds || 0)) * rate));
	const soft = 0.004 * rate;
	for (let i = 0; i < out.length; i++) out[i] = 0.2 * Math.min(1, i / soft, (out.length - 1 - i) / soft) * Math.sin((2 * Math.PI * 1000 * i) / rate);
	return out;
}

/**
 * The sound of these keys, one channel: `keys` as `sound.typing` gives them, `[[0.1, "letter"], …]`, in seconds from
 * the start of the sound. No two of them are quite alike, as under a hand.
 */
export function typing(keys, rate = 48000) {
	if (keys[0]?.[1] === "tone") return tone(Number(keys[0][2]), rate);
	const last = keys.length ? keys[keys.length - 1][0] : 0;
	const out = new Float32Array(Math.round((last + TAIL) * rate));
	keys.forEach(([at, name], i) => {
		const kind = KINDS[name] ?? KINDS.letter;
		const next = dice(i);
		const [high, strong, late] = [1 + 0.07 * next(), 1 + 0.15 * next(), 0.065 + 0.01 * next()];
		const own = { ...kind, wood: kind.wood * high, plastic: kind.plastic * high };
		stroke(out, rate, at, own, kind.level * strong, next);
		stroke(out, rate, at + late, { ...own, wood: own.wood * 1.3 }, 0.22 * kind.level * strong, next);
	});
	let most = 0;
	for (const one of out) most = Math.max(most, Math.abs(one));
	if (most > 0) for (let i = 0; i < out.length; i++) out[i] *= TOP / most;
	return out;
}
