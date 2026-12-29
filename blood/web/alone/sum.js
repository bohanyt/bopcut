// The SHA-256 sum of something that comes in pieces (FIPS 180-4). The browser's own (`crypto.subtle`) wants all of it at
// once, and a video of some gigabytes must never be in memory whole.

/** The first 32 bits of the fractions of a root of the first primes: the constants the standard names. */
function fractions(count, root) {
	const out = [];
	for (let n = 2; out.length < count; n++) {
		let isPrime = true;
		for (let d = 2; d * d <= n; d++) if (n % d === 0) isPrime = false;
		if (isPrime) out.push(((n ** (1 / root)) % 1) * 2 ** 32);
	}
	return Uint32Array.from(out);
}
const START = fractions(8, 2);
const ROUND = fractions(64, 3);
const BLOCK = 64;

export class Sum {
	#state = START.slice();
	#words = new Int32Array(64);
	/** What did not fill a block yet. */
	#rest = new Uint8Array(BLOCK);
	#waiting = 0;
	#bytes = 0;

	add(bytes) {
		this.#bytes += bytes.length;
		let at = 0;
		if (this.#waiting) {
			at = Math.min(BLOCK - this.#waiting, bytes.length);
			this.#rest.set(bytes.subarray(0, at), this.#waiting);
			this.#waiting += at;
			if (this.#waiting < BLOCK) return this;
			this.#blocks(this.#rest, 0, BLOCK);
			this.#waiting = 0;
		}
		const end = bytes.length - ((bytes.length - at) % BLOCK);
		this.#blocks(bytes, at, end);
		this.#rest.set(bytes.subarray(end));
		this.#waiting = bytes.length - end;
		return this;
	}

	/** The sum in hexadecimal digits. Nothing is added after it. */
	done() {
		const bits = this.#bytes * 8;
		const last = new Uint8Array(this.#waiting < BLOCK - 8 ? BLOCK : 2 * BLOCK);
		last.set(this.#rest.subarray(0, this.#waiting));
		last[this.#waiting] = 0x80;
		const view = new DataView(last.buffer);
		view.setUint32(last.length - 8, Math.floor(bits / 2 ** 32));
		view.setUint32(last.length - 4, bits % 2 ** 32);
		this.#blocks(last, 0, last.length);
		return Array.from(this.#state, (word) => word.toString(16).padStart(8, "0")).join("");
	}

	#blocks(bytes, from, to) {
		const w = this.#words;
		const s = this.#state;
		for (let at = from; at < to; at += BLOCK) {
			for (let i = 0, p = at; i < 16; i++, p += 4) w[i] = (bytes[p] << 24) | (bytes[p + 1] << 16) | (bytes[p + 2] << 8) | bytes[p + 3];
			for (let i = 16; i < 64; i++) {
				const x = w[i - 15];
				const y = w[i - 2];
				const near = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
				const far = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
				w[i] = (w[i - 16] + near + w[i - 7] + far) | 0;
			}
			let [a, b, c, d, e, f, g, h] = s;
			for (let i = 0; i < 64; i++) {
				const one = (h + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + ROUND[i] + w[i]) | 0;
				const two = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
				h = g;
				g = f;
				f = e;
				e = (d + one) | 0;
				d = c;
				c = b;
				b = a;
				a = (one + two) | 0;
			}
			s[0] += a;
			s[1] += b;
			s[2] += c;
			s[3] += d;
			s[4] += e;
			s[5] += f;
			s[6] += g;
			s[7] += h;
		}
	}
}
