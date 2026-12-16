// Fast Fourier transforms for lining sound up: tables made once for a size, and sums over them in place.

/** Transforms `re` + i `im` (a power of two long) in place; call with the two swapped for the inverse, times the length. */
export type Fft = (re: Float64Array, im: Float64Array) => void;

export function makeFft(size: number): Fft {
	if (size < 2 || (size & (size - 1)) !== 0) throw new Error(`An FFT is a power of two long, not ${size}.`);
	const half = size >> 1;
	const cos = Float64Array.from({ length: half }, (_, k) => Math.cos((2 * Math.PI * k) / size));
	const sin = Float64Array.from({ length: half }, (_, k) => -Math.sin((2 * Math.PI * k) / size));
	const turned = new Uint32Array(size);
	for (let i = 1; i < size; i++) turned[i] = (turned[i >> 1] >> 1) | (i & 1 ? half : 0);
	return (re, im) => {
		for (let i = 1; i < size; i++) {
			const j = turned[i];
			if (i >= j) continue;
			const [a, b] = [re[i], im[i]];
			re[i] = re[j];
			im[i] = im[j];
			re[j] = a;
			im[j] = b;
		}
		for (let span = 1, step = half; span < size; span <<= 1, step >>= 1) {
			for (let start = 0; start < size; start += span << 1) {
				for (let k = 0, at = 0; k < span; k++, at += step) {
					const a = start + k;
					const b = a + span;
					const x = re[b] * cos[at] - im[b] * sin[at];
					const y = re[b] * sin[at] + im[b] * cos[at];
					re[b] = re[a] - x;
					im[b] = im[a] - y;
					re[a] += x;
					im[a] += y;
				}
			}
		}
	};
}
