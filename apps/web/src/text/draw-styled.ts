import type { MeasuredTextElement } from "./measure-element";
import { drawMeasuredTextLayout, drawTextBoxes, lineBoxOf, type TextBox } from "./primitives";
import {
	drawTextDecoration,
	setCanvasLetterSpacing,
	type TextCanvasContext,
} from "./layout";

function surface(
	width: number,
	height: number,
): OffscreenCanvas | HTMLCanvasElement {
	if (typeof OffscreenCanvas !== "undefined")
		return new OffscreenCanvas(width, height);
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	return canvas;
}

type Surface = OffscreenCanvas | HTMLCanvasElement;

/** Larger scratch surfaces are made for one draw and dropped, so the cache stays at a few megabytes. */
const MAX_SCRATCH_PIXELS = 2048 * 2048;
const scratch: { glyphs?: Surface; shade?: Surface } = {};
const prepared = new WeakSet<Surface>();

/** Drops the kept scratch surfaces (they are made again on the next shadowed text). */
export function releaseTextScratch(): void {
	scratch.glyphs = undefined;
	scratch.shade = undefined;
}

/**
 * A cleared drawing area of at least width × height. Shadowed text redraws every frame, so its two
 * surfaces are reused instead of allocated each time; only the top-left width × height is used.
 */
function scratchSurface(slot: "glyphs" | "shade", width: number, height: number): { canvas: Surface; ctx: TextCanvasContext | null } {
	let canvas = scratch[slot];
	if (!canvas || canvas.width < width || canvas.height < height) {
		// The size is checked before anything is made: an oversize box gets one surface for this draw, not two.
		const keptWidth = Math.max(width, canvas?.width ?? 0);
		const keptHeight = Math.max(height, canvas?.height ?? 0);
		if (keptWidth * keptHeight <= MAX_SCRATCH_PIXELS) {
			canvas = surface(keptWidth, keptHeight);
			scratch[slot] = canvas;
		} else canvas = surface(width, height);
	}
	const ctx = canvas.getContext("2d") as TextCanvasContext | null;
	if (ctx) {
		// Behave like a fresh surface of exactly this size: the default state saved at first use,
		// empty everywhere (a blur may read past the used part), and nothing drawn outside the used part.
		if (prepared.has(canvas)) ctx.restore();
		else prepared.add(canvas);
		ctx.save();
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		ctx.beginPath();
		ctx.rect(0, 0, width, height);
		ctx.clip();
	}
	return { canvas, ctx };
}

interface DrawnRun {
	text: string;
	/** The caption word's index, or -1 for a whole line of plain text. */
	index: number;
	x: number;
	y: number;
	width: number;
	/** The caption line it is on. */
	row?: number;
	/** A caption word bigger than the rest: how many times the text's size, about the word's middle. */
	scale?: number;
	rtl?: boolean;
	/** A letter or word drawn on its own (the letters, words and scramble presets), from its left edge `x`. */
	unit?: RunUnit;
}

type RunUnit = {
	/** How far it has come in (1: in place). */
	shown: number;
	/** The middle of the word or line it is part of: a caption word grows about it. */
	pivot: number;
	/** The word it starts, for a box per word; null for the other letters of a word. */
	word: Span | null;
	/** A random letter of the scramble preset in place of the real one (`width` is the real one's). */
	scrambled?: boolean;
	/** The width of one of its letters (of a right-to-left piece, on average): sizes the write-on pen line. */
	letterWidth?: number;
};

/** The lines of a plain text, each from its own left edge (`fromEdge`) or from where its alignment draws it. */
const lineRuns = (layout: MeasuredTextElement, fromEdge: boolean): DrawnRun[] =>
	layout.lines.map((text, index) => ({
		text,
		index: -1,
		x: fromEdge && layout.textAlign !== "left" ? -layout.lineMetrics[index].width / (layout.textAlign === "center" ? 2 : 1) : 0,
		y: index * layout.lineHeightPx - layout.block.visualCenterOffset,
		width: layout.lineMetrics[index].width,
	}));

/**
 * The words (a caption's) or lines (plain text's) as they are drawn now, cut by the typewriter, or split
 * into letters or words by the letters, words, scramble and write-on presets.
 */
function drawnRuns(
	ctx: TextCanvasContext,
	layout: MeasuredTextElement,
): { runs: DrawnRun[]; typing: boolean; split: boolean; caret?: Caret | null } {
	const typing = (layout.typed ?? 1) < 1;
	const split = !typing && !!layout.letters;
	// While typing or split, each line is drawn from its own edge, so its letters stay where they are.
	const runs: DrawnRun[] = layout.wordRuns ?? lineRuns(layout, typing || split);
	if (typing) {
		const typed = typedRuns(runs, layout.typed, layout.wordCut);
		return { runs: typed, typing, split, ...(layout.caret && { caret: caretPlace(runs, typed, layout.wordCut) }) };
	}
	if (split && layout.letters) return { runs: splitRuns(ctx, runs, layout.letters, layout.wordCut), typing, split };
	return { runs, typing, split };
}

/**
 * Where the typing cursor stands: `"last"` after the last letter typed (drawn with that run, so it is placed,
 * grown and faded as the run is), or at a place before the first letter (its line's `y`, and `x` where the
 * text starts).
 */
type Caret = "last" | { x: number; y: number; rtl: boolean };

/** The typing cursor's place: after the last letter typed, or at the start of the text before the first. */
function caretPlace(runs: DrawnRun[], typed: (DrawnRun & { rtl: boolean })[], cut?: boolean[]): Caret | null {
	if (typed.length > 0) return "last";
	const first = runs.find((run) => run.text.trim() && !(run.index >= 0 && cut?.[run.index]));
	if (!first) return null;
	const rtl = RTL.test(STRONG.exec(first.text)?.[0] ?? "");
	const { left, right } = grown(first, { left: first.x, right: first.x + first.width });
	return { x: rtl ? right : left, y: first.y, rtl };
}

/**
 * A written letter (the write-on preset) at `shown` of its time: how far its outline is drawn and how far
 * it is filled (0 to 1 each). The fill starts before the outline is complete, and the pen line fades as
 * the fill comes in.
 */
function writtenInk(shown: number): { outline: number; fill: number } {
	return { outline: Math.min(1, shown / 0.65), fill: easeOutCubic(Math.min(1, Math.max(0, (shown - 0.55) / 0.45))) };
}

/**
 * The length of pen line that draws a letter's outline whole: 8 letter widths, at least 3.5 font sizes.
 * Each outline of a letter (and each letter of a right-to-left piece) is drawn from its own start, so a
 * piece needs the length of its longest outline (about 7.5 font sizes for an @, under 4 for most letters).
 */
const WRITE_ON_PER_WIDTH = 8;
const WRITE_ON_LEAST = 3.5;

/**
 * How far a letter or word rises into place, in font sizes (inside the margin of one font size that the
 * compositor leaves around a text's layer).
 */
const UNIT_RISE = 0.35;
/** How blurred a letter or word of a blur preset starts, in font sizes (the blur's radius; it reaches about three times as far). */
const UNIT_BLUR = 0.2;
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
/** The typing cursor's width and its gap from the last letter, in font sizes. */
const CARET_WIDTH = 0.06;
const CARET_GAP = 0.04;
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;
/** The size of a popping letter or word at `shown` of its time: it grows from small past its size and settles. */
const popSize = (shown: number) =>
	shown < 0.65 ? 0.3 + 0.8 * easeOutCubic(shown / 0.65) : 1.1 - 0.1 * easeInOutCubic((shown - 0.65) / 0.35);
const SCRAMBLE_FILL = { upper: "ABCDEFGHIJKLMNOPQRSTUVWXYZ", lower: "abcdefghijklmnopqrstuvwxyz" };

/** A stable pseudo-random number for a scramble step and a letter, so a frame always looks the same. */
function scrambleHash(step: number, order: number): number {
	let h = Math.imul(step + 1, 374761393) ^ Math.imul(order + 1, 668265263);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	return (h ^ (h >>> 16)) >>> 0;
}

/**
 * The runs cut into letters (graphemes) or words, each at its place in the run (`ctx` holds the layout's
 * font), coming in (or leaving) one after another in reading order. Right-to-left text stays one piece: its
 * letters join and its words run the other way.
 */
function splitRuns(
	ctx: TextCanvasContext,
	runs: DrawnRun[],
	letters: NonNullable<MeasuredTextElement["letters"]>,
	/** Caption words a trim cut off: they never appear, so they take no time. */
	cut?: boolean[],
): DrawnRun[] {
	type Piece = { run: DrawnRun; text: string; x: number; width: number; word: Span | null; whole: boolean };
	const pieces: Piece[] = [];
	for (const run of runs) {
		if (!run.text.trim() || (run.index >= 0 && cut?.[run.index])) continue;
		if (RTL.test(run.text)) {
			pieces.push({ run, text: run.text, x: run.x, width: run.width, word: { left: run.x, right: run.x + run.width }, whole: true });
			continue;
		}
		for (const match of run.text.matchAll(/\S+/g)) {
			const left = run.x + (match.index ? ctx.measureText(run.text.slice(0, match.index)).width : 0);
			const word = { left, right: left + ctx.measureText(match[0]).width };
			if (letters.kind === "words") {
				pieces.push({ run, text: match[0], x: left, width: word.right - left, word, whole: false });
				continue;
			}
			let before = "";
			const characters = revealCharacters(match[0]);
			characters.forEach((character, place) => {
				// Where the whole word puts it: kerned against the letter before it.
				const width = ctx.measureText(character).width;
				const x = before ? left + ctx.measureText(before + character).width - width : left;
				// A word's box comes with its first letter and goes with its last.
				const boxed = letters.leaving ? place === characters.length - 1 : place === 0;
				pieces.push({ run, text: character, x, width, word: boxed ? word : null, whole: false });
				before += character;
			});
		}
	}
	const count = pieces.length;
	// Each piece takes a share of the time and starts a little after the one before (a written letter
	// takes longer: its outline is drawn, then it is filled).
	const share = count <= 1 ? 1 : letters.kind === "write-on" ? Math.min(0.7, Math.max(0.3, 3 / count)) : Math.min(0.6, Math.max(0.2, 2 / count));
	const gap = count <= 1 ? 0 : (1 - share) / (count - 1);
	const scramble = letters.kind === "scramble";
	const writeOn = letters.kind === "write-on";
	// Random letters from the text's own (its font has them), with a few more when it has few.
	let pool: string[] = [];
	if (scramble) {
		pool = [...new Set(pieces.flatMap((piece) => (piece.whole ? [] : [piece.text])))];
		if (pool.length < 8) {
			const caps = pieces.every((piece) => piece.text === piece.text.toUpperCase());
			pool.push(...(caps ? SCRAMBLE_FILL.upper : SCRAMBLE_FILL.lower));
		}
	}
	const settled = Math.floor(letters.progress * count + 1e-9);
	// How far each piece has come in: leaving, the first ones go first.
	const unitShown = (order: number) =>
		letters.leaving
			? 1 - Math.min(1, Math.max(0, (1 - letters.progress - order * gap) / share))
			: Math.min(1, Math.max(0, (letters.progress - order * gap) / share));
	return pieces.map((piece, order) => {
		const shown = unitShown(order);
		// A letter with no width of its own (a lone combining mark) has no place for a random one. Leaving,
		// a letter turns random as it starts to go, and fades.
		const scrambled = scramble && !piece.whole && piece.width > 0 && (letters.leaving ? shown < 1 : order >= settled);
		return {
			text: scrambled ? pool[scrambleHash(letters.step, order) % pool.length] : piece.text,
			index: piece.run.index,
			x: piece.x,
			y: piece.run.y,
			width: piece.width,
			row: piece.run.row,
			...(piece.run.scale && { scale: piece.run.scale }),
			...(piece.whole && piece.run.rtl && { rtl: true }),
			unit: {
				shown: scramble && !letters.leaving ? 1 : shown,
				pivot: piece.run.x + piece.run.width / 2,
				word: piece.word,
				...(scrambled && { scrambled }),
				...(writeOn && {
					letterWidth: piece.whole
						? piece.width / Math.max(1, revealCharacters(piece.text).filter((character) => character.trim()).length)
						: piece.width,
				}),
			},
		};
	});
}

/** How far a letter or word has come in, for a look that has it grow into place: its size, and how far under its place it is (in font sizes). */
export type UnitEntry = { grow: number; drop: number };
export type TextLetter = {
	/** One letter, or a whole line of right-to-left text: its letters join. */
	text: string;
	/** From its left edge, at the middle of its line. */
	x: number;
	y: number;
	width: number;
	/** The word it is in, from 0. */
	word: number;
	/** The letter it stands for while the scramble preset shows a random one, centred in its place. */
	real?: string;
	entry: UnitEntry;
};
export type TextWord = { left: number; right: number; y: number; entry: UnitEntry };

/**
 * A plain text's letters and words, each where the flat text draws it, for a look that draws them on their
 * own (text in 3D): always all of them, so a letter keeps its number. One not typed yet has a size of 0; those a
 * preset brings in grow into place.
 */
export function textLetters(ctx: TextCanvasContext, layout: MeasuredTextElement): { letters: TextLetter[]; words: TextWord[] } {
	ctx.save();
	ctx.font = layout.fontString;
	ctx.textBaseline = "middle";
	ctx.textAlign = "left";
	setCanvasLetterSpacing({ ctx, letterSpacingPx: layout.letterSpacing, kerning: layout.kerning });
	const runs = lineRuns(layout, true);
	const typing = (layout.typed ?? 1) < 1;
	const preset = typing ? undefined : layout.letters;
	const placed = splitRuns(ctx, runs, { kind: "letters", progress: 1, step: 0 });
	const now = preset && splitRuns(ctx, runs, preset.kind === "words" ? { ...preset } : { ...preset, kind: preset.kind === "scramble" ? "scramble" : "letters" });
	ctx.restore();

	// How many characters are typed once each letter is there, spaces counted as the typewriter does.
	const typedAt: number[] = [];
	let characters = 0;
	for (const run of runs) {
		const own = revealCharacters(run.text);
		if (RTL.test(run.text)) {
			characters += own.length;
			if (run.text.trim()) typedAt.push(characters);
		} else for (const character of own) {
			characters++;
			if (character.trim()) typedAt.push(characters);
		}
	}
	const typed = typing ? Math.floor(layout.typed * characters + 1e-9) : characters;
	const rise = preset && preset.kind !== "scramble" && !preset.motion ? UNIT_RISE : 0;
	const entryOf = (shown: number): UnitEntry => {
		if (shown >= 1) return { grow: 1, drop: 0 };
		const eased = easeOutCubic(Math.max(0, shown));
		return { grow: preset?.motion === "pop" ? popSize(shown) * easeOutCubic(Math.min(1, Math.max(0, shown) / 0.4)) : eased, drop: (1 - eased) * rise };
	};
	const words: TextWord[] = [];
	const letters = placed.map((unit, i): TextLetter => {
		if (unit.unit?.word) words.push({ ...unit.unit.word, y: unit.y, entry: entryOf(preset?.kind === "words" ? (now?.[words.length]?.unit?.shown ?? 1) : 1) });
		const own = preset?.kind === "words" ? undefined : now?.[i];
		return {
			text: own?.text ?? unit.text, x: unit.x, y: unit.y, width: unit.width, word: words.length - 1,
			...(own?.unit?.scrambled && { real: unit.text }),
			entry: (typedAt[i] ?? 0) > typed ? { grow: 0, drop: 0 } : entryOf(own?.unit?.shown ?? 1),
		};
	});
	return { letters, words };
}

type Span = { left: number; right: number };

/** Where a run's letters (`span`, at the text's own size) are at the run's size. */
function grown(run: DrawnRun, span: Span): Span {
	if (!run.scale) return span;
	const middle = run.unit?.pivot ?? run.x + run.width / 2;
	return { left: middle + (span.left - middle) * run.scale, right: middle + (span.right - middle) * run.scale };
}

/** Where a drawn run's letters are, at the text's own size. A run cut by the typewriter is measured (ctx holds the layout's font). */
function runSpan(ctx: TextCanvasContext, layout: MeasuredTextElement, run: DrawnRun, typing: boolean): Span {
	// A letter or word on its own: where its own letters are (a scrambled one's real letters, not the random ones).
	if (run.unit) return { left: run.x, right: run.x + run.width };
	const width = typing ? ctx.measureText(run.text).width : run.width;
	// A right-to-left run being typed grows from its right edge.
	if (typing && run.rtl) return { left: run.x + run.width - width, right: run.x + run.width };
	const align = layout.wordRuns || typing ? "left" : layout.textAlign;
	const left = align === "left" ? run.x : align === "center" ? run.x - width / 2 : run.x - width;
	return { left, right: left + width };
}

/** The words of a plain text line drawn from `left`; a right-to-left line stays one piece. */
function wordSpans(ctx: TextCanvasContext, text: string, left: number): Span[] {
	if (RTL.test(text)) return text.trim() ? [{ left, right: left + ctx.measureText(text).width }] : [];
	return Array.from(text.matchAll(/\S+/g), (match) => {
		const start = left + ctx.measureText(text.slice(0, match.index)).width;
		return { left: start, right: start + ctx.measureText(match[0]).width };
	});
}

/**
 * The boxes of a per-line or per-word background, around the letters drawn now: a caption word's box
 * comes in with the word (fading and popping like it, and growing with the active word), and a line's
 * box widens as the line's words appear. The typewriter's boxes cover only what is typed.
 */
function textBoxes(ctx: TextCanvasContext, layout: MeasuredTextElement): TextBox[] {
	const background = layout.resolvedBackground;
	const { runs, typing } = drawnRuns(ctx, layout);
	const padX = background.paddingX * layout.fontSizeRatio;
	const padY = background.paddingY * layout.fontSizeRatio;
	const box = (span: Span, y: number, alpha = 1, scale = 1, center = (span.left + span.right) / 2, half = layout.lineHeightPx / 2): TextBox => ({
		left: center + (span.left - padX - center) * scale + background.offsetX,
		top: y + (-half - padY) * scale + background.offsetY,
		width: (span.right - span.left + padX * 2) * scale,
		height: (half + padY) * 2 * scale,
		alpha,
	});
	const boxes: TextBox[] = [];
	const rows = new Map<number, { y: number; half: number; full: Span | null; coming: { span: Span; eased: number; pop: number }[] }>();
	for (const run of runs) {
		if (!run.text.trim()) continue;
		const wordShown = run.index >= 0 ? (layout.wordReveal?.[run.index] ?? 1) : 1;
		// A letter or word of the letters and words presets comes in on its own too.
		const shown = Math.min(wordShown, run.unit?.shown ?? 1);
		if (shown <= 0) continue;
		const eased = shown < 1 ? 1 - (1 - shown) ** 3 : 1;
		const pop = wordShown < 1 ? layout.style.revealPop + (1 - layout.style.revealPop) * (1 - (1 - wordShown) ** 3) : 1;
		const span = runSpan(ctx, layout, run, typing);
		if (background.shape === "word") {
			if (run.unit) {
				// One box per word, coming in with its first letter.
				if (!run.unit.word) continue;
				const active = layout.style.activeEnabled && run.index >= 0 && run.index === layout.activeWord;
				const scale = (run.scale ?? 1) * (active ? layout.style.activeScale : 1) * pop;
				boxes.push(box(run.unit.word, run.y, eased, scale));
				continue;
			}
			if (run.index < 0) {
				for (const word of wordSpans(ctx, run.text, span.left)) boxes.push(box(word, run.y));
				continue;
			}
			const active = layout.style.activeEnabled && run.index === layout.activeWord;
			const scale = (run.scale ?? 1) * (active ? layout.style.activeScale : 1) * pop;
			// Scaled about the word's middle, like its letters.
			boxes.push(box(span, run.y, eased, scale, run.x + run.width / 2));
			continue;
		}
		const key = Math.round(run.y * 1000);
		const row = rows.get(key) ?? { y: run.y, half: (layout.lineBoxes?.[run.row ?? -1]?.height ?? layout.lineHeightPx) / 2, full: null, coming: [] };
		rows.set(key, row);
		const wide = grown(run, span);
		if (shown < 1) row.coming.push({ span: wide, eased, pop });
		else row.full = row.full ? { left: Math.min(row.full.left, wide.left), right: Math.max(row.full.right, wide.right) } : wide;
	}
	for (const { y, half, full, coming } of rows.values()) {
		if (full) {
			// The box reaches out towards each appearing word as it comes in.
			let { left, right } = full;
			for (const { span, eased } of coming) {
				if (span.left < full.left) left = Math.min(left, full.left + (span.left - full.left) * eased);
				if (span.right > full.right) right = Math.max(right, full.right + (span.right - full.right) * eased);
			}
			boxes.push(box({ left, right }, y, 1, 1, undefined, half));
			continue;
		}
		// The line's first words: the box fades and pops in with them.
		let left = Infinity;
		let right = -Infinity;
		let alpha = 0;
		for (const word of coming) {
			const middle = (word.span.left + word.span.right) / 2;
			const reach = ((word.span.right - word.span.left) / 2) * word.pop;
			left = Math.min(left, middle - reach);
			right = Math.max(right, middle + reach);
			alpha = Math.max(alpha, word.eased);
		}
		if (coming.length > 0) boxes.push(box({ left, right }, y, alpha, 1, undefined, half));
	}
	return boxes;
}

function drawGlyphs(
	ctx: TextCanvasContext,
	layout: MeasuredTextElement,
	color: string,
	baseline: CanvasTextBaseline,
) {
	ctx.save();
	ctx.font = layout.fontString;
	ctx.textBaseline = baseline;
	ctx.lineJoin = "round";
	ctx.lineCap = "round";
	setCanvasLetterSpacing({ ctx, letterSpacingPx: layout.letterSpacing, kerning: layout.kerning });
	const { runs, typing, split, caret } = drawnRuns(ctx, layout);
	ctx.textAlign = layout.wordRuns || typing || split ? "left" : layout.textAlign;
	// Letters and words rise into place (and sink as they leave); scrambled letters fade where they are, and
	// popping or blurred ones grow or come into focus there.
	const motion = layout.letters?.motion;
	const rise = layout.letters?.kind === "scramble" || motion ? 0 : UNIT_RISE * layout.scaledFontSize;
	// A blur is measured on the canvas, not in the text's own size: canvas filters are applied in the output
	// bitmap's pixels, not through the current transform (HTML canvas spec, Filters; @napi-rs/canvas in
	// the tests scales them, which only matters off scale 1).
	const blurScale = motion === "blur" ? Math.max(0.01, Math.hypot(ctx.getTransform().a, ctx.getTransform().b)) : 1;
	const writing = layout.letters?.kind === "write-on";
	const pen = Math.max(1, layout.scaledFontSize * 0.035);
	// The typing cursor: a bar as tall as the letters with their descenders, a little way past the last one
	// (left of it in right-to-left text), outlined and filled like the letters.
	const bar = caret ? ctx.measureText("Hg") : null;
	const barWidth = Math.max(1, layout.scaledFontSize * CARET_WIDTH);
	const barGap = layout.scaledFontSize * CARET_GAP;
	const drawBar = (stroke: { color: string; width: number } | undefined, fill: string, edge: number, y: number, rtl: boolean) => {
		if (!bar) return;
		const left = rtl ? edge - barGap - barWidth : edge + barGap;
		const top = y - bar.actualBoundingBoxAscent;
		const height = bar.actualBoundingBoxAscent + bar.actualBoundingBoxDescent;
		if (stroke) {
			ctx.strokeStyle = stroke.color;
			ctx.lineWidth = stroke.width * 2;
			ctx.strokeRect(left, top, barWidth, height);
		} else {
			ctx.fillStyle = fill;
			ctx.fillRect(left, top, barWidth, height);
		}
	};
	const last = runs.at(-1);
	const draw = (stroke?: { color: string; width: number }) => {
		for (const run of runs) {
			const active =
				layout.style.activeEnabled &&
				run.index >= 0 &&
				run.index === layout.activeWord;
			// Words not yet spoken stay hidden; appearing words fade (and pop) in, ease-out.
			const shown = run.index >= 0 ? (layout.wordReveal?.[run.index] ?? 1) : 1;
			if (shown <= 0) continue;
			// A letter or word of the letters and words presets rises and fades in (or sinks and fades out) on its own.
			const unitShown = run.unit?.shown ?? 1;
			if (unitShown <= 0) continue;
			ctx.save();
			// A right-to-left caption word is drawn right to left: punctuation at its end lands on its left.
			if (run.index >= 0 && "rtl" in run && run.rtl) ctx.direction = "rtl";
			// A right-to-left run being typed grows from its right edge (where its first letters are).
			const fromRight = typing && "rtl" in run && run.rtl;
			// A written letter stays in its place; the others rise and fade in (or sink and fade out).
			const ink = writing && run.unit && unitShown < 1 ? writtenInk(unitShown) : null;
			const unitEased = ink ? 1 : easeOutCubic(unitShown);
			ctx.translate(fromRight ? run.x + run.width : run.x, run.y + (1 - unitEased) * rise);
			// A popping letter is seen before it is full size.
			if (unitShown < 1 && !ink) ctx.globalAlpha *= motion === "pop" ? easeOutCubic(Math.min(1, unitShown / 0.4)) : unitEased;
			if (fromRight) ctx.textAlign = "right";
			let scale = (run.scale ?? 1) * (active ? layout.style.activeScale : 1);
			if (shown < 1) {
				const eased = 1 - (1 - shown) ** 3;
				ctx.globalAlpha *= eased;
				scale *= layout.style.revealPop + (1 - layout.style.revealPop) * eased;
			}
			if (scale !== 1) {
				const middle = run.unit ? run.unit.pivot - run.x : fromRight ? -run.width / 2 : run.width / 2;
				ctx.translate(middle, 0);
				ctx.scale(scale, scale);
				ctx.translate(-middle, 0);
			}
			if (motion && run.unit && unitShown < 1) {
				if (motion === "pop") {
					// About its own middle.
					const grow = popSize(unitShown);
					ctx.translate(run.width / 2, 0);
					ctx.scale(grow, grow);
					ctx.translate(-run.width / 2, 0);
				} else {
					const radius = UNIT_BLUR * layout.scaledFontSize * (1 - unitEased) * blurScale * (run.scale ?? 1);
					if (radius > 0.05) ctx.filter = `blur(${radius}px)`;
				}
			}
			if (run.unit?.scrambled) {
				// A random letter stays in the real letter's place: centred there, and narrowed when it is wider.
				const width = ctx.measureText(run.text).width;
				const fit = width > run.width && width > 0 ? run.width / width : 1;
				ctx.translate((run.width - width * fit) / 2, 0);
				if (fit !== 1) ctx.scale(fit, 1);
			}
			const fill = active
				? layout.style.activeColor
				: layout.emphasisWords.includes(run.index)
					? layout.style.highlightColor
					: color;
			if (ink && !stroke && ink.fill < 1) {
				// The pen draws along each outline of the letter, then fades as the fill comes in.
				ctx.save();
				ctx.globalAlpha *= 1 - ink.fill;
				ctx.strokeStyle = fill;
				ctx.lineWidth = pen;
				const outlineLength = Math.max(
					WRITE_ON_LEAST * layout.scaledFontSize,
					WRITE_ON_PER_WIDTH * (run.unit?.letterWidth ?? run.width),
				);
				ctx.setLineDash([ink.outline * outlineLength, outlineLength]);
				ctx.strokeText(run.text, 0, 0);
				ctx.restore();
			}
			// The text's own outlines and its fill come in together.
			if (ink) ctx.globalAlpha *= ink.fill;
			if (ink && ink.fill <= 0) {
				ctx.restore();
				continue;
			}
			if (stroke) {
				ctx.strokeStyle = stroke.color;
				// Canvas strokes straddle the glyph edge; public widths describe the outward radius.
				ctx.lineWidth = stroke.width * 2;
				ctx.strokeText(run.text, 0, 0);
			} else {
				ctx.fillStyle = fill;
				ctx.fillText(run.text, 0, 0);
			}
			// The cursor after the last letter typed, in that run's place, size and colour.
			if (caret === "last" && run === last) {
				const typedWidth = ctx.measureText(run.text).width;
				drawBar(stroke, fill, fromRight ? -typedWidth : typedWidth, 0, !!fromRight);
			}
			ctx.restore();
		}
		if (caret && caret !== "last") drawBar(stroke, color, caret.x, caret.y, caret.rtl);
	};
	for (const stroke of layout.style.strokes) if (stroke.width > 0) draw(stroke);
	draw();
	ctx.fillStyle = color;
	// Underlines and strikes come with the whole text, not before its letters or words appear. Words a
	// trim cut off never appear: they do not hold the lines back, and the lines leave them out.
	const cut = layout.wordCut;
	const revealing = layout.wordReveal?.some((shown, index) => shown < 1 && !cut?.[index]) ?? false;
	if (!typing && !split && !revealing && layout.wordRuns && cut?.some(Boolean)) decorateShownWords(ctx, layout);
	else if (!typing && !split && !revealing) for (let i = 0; i < layout.lines.length; i++)
		drawTextDecoration({
			ctx,
			textDecoration: layout.textDecoration,
			lineWidth: layout.lineMetrics[i].width,
			lineY: lineBoxOf(layout, i).y,
			metrics: layout.lineMetrics[i],
			scaledFontSize: layout.scaledFontSize,
			textAlign: layout.textAlign,
		});
	ctx.restore();
}

/** Underlines and strikes of each caption line under the words the clip shows, from the first to the last. */
function decorateShownWords(ctx: TextCanvasContext, layout: MeasuredTextElement) {
	const rows = new Map<number, Span>();
	for (const run of layout.wordRuns ?? []) {
		if (layout.wordCut?.[run.index]) continue;
		const span = grown(run, runSpan(ctx, layout, run, false));
		const row = rows.get(run.row);
		rows.set(run.row, row ? { left: Math.min(row.left, span.left), right: Math.max(row.right, span.right) } : span);
	}
	for (const [line, { left, right }] of rows) {
		const metrics = layout.lineMetrics[line];
		if (!metrics) continue;
		ctx.save();
		ctx.translate(left, 0);
		drawTextDecoration({
			ctx,
			textDecoration: layout.textDecoration,
			lineWidth: right - left,
			lineY: lineBoxOf(layout, line).y,
			metrics,
			scaledFontSize: layout.scaledFontSize,
			textAlign: "left",
		});
		ctx.restore();
	}
}

// The first strong letter of a text decides its direction (Hebrew, Arabic and nearby scripts are right to left).
const STRONG = /\p{L}/u;
const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const LTR = /(?![\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF])\p{L}/u;
let graphemeSegmenter: Intl.Segmenter | undefined;

function revealCharacters(text: string): string[] {
	if (!/[^\x00-\x7F]/.test(text) || typeof Intl.Segmenter !== "function") {
		return Array.from(text);
	}
	graphemeSegmenter ??= new Intl.Segmenter(undefined, { granularity: "grapheme" });
	return Array.from(graphemeSegmenter.segment(text), ({ segment }) => segment);
}

/**
 * The runs cut to the first `typed` share of their characters (in reading order); a right-to-left run is
 * marked so it is drawn from its right edge.
 */
function typedRuns<T extends { text: string; index: number }>(
	runs: T[],
	typed: number,
	/** Caption words a trim cut off: they never appear, so they take no time. */
	cut?: boolean[],
): (T & { rtl: boolean })[] {
	const segmented = runs
		.filter((run) => !(run.index >= 0 && cut?.[run.index]))
		.map((run) => ({ run, characters: revealCharacters(run.text) }));
	const total = segmented.reduce((sum, { characters }) => sum + characters.length, 0);
	let left = Math.floor(typed * total + 1e-9);
	const shown: (T & { rtl: boolean })[] = [];
	for (const { run, characters } of segmented) {
		if (left <= 0) break;
		const rtl = RTL.test(STRONG.exec(run.text)?.[0] ?? "");
		const whole = characters.length <= left;
		// A run mixing both directions would reorder as it grows: it appears whole once it is typed.
		const mixed = !whole && RTL.test(run.text) && LTR.test(run.text);
		if (!mixed) shown.push({ ...run, text: whole ? run.text : characters.slice(0, left).join(""), rtl });
		left -= characters.length;
	}
	return shown;
}

/** A text's characters in the order the typewriter types them (caption words a trim cut off are never typed). */
export const typedCharacters = (layout: MeasuredTextElement): string[] =>
	(layout.wordRuns ?? lineRuns(layout, false))
		.filter((run) => !(run.index >= 0 && layout.wordCut?.[run.index]))
		.flatMap((run) => revealCharacters(run.text));

/** Rasterize the combined glyph alpha once, so overlapping rings cast one shadow. */
export function drawStyledText({
	ctx,
	layout,
	textColor,
	backgroundColor,
	textBaseline = "middle",
}: {
	ctx: TextCanvasContext;
	layout: MeasuredTextElement;
	textColor: string;
	backgroundColor: string;
	textBaseline?: CanvasTextBaseline;
}): void {
	// The background is separate from the glyph silhouette.
	// A text with nothing in it has nothing for a box to be around.
	const background = layout.lines.some((line) => line !== "") ? layout.resolvedBackground : { ...layout.resolvedBackground, enabled: false };
	if ((background.shape ?? "block") === "block") {
		drawMeasuredTextLayout({
			ctx,
			layout,
			textColor,
			background,
			backgroundColor,
			textBaseline,
			drawText: false,
		});
	} else if (background.enabled) {
		ctx.save();
		ctx.font = layout.fontString;
		setCanvasLetterSpacing({ ctx, letterSpacingPx: layout.letterSpacing, kerning: layout.kerning });
		const boxes = textBoxes(ctx, layout);
		ctx.restore();
		drawTextBoxes({ ctx, boxes, background, backgroundColor, fontSizeRatio: layout.fontSizeRatio });
	}
	const shadow = layout.style.shadow;
	if (shadow.opacity <= 0) {
		drawGlyphs(ctx, layout, textColor, textBaseline);
		return;
	}
	// Letters rising into place start below the text, and scrambled ones can reach past its letters. A
	// typing cursor (and its outline) stands past the last letter of a line.
	const reach = layout.letters ? (layout.letters.motion === "blur" ? 3 * UNIT_BLUR : UNIT_RISE) * layout.scaledFontSize : 0;
	// Popping and blurred letters and words reach past their places at the sides too.
	const spread = layout.letters?.motion ? reach + layout.visualRect.width * 0.05 : 0;
	const outline = layout.caret ? Math.max(0, ...layout.style.strokes.map((stroke) => stroke.width)) + 1 : 0;
	const side = Math.max(spread, layout.caret ? (CARET_GAP + CARET_WIDTH) * layout.scaledFontSize + outline : 0);
	const above = Math.max(reach, outline);
	// An underline is under the letters' box.
	const below = layout.textDecoration === "underline" ? layout.scaledFontSize / 2 : 0;
	const rect = above || side || below
		? {
				left: layout.visualRect.left - side,
				width: layout.visualRect.width + side * 2,
				top: layout.visualRect.top - above,
				height: layout.visualRect.height + above * 2 + below,
			}
		: layout.visualRect;
	const transform = ctx.getTransform();
	const scale = Math.max(
		0.01,
		Math.hypot(transform.a, transform.b),
		Math.hypot(transform.c, transform.d),
	);
	// Guard browser canvas limits for extreme transforms; preserve logical geometry.
	const rasterScale = Math.min(
		scale,
		8192 / Math.max(1, rect.width, rect.height),
	);
	const width = Math.max(1, Math.ceil(rect.width * rasterScale));
	const height = Math.max(1, Math.ceil(rect.height * rasterScale));
	const { canvas: glyphs, ctx: ink } = scratchSurface("glyphs", width, height);
	if (!ink) return;
	ink.scale(rasterScale, rasterScale);
	ink.translate(-rect.left, -rect.top);
	drawGlyphs(ink, layout, textColor, textBaseline);
	const { canvas: shade, ctx: mask } = scratchSurface("shade", width, height);
	if (!mask) return;
	mask.filter =
		shadow.blur > 0 ? `blur(${shadow.blur * rasterScale}px)` : "none";
	// Only the used part of a reused surface is copied, so the result is the same as on a fresh one.
	mask.drawImage(
		glyphs,
		0, 0, width, height,
		shadow.offsetX * rasterScale,
		shadow.offsetY * rasterScale,
		width, height,
	);
	mask.filter = "none";
	mask.globalCompositeOperation = "source-in";
	mask.fillStyle = shadow.color;
	mask.fillRect(0, 0, width, height);
	ctx.save();
	ctx.globalAlpha *= shadow.opacity;
	ctx.drawImage(
		shade,
		0, 0, width, height,
		rect.left,
		rect.top,
		width / rasterScale,
		height / rasterScale,
	);
	ctx.restore();
	ctx.drawImage(
		glyphs,
		0, 0, width, height,
		rect.left,
		rect.top,
		width / rasterScale,
		height / rasterScale,
	);
}
