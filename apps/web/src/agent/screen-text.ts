/**
 * Readability of screen recordings, tutorials and devlogs (draft-check --pictures): the text lines of a
 * source frame, found from its strokes without reading them, and where a clip shows them on the canvas.
 */

/** A gray frame, one byte per pixel, row by row. */
export type Gray = { pixels: Uint8Array; width: number; height: number };
/** A line of text in shares of the frame (0–1 from its left and top edges). */
export type TextLine = { x: number; y: number; width: number; height: number };
export type Rect = { x: number; y: number; w: number; h: number };

/** The long side of the frames read for text: 1080p text 12 px tall is still 6 px here. */
export const screenReadSize = 960;
/** A step between neighbouring pixels that counts as a stroke edge (of 255). */
const edgeContrast = 40;
/** Strokes up to this many pixels apart join into one line: the letters of a word, and short spaces. */
const joinGap = 7;
/** Neighbouring pixels this close count as flat (an empty background or a blank screen). */
const flatStep = 3;
/** Frames this flat are screens (interfaces, slides, code), not camera pictures, and are read for text. */
export const screenFlatShare = 0.45;
/** Frames this flat show nothing but a colour, or a spinner on one. */
export const blankFlatShare = 0.97;
const minLinePixels = 4;
const maxLineShare = 0.12;

/** Share of the frame whose pixels hardly differ from their right and lower neighbours. */
export function flatShare({ pixels, width, height }: Gray): number {
	let flat = 0, total = 0;
	for (let y = 0; y + 1 < height; y++) {
		const row = y * width;
		for (let x = 0; x + 1 < width; x++) {
			const value = pixels[row + x];
			total++;
			if (Math.abs(value - pixels[row + x + 1]) <= flatStep && Math.abs(value - pixels[row + width + x]) <= flatStep) flat++;
		}
	}
	return total ? flat / total : 0;
}

/**
 * The text lines of a screen frame. Strokes (steep changes across a pixel) close enough together join into
 * bands; a band at least as wide as tall, mostly filled and between 4 px and 12 % of the frame tall is a word,
 * and words on one baseline are a line when it is at least twice as wide as tall. Rules, box outlines and lone
 * icons are left out; lines that touch are split where few strokes cross.
 */
export function findTextLines(frame: Gray): TextLine[] {
	const { pixels, width, height } = frame;
	const edge = new Uint8Array(width * height);
	for (let y = 1; y + 1 < height; y++) {
		const row = y * width;
		for (let x = 1; x + 1 < width; x++) {
			const i = row + x;
			// 2: the side of a vertical stroke (letters have many; a rule has two, at its ends); 1: other edges.
			if (Math.abs(pixels[i + 1] - pixels[i - 1]) >= edgeContrast) edge[i] = 2;
			else if (Math.abs(pixels[i + width] - pixels[i - width]) >= edgeContrast) edge[i] = 1;
		}
	}
	// Bands: each row's strokes with the short gaps between them filled, as runs.
	type Run = { y: number; x0: number; x1: number; strokes: number };
	const runs: Run[] = [];
	const rowStart = new Int32Array(height + 1);
	for (let y = 0; y < height; y++) {
		rowStart[y] = runs.length;
		const row = y * width;
		let run: Run | null = null;
		for (let x = 0; x < width; x++) {
			if (!edge[row + x]) continue;
			const stroke = edge[row + x] === 2 ? 1 : 0;
			if (run && x - run.x1 <= joinGap) { run.x1 = x + 1; run.strokes += stroke; continue; }
			run = { y, x0: x, x1: x + 1, strokes: stroke };
			runs.push(run);
		}
	}
	rowStart[height] = runs.length;
	// Runs that overlap a run of the row above belong to its band.
	const parent = Int32Array.from(runs, (_, i) => i);
	const find = (i: number): number => {
		while (parent[i] !== i) i = parent[i] = parent[parent[i]];
		return i;
	};
	for (let y = 1; y < height; y++) {
		let above = rowStart[y - 1];
		for (let i = rowStart[y]; i < rowStart[y + 1]; i++) {
			const run = runs[i];
			while (above < rowStart[y] && runs[above].x1 <= run.x0) above++;
			for (let j = above; j < rowStart[y] && runs[j].x0 < run.x1; j++) {
				const a = find(i), b = find(j);
				if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
			}
		}
	}
	const bands = new Map<number, Run[]>();
	for (let i = 0; i < runs.length; i++) {
		const root = find(i);
		const list = bands.get(root);
		if (list) list.push(runs[i]); else bands.set(root, [runs[i]]);
	}
	// Words: bands about as wide as tall or wider, mostly filled.
	const words: { x0: number; y0: number; x1: number; y1: number }[] = [];
	const maxPixels = Math.max(minLinePixels, Math.round(height * maxLineShare));
	const keep = (band: Run[]) => {
		let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, area = 0, strokes = 0;
		for (const run of band) {
			x0 = Math.min(x0, run.x0); x1 = Math.max(x1, run.x1);
			y0 = Math.min(y0, run.y); y1 = Math.max(y1, run.y + 1);
			area += run.x1 - run.x0;
			strokes += run.strokes;
		}
		const w = x1 - x0, h = y1 - y0;
		if (h < minLinePixels || w < h) return;
		// Lines that touch: cut at the rows few strokes cross, then judge each part.
		const rows = new Float64Array(h);
		for (const run of band) rows[run.y - y0] += run.x1 - run.x0;
		const busiest = Math.max(...rows);
		let start = 0;
		const parts: [number, number][] = [];
		for (let r = 0; r <= h; r++) {
			if (r < h && rows[r] > busiest * 0.08) continue;
			if (r > start) parts.push([start, r]);
			start = r + 1;
		}
		if (parts.length > 1 || (parts[0] && (parts[0][0] > 0 || parts[0][1] < h))) {
			for (const [from, to] of parts) keep(band.filter((run) => run.y - y0 >= from && run.y - y0 < to));
			return;
		}
		if (h > maxPixels || area / (w * h) < 0.4 || strokes / (w * h) < 0.08) return;
		words.push({ x0, y0, x1, y1 });
	};
	for (const band of bands.values()) keep(band);
	// Words side by side on one baseline, as tall as each other and at most two heights apart, are a line.
	words.sort((a, b) => a.x0 - b.x0);
	const lines: typeof words = [];
	for (const word of words) {
		const h = word.y1 - word.y0;
		const line = lines.find((other) => {
			const oh = other.y1 - other.y0;
			const shared = Math.min(word.y1, other.y1) - Math.max(word.y0, other.y0);
			return shared >= 0.6 * Math.min(h, oh) && Math.max(h, oh) <= 1.6 * Math.min(h, oh) &&
				word.x0 - other.x1 <= 2 * Math.max(h, oh);
		});
		if (!line) { lines.push({ ...word }); continue; }
		line.x0 = Math.min(line.x0, word.x0); line.x1 = Math.max(line.x1, word.x1);
		line.y0 = Math.min(line.y0, word.y0); line.y1 = Math.max(line.y1, word.y1);
	}
	return lines.filter((line) => line.x1 - line.x0 >= Math.max(10, 2 * (line.y1 - line.y0)))
		.map((line) => ({ x: line.x0 / width, y: line.y0 / height, width: (line.x1 - line.x0) / width, height: (line.y1 - line.y0) / height }))
		.sort((a, b) => a.y - b.y || a.x - b.x);
}

/** Where a line of the source shows when the whole source picture fills `placed` (canvas pixels). */
export function placeLine(line: TextLine, placed: Rect): Rect {
	return { x: placed.x + line.x * placed.w, y: placed.y + line.y * placed.h, w: line.width * placed.w, h: line.height * placed.h };
}

const overlap = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
	Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

export type Cover = { rect: Rect; id: string };
export type Readability = {
	/** Lines that show on the canvas. */
	lines: number;
	/** Lines wholly on the canvas and uncovered: the ones measured for size. */
	measured: number;
	/** The height of the tallest quarter of the uncovered lines, as a share of the canvas height. */
	textHeight?: number;
	small: boolean;
	/** Lines cut by the canvas edge: partly on it, partly off. */
	clipped: { line: Rect; edges: ("left" | "right" | "top" | "bottom")[] }[];
	/** Lines at least half hidden by a layer above, with the layer. */
	covered: { line: Rect; by: string }[];
};

/**
 * What a frame's lines look like on the canvas: cut by its edge, hidden under layers above, or too small.
 * A line already cut by the source's own frame edge is not called clipped. Text counts as small when the
 * frame shows at least three lines and even its taller lines are under `minTextHeight` of the canvas height.
 */
export function readability({ lines, placed, covers, canvas, minTextHeight }: {
	lines: TextLine[]; placed: Rect; covers: Cover[]; canvas: { width: number; height: number }; minTextHeight: number;
}): Readability {
	const edge = 0.004;
	const result: Readability = { lines: 0, measured: 0, small: false, clipped: [], covered: [] };
	const heights: number[] = [];
	const frame = { x: 0, y: 0, w: canvas.width, h: canvas.height };
	for (const source of lines) {
		const line = placeLine(source, placed);
		const area = line.w * line.h;
		const inside = area > 0 ? overlap(line, frame) / area : 0;
		if (inside <= 0) continue;
		result.lines++;
		if (inside < 0.9) {
			const edges = ([
				["left", line.x < 0 && source.x > edge],
				["right", line.x + line.w > canvas.width && source.x + source.width < 1 - edge],
				["top", line.y < 0 && source.y > edge],
				["bottom", line.y + line.h > canvas.height && source.y + source.height < 1 - edge],
			] as const).filter(([, cut]) => cut).map(([side]) => side);
			if (edges.length && inside >= 0.1) result.clipped.push({ line, edges });
			continue;
		}
		const cover = covers.map((entry) => ({ by: entry.id, share: overlap(line, entry.rect) / area })).sort((a, b) => b.share - a.share)[0];
		if (cover && cover.share >= 0.5) { result.covered.push({ line, by: cover.by }); continue; }
		heights.push(line.h / canvas.height);
	}
	result.measured = heights.length;
	if (heights.length) {
		heights.sort((a, b) => a - b);
		result.textHeight = heights[Math.floor(heights.length * 0.75)];
		result.small = heights.length >= 3 && result.textHeight < minTextHeight;
	}
	return result;
}
