// Fingerprints of token runs. Two code files that share a run of tokens share a fingerprint, also
// when one was reformatted, and in the second kind also when its names were changed.
import { IDENT, STRING } from "./words.mjs";

/// One number of 52 bits for every run of `k` tokens, by where it starts.
///
/// `renamed` leaves the names out: a name counts as how far back the same name stood within the run
/// (0 for its first time), so `a = b + a` and `x = y + x` are one, and `a = b + c` is another. Texts
/// count as one sign. Keywords, numbers and signs count as themselves.
///
/// With `variety`, a run whose tokens fall in fewer than that many of 64 buckets gets `Infinity`:
/// import lists, tables and one line said over and over look the same in everybody's code.
export function runs(tokens, k, renamed, variety = 0) {
	const n = tokens.hash.length - k + 1;
	if (n <= 0) return new Float64Array(0);
	const out = new Float64Array(n);
	const { type, hash } = tokens;
	let back = null;
	if (renamed) {
		back = new Int32Array(hash.length);
		const seen = new Map();
		for (let j = 0; j < hash.length; j++) {
			if (type[j] !== IDENT) continue;
			back[j] = seen.has(hash[j]) ? j - seen.get(hash[j]) : 0;
			seen.set(hash[j], j);
		}
	}
	for (let i = 0; i < n; i++) {
		let a = 0x2545f491 | 0, b = 0x9e3779b1 | 0, low = 0, high = 0;
		for (let j = i; j < i + k; j++) {
			let v = hash[j];
			if (renamed) {
				if (type[j] === IDENT) v = back[j] > 0 && back[j] <= j - i ? 0x10000 + back[j] : 0x10000;
				else if (type[j] === STRING) v = 0x20000;
			}
			a = Math.imul(a ^ v, 0x01000193);
			a ^= a >>> 15;
			b = Math.imul(b + v, 0x85ebca6b);
			b ^= b >>> 13;
			if (variety) {
				const bucket = Math.imul(v ^ (v >>> 15), 0x2c1b3c6d) >>> 26;
				if (bucket < 32) low |= 1 << bucket;
				else high |= 1 << (bucket - 32);
			}
		}
		out[i] = variety && bits(low) + bits(high) < variety ? Infinity : (a >>> 12) * 4294967296 + (b >>> 0);
	}
	return out;
}

function bits(v) {
	v = v - ((v >>> 1) & 0x55555555);
	v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
	return (Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24) | 0;
}

/// The places winnowing keeps: in every stretch of `w` runs, the one with the smallest number. Any
/// shared stretch of `w + k - 1` tokens then has a kept run in it. Runs of `Infinity` are never kept.
export function winnow(numbers, w) {
	const kept = [];
	const n = numbers.length;
	if (n === 0) return kept;
	let best = -1;
	const span = Math.min(w, n);
	for (let start = 0; start + span <= n; start++) {
		const end = start + span - 1;
		if (best < start) {
			let at = start;
			for (let i = start + 1; i <= end; i++) if (numbers[i] <= numbers[at]) at = i;
			best = numbers[at] === Infinity ? -1 : at;
			if (best >= 0) kept.push(best);
		} else if (numbers[end] <= numbers[best]) {
			best = end;
			kept.push(best);
		}
	}
	return kept;
}
