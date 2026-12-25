import type { GraphicDefinition } from "../types";

type Matrix = { a: number; b: number; c: number; d: number; e: number; f: number };
/** One SVG element, read once: its own styles and geometry, with fill and stroke as inherited from its parents. */
type IconNode = {
	fill: string; stroke: string; lineWidth: string | null; cap: CanvasLineCap | null; join: CanvasLineJoin | null;
	opacity: string | null; matrix: Matrix | null; clip: Path2D | null; path: Path2D | null; evenOdd: boolean; children: IconNode[];
};
type ParsedIcon = { box: number[]; root: IconNode } | null;

/** Icons animate their size and color, which redraws them; the SVG text is parsed once, not for every frame. */
const PARSED_ICONS_KEPT = 32;
const parsedIcons = new Map<string, ParsedIcon>();

/** Kept for others to name (`<use>`, `clip-path`, a fill): not drawn where they stand. */
const ONLY_NAMED = new Set(["defs", "clipPath", "mask", "filter", "symbol", "marker", "pattern", "linearGradient", "radialGradient"]);
/** A `<use>` of something that uses itself ends here. */
const MAX_DEPTH = 32;

const times = (m: Matrix, n: Matrix): Matrix => ({
	a: m.a * n.a + m.c * n.b, b: m.b * n.a + m.d * n.b, c: m.a * n.c + m.c * n.d, d: m.b * n.c + m.d * n.d,
	e: m.a * n.e + m.c * n.f + m.e, f: m.b * n.e + m.d * n.f + m.f,
});
const moved = (e: number, f: number): Matrix => ({ a: 1, b: 0, c: 0, d: 1, e, f });

/** An SVG transform list. `DOMMatrix` reads CSS transforms only: a turn without a unit, as SVG writes it, fails there. */
function readTransform(text: string): Matrix | null {
	let matrix = moved(0, 0);
	for (const [, name, list] of text.matchAll(/([a-zA-Z]+)\s*\(([^)]*)\)/g)) {
		const v = list.trim().split(/[\s,]+|(?<=[\d.])(?=-)/).map(Number);
		if (!v.every(Number.isFinite)) return null;
		const angle = (v[0] * Math.PI) / 180;
		const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
		const step: Matrix | null = name === "translate" ? moved(v[0], v[1] ?? 0)
			: name === "scale" ? { a: v[0], b: 0, c: 0, d: v[1] ?? v[0], e: 0, f: 0 }
			: name === "rotate" ? times(times(moved(v[1] ?? 0, v[2] ?? 0), { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 }), moved(-(v[1] ?? 0), -(v[2] ?? 0)))
			: name === "skewX" ? { a: 1, b: 0, c: Math.tan(angle), d: 1, e: 0, f: 0 }
			: name === "skewY" ? { a: 1, b: Math.tan(angle), c: 0, d: 1, e: 0, f: 0 }
			: name === "matrix" && v.length === 6 ? { a: v[0], b: v[1], c: v[2], d: v[3], e: v[4], f: v[5] } : null;
		if (!step) return null;
		matrix = times(matrix, step);
	}
	return matrix;
}

/** The shapes of a clip path (or of a group in it) as one. */
function shapesOf(node: IconNode, into = new Path2D(), outer = moved(0, 0)): Path2D {
	const matrix = node.matrix ? times(outer, node.matrix) : outer;
	if (node.path) into.addPath(node.path, matrix);
	for (const child of node.children) shapesOf(child, into, matrix);
	return into;
}

function readNode(node: Element, fill: string, stroke: string, named: ReadonlyMap<string, Element>, depth = 0): IconNode {
	fill = node.getAttribute("fill") ?? fill;
	stroke = node.getAttribute("stroke") ?? stroke;
	const cap = node.getAttribute("stroke-linecap");
	const join = node.getAttribute("stroke-linejoin");
	const transform = node.getAttribute("transform");
	let matrix = transform ? readTransform(transform) : null;
	const n = (key: string) => Number(node.getAttribute(key) ?? 0);
	let path: Path2D | null = new Path2D();
	try {
		switch (node.localName) {
			case "path": path.addPath(new Path2D(node.getAttribute("d") ?? "")); break;
			case "rect": path.roundRect(n("x"), n("y"), n("width"), n("height"), n("rx")); break;
			case "circle": path.arc(n("cx"), n("cy"), n("r"), 0, Math.PI * 2); break;
			case "ellipse": path.ellipse(n("cx"), n("cy"), n("rx"), n("ry"), 0, 0, Math.PI * 2); break;
			case "line": path.moveTo(n("x1"), n("y1")); path.lineTo(n("x2"), n("y2")); break;
			case "polyline": case "polygon": {
				const points = (node.getAttribute("points") ?? "").trim().split(/[ ,]+/).map(Number);
				if (points.length >= 2) { path.moveTo(points[0], points[1]); for (let i = 2; i + 1 < points.length; i += 2) path.lineTo(points[i], points[i + 1]); }
				if (node.localName === "polygon") path.closePath();
				break;
			}
			default: path = null;
		}
	} catch {
		// Skip malformed geometry.
		path = null;
	}
	const within = (child: Element) => readNode(child, fill, stroke, named, depth + 1);
	let children: IconNode[] = [];
	if (depth < MAX_DEPTH) {
		children = Array.from(node.children).filter(({ localName }) => !ONLY_NAMED.has(localName)).map(within);
		const used = node.localName === "use" && named.get((node.getAttribute("href") ?? node.getAttribute("xlink:href") ?? "").replace(/^#/, ""));
		if (used) {
			children = [within(used)];
			if (n("x") || n("y")) matrix = times(matrix ?? moved(0, 0), moved(n("x"), n("y")));
		}
	}
	const clipName = /^url\(\s*["']?#([^"')]+)["']?\s*\)$/.exec(node.getAttribute("clip-path")?.trim() ?? "")?.[1];
	const clipPath = clipName !== undefined && depth < MAX_DEPTH ? named.get(clipName) : undefined;
	let clip: Path2D | null = null;
	try {
		if (clipPath) clip = shapesOf(within(clipPath));
	} catch { /* Drawn whole. */ }
	return {
		fill, stroke, lineWidth: node.getAttribute("stroke-width"),
		cap: cap === "round" || cap === "butt" || cap === "square" ? cap : null,
		join: join === "round" || join === "miter" || join === "bevel" ? join : null,
		opacity: node.getAttribute("opacity"), matrix, clip, path, evenOdd: node.getAttribute("fill-rule") === "evenodd",
		children,
	};
}

function parseIcon(svg: string): ParsedIcon {
	const root = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
	if (root.localName !== "svg") return null;
	const box = (root.getAttribute("viewBox") ?? "0 0 24 24").trim().split(/[ ,]+/).map(Number);
	if (box.length !== 4 || !box.every(Number.isFinite) || box[2] <= 0 || box[3] <= 0) return null;
	const named = new Map(Array.from(root.getElementsByTagName("*")).flatMap((node) => (node.id ? [[node.id, node] as const] : [])));
	return { box, root: readNode(root, "black", "none", named) };
}

export function parsedIcon(svg: string): ParsedIcon {
	let entry = parsedIcons.get(svg);
	if (entry !== undefined) {
		// The most recently used is kept longest.
		parsedIcons.delete(svg);
	} else {
		entry = parseIcon(svg);
		if (parsedIcons.size >= PARSED_ICONS_KEPT) parsedIcons.delete(parsedIcons.keys().next().value as string);
	}
	parsedIcons.set(svg, entry);
	return entry;
}

function drawNode(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, node: IconNode, color: string) {
	ctx.save();
	if (node.lineWidth !== null) ctx.lineWidth = Number(node.lineWidth);
	if (node.cap) ctx.lineCap = node.cap;
	if (node.join) ctx.lineJoin = node.join;
	if (node.opacity !== null) ctx.globalAlpha *= Math.max(0, Math.min(1, Number(node.opacity)));
	const m = node.matrix;
	if (m) ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
	if (node.clip) ctx.clip(node.clip);
	if (node.path) {
		try {
			if (node.fill !== "none") { ctx.fillStyle = node.fill === "currentColor" ? color : node.fill; ctx.fill(node.path, node.evenOdd ? "evenodd" : "nonzero"); }
			if (node.stroke !== "none") { ctx.strokeStyle = node.stroke === "currentColor" ? color : node.stroke; ctx.stroke(node.path); }
		} catch { /* Skip malformed geometry. */ }
	}
	for (const child of node.children) drawNode(ctx, child, color);
	ctx.restore();
}

export const iconGraphicDefinition: GraphicDefinition = {
	id: "icon", name: "Icon", nameKey: "params.icon", keywords: ["icon"],
	params: [
		{ key: "color", labelKey: "common.color", type: "color", default: "#ffffff", keyframable: true },
		{ key: "iconName", labelKey: "params.icon", type: "text", default: "" },
		{ key: "svg", labelKey: "params.svg", type: "text", default: "" },
	],
	render({ ctx, params, width, height }) {
		if (typeof DOMParser === "undefined") return;
		const icon = parsedIcon(String(params.svg ?? ""));
		if (!icon) return;
		const { box, root } = icon;
		ctx.save();
		ctx.scale(width / box[2], height / box[3]);
		ctx.translate(-box[0], -box[1]);
		drawNode(ctx, root, String(params.color ?? "#ffffff"));
		ctx.restore();
	},
};
