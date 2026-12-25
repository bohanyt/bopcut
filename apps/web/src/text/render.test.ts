import { afterAll, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { Canvas, createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { measureTextElement } from "./measure-element";
import { drawStyledText } from "./draw-styled";
import { makeCaption } from "./caption";
import { applyAnimationPresets } from "@/animation/presets";
import { buildSubtitleTextElement } from "@/subtitles/build-subtitle-text-element";
import type { TextElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";
import type { CanvasRenderer } from "@/services/renderer/canvas-renderer";

// A font that exists on this machine: CI runners have no Arial, and a missing family draws nothing.
const installed = new Set(GlobalFonts.families.map((font) => font.family));
const FONT = ["Arial", "Liberation Sans", "DejaVu Sans", "Noto Sans", "Helvetica"].find((family) => installed.has(family)) ?? GlobalFonts.families[0]?.family ?? "sans-serif";

const previous = Object.getOwnPropertyDescriptor(globalThis, "OffscreenCanvas");
beforeAll(() =>
	Object.defineProperty(globalThis, "OffscreenCanvas", {
		configurable: true,
		writable: true,
		value: Canvas,
	}),
);
afterAll(() => {
	if (previous) Object.defineProperty(globalThis, "OffscreenCanvas", previous);
	else Reflect.deleteProperty(globalThis, "OffscreenCanvas");
});
const time = (seconds: number) =>
	Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const element: TextElement = {
	id: "caption",
	name: "Caption",
	type: "text",
	startTime: time(0),
	duration: time(2),
	trimStart: time(0),
	trimEnd: time(0),
	caption: makeCaption("Hello world", 2, [
		{ text: "Hello", start: 0, end: 1 },
		{ text: "world", start: 1, end: 2, highlight: true },
	]),
	params: {
		content: "Hello world",
		fontFamily: FONT,
		fontSize: 15,
		"stroke.outer.color": "#ff0000",
		"stroke.outer.width": 0.25,
		"stroke.inner.color": "#000000",
		"stroke.inner.width": 0.12,
		"shadow.color": "#000000",
		"shadow.opacity": 0.6,
		"shadow.offsetX": 16,
		"shadow.offsetY": 14,
		"caption.activeEnabled": true,
		"caption.activeColor": "#00ff00",
		"caption.highlightColor": "#0000ff",
	},
};

function render(scale: number, localTime = 0.5, target = element) {
	const canvas = createCanvas(640 * scale, 360 * scale);
	const ctx = canvas.getContext("2d") as unknown as CanvasRenderingContext2D;
	const layout = measureTextElement({
		element: target,
		canvasHeight: 360,
		localTime: time(localTime),
		ctx,
	});
	ctx.scale(scale, scale);
	ctx.translate(320, 180);
	drawStyledText({
		ctx,
		layout,
		textColor: "#ffffff",
		backgroundColor: "transparent",
	});
	return {
		canvas,
		ctx,
		layout,
		pixels: ctx.getImageData(0, 0, canvas.width, canvas.height).data,
	};
}

test("text measurement keeps generic families as CSS keywords and quotes named families", () => {
	for (const [family, expected] of [
		["serif", "serif, sans-serif"],
		["monospace", "monospace, sans-serif"],
		["sans-serif", "sans-serif"],
		["Times New Roman", '"Times New Roman", sans-serif'],
	]) {
		const { layout } = render(1, 0.5, { ...element, params: { ...element.params, fontFamily: family } });
		expect(layout.fontString).toBe(`normal normal 60px ${expected}`);
	}
});

test("subtitle placement measures with the same generic font as canvas text", () => {
	const ctx = createCanvas(1, 1).getContext("2d");
	const measureText = ctx.measureText.bind(ctx);
	const measuredFonts = new Set<string>();
	const measure = spyOn(ctx, "measureText").mockImplementation((text) => {
		measuredFonts.add(ctx.font);
		return measureText(text);
	});
	const previousDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
	Object.defineProperty(globalThis, "document", {
		configurable: true,
		value: { createElement: () => ({ getContext: () => ctx }) },
	});
	try {
		buildSubtitleTextElement({
			index: 0,
			caption: { text: "Caption", startTime: 0, duration: 1, style: { fontFamily: "monospace", fontSize: 15, fontWeight: "normal" } },
			canvasSize: { width: 640, height: 360 },
		});
		expect([...measuredFonts]).toEqual(["normal normal 60px monospace, sans-serif"]);
	} finally {
		measure.mockRestore();
		if (previousDocument) Object.defineProperty(globalThis, "document", previousDocument);
		else Reflect.deleteProperty(globalThis, "document");
	}
});

test("a shared subtitle canvas restores the measurement state after each cue", () => {
	const ctx = createCanvas(1, 1).getContext("2d") as unknown as CanvasRenderingContext2D;
	const initialFont = ctx.font;
	const canvasSize = { width: 640, height: 360 };
	const build = (fontFamily: string, fontSize: number, letterSpacing: number) => buildSubtitleTextElement({
		ctx,
		index: 0,
		caption: {
			text: "A bottom-aligned subtitle with several words",
			startTime: 0,
			duration: 1,
			style: { fontFamily, fontSize, letterSpacing },
		},
		canvasSize,
	});
	const unusualFamily = 'Example\\"Display';
	const font = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(ctx), "font")!;
	const measureText = ctx.measureText.bind(ctx);
	const measuredFonts = new Set<string>();
	const measure = spyOn(ctx, "measureText").mockImplementation((text) => {
		measuredFonts.add(ctx.font);
		return measureText(text);
	});
	let rejections = 0;
	Object.defineProperty(ctx, "font", {
		configurable: true,
		get: () => font.get!.call(ctx),
		set: (value: string) => {
			// A canvas ignores font shorthand it cannot parse and keeps its current font.
			if (value.includes("Example") && value.includes("Display")) rejections++;
			else font.set!.call(ctx, value);
		},
	});
	try {
		const alone = build(unusualFamily, 10, 0);
		expect([...measuredFonts]).toEqual([initialFont]);
		measuredFonts.clear();

		build(FONT, 32, 10);
		expect([...measuredFonts]).not.toContain(initialFont);
		expect(ctx.font).toBe(initialFont);
		measuredFonts.clear();

		expect(build(unusualFamily, 10, 0)).toEqual(alone);
		expect([...measuredFonts]).toEqual([initialFont]);
		expect(rejections).toBe(2);
	} finally {
		Reflect.deleteProperty(ctx, "font");
		measure.mockRestore();
	}
});

test("raster shows both rings, one shadow, emphasis and the active-word fill", () => {
	const { pixels } = render(1);
	const counts = { red: 0, black: 0, blue: 0, green: 0, shadow: 0 };
	for (let i = 0; i < pixels.length; i += 4) {
		const [r, g, b, a] = pixels.slice(i, i + 4);
		if (r === 255 && g === 0 && b === 0 && a === 255) counts.red++;
		if (r === 0 && g === 0 && b === 0 && a === 255) counts.black++;
		if (r === 0 && g === 0 && b === 255 && a === 255) counts.blue++;
		if (r === 0 && g === 255 && b === 0 && a === 255) counts.green++;
		if (r === 0 && g === 0 && b === 0 && Math.abs(a - 153) <= 1)
			counts.shadow++;
	}
	for (const [name, count] of Object.entries(counts))
		expect(count, name).toBeGreaterThan(50);
	expect(render(1, 1.5).layout.activeWord).toBe(1);
});

test("half and quarter quality scale the complete glyph silhouette and shadow", () => {
	const bounds = (scale: number) => {
		const { canvas, pixels } = render(scale);
		let left = canvas.width,
			right = 0,
			top = canvas.height,
			bottom = 0;
		for (let y = 0; y < canvas.height; y++)
			for (let x = 0; x < canvas.width; x++) {
				if (pixels[(y * canvas.width + x) * 4 + 3] < 20) continue;
				left = Math.min(left, x);
				right = Math.max(right, x);
				top = Math.min(top, y);
				bottom = Math.max(bottom, y);
			}
		return [left, right, top, bottom].map((value) => value / scale);
	};
	const full = bounds(1);
	for (const scale of [0.5, 0.25])
		bounds(scale).forEach((value, i) =>
			expect(Math.abs(value - full[i])).toBeLessThanOrEqual(5),
		);
});

test("font size, spacing and line-height keyframes resolve before measurement", () => {
	const target: TextElement = {
		...element,
		animations: {
			fontSize: {
				keys: [
					{
						id: "font",
						time: time(0),
						value: 20,
						segmentToNext: "linear",
						tangentMode: "auto",
					},
				],
			},
			lineHeight: {
				keys: [
					{
						id: "line",
						time: time(0),
						value: 1.5,
						segmentToNext: "linear",
						tangentMode: "auto",
					},
				],
			},
			letterSpacing: {
				keys: [
					{
						id: "spacing",
						time: time(0),
						value: 2,
						segmentToNext: "linear",
						tangentMode: "auto",
					},
				],
			},
		},
	};
	const { layout } = render(1, 0, target);
	expect(layout.scaledFontSize).toBe(80);
	expect(layout.lineHeightPx).toBe(120);
	expect(layout.letterSpacing).toBe(2);
});

test("400 phrase traversal activates only visible captions and clears the previous frame", async () => {
	mock.module("@/services/renderer/compositor/wasm-compositor", () => ({
		wasmCompositor: {},
	}));
	mock.module("@/services/renderer/gpu-renderer", () => ({
		gpuRenderer: {},
		initializeGpuRenderer: async () => {},
		isGpuAvailable: () => false,
	}));
	const { resolveRenderTree } = await import("@/services/renderer/resolve");
	const { RootNode } = await import("@/services/renderer/nodes/root-node");
	const { TextNode } = await import("@/services/renderer/nodes/text-node");
	const nodes = Array.from(
		{ length: 400 },
		(_, i) =>
			new TextNode({
				...element,
				id: `caption-${i}`,
				startTime: time(i * 3),
				transform: {
					position: { x: 0, y: 0 },
					scaleX: 1,
					scaleY: 1,
					rotate: 0,
				},
				opacity: 1,
				canvasCenter: { x: 320, y: 180 },
				canvasHeight: 360,
			}),
	);
	const root = new RootNode({ duration: time(1200) });
	for (const node of nodes) root.add(node);
	const renderer = {
		width: 640,
		height: 360,
		outputWidth: 640,
		outputHeight: 360,
		renderScale: 1,
	} as CanvasRenderer;
	await resolveRenderTree({ node: root, renderer, time: time(0.5) });
	expect(nodes.filter((node) => node.resolved)).toHaveLength(1);
	expect(nodes[0].resolved?.measuredText.activeWord).toBe(0);
	await resolveRenderTree({ node: root, renderer, time: time(3.5) });
	expect(nodes[0].resolved).toBeNull();
	expect(nodes[1].resolved?.measuredText.activeWord).toBe(0);
	await resolveRenderTree({ node: root, renderer, time: time(1200) });
	expect(nodes.every((node) => node.resolved === null)).toBe(true);
});

test("reveal: unspoken words are not drawn, appearing words fade in, spoken words stay", () => {
	const reveal: TextElement = {
		...element,
		params: { ...element.params, "caption.activeEnabled": false, "caption.reveal": true, "caption.revealFade": 0.2, "shadow.opacity": 0 },
	};
	const inked = (localTime: number) => {
		const { canvas, pixels, layout } = render(1, localTime, reveal);
		let left = canvas.width;
		let right = 0;
		let count = 0;
		for (let y = 0; y < canvas.height; y++)
			for (let x = 0; x < canvas.width; x++)
				if (pixels[(y * canvas.width + x) * 4 + 3] > 20) {
					count++;
					left = Math.min(left, x);
					right = Math.max(right, x);
				}
		return { count, left, right, layout };
	};
	const firstOnly = inked(0.5);
	const both = inked(1.5);
	const appearing = inked(1.05);
	expect(firstOnly.layout.wordReveal).toEqual([1, 0]);
	expect(both.layout.wordReveal).toEqual([1, 1]);
	expect(appearing.layout.wordReveal[1]).toBeCloseTo(0.25, 5);
	// The second word only adds ink once it is spoken; the first word never moves.
	expect(both.count).toBeGreaterThan(firstOnly.count * 1.5);
	expect(both.right).toBeGreaterThan(firstOnly.right + 40);
	expect(firstOnly.left).toBe(both.left);
	expect(appearing.count).toBeGreaterThan(firstOnly.count);
	expect(appearing.count).toBeLessThan(both.count);

	// Trimming the head hides words that end by trimStart: the clip starts on "world", not on both words.
	const trimmed = { ...reveal, trimStart: time(1), duration: time(1) };
	const inkedTrimmed = (localTime: number) => {
		const { canvas, pixels, layout } = render(1, localTime, trimmed);
		let left = canvas.width;
		let count = 0;
		for (let y = 0; y < canvas.height; y++)
			for (let x = 0; x < canvas.width; x++)
				if (pixels[(y * canvas.width + x) * 4 + 3] > 20) {
					count++;
					left = Math.min(left, x);
				}
		return { count, left, layout };
	};
	const atCut = inkedTrimmed(0.05);
	const later = inkedTrimmed(0.5);
	expect(atCut.layout.wordReveal[0]).toBe(0);
	expect(later.layout.wordReveal).toEqual([0, 1]);
	expect(later.count).toBeLessThan(both.count);
	expect(later.left).toBeGreaterThan(both.left + 40);
});

test("typewriter: only the first share of the letters is drawn, and they stay where they are", () => {
	const plain = (typed: number): TextElement => ({
		...element,
		caption: undefined,
		params: { content: "Hello world", fontFamily: FONT, fontSize: 15, textAlign: "center", "shadow.opacity": 0, typewriter: typed },
	});
	const inked = (typed: number) => {
		const { canvas, pixels, layout } = render(1, 0.5, plain(typed));
		let left = canvas.width;
		let right = 0;
		let count = 0;
		for (let y = 0; y < canvas.height; y++)
			for (let x = 0; x < canvas.width; x++)
				if (pixels[(y * canvas.width + x) * 4 + 3] > 20) {
					count++;
					left = Math.min(left, x);
					right = Math.max(right, x);
				}
		return { count, left, right, layout };
	};
	const all = inked(1);
	const half = inked(0.5);
	const none = inked(0);
	expect(half.layout.typed).toBe(0.5);
	expect(none.count).toBe(0);
	expect(half.count).toBeGreaterThan(0);
	expect(half.count).toBeLessThan(all.count * 0.75);
	// Centered text grows to the right from where it will end up, without moving.
	expect(half.left).toBe(all.left);
	expect(half.right).toBeLessThan(all.right - 20);
});

for (const grapheme of ["\u{1F44D}\u{1F3FD}", "\u{1F469}\u200D\u{1F469}\u200D\u{1F467}", "e\u0301"]) {
	test(`typewriter reveals a complete grapheme: ${grapheme}`, () => {
		const ctx = createCanvas(640, 360).getContext("2d") as unknown as CanvasRenderingContext2D;
		const draw = spyOn(ctx, "fillText").mockImplementation(() => {});
		try {
			const target: TextElement = {
				...element,
				caption: undefined,
				params: { content: `${grapheme}Z`, fontFamily: FONT, fontSize: 15, typewriter: 0.5 },
			};
			const layout = measureTextElement({ element: target, canvasHeight: 360, localTime: time(0.5), ctx });
			drawStyledText({ ctx, layout, textColor: "#ffffff", backgroundColor: "transparent" });
			expect(draw.mock.calls.map(([text]) => text)).toEqual([grapheme]);
		} finally {
			draw.mockRestore();
		}
	});
}

test("an effect that changes nothing right now (a blur of 0) gives the compositor no empty pass group", async () => {
	mock.module("@/services/renderer/compositor/wasm-compositor", () => ({
		wasmCompositor: {},
	}));
	mock.module("@/services/renderer/gpu-renderer", () => ({
		gpuRenderer: {},
		initializeGpuRenderer: async () => {},
		isGpuAvailable: () => false,
	}));
	const { resolveRenderTree } = await import("@/services/renderer/resolve");
	const { RootNode } = await import("@/services/renderer/nodes/root-node");
	const { TextNode } = await import("@/services/renderer/nodes/text-node");
	const { registerDefaultEffects } = await import("@/effects");
	registerDefaultEffects();
	const node = new TextNode({
		...element,
		effects: [
			{ id: "still", type: "blur", params: { intensity: 0 }, enabled: true },
			{ id: "soft", type: "blur", params: { intensity: 10 }, enabled: true },
		],
		transform: { position: { x: 0, y: 0 }, scaleX: 1, scaleY: 1, rotate: 0 },
		opacity: 1,
		canvasCenter: { x: 320, y: 180 },
		canvasHeight: 360,
	} as never);
	const root = new RootNode({ duration: time(2) });
	root.add(node);
	const renderer = { width: 640, height: 360, outputWidth: 640, outputHeight: 360, renderScale: 1, exactFrames: false } as unknown as CanvasRenderer;
	await resolveRenderTree({ node: root, renderer, time: time(0.5) });
	const groups = node.resolved?.effectPasses ?? [];
	expect(groups.length).toBe(1);
	expect(groups.every((passes) => passes.length > 0)).toBe(true);
});

test("typewriter: right-to-left text grows from its right edge; underlines come with the whole text", () => {
	const hebrew = (typed: number, extra: Record<string, unknown> = {}): TextElement => ({
		...element,
		caption: undefined,
		params: { content: "שלום עולם", fontFamily: FONT, fontSize: 15, textAlign: "center", "shadow.opacity": 0, typewriter: typed, ...extra },
	});
	const inked = (target: TextElement) => {
		const { canvas, pixels } = render(1, 0.5, target);
		let left = canvas.width;
		let right = 0;
		let count = 0;
		for (let y = 0; y < canvas.height; y++)
			for (let x = 0; x < canvas.width; x++)
				if (pixels[(y * canvas.width + x) * 4 + 3] > 20) {
					count++;
					left = Math.min(left, x);
					right = Math.max(right, x);
				}
		return { count, left, right };
	};
	const all = inked(hebrew(1));
	const half = inked(hebrew(0.5));
	expect(half.count).toBeGreaterThan(0);
	expect(Math.abs(half.right - all.right)).toBeLessThanOrEqual(2);
	expect(half.left).toBeGreaterThan(all.left + 20);
	// An underline is not drawn before the letters it underlines.
	const underlined = (typed: number) => inked({ ...hebrew(typed, { textDecoration: "underline" }), params: { ...hebrew(typed).params, content: "Hello world", textDecoration: "underline" } });
	expect(underlined(0).count).toBe(0);
	expect(underlined(1).count).toBeGreaterThan(inked({ ...hebrew(1), params: { ...hebrew(1).params, content: "Hello world" } }).count);
});

/** An in preset of the letters kind on plain centred text, 1 s long on a 2 s clip. */
type SplitPreset = "letters" | "letters-pop" | "letters-blur" | "words" | "words-pop" | "words-blur" | "scramble" | "write-on";
function lettersText(type: SplitPreset, params: Record<string, unknown> = {}): TextElement {
	const plain: TextElement = {
		...element,
		caption: undefined,
		params: { content: "Hello world", fontFamily: FONT, fontSize: 15, textAlign: "center", "shadow.opacity": 0, ...params },
	};
	return applyAnimationPresets(plain, { in: { type, duration: 1 } });
}
/** The drawn pixels at `at` seconds, with how many are inked and where the ink starts and ends. */
function inkAt(target: TextElement, at: number) {
	const { canvas, pixels, layout } = render(1, at, target);
	let left = canvas.width;
	let right = 0;
	let count = 0;
	for (let y = 0; y < canvas.height; y++)
		for (let x = 0; x < canvas.width; x++)
			if (pixels[(y * canvas.width + x) * 4 + 3] > 20) {
				count++;
				left = Math.min(left, x);
				right = Math.max(right, x);
			}
	return { count, left, right, pixels, layout };
}

test("letters and words come in one after another in reading order, in their places; then the text is whole (#1703)", () => {
	const whole = inkAt({ ...lettersText("letters"), params: { ...lettersText("letters").params, "animation.in": "none" } }, 0.3);
	expect(inkAt(lettersText("letters"), 0).count).toBe(0);
	for (const type of ["letters", "words"] as const) {
		const early = inkAt(lettersText(type), 0.3);
		expect(early.layout.letters).toMatchObject({ kind: type });
		expect(early.count).toBeGreaterThan(0);
		expect(early.count).toBeLessThan(whole.count * 0.75);
		// Centred text comes in from its first letters, where they will stay.
		expect(Math.abs(early.left - whole.left)).toBeLessThanOrEqual(1);
		expect(early.right).toBeLessThan(whole.right - 20);
		const done = inkAt(lettersText(type), 1.5);
		expect(done.layout.letters).toBeUndefined();
		expect(Buffer.from(done.pixels).equals(Buffer.from(whole.pixels))).toBe(true);
	}
});

test("letters: kerned letters come in where the whole text puts them, so nothing moves as the preset ends", () => {
	const kerned = lettersText("letters", { content: "AVATAR", fontSize: 40 });
	const whole = inkAt({ ...kerned, params: { ...kerned.params, "animation.in": "none" } }, 0.99);
	// Late in the preset every letter but the last is in place.
	const late = inkAt(kerned, 0.99);
	const width = 640;
	// Columns up to the middle of the text: the first three letters, all in place.
	const middle = Math.floor((whole.left + whole.right) / 2);
	let differing = 0;
	for (let y = 0; y < 360; y++)
		for (let x = whole.left; x < middle; x++)
			if (Math.abs(late.pixels[(y * width + x) * 4 + 3] - whole.pixels[(y * width + x) * 4 + 3]) > 60) differing++;
	expect(late.count).toBeGreaterThan(0);
	expect(differing).toBeLessThan(10);
});

test("letters: a rising letter of a text with a shadow is drawn whole, as without the shadow", () => {
	const bottom = (target: TextElement) => {
		const { pixels } = inkAt(target, 0.05);
		for (let y = 359; y >= 0; y--) for (let x = 0; x < 640; x++) if (pixels[(y * 640 + x) * 4 + 3] > 20) return y;
		return -1;
	};
	const plain = bottom(lettersText("letters", { content: "gypsy", fontSize: 40 }));
	const shadowed = bottom(lettersText("letters", { content: "gypsy", fontSize: 40, "shadow.opacity": 1, "shadow.color": "#000000", "shadow.blur": 0, "shadow.offsetX": 0, "shadow.offsetY": 0 }));
	expect(plain).toBeGreaterThan(0);
	expect(Math.abs(shadowed - plain)).toBeLessThanOrEqual(1);
});

test("an underline of a text with a shadow is drawn, as without the shadow", () => {
	const ink = (params: Record<string, unknown>) => inkAt({ ...element, caption: undefined, params: { content: "no", fontFamily: FONT, fontSize: 40, lineHeight: 0.8, "shadow.color": "#000000", "shadow.blur": 0, "shadow.offsetX": 0, "shadow.offsetY": 0, ...params } } as TextElement, 0.5).count;
	const [bare, underlined] = [ink({ "shadow.opacity": 0 }), ink({ "shadow.opacity": 0, textDecoration: "underline" })];
	expect(underlined).toBeGreaterThan(bare + 50);
	expect(Math.abs(ink({ "shadow.opacity": 1, textDecoration: "underline" }) - underlined)).toBeLessThan((underlined - bare) * 0.2);
});

test("letters and typewriter: caption words a trim cut off take none of the preset's time", () => {
	const words = ["aa", "bb", "cc", "dd"].map((text, index) => ({ text, start: index, end: index + 1 }));
	const trimmed: TextElement = {
		...element,
		trimStart: time(2),
		duration: time(2),
		caption: makeCaption("aa bb cc dd", 4, words),
		params: { content: "aa bb cc dd", fontFamily: FONT, fontSize: 15, "shadow.opacity": 0, "caption.reveal": true, "caption.revealFade": 0 },
	};
	const animated = applyAnimationPresets(trimmed, { in: { type: "letters", duration: 1 } });
	// 0.1 s in, "cc" is spoken: its first letter is already coming in, not waiting behind "aa" and "bb".
	expect(inkAt(animated, 0.1).count).toBeGreaterThan(0);
	// The typewriter too: 0.3 s in, a quarter of the shown letters are typed ("c"), not of all of them.
	const typing = applyAnimationPresets(trimmed, { in: { type: "typewriter", duration: 1 } });
	expect(inkAt(typing, 0.3).count).toBeGreaterThan(0);
});

test("pop and blur: letters and words grow or come into focus in their places, in reading order, without rising (#1703)", () => {
	const big = { content: "Hello", fontSize: 40 };
	const whole = inkAt(lettersText("letters", big), 1.5);
	// Top and bottom of the inked rows.
	const rows = (pixels: Uint8ClampedArray) => {
		let top = 360;
		let bottom = 0;
		for (let y = 0; y < 360; y++)
			for (let x = 0; x < 640; x++)
				if (pixels[(y * 640 + x) * 4 + 3] > 20) {
					top = Math.min(top, y);
					bottom = Math.max(bottom, y);
				}
		return { top, bottom };
	};
	const wholeRows = rows(whole.pixels);
	for (const type of ["letters-pop", "letters-blur", "words-pop", "words-blur"] as const) {
		expect(inkAt(lettersText(type, big), 0).count).toBe(0);
		const early = inkAt(lettersText(type, big), 0.15);
		expect(early.layout.letters).toMatchObject({ kind: type.split("-")[0], motion: type.split("-")[1] });
		expect(early.count).toBeGreaterThan(0);
		// In the first letter's or word's place (a blurred one spreads a little past it), not below it.
		expect(early.left).toBeGreaterThanOrEqual(whole.left - early.layout.scaledFontSize * 0.5);
		const { top, bottom } = rows(early.pixels);
		expect((top + bottom) / 2).toBeCloseTo((wholeRows.top + wholeRows.bottom) / 2, -1.5);
		const done = inkAt(lettersText(type, big), 1.5);
		expect(Buffer.from(done.pixels).equals(Buffer.from(whole.pixels))).toBe(true);
	}
	// A popping letter starts small, about its middle: early on, the first letter is narrower than whole.
	const pop = inkAt(lettersText("letters-pop", big), 0.05);
	const H = inkAt(lettersText("letters", { content: "H", fontSize: 40 }), 1.5);
	expect(pop.right - pop.left).toBeLessThan((H.right - H.left) * 0.8);
	// A blurred letter starts soft: it spreads past the letter's edge.
	const soft = inkAt(lettersText("letters-blur", big), 0.15);
	expect(soft.left).toBeLessThan(whole.left);
	// Going out, the first letter goes first, and the last ones stay whole.
	for (const type of ["letters-pop", "letters-blur"] as const) {
		const leaving = inkAt(leavingText(type, big), 1.5);
		expect(leaving.layout.letters).toMatchObject({ leaving: true, motion: type.split("-")[1] });
		expect(leaving.left).toBeGreaterThan(whole.left);
		expect(Math.abs(leaving.right - whole.right)).toBeLessThanOrEqual(2);
	}
});

test("write-on: each letter's outline is drawn, then it is filled, one letter after another", () => {
	const written = lettersText("write-on", { content: "Hello", fontSize: 40 });
	const whole = inkAt({ ...written, params: { ...written.params, "animation.in": "none" } }, 0.5);
	expect(inkAt(written, 0).count).toBe(0);
	// Early on only the first letter's outline is drawn, in its place: a thin line, much less than its fill.
	const outline = inkAt(written, 0.05);
	expect(outline.count).toBeGreaterThan(0);
	expect(outline.count).toBeLessThan(whole.count * 0.2);
	// Inside the first letter's place (where the pen starts on its outlines depends on the font).
	// The pen line lies on the outline: half of it reaches past the letter.
	expect(outline.left).toBeGreaterThanOrEqual(whole.left - 4);
	expect(outline.right).toBeLessThan(whole.left + (whole.right - whole.left) * 0.4);
	// The outline grows along the letter.
	expect(inkAt(written, 0.12).count).toBeGreaterThan(outline.count);
	// A quarter of the way, the last letters have not started.
	const half = inkAt(written, 0.25);
	expect(half.count).toBeGreaterThan(outline.count);
	expect(half.right).toBeLessThan(whole.right - 20);
	const done = inkAt(written, 1.5);
	expect(done.layout.letters).toBeUndefined();
	expect(Buffer.from(done.pixels).equals(Buffer.from(whole.pixels))).toBe(true);
});

test("write-on: the pen line is long enough for a wide letter's whole outline, and shorter for a narrow letter", () => {
	const penLine = (content: string) => {
		const canvas = createCanvas(640, 360);
		const ctx = canvas.getContext("2d");
		const dash = spyOn(ctx, "setLineDash");
		const context = ctx as unknown as CanvasRenderingContext2D;
		const layout = measureTextElement({ element: lettersText("write-on", { content, fontSize: 40 }), canvasHeight: 360, localTime: time(0.3), ctx: context });
		ctx.translate(320, 180);
		drawStyledText({ ctx: context, layout, textColor: "#ffffff", backgroundColor: "transparent" });
		// The pen's dash: the drawn part, then a gap as long as the whole line.
		const length = dash.mock.calls.at(-1)?.[0][1] ?? 0;
		return { length, font: layout.fontString };
	};
	// What the outline of a letter covers, drawn whole or by a line of a given length.
	const outline = (content: string, font: string, length?: number) => {
		const canvas = createCanvas(200, 120);
		const ctx = canvas.getContext("2d");
		ctx.font = font;
		ctx.lineWidth = 1.4;
		if (length) ctx.setLineDash([length, 1e6]);
		ctx.strokeText(content, 40, 90);
		const pixels = ctx.getImageData(0, 0, 200, 120).data;
		let count = 0;
		for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 64) count++;
		return count;
	};
	const at = penLine("@");
	expect(at.length).toBeGreaterThan(0);
	expect(outline("@", at.font, at.length)).toBeGreaterThanOrEqual(outline("@", at.font) * 0.95);
	expect(penLine("i").length).toBeLessThan(penLine("W").length);
});

test("scramble: random letters in the real letters' places settle in reading order, and a frame always looks the same", () => {
	const whole = inkAt(lettersText("scramble"), 1.5);
	const at = (seconds: number) => inkAt(lettersText("scramble"), seconds);
	const half = at(0.5);
	expect(half.count).toBeGreaterThan(0);
	// Each random letter is centred in its real letter's place, narrowed when it is wider.
	expect(half.left).toBeGreaterThanOrEqual(whole.left - 2);
	expect(half.right).toBeLessThanOrEqual(whole.right + 2);
	expect(Buffer.from(half.pixels).equals(Buffer.from(whole.pixels))).toBe(false);
	expect(Buffer.from(at(0.5).pixels).equals(Buffer.from(half.pixels))).toBe(true);
	// The next step (a twentieth of a second later) draws other random letters.
	expect(Buffer.from(at(0.56).pixels).equals(Buffer.from(half.pixels))).toBe(false);
	expect(whole.layout.letters).toBeUndefined();
});

test("letters: right-to-left text comes in as one piece (its letters join), and a line box grows with the letters", () => {
	const hebrew = (type: "letters" | "scramble") => lettersText(type, { content: "שלום עולם" });
	const whole = inkAt(hebrew("letters"), 1.5);
	for (const type of ["letters", "scramble"] as const) {
		const early = inkAt(hebrew(type), 0.3);
		expect(early.count).toBeGreaterThan(0);
		expect(Math.abs(early.left - whole.left)).toBeLessThanOrEqual(1);
		expect(Math.abs(early.right - whole.right)).toBeLessThanOrEqual(1);
	}
	const boxed = lettersText("letters", { "background.enabled": true, "background.shape": "line" });
	const boxPixels = (seconds: number) => {
		const canvas = createCanvas(640, 360);
		const ctx = canvas.getContext("2d") as unknown as CanvasRenderingContext2D;
		const layout = measureTextElement({ element: boxed, canvasHeight: 360, localTime: time(seconds), ctx });
		ctx.translate(320, 180);
		drawStyledText({ ctx, layout, textColor: "#ffffff", backgroundColor: "#0000ff" });
		const pixels = ctx.getImageData(0, 0, 640, 360).data;
		let count = 0;
		for (let i = 0; i < 640 * 360; i++) if (pixels[i * 4 + 2] > 200 && pixels[i * 4] < 50) count++;
		return count;
	};
	expect(boxPixels(0.3)).toBeGreaterThan(0);
	expect(boxPixels(0.3)).toBeLessThan(boxPixels(1.5) * 0.75);
});

test("a text with nothing in it draws no box; a space still does", () => {
	const inked = (content: string, shape: "block" | "line" | "word") => {
		const ctx = createCanvas(640, 360).getContext("2d") as unknown as CanvasRenderingContext2D;
		const layout = measureTextElement({ element: lettersText("letters", { content, "background.enabled": true, "background.shape": shape }), canvasHeight: 360, localTime: time(1.5), ctx });
		ctx.translate(320, 180);
		drawStyledText({ ctx, layout, textColor: "#ffffff", backgroundColor: "#0000ff" });
		return ctx.getImageData(0, 0, 640, 360).data.some((value) => value > 0);
	};
	for (const shape of ["block", "line", "word"] as const) expect([shape, inked("", shape), inked("Hi", shape)]).toEqual([shape, false, true]);
	expect(inked(" ", "block")).toBe(true);
});

/** Plain text going out with a text preset over its last second (the clip is 2 s long). */
function leavingText(type: "typewriter" | SplitPreset, params: Record<string, unknown> = {}): TextElement {
	const plain: TextElement = {
		...element,
		caption: undefined,
		params: { content: "Hello world", fontFamily: FONT, fontSize: 15, textAlign: "center", "shadow.opacity": 0, ...params },
	};
	return applyAnimationPresets(plain, { out: { type, duration: 1 } });
}

test("out: letters, words and scramble leave first letter first, in their places; typewriter deletes from the end (#1703)", () => {
	const whole = inkAt(leavingText("letters"), 0.5);
	expect(whole.layout.letters).toBeUndefined();
	for (const type of ["letters", "words", "scramble"] as const) {
		expect(Buffer.from(inkAt(leavingText(type), 0.99).pixels).equals(Buffer.from(whole.pixels))).toBe(true);
		// Halfway for letters (a word takes longer: three quarters of the way, the first word has gone).
		const half = inkAt(leavingText(type), type === "words" ? 1.75 : 1.5);
		expect(half.layout.letters).toMatchObject({ kind: type, leaving: true });
		expect(half.count).toBeGreaterThan(0);
		expect(half.count).toBeLessThan(whole.count);
		// The first letters have gone; the last are still in their places.
		expect(half.left).toBeGreaterThan(whole.left + (whole.right - whole.left) * 0.25);
		expect(Math.abs(half.right - whole.right)).toBeLessThanOrEqual(2);
		expect(inkAt(leavingText(type), 1.999).count).toBeLessThan(whole.count * 0.05);
	}
	// Scrambled letters turn random as they go, and a frame always looks the same.
	const scrambled = inkAt(leavingText("scramble"), 1.5);
	expect(Buffer.from(inkAt(leavingText("scramble"), 1.5).pixels).equals(Buffer.from(scrambled.pixels))).toBe(true);
	const typing = inkAt(leavingText("typewriter"), 1.5);
	expect(Math.abs(typing.left - whole.left)).toBeLessThanOrEqual(1);
	expect(typing.right).toBeLessThan(whole.right - (whole.right - whole.left) * 0.25);
});

test("out: a written letter loses its fill, then its outline, first letter first", () => {
	const written = leavingText("write-on", { content: "Hello", fontSize: 40 });
	const whole = inkAt(written, 0.5);
	const measure = createCanvas(1, 1).getContext("2d");
	measure.font = whole.layout.fontString;
	const letter = measure.measureText("H").width;
	// In the first letter's place (the pen line reaches a little past it): the inked pixels, and the pixels
	// of the whole letter that are not inked (the middle of its strokes, once only its outline is left).
	const first = (seconds: number) => {
		const { pixels } = inkAt(written, seconds);
		let inked = 0;
		let empty = 0;
		for (let y = 0; y < 360; y++)
			for (let x = whole.left - 4; x < whole.left + letter * 0.8; x++) {
				const at = (y * 640 + x) * 4 + 3;
				if (pixels[at] > 20) inked++;
				else if (whole.pixels[at] > 250) empty++;
			}
		return { inked, empty };
	};
	const full = first(0.5);
	// Early on, the fill is fading: every pixel of the letter still has ink.
	expect(first(1.1).empty).toBeLessThan(full.inked * 0.02);
	// 0.3 s in, the first letter is only an outline (its fill has gone), and the last letters are whole.
	const outlined = first(1.3);
	expect(outlined.inked).toBeGreaterThan(0);
	expect(outlined.empty).toBeGreaterThan(full.inked * 0.3);
	const now = inkAt(written, 1.3);
	expect(Math.abs(now.right - whole.right)).toBeLessThanOrEqual(2);
	// The outline goes too.
	expect(first(1.55).inked).toBeLessThan(outlined.inked);
	expect(inkAt(written, 1.999).count).toBeLessThan(whole.count * 0.05);
});

test("out: a word's box stays until its last letter goes", () => {
	const boxed = leavingText("letters", { "background.enabled": true, "background.shape": "word" });
	const boxPixels = (seconds: number) => {
		const canvas = createCanvas(640, 360);
		const ctx = canvas.getContext("2d") as unknown as CanvasRenderingContext2D;
		const layout = measureTextElement({ element: boxed, canvasHeight: 360, localTime: time(seconds), ctx });
		ctx.translate(320, 180);
		drawStyledText({ ctx, layout, textColor: "#ffffff", backgroundColor: "#0000ff" });
		const pixels = ctx.getImageData(0, 0, 640, 360).data;
		let count = 0;
		for (let i = 0; i < 640 * 360; i++) if (pixels[i * 4 + 2] > 200 && pixels[i * 4] < 50 && pixels[i * 4 + 3] > 128) count++;
		return count;
	};
	// The first word's first letters have gone, its last has not: both boxes are whole (more of them shows).
	expect(boxPixels(1.3)).toBeGreaterThanOrEqual(boxPixels(0.5));
	expect(boxPixels(1.999)).toBeLessThan(boxPixels(0.5) * 0.1);
});

test("typewriter: a typing cursor stands after the last letter typed, before the first, and goes once the text is whole", () => {
	const typing = (content: string, typed: number, caret: boolean): TextElement => ({
		...element,
		caption: undefined,
		params: { content, fontFamily: FONT, fontSize: 30, textAlign: "center", "shadow.opacity": 0, typewriter: typed, typewriterCaret: caret },
	});
	const half = inkAt(typing("Hello world", 0.5, false), 0.5);
	const withCaret = inkAt(typing("Hello world", 0.5, true), 0.5);
	expect(withCaret.layout.caret).toBe(true);
	// A thin bar just after "Hello": past its last letter, starting where it does.
	expect(withCaret.count).toBeGreaterThan(half.count);
	expect(withCaret.right).toBeGreaterThan(half.right);
	expect(withCaret.right).toBeLessThan(half.right + withCaret.layout.scaledFontSize * 0.2);
	expect(withCaret.left).toBe(half.left);
	// Before the first letter, only the cursor, at the start of the line.
	const start = inkAt(typing("Hello world", 0, true), 0.5);
	const whole = inkAt(typing("Hello world", 1, false), 0.5);
	expect(start.count).toBeGreaterThan(0);
	expect(start.count).toBeLessThan(whole.count * 0.1);
	expect(Math.abs(start.left - whole.left)).toBeLessThanOrEqual(start.layout.scaledFontSize * 0.15);
	// Once the text is whole, the cursor goes.
	const done = inkAt(typing("Hello world", 1, true), 0.5);
	expect(done.layout.caret).toBeUndefined();
	expect(Buffer.from(done.pixels).equals(Buffer.from(whole.pixels))).toBe(true);
	// Right-to-left text: the cursor stands left of the letters typed.
	const hebrew = inkAt(typing("שלום עולם", 0.5, false), 0.5);
	const hebrewCaret = inkAt(typing("שלום עולם", 0.5, true), 0.5);
	expect(hebrewCaret.left).toBeLessThan(hebrew.left);
	expect(hebrewCaret.right).toBe(hebrew.right);
});

test("typewriter: the typing cursor follows a caption's active word as it grows", () => {
	const caption = (caret: boolean): TextElement => ({
		...element,
		params: {
			...element.params,
			"stroke.outer.width": 0,
			"stroke.inner.width": 0,
			"shadow.opacity": 0,
			"caption.activeScale": 1.5,
			typewriter: 0.3,
			typewriterCaret: caret,
		},
	});
	// "Hel" of the active word "Hello", drawn 1.5 times its size about the word's middle.
	const plain = inkAt(caption(false), 0.5);
	const withCaret = inkAt(caption(true), 0.5);
	// Past the grown letters by its own grown gap and width (0.1 of a font size, 1.5 times), give or take
	// the last letter's side bearing.
	const size = withCaret.layout.scaledFontSize;
	expect(withCaret.right).toBeGreaterThan(plain.right + size * 0.1);
	expect(withCaret.right).toBeLessThan(plain.right + size * 1.5 * 0.25);
});

test("typewriter: a line mixing both directions appears whole once it is typed (it would reorder as it grows)", () => {
	const mixed = (typed: number): TextElement => ({
		...element,
		caption: undefined,
		params: { content: "Title \u05e9\u05dc\u05d5\u05dd", fontFamily: FONT, fontSize: 15, textAlign: "center", "shadow.opacity": 0, typewriter: typed },
	});
	const count = (target: TextElement) => {
		const { pixels } = render(1, 0.5, target);
		let n = 0;
		for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 20) n++;
		return n;
	};
	expect(count(mixed(0.9))).toBe(0);
	expect(count(mixed(1))).toBeGreaterThan(0);
});

test("typewriter: a Japanese and Hebrew line also appears whole once typed", () => {
	const mixed = (typed: number): TextElement => ({
		...element,
		caption: undefined,
		params: { content: "\u65e5\u672c\u8a9e \u05e9\u05dc\u05d5\u05dd", fontFamily: FONT, fontSize: 15, textAlign: "center", "shadow.opacity": 0, typewriter: typed },
	});
	const { layout } = render(1, 0.5, mixed(0.9));
	const { pixels } = render(1, 0.5, mixed(0.9));
	let n = 0;
	for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 20) n++;
	expect(layout.typed).toBeCloseTo(0.9, 6);
	expect(n).toBe(0);
});

test("animation presets reach the renderer: opacity, blur and the typed share", async () => {
	mock.module("@/services/renderer/compositor/wasm-compositor", () => ({
		wasmCompositor: {},
	}));
	mock.module("@/services/renderer/gpu-renderer", () => ({
		gpuRenderer: {},
		initializeGpuRenderer: async () => {},
		isGpuAvailable: () => false,
	}));
	const { resolveRenderTree } = await import("@/services/renderer/resolve");
	const { RootNode } = await import("@/services/renderer/nodes/root-node");
	const { TextNode } = await import("@/services/renderer/nodes/text-node");
	const node = (params: Record<string, unknown>) =>
		new TextNode({
			...element,
			caption: undefined,
			params: { ...element.params, ...params },
			transform: { position: { x: 0, y: 0 }, scaleX: 1, scaleY: 1, rotate: 0 },
			opacity: 1,
			canvasCenter: { x: 320, y: 180 },
			canvasHeight: 360,
		} as never);
	const renderer = { width: 640, height: 360, outputWidth: 640, outputHeight: 360, renderScale: 1, exactFrames: false } as unknown as CanvasRenderer;
	const at = async (target: InstanceType<typeof TextNode>, seconds: number) => {
		const root = new RootNode({ duration: time(2) });
		root.add(target);
		await resolveRenderTree({ node: root, renderer, time: time(seconds) });
		return target.resolved!;
	};
	const fading = node({ "animation.in": "blur", "animation.inDuration": 0.5, "animation.out": "fall" });
	const start = await at(fading, 0);
	expect(start.opacity).toBe(0);
	expect(start.effectPasses.length).toBe(1);
	const middle = await at(fading, 1);
	expect(middle.opacity).toBe(1);
	expect(middle.effectPasses.length).toBe(0);
	expect(middle.transform.position.y).toBe(0);
	const falling = await at(fading, 1.99);
	expect(falling.transform.position.y).toBeGreaterThan(50);
	expect(falling.transform.rotate).toBeGreaterThan(5);
	const typing = await at(node({ "animation.in": "typewriter", "animation.inDuration": 1 }), 0.5);
	expect(typing.measuredText.typed).toBeCloseTo(0.5, 6);
});

test("a fade or a blur keeps the drawn text: only the layer's opacity and effect passes change", async () => {
	mock.module("@/services/renderer/compositor/wasm-compositor", () => ({
		wasmCompositor: {},
	}));
	mock.module("@/services/renderer/gpu-renderer", () => ({
		gpuRenderer: {},
		initializeGpuRenderer: async () => {},
		isGpuAvailable: () => false,
	}));
	const { resolveRenderTree } = await import("@/services/renderer/resolve");
	const { buildFrameDescriptor } = await import("@/services/renderer/compositor/frame-descriptor");
	const { RootNode } = await import("@/services/renderer/nodes/root-node");
	const { TextNode } = await import("@/services/renderer/nodes/text-node");
	const { registerDefaultEffects } = await import("@/effects");
	registerDefaultEffects();
	const renderer = { width: 640, height: 360, outputWidth: 640, outputHeight: 360, renderScale: 1, exactFrames: false } as unknown as CanvasRenderer;
	const frameAt = async (params: Record<string, unknown>, seconds: number) => {
		const node = new TextNode({
			...element,
			caption: undefined,
			params: { ...element.params, ...params },
			transform: { position: { x: 0, y: 0 }, scaleX: 1, scaleY: 1, rotate: 0 },
			opacity: 1,
			canvasCenter: { x: 320, y: 180 },
			canvasHeight: 360,
		} as never);
		const root = new RootNode({ duration: time(2) });
		root.add(node);
		await resolveRenderTree({ node: root, renderer, time: time(seconds) });
		const { frame, textures } = await buildFrameDescriptor({ node: root, renderer });
		const texture = textures.find((entry) => entry.id.endsWith(":text"));
		const layer = frame.items.find((item) => item.type === "layer" && item.textureId === texture?.id);
		return { hash: texture && "contentHash" in texture ? texture.contentHash : undefined, layer: layer as { opacity: number; effectPassGroups: unknown[] } };
	};
	const fade = { "animation.in": "fade", "animation.inDuration": 1 };
	const early = await frameAt(fade, 0.2);
	const later = await frameAt(fade, 0.6);
	expect(early.layer.opacity).toBeLessThan(later.layer.opacity);
	expect(early.hash).toBeString();
	expect(later.hash).toBe(early.hash);
	const blur = { "animation.in": "blur", "animation.inDuration": 1 };
	const blurred = await frameAt(blur, 0.2);
	const clearer = await frameAt(blur, 0.6);
	expect(blurred.layer.effectPassGroups).not.toEqual(clearer.layer.effectPassGroups);
	expect(clearer.hash).toBe(blurred.hash);
	// Movement changes the drawn pixels: the text is drawn again.
	const fall = { "animation.out": "fall", "animation.outDuration": 1 };
	expect((await frameAt(fall, 1.9)).hash).not.toBe((await frameAt(fall, 1.5)).hash);
});

test("a text's texture covers only the part of the output it draws on, with the same pixels", async () => {
	mock.module("@/services/renderer/compositor/wasm-compositor", () => ({
		wasmCompositor: {},
	}));
	mock.module("@/services/renderer/gpu-renderer", () => ({
		gpuRenderer: {},
		initializeGpuRenderer: async () => {},
		isGpuAvailable: () => false,
	}));
	const { resolveRenderTree } = await import("@/services/renderer/resolve");
	const { buildFrameDescriptor } = await import("@/services/renderer/compositor/frame-descriptor");
	const { RootNode } = await import("@/services/renderer/nodes/root-node");
	const { TextNode, renderTextToContext } = await import("@/services/renderer/nodes/text-node");
	const { registerDefaultEffects } = await import("@/effects");
	registerDefaultEffects();
	// The output is 1.5 times the canvas, as in a preview of a different size than the project.
	const renderer = { width: 640, height: 360, outputWidth: 960, outputHeight: 540, renderScale: 1, exactFrames: false } as unknown as CanvasRenderer;
	const plain = { "stroke.outer.width": 0, "stroke.inner.width": 0, "shadow.opacity": 0 };
	const frameOf = async ({ params = {}, caption = false, transform = {}, effects }: {
		params?: Record<string, unknown>;
		caption?: boolean;
		transform?: Record<string, unknown>;
		effects?: unknown[];
	}) => {
		const node = new TextNode({
			...element,
			caption: caption ? element.caption : undefined,
			params: { ...element.params, ...params },
			...(effects ? { effects } : {}),
			transform: { position: { x: 0, y: 0 }, scaleX: 1, scaleY: 1, rotate: 0, ...transform },
			opacity: 1,
			canvasCenter: { x: 320, y: 180 },
			canvasHeight: 360,
		} as never);
		const root = new RootNode({ duration: time(2) });
		root.add(node);
		await resolveRenderTree({ node: root, renderer, time: time(0.5) });
		const { frame, textures } = await buildFrameDescriptor({ node: root, renderer });
		const texture = textures.find((entry) => entry.id.endsWith(":text"));
		const layer = frame.items.find((item) => item.type === "layer" && item.textureId === texture?.id);
		return { node, texture, layer };
	};
	const pixels = (canvas: Canvas) => canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
	const cases: Parameters<typeof frameOf>[0][] = [
		// Italic, a line height far under 1, accents and descenders past the line boxes, an underline.
		{ params: { ...plain, content: "Äjf fly gÉ\nQuiz yj Öf", fontStyle: "italic", lineHeight: 0.3, textDecoration: "underline", fontSize: 10 } },
		// Two outlines, a shadow and the active caption word.
		{ caption: true },
		// A moved box with a border, wider than the text.
		{ params: { ...plain, "background.enabled": true, "background.color": "#336699", "background.paddingX": 40, "background.offsetX": 30, "background.offsetY": -12, "background.borderWidth": 4, "background.cornerRadius": 8 } },
		// Moved, flipped, scaled and rotated.
		{ caption: true, transform: { position: { x: 150, y: -60 }, scaleX: -1.7, scaleY: 1.3, rotate: 33 } },
		// Partly past the right edge.
		{ params: { fontSize: 20 }, transform: { position: { x: 290, y: 0 } } },
	];
	for (const shape of cases) {
		const { node, texture, layer } = await frameOf(shape);
		if (texture?.kind !== "rendered" || layer?.type !== "layer") throw new Error("no text layer");
		const { transform } = layer;
		// Whole output pixels, drawn as they are (no scaling or rotation of the texture).
		expect(transform).toMatchObject({ width: texture.width, height: texture.height, rotationDegrees: 0, flipX: false, flipY: false });
		// The small italic text needs an eighth of the output; the others less than all of it.
		expect(texture.width * texture.height).toBeLessThan(960 * 540 * (shape === cases[0] ? 0.125 : 1));
		const x = transform.centerX - transform.width / 2;
		const y = transform.centerY - transform.height / 2;
		expect([x, y].every(Number.isInteger)).toBe(true);
		// What the output used to get: the text drawn on a texture the size of the output.
		const whole = createCanvas(960, 540);
		const wholeCtx = whole.getContext("2d");
		wholeCtx.scale(960 / 640, 540 / 360);
		renderTextToContext({ node, ctx: wholeCtx as unknown as CanvasRenderingContext2D });
		const small = createCanvas(texture.width, texture.height);
		texture.draw(small.getContext("2d") as unknown as CanvasRenderingContext2D);
		const placed = createCanvas(960, 540);
		placed.getContext("2d").drawImage(small, x, y);
		const expected = pixels(whole);
		expect(expected.some((value) => value > 0)).toBe(true);
		// The same pixels; a rotated shadow may round a few values one step the other way.
		const got = pixels(placed);
		const largest = got.reduce((most, value, i) => Math.max(most, Math.abs(value - expected[i])), 0);
		expect(largest).toBeLessThanOrEqual(2);
	}
	// Turned, flipped and stretched, its letters fill its box, as a picture fills its own.
	const { textBox } = await import("./text-box");
	for (const transform of [{ rotate: 33, scaleX: -2, scaleY: 0.8 }, { rotate: 90, scaleX: 1, scaleY: 2.5 }]) {
		const { node } = await frameOf({ params: { ...plain, content: "HHHHHH" }, transform });
		const canvas = createCanvas(640, 360);
		renderTextToContext({ node, ctx: canvas.getContext("2d") as unknown as CanvasRenderingContext2D });
		const { cx, cy, width, height, rotation } = textBox({ text: node.resolved!.measuredText, transform: node.resolved!.transform, canvas: renderer });
		const [cos, sin] = [Math.cos((rotation * Math.PI) / 180), Math.sin((rotation * Math.PI) / 180)], drawn = pixels(canvas);
		let [across, down] = [0, 0];
		for (let i = 3; i < drawn.length; i += 4) {
			if (drawn[i] < 128) continue;
			const [x, y] = [((i >> 2) % 640) + 0.5 - cx, Math.floor((i >> 2) / 640) + 0.5 - cy];
			[across, down] = [Math.max(across, Math.abs(x * cos + y * sin)), Math.max(down, Math.abs(y * cos - x * sin))];
		}
		expect(across).toBeWithin(0.85 * Math.abs(width / 2), Math.abs(width / 2) + 2);
		expect(down).toBeWithin(0.4 * Math.abs(height / 2), Math.abs(height / 2) + 2);
	}
	// Nothing of it on the output: no texture to draw and no layer.
	const gone = await frameOf({ transform: { position: { x: 2000, y: 0 } } });
	expect(gone.texture).toBeUndefined();
	expect(gone.layer).toBeUndefined();
	// An effect can reach past the text: the texture stays the size of the output.
	const blurred = await frameOf({ effects: [{ id: "soft", type: "blur", params: { intensity: 10 }, enabled: true }] });
	expect(blurred.texture).toMatchObject({ width: 960, height: 540 });
	expect(blurred.layer).toMatchObject({ transform: { centerX: 480, centerY: 270, width: 960, height: 540 } });
});
