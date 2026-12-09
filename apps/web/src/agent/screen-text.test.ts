import { expect, test } from "bun:test";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { blankFlatShare, findTextLines, flatShare, readability, screenFlatShare, type Gray, type TextLine } from "./screen-text";

const installed = new Set(GlobalFonts.families.map((font) => font.family));
const FONT = ["Arial", "Liberation Sans", "DejaVu Sans", "Noto Sans", "Helvetica"].find((family) => installed.has(family))
	?? GlobalFonts.families[0]?.family ?? "sans-serif";

/** A 960 × 540 screen drawn with the canvas: a background, then `draw`. */
function screen(background: string, draw: (ctx: CanvasRenderingContext2D) => void): Gray {
	const canvas = createCanvas(960, 540);
	const ctx = canvas.getContext("2d") as unknown as CanvasRenderingContext2D;
	ctx.fillStyle = background;
	ctx.fillRect(0, 0, 960, 540);
	draw(ctx);
	const rgba = ctx.getImageData(0, 0, 960, 540).data;
	const pixels = new Uint8Array(960 * 540);
	for (let i = 0; i < pixels.length; i++) pixels[i] = Math.round(0.2126 * rgba[i * 4] + 0.7152 * rgba[i * 4 + 1] + 0.0722 * rgba[i * 4 + 2]);
	return { pixels, width: 960, height: 540 };
}
const write = (ctx: CanvasRenderingContext2D, color: string, size: number, rows: [string, number, number][]) => {
	ctx.fillStyle = color;
	ctx.font = `${size}px "${FONT}"`;
	ctx.textBaseline = "top";
	for (const [text, x, y] of rows) ctx.fillText(text, x, y);
};
const px = (line: TextLine) => ({ x: Math.round(line.x * 960), y: Math.round(line.y * 540), w: Math.round(line.width * 960), h: Math.round(line.height * 540) });

test("lines of interface text are found on light and dark screens, each at its place and height", () => {
	const light = screen("#ffffff", (ctx) => write(ctx, "#202020", 14, [
		["File   Edit   Selection   View   Go   Run", 20, 12],
		["The quick brown fox jumps over the lazy dog", 120, 200],
		["Install the package, then restart the editor", 120, 230],
	]));
	expect(flatShare(light)).toBeGreaterThan(screenFlatShare);
	const found = findTextLines(light).map(px);
	expect(found).toHaveLength(3);
	for (const [line, [x, y]] of found.map((line, i) => [line, [[20, 12], [120, 200], [120, 230]][i]] as const)) {
		expect(Math.abs(line.x - x)).toBeLessThanOrEqual(3);
		expect(Math.abs(line.y - y)).toBeLessThanOrEqual(4);
		expect(line.h).toBeGreaterThanOrEqual(9);
		expect(line.h).toBeLessThanOrEqual(20);
	}
	const dark = screen("#1e1e1e", (ctx) => write(ctx, "#d4d4d4", 28, [["const total = items.reduce(add, 0);", 60, 300]]));
	const [code] = findTextLines(dark).map(px);
	expect(code.w).toBeGreaterThan(300);
	expect(code.h).toBeGreaterThanOrEqual(20);
	expect(code.h).toBeLessThanOrEqual(36);
});

test("small interface text of a 1080p recording is still found once read at 960 × 540", () => {
	const canvas = createCanvas(1920, 1080);
	const ctx = canvas.getContext("2d") as unknown as CanvasRenderingContext2D;
	ctx.fillStyle = "#ffffff";
	ctx.fillRect(0, 0, 1920, 1080);
	write(ctx, "#333333", 13, Array.from({ length: 10 }, (_, row) => ["src/agent/screen-text.ts  modified 2 minutes ago", 300, 200 + row * 21] as [string, number, number]));
	const rgba = ctx.getImageData(0, 0, 1920, 1080).data;
	// Averaged 2 × 2, as FFmpeg's area scaling reads it.
	const pixels = new Uint8Array(960 * 540);
	for (let y = 0; y < 540; y++) for (let x = 0; x < 960; x++) {
		let sum = 0;
		for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
			const i = ((y * 2 + dy) * 1920 + x * 2 + dx) * 4;
			sum += 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
		}
		pixels[y * 960 + x] = Math.round(sum / 4);
	}
	const lines = findTextLines({ pixels, width: 960, height: 540 });
	expect(lines).toHaveLength(10);
	for (const line of lines) expect(line.height * 1080).toBeLessThan(20);
});

test("rules, box outlines and blank screens hold no text; a camera picture is not read as a screen", () => {
	const shapes = screen("#f4f4f4", (ctx) => {
		ctx.strokeStyle = "#333";
		ctx.lineWidth = 2;
		ctx.strokeRect(100, 100, 400, 200);
		ctx.beginPath();
		ctx.moveTo(40, 400); ctx.lineTo(900, 400);
		ctx.moveTo(700, 40); ctx.lineTo(700, 500);
		ctx.stroke();
	});
	expect(findTextLines(shapes)).toEqual([]);
	const blank = screen("#ffffff", (ctx) => {
		ctx.strokeStyle = "#999";
		ctx.lineWidth = 3;
		ctx.beginPath();
		ctx.arc(480, 270, 12, 0, Math.PI * 1.5);
		ctx.stroke();
	});
	expect(flatShare(blank)).toBeGreaterThan(blankFlatShare);
	let seed = 7;
	const noise = Uint8Array.from({ length: 960 * 540 }, () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) % 256);
	expect(flatShare({ pixels: noise, width: 960, height: 540 })).toBeLessThan(screenFlatShare);
});

test("lines placed on the canvas are clipped by its edge, covered by a layer above, or too small", () => {
	const canvas = { width: 1080, height: 1920 };
	const line = (x: number, y: number, width = 0.3, height = 0.02): TextLine => ({ x, y, width, height });
	// A 16:9 recording across the width of a vertical canvas: 1080 × 607.5, from y 656.
	const placed = { x: 0, y: 656, w: 1080, h: 607.5 };
	const small = readability({ lines: [line(0.1, 0.1), line(0.1, 0.2), line(0.1, 0.3)], placed, covers: [], canvas, minTextHeight: 0.025 });
	expect(small).toMatchObject({ lines: 3, small: true, clipped: [], covered: [] });
	expect(small.textHeight).toBeCloseTo(0.02 * 607.5 / 1920, 6);
	// Zoomed in twice, centred: the lines run off the left edge; a line the recording itself cuts is not ours.
	const zoomed = { x: -540, y: 352, w: 2160, h: 1215 };
	const clipped = readability({ lines: [line(0.2, 0.4), line(0, 0.5), line(0.4, 0.6)], placed: zoomed, covers: [], canvas, minTextHeight: 0.025 });
	expect(clipped.clipped).toEqual([{ line: { x: -108, y: 838, w: 648, h: 24.3 }, edges: ["left"] }]);
	expect(clipped.lines).toBe(3);
	// A webcam inset over the lower right corner hides a line; the uncovered ones stay readable.
	const covers = [{ rect: { x: 700, y: 1000, w: 380, h: 300 }, id: "webcam" }];
	const covered = readability({ lines: [line(0.7, 0.6, 0.25), line(0.1, 0.2, 0.3, 0.06), line(0.1, 0.3, 0.3, 0.06)], placed, covers, canvas, minTextHeight: 0.025 });
	expect(covered.covered.map(({ by }) => by)).toEqual(["webcam"]);
	expect(covered.small).toBe(false);
});
