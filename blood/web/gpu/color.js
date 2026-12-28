// Colours, curves and colour tables as numbers. Nothing here touches the graphics card.

const HEX = /^#([0-9a-f]{3,8})$/i;

/**
 * A colour as four numbers from 0 to 1, not multiplied by its opacity, written into `out`. It takes
 * "#rgb", "#rrggbb", "#rrggbbaa", the number 0xRRGGBBAA, or four numbers. Anything else is `usual`.
 */
export function colorInto(out, value, usual = 0xffffffff) {
	if (Array.isArray(value) || ArrayBuffer.isView(value)) {
		out[0] = value[0];
		out[1] = value[1];
		out[2] = value[2];
		out[3] = value[3] ?? 1;
		return out;
	}
	let n = usual;
	if (typeof value === "number" && value >= 0) n = value;
	else if (typeof value === "string") {
		const hex = HEX.exec(value)?.[1];
		if (hex) {
			const wide = hex.length <= 4 ? hex.replace(/./g, "$&$&") : hex;
			if (wide.length === 6 || wide.length === 8) n = Number.parseInt(wide.padEnd(8, "f"), 16);
		}
	}
	out[0] = ((n >>> 24) & 255) / 255;
	out[1] = ((n >>> 16) & 255) / 255;
	out[2] = ((n >>> 8) & 255) / 255;
	out[3] = (n & 255) / 255;
	return out;
}

/** The points of a curve, "0/0 0.5/0.6 1/1", in the order of their first number. */
export function curvePoints(text) {
	const points = [];
	for (const word of String(text ?? "").trim().split(/\s+/)) {
		const [x, y] = word.split("/").map(Number);
		if (Number.isFinite(x) && Number.isFinite(y)) points.push([x, y]);
	}
	points.sort((a, b) => a[0] - b[0]);
	return points.length >= 2 ? points : [[0, 0], [1, 1]];
}

/**
 * A function through the points that never goes past one of them: a cubic piece between two points, with the
 * slopes of Fritsch and Butland (1984). At a point between two others the slope is the harmonic mean of the two
 * straight slopes beside it, the wider piece counting more, and level where they differ in sign. At an end it is
 * the slope of the parabola through the three nearest points, held back so that the curve never turns. It is
 * level before the first point and after the last.
 */
export function curve(points) {
	const n = points.length;
	const wide = [];
	const slope = [];
	for (let i = 0; i < n - 1; i++) {
		wide.push(Math.max(points[i + 1][0] - points[i][0], 1e-9));
		slope.push((points[i + 1][1] - points[i][1]) / wide[i]);
	}
	const atEnd = (h0, h1, d0, d1) => {
		const m = ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1);
		if (m * d0 <= 0) return 0;
		return d0 * d1 <= 0 && Math.abs(m) > 3 * Math.abs(d0) ? 3 * d0 : m;
	};
	const tangent = new Array(n).fill(0);
	for (let i = 1; i < n - 1; i++) {
		if (slope[i - 1] * slope[i] <= 0) continue;
		const before = 2 * wide[i] + wide[i - 1];
		const after = wide[i] + 2 * wide[i - 1];
		tangent[i] = (before + after) / (before / slope[i - 1] + after / slope[i]);
	}
	tangent[0] = n > 2 ? atEnd(wide[0], wide[1], slope[0], slope[1]) : slope[0];
	tangent[n - 1] = n > 2 ? atEnd(wide[n - 2], wide[n - 3], slope[n - 2], slope[n - 3]) : slope[0];
	return (x) => {
		if (x <= points[0][0]) return points[0][1];
		if (x >= points[n - 1][0]) return points[n - 1][1];
		let i = 0;
		while (i < n - 2 && x > points[i + 1][0]) i++;
		const h = points[i + 1][0] - points[i][0];
		const t = (x - points[i][0]) / h;
		const t2 = t * t;
		const t3 = t2 * t;
		return (
			(2 * t3 - 3 * t2 + 1) * points[i][1] +
			(t3 - 2 * t2 + t) * h * tangent[i] +
			(-2 * t3 + 3 * t2) * points[i + 1][1] +
			(t3 - t2) * h * tangent[i + 1]
		);
	};
}

const clamp01 = (x) => Math.min(1, Math.max(0, x));

/**
 * What the four curves make of each of 256 values: red, green, blue for each, as numbers from 0 to 1. A colour
 * goes through its own curve first and through `master` after that. Nothing when all four change nothing.
 */
export function curveTable(master, red, green, blue) {
	const all = curve(curvePoints(master));
	const own = [red, green, blue].map((text) => curve(curvePoints(text)));
	const out = new Float32Array(256 * 4);
	let same = true;
	for (let i = 0; i < 256; i++) {
		const x = i / 255;
		for (let c = 0; c < 3; c++) {
			const y = clamp01(all(clamp01(own[c](x))));
			out[i * 4 + c] = y;
			if (Math.abs(y - x) > 1e-6) same = false;
		}
		out[i * 4 + 3] = 1;
	}
	return same ? null : out;
}

/**
 * A `.cube` file as numbers. A 3D table answers { size, slices, low, high }: `slices` are `size` squares side
 * by side, red across a square, green down it, blue from square to square, four numbers a point. A 1D table
 * answers { strip, low, high }: 256 colours along a line.
 */
export function readCube(text) {
	let size3 = 0;
	let size1 = 0;
	const low = [0, 0, 0];
	const high = [1, 1, 1];
	const rows = [];
	for (const raw of String(text).split(/\r?\n/)) {
		const line = raw.trim();
		if (!line || line.startsWith("#")) continue;
		const words = line.split(/\s+/);
		const head = words[0].toUpperCase();
		if (head === "LUT_3D_SIZE") size3 = Number(words[1]);
		else if (head === "LUT_1D_SIZE") size1 = Number(words[1]);
		else if (head === "DOMAIN_MIN") for (let i = 0; i < 3; i++) low[i] = Number(words[i + 1]);
		else if (head === "DOMAIN_MAX") for (let i = 0; i < 3; i++) high[i] = Number(words[i + 1]);
		else if (/^[-+.\d]/.test(head) && words.length >= 3) rows.push(Number(words[0]), Number(words[1]), Number(words[2]));
	}
	if (size3 >= 2 && size3 <= 65 && rows.length >= size3 ** 3 * 3) {
		const n = size3;
		const slices = new Float32Array(n * n * n * 4);
		// The file counts red fastest, then green, then blue.
		for (let b = 0; b < n; b++)
			for (let g = 0; g < n; g++)
				for (let r = 0; r < n; r++) {
					const from = (r + n * (g + n * b)) * 3;
					const to = (g * n * n + b * n + r) * 4;
					slices[to] = rows[from];
					slices[to + 1] = rows[from + 1];
					slices[to + 2] = rows[from + 2];
					slices[to + 3] = 1;
				}
		return { size: n, slices, low, high };
	}
	if (size1 >= 2 && rows.length >= size1 * 3) {
		const strip = new Float32Array(256 * 4);
		for (let i = 0; i < 256; i++) {
			const at = (i / 255) * (size1 - 1);
			const a = Math.min(Math.floor(at), size1 - 2);
			for (let c = 0; c < 3; c++) strip[i * 4 + c] = rows[a * 3 + c] + (rows[a * 3 + 3 + c] - rows[a * 3 + c]) * (at - a);
			strip[i * 4 + 3] = 1;
		}
		return { strip, low, high };
	}
	return null;
}

/** What a 3D table makes of a colour, between its eight nearest points: for checks. */
export function cubeLookup(table, r, g, b) {
	const n = table.size;
	const p = [r, g, b].map((v, i) => clamp01((v - table.low[i]) / (table.high[i] - table.low[i])) * (n - 1));
	const at = p.map((v) => Math.min(Math.floor(v), n - 2));
	const f = p.map((v, i) => v - at[i]);
	const out = [0, 0, 0];
	for (let k = 0; k < 8; k++) {
		const dr = k & 1;
		const dg = (k >> 1) & 1;
		const db = (k >> 2) & 1;
		const w = (dr ? f[0] : 1 - f[0]) * (dg ? f[1] : 1 - f[1]) * (db ? f[2] : 1 - f[2]);
		const from = ((at[1] + dg) * n * n + (at[2] + db) * n + at[0] + dr) * 4;
		for (let c = 0; c < 3; c++) out[c] += w * table.slices[from + c];
	}
	return out;
}
