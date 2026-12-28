// One picture with several files side by side, for an agent to look at them before it places them: each with a number,
// its name and its real size, and if wanted with guide lines in fractions of the picture, as `point`, `seen` and
// `area` are given. Drawn on the server, from pictures that are read already (see look-media-server).
import { type Canvas, createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import type { FrameArea } from "./render-input";

export type SheetCell = {
	number: number; name: string;
	/** Its real size and, of a video, the second: "1080×1920 · 2.5 s". */
	detail: string;
	/** The picture or the part of it that is shown, the way it is seen. */
	picture: Canvas;
	/** How many real pixels wide and high that part is. */
	size: { width: number; height: number };
	/** Which part of the whole picture it is. */
	area: FrameArea;
	/** What lies under a picture with see-through parts. */
	ground?: string;
};

/** The sheet at its largest: more is shrunk by most models before they see it. */
const SHEET = 1200;
/** One file alone, as `get_frames` gives a frame. */
const ALONE = 960;
const GAP = 14;
const HEAD = 42;
/** A small picture is enlarged up to this many times. */
const ENLARGE = 12;
/** Room for the numbers beside and above a picture with lines. */
const RULER = { left: 34, top: 18 };
/** Plain letters first, then what a computer has for other scripts: a canvas looks no further than the list. */
const LETTERS = ["Arial", "Liberation Sans", "DejaVu Sans", "Noto Sans", "Segoe UI", "Yu Gothic", "Microsoft YaHei", "Malgun Gothic", "Hiragino Sans", "PingFang SC", "Apple SD Gothic Neo",
	"Noto Sans CJK JP", "WenQuanYi Zen Hei", "Nirmala UI", "Leelawadee UI", "Noto Sans Arabic", "Noto Sans Devanagari", "Noto Sans Thai", "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", "Segoe UI Symbol"]
	.map((name) => `"${name}"`).join(", ") + ", sans-serif";
const NAME_FONT = `bold 15px ${LETTERS}`, DETAIL_FONT = `13px ${LETTERS}`, RULER_FONT = `bold 13px ${LETTERS}`;
const PAGE = "#24262b";
/** A cell is never narrower than its number, a short name and the size. */
const NARROWEST = 170;

type Box = { x: number; y: number; width: number; height: number };
export type SheetLayout = { width: number; height: number; cells: { left: number; top: number; width: number; picture: Box }[] };

/** Where each picture goes: in the number of columns that shows them largest, no wider or higher than needed. */
export function layoutSheet({ sizes, grid }: { sizes: readonly { width: number; height: number }[]; grid: boolean }): SheetLayout {
	const ruler = grid ? RULER : { left: 0, top: 0 }, side = sizes.length === 1 ? ALONE : SHEET;
	const drawn = (columns: number) => {
		const rows = Math.ceil(sizes.length / columns);
		const room = {
			width: sizes.length === 1 ? side : (side - GAP * (columns + 1)) / columns - ruler.left,
			height: sizes.length === 1 ? side : (side - GAP * (rows + 1)) / rows - HEAD - ruler.top,
		};
		return sizes.map(({ width, height }) => {
			const scale = Math.min(room.width / width, room.height / height, ENLARGE);
			return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
		});
	};
	// The smallest picture counts as much as the largest: none is to be a stamp beside the others.
	const seen = (columns: number) => drawn(columns).reduce((sum, { width, height }) => sum + Math.sqrt(width * height), 0);
	const most = Math.min(sizes.length, Math.floor((side - GAP) / (NARROWEST + GAP)));
	const columns = Array.from({ length: most }, (_, index) => index + 1).reduce((best, each) => (seen(each) > seen(best) + 0.5 ? each : best), 1);
	const pictures = drawn(columns);
	const widths = Array.from({ length: columns }, (_, column) =>
		Math.max(NARROWEST, ...pictures.filter((_, index) => index % columns === column).map(({ width }) => width + ruler.left)));
	const heights = Array.from({ length: Math.ceil(sizes.length / columns) }, (_, row) =>
		Math.max(...pictures.slice(row * columns, (row + 1) * columns).map(({ height }) => height)) + HEAD + ruler.top);
	const before = (list: number[], count: number) => GAP + list.slice(0, count).reduce((sum, each) => sum + each + GAP, 0);
	return {
		width: before(widths, widths.length), height: before(heights, heights.length),
		cells: pictures.map((picture, index) => {
			const left = before(widths, index % columns), top = before(heights, Math.floor(index / columns));
			return { left, top, width: widths[index % columns], picture: { x: left + ruler.left, y: top + HEAD + ruler.top, ...picture } };
		}),
	};
}

/** How far apart the lines are, and those with a number. */
const STEPS = [[0.001, 0.002], [0.002, 0.004], [0.005, 0.01], [0.01, 0.02], [0.02, 0.04], [0.05, 0.1], [0.1, 0.2], [0.2, 0.2], [0.5, 0.5]] as const;

/** The guide lines across a side that shows `from` to `from + share` of the whole in `pixels`: about ten, fewer where they would be a net. */
export function guideLines({ from, share, pixels }: { from: number; share: number; pixels: number }): { at: number; label: string | null }[] {
	const [step, major] = STEPS.find(([step, major]) => share / step <= 10.5 && (pixels * step) / share >= 28 && (pixels * major) / share >= 42) ?? STEPS[STEPS.length - 1];
	const digits = Math.max(1, String(major).length - 2);
	const lines: { at: number; label: string | null }[] = [];
	for (let index = Math.ceil(from / step - 1e-6); index * step <= from + share + 1e-6; index++) {
		const at = index * step, numbered = Math.abs(at / major - Math.round(at / major)) < 1e-6;
		const label = at < 1e-9 ? "0" : at > 1 - 1e-9 ? "1" : at.toFixed(digits);
		lines.push({ at, label: numbered ? label : null });
	}
	return lines;
}

function drawLines(ctx: SKRSContext2D, { x, y, width, height }: Box, [left, top, across, down]: FrameArea) {
	const line = (fromX: number, fromY: number, toX: number, toY: number, strong: boolean) => {
		// Dark beside light: one of the two shows on any picture.
		for (const [color, wide] of strong ? [["rgba(0,0,0,0.55)", 3], ["rgba(255,255,255,0.95)", 1]] as const : [["rgba(0,0,0,0.3)", 2], ["rgba(255,255,255,0.6)", 1]] as const) {
			ctx.setLineDash(strong ? [] : [4, 6]);
			ctx.strokeStyle = color;
			ctx.lineWidth = wide;
			ctx.beginPath();
			ctx.moveTo(fromX, fromY);
			ctx.lineTo(toX, toY);
			ctx.stroke();
		}
	};
	const places = {
		x: guideLines({ from: left, share: across, pixels: width }).map((each) => ({ ...each, px: x + ((each.at - left) / across) * width })),
		y: guideLines({ from: top, share: down, pixels: height }).map((each) => ({ ...each, px: y + ((each.at - top) / down) * height })),
	};
	const crisp = (value: number) => Math.round(value) + 0.5;
	for (const strong of [false, true]) {
		for (const { px, label } of places.x) if ((label !== null) === strong) line(crisp(px), y, crisp(px), y + height, strong);
		for (const { px, label } of places.y) if ((label !== null) === strong) line(x, crisp(px), x + width, crisp(px), strong);
	}
	ctx.setLineDash([]);
	ctx.font = RULER_FONT;
	ctx.fillStyle = "#ffd84d";
	ctx.textAlign = "center";
	ctx.textBaseline = "alphabetic";
	for (const { px, label } of places.x) if (label !== null) ctx.fillText(label, px, y - 5);
	ctx.textAlign = "right";
	ctx.textBaseline = "middle";
	for (const { px, label } of places.y) if (label !== null) ctx.fillText(label, x - 5, px);
}

/** `text` as wide as fits, without its middle: a name's end tells two files apart as often as its start. */
export function shortened(text: string, fits: (text: string) => boolean): string {
	if (fits(text)) return text;
	const letters = [...new Intl.Segmenter().segment(text)].map(({ segment }) => segment);
	for (let kept = letters.length - 1; kept > 1; kept--) {
		const end = Math.floor(kept / 2), short = `${letters.slice(0, kept - end).join("")}…${letters.slice(letters.length - end).join("")}`;
		if (fits(short)) return short;
	}
	return "…";
}

export function drawSheet({ cells, grid }: { cells: readonly SheetCell[]; grid: boolean }): Canvas {
	const layout = layoutSheet({ sizes: cells.map(({ size }) => size), grid });
	const canvas = createCanvas(layout.width, layout.height), ctx = canvas.getContext("2d");
	ctx.fillStyle = PAGE;
	ctx.fillRect(0, 0, layout.width, layout.height);
	for (const [index, cell] of cells.entries()) {
		const { left, top, width, picture } = layout.cells[index];
		const number = String(cell.number);
		ctx.textBaseline = "middle";
		ctx.font = `bold 20px ${LETTERS}`;
		const badge = Math.max(30, ctx.measureText(number).width + 14);
		ctx.fillStyle = "#ffd84d";
		ctx.fillRect(left, top + 2, badge, 34);
		ctx.fillStyle = "#000";
		ctx.textAlign = "center";
		ctx.fillText(number, left + badge / 2, top + 20);
		ctx.textAlign = "left";
		ctx.fillStyle = "#fff";
		for (const [text, font, y] of [[cell.name, NAME_FONT, top + 11], [cell.detail, DETAIL_FONT, top + 29]] as const) {
			ctx.font = font;
			ctx.fillText(shortened(text, (each) => ctx.measureText(each).width <= width - badge - 8), left + badge + 8, y);
		}
		if (cell.ground) {
			ctx.fillStyle = cell.ground;
			ctx.fillRect(picture.x, picture.y, picture.width, picture.height);
		}
		// Enlarged a lot, its pixels stay squares: smoothed, it would only look out of focus.
		ctx.imageSmoothingEnabled = picture.width < cell.picture.width * 4;
		ctx.imageSmoothingQuality = "high";
		ctx.drawImage(cell.picture, picture.x, picture.y, picture.width, picture.height);
		ctx.strokeStyle = "#8a8f99";
		ctx.lineWidth = 1;
		ctx.strokeRect(picture.x - 0.5, picture.y - 0.5, picture.width + 1, picture.height + 1);
		if (grid) drawLines(ctx, picture, cell.area);
	}
	return canvas;
}

/** The grounds to choose from, the plainest first. */
const GROUNDS = [["#e6e6e6", 230, 230, 230], ["#1f2226", 31, 34, 38], ["#2f9e58", 47, 158, 88], ["#b23fae", 178, 63, 174]] as const;
/** Colors closer than this (of 441, black to white) are hard to tell apart. */
const ALIKE = 90;

/**
 * For a picture with see-through parts: the part its drawing fills, as shares of the picture (null when it is
 * empty), and the plain ground its edge stands out from most. Undefined when it has no such parts.
 */
export function seeThrough(picture: Canvas): { drawn: FrameArea | null; ground: string } | undefined {
	const { width, height } = picture;
	const { data } = picture.getContext("2d").getImageData(0, 0, width, height);
	const alpha = (x: number, y: number) => (x < 0 || y < 0 || x >= width || y >= height ? 0 : data[(y * width + x) * 4 + 3]);
	let left = width, top = height, right = -1, bottom = -1, open = false, seen = 0;
	const alike = GROUNDS.map(() => 0);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const here = data[(y * width + x) * 4 + 3];
			if (here < 250) open = true;
			if (here < 128) continue;
			if (x < left) left = x;
			if (x > right) right = x;
			if (y < top) top = y;
			bottom = y;
			// The edge says where the drawing ends; what is inside counts a little.
			const edge = Math.min(alpha(x - 2, y), alpha(x + 2, y), alpha(x, y - 2), alpha(x, y + 2)) < 128;
			if (!edge && (x + y * 3) % 7) continue;
			const at = (y * width + x) * 4, weight = edge ? 4 : 1;
			seen += weight;
			for (const [index, [, r, g, b]] of GROUNDS.entries()) if (Math.hypot(data[at] - r, data[at + 1] - g, data[at + 2] - b) < ALIKE) alike[index] += weight;
		}
	}
	if (!open) return undefined;
	const least = Math.min(...alike), chosen = alike.findIndex((count) => count <= least + seen * 0.03);
	return {
		drawn: right < 0 ? null : [left / width, top / height, (right + 1 - left) / width, (bottom + 1 - top) / height],
		ground: GROUNDS[chosen][0],
	};
}
