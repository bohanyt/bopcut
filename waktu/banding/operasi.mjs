// The one list of operations the generator and the checker share. Every row of harapan.tsv is
//   op, arguments..., source, expected       (tab separated)
// ticks and frames are decimal, seconds are the f64's bits in decimal, text is hex UTF-8, and a
// timecode format is its ABI code (0 = left out). `source` is who answered: `rust` or `model`.
// `expected` is a value, `none` or `trap`.
export const SAFE = 2n ** 53n - 1n;
const MIN = -(2n ** 63n);
const STYLES = [undefined, "MM:SS", "HH:MM:SS", "HH:MM:SS:CS", "HH:MM:SS:FF"];

const view = new DataView(new ArrayBuffer(8));
export const toBits = (x) => (view.setFloat64(0, x), view.getBigUint64(0).toString());
export const fromBits = (s) => (view.setBigUint64(0, BigInt(s)), view.getFloat64(0));
export const toHex = (s) => Buffer.from(s, "utf8").toString("hex");
export const fromHex = (s) => Buffer.from(s, "hex").toString("utf8");

const wrap = (x) => BigInt.asIntN(64, x);
const isSafe = (x) => x >= -SAFE && x <= SAFE;
// The app passes numbers. A tick past 2^53 only reaches Rust as a BigInt.
const js = (x) => (isSafe(x) ? Number(x) : x);
const rate = (n, d) => (n === 0n && d === 0n ? undefined : { numerator: Number(n), denominator: Number(d) });
const strictRate = (n, d) => ({ numerator: Number(n), denominator: Number(d) });

// The BigInt model. It gives the expected value where opencut-wasm can't: its wrapper throws when
// a result doesn't fit a JavaScript number. The generator stops if model and Rust ever disagree.
const floorDiv = (a, b) => (a - (((a % b) + b) % b)) / b;
const perFrame = (n, d) => (n === 0n || d === 0n || (120000n * d) % n !== 0n ? null : (120000n * d) / n);
const inI64 = (x) => (x === wrap(x) ? x : null);
const frameRound = (t, f) => floorDiv(t, f) + (2n * (((t % f) + f) % f) >= f ? 1n : 0n);
const withFrame = (n, d, use) => { const f = perFrame(n, d); return f === null ? null : use(f); };
const clamp = (t, lo, hi) => (lo > hi ? "trap" : t < lo ? lo : t > hi ? hi : t);
function fromSeconds(s) {
	const x = s * 120000;
	const whole = Math.trunc(x);
	const near = Math.abs(x - whole) >= 0.5 ? whole + Math.sign(x) : whole;
	return Number.isFinite(near) ? inI64(BigInt(near)) : null;
}
function numbers(text) {
	const parts = text.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "").split(":");
	if (!parts.every((p) => /^\+?[0-9]+$/.test(p) && BigInt(p.replace("+", "")) < 2n ** 32n)) return null;
	return parts.map((p) => BigInt(p.replace("+", "")));
}
function format(ticks, style, n, d) {
	const t = ticks > 0n ? ticks : 0n;
	const s = t / 120000n;
	const two = (...xs) => xs.map((x) => x.toString().padStart(2, "0")).join(":");
	const clock = [s / 3600n, (s / 60n) % 60n, s % 60n];
	if (style === 1) return two(s / 60n, s % 60n);
	if (style === 2) return two(...clock);
	if (style !== 4) return two(...clock, (t % 120000n) / 1200n);
	return withFrame(n, d, (f) => two(...clock, (t % 120000n) / f));
}
function parse(text, style, n, d) {
	const p = numbers(text);
	if (p?.length !== { 0: 4, 1: 2, 2: 3, 3: 4, 4: 4 }[style]) return null;
	if (style === 1) return p[1] < 60n ? (p[0] * 60n + p[1]) * 120000n : null;
	if (p[1] >= 60n || p[2] >= 60n) return null;
	const whole = (p[0] * 3600n + p[1] * 60n + p[2]) * 120000n;
	if (style === 2) return whole;
	if (style !== 4) return p[3] < 100n ? whole + p[3] * 1200n : null;
	if (n === 0n || d === 0n || p[3] >= (n + d - 1n) / d) return null;
	return withFrame(n, d, (f) => whole + p[3] * f);
}

const I = BigInt;
const text = new TextEncoder();
/** Copies `bytes` into `e`'s memory for as long as `use` runs. */
function withBytes(e, bytes, use) {
	const p = e.blood_alloc(bytes.length || 1, 16) >>> 0;
	if (p === 0) throw new Error("blood_alloc returned 0");
	new Uint8Array(e.memory.buffer, p, bytes.length).set(bytes);
	const answer = use(p, bytes.length);
	e.blood_free(p, bytes.length || 1);
	return answer;
}
export function bloodFormat(e, ticks, style, n, d) {
	const p = e.blood_alloc(32, 16) >>> 0;
	if (p === 0) throw new Error("blood_alloc returned 0");
	const length = e.waktu_format_timecode(ticks, style, n, d, p, 32);
	const answer = length === 0 ? null : Buffer.from(e.memory.buffer, p, length).toString("latin1");
	e.blood_free(p, 32);
	return answer;
}
const orNone = (x) => (x === MIN ? null : x);
const ticksOp = (name, waktu) => ({
	rust: (a, x) => { const r = a[name](x); return r === undefined ? null : BigInt(r); },
	blood: (e, ...x) => orNone(e[waktu](...x)),
});

// args: i = ticks or frame, u = u32, f = seconds, s = text. `rust`, `model` and `blood` each take
// the decoded arguments and answer a BigInt, number, boolean, string, or null for None.
const op = (args, name, waktu, options, model, extra = {}) => {
	const calls = { ...ticksOp(name, waktu), ...extra };
	return { args, model, rust: (a, ...x) => calls.rust(a, options(...x)), blood: calls.blood };
};
const pair = (a, b) => ({ lhs: js(a), rhs: js(b) });
const timed = (t, n, d) => ({ time: js(t), rate: strictRate(n, d) });
const asIs = (name) => (a, x) => a[name](x) ?? null;

export const OPS = {
	from_seconds: op("f", "mediaTimeFromSeconds", "waktu_from_seconds", (s) => ({ seconds: s }), fromSeconds),
	to_seconds: op("i", "mediaTimeToSeconds", "", (t) => ({ time: js(t) }), (t) => Number(t) / 120000, {
		rust: asIs("mediaTimeToSeconds"),
		blood: (e, t) => e.waktu_to_seconds(t),
	}),
	from_frame: op("iuu", "mediaTimeFromFrame", "waktu_from_frame",
		(f, n, d) => ({ frame: js(f), rate: strictRate(n, d) }), (f, n, d) => withFrame(n, d, (k) => inI64(f * k))),
	to_frame: op("iuu", "mediaTimeToFrame", "waktu_to_frame", timed, (t, n, d) => withFrame(n, d, (k) => frameRound(t, k))),
	round_to_frame: op("iuu", "roundToFrame", "waktu_round_to_frame", timed,
		(t, n, d) => withFrame(n, d, (k) => inI64(frameRound(t, k) * k))),
	floor_to_frame: op("iuu", "floorToFrame", "waktu_floor_to_frame", timed,
		(t, n, d) => withFrame(n, d, (k) => wrap(floorDiv(t, k) * k))),
	is_frame_aligned: op("iuu", "isFrameAligned", "", timed, (t, n, d) => withFrame(n, d, (k) => t % k === 0n), {
		rust: asIs("isFrameAligned"),
		blood: (e, ...x) => [null, false, true][e.waktu_is_frame_aligned(...x) + 1],
	}),
	last_frame_time: op("iuu", "lastFrameTime", "waktu_last_frame_time",
		(t, n, d) => ({ duration: js(t), rate: strictRate(n, d) }),
		(t, n, d) => (t <= 0n ? 0n : withFrame(n, d, (k) => floorDiv(t - 1n, k) * k))),
	snapped_seek_time: op("iiuu", "snappedSeekTime", "waktu_snapped_seek_time",
		(t, end, n, d) => ({ time: js(t), duration: js(end), rate: strictRate(n, d) }),
		(t, end, n, d) => withFrame(n, d, (k) => {
			const near = inI64(frameRound(t, k) * k);
			return near === null ? null : clamp(near, 0n, end);
		})),
	add: op("ii", "mediaTimeAdd", "waktu_add", pair, (a, b) => wrap(a + b)),
	sub: op("ii", "mediaTimeSub", "waktu_sub", pair, (a, b) => wrap(a - b)),
	min: op("ii", "mediaTimeMin", "waktu_min", pair, (a, b) => (a < b ? a : b)),
	max: op("ii", "mediaTimeMax", "waktu_max", pair, (a, b) => (a > b ? a : b)),
	clamp: op("iii", "mediaTimeClamp", "waktu_clamp", (t, lo, hi) => ({ time: js(t), min: js(lo), max: js(hi) }), clamp),
	format: op("iuuu", "formatTimecode", "",
		(t, style, n, d) => ({ time: js(t), format: STYLES[style], rate: rate(n, d) }),
		(t, style, n, d) => format(t, Number(style), n, d), {
			rust: asIs("formatTimecode"),
			blood: (e, t, style, n, d) => bloodFormat(e, t, Number(style), Number(n), Number(d)),
		}),
	parse: op("suuu", "parseTimecode", "",
		(s, style, n, d) => ({ timeCode: s, format: STYLES[style], rate: rate(n, d) }),
		(s, style, n, d) => parse(s, Number(style), n, d), {
			blood: (e, s, style, n, d) => withBytes(e, text.encode(s), (p, len) =>
				orNone(e.waktu_parse_timecode(p, len, Number(style), Number(n), Number(d)))),
		}),
	guess: op("s", "guessTimecodeFormat", "", (s) => ({ timeCode: s }),
		(s) => ({ 2: STYLES[1], 3: STYLES[2], 4: STYLES[4] })[numbers(s)?.length] ?? null, {
			rust: asIs("guessTimecodeFormat"),
			blood: (e, s) => withBytes(e, text.encode(s), (p, len) => STYLES[e.waktu_guess_timecode_format(p, len)] ?? null),
		}),
};

/** Text arguments from a row, as the values `rust`, `model` and `blood` take. */
export const decodeArgs = (kinds, cells) =>
	cells.map((c, i) => (kinds[i] === "f" ? fromBits(c) : kinds[i] === "s" ? fromHex(c) : I(c)));
/** A u32 argument is a wasm i32, so a number; ticks stay BigInt. */
export const wasmArgs = (kinds, args) => args.map((a, i) => (kinds[i] === "u" ? Number(a) : a));
/** The expected cell for an answer. */
export function encode(answer) {
	if (answer === null) return "none";
	if (typeof answer === "number") return toBits(answer);
	if (typeof answer === "boolean") return answer ? "1" : "0";
	return String(answer);
}
