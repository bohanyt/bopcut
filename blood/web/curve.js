// The part "curve" of a panel: a curve that is drawn by hand, with a channel above it for each of its colours. The line
// between the points is the one the drawer makes of colours (gpu/color.js), or a "soft" one.
import { report } from "./bridge.js";
import { curve, curvePoints } from "./gpu/color.js";
import { tonesOf } from "./tones.js";

const SVG = "http://www.w3.org/2000/svg";
/** The graph is so many units wide and high, and a press this near the line is on it. */
const SIDE = 200;
const NEAR = 14;
/** A point this far outside, as a share of the graph, is taken away. */
const OUT = 0.12;
/** Points don't stand on each other. */
const APART = 0.01;
const STEP = 0.02;
/** The playhead has stopped when it stood still for so many milliseconds. */
const STILL = 200;
const PLAIN = [[0, 0], [1, 1]];

/** The channel that is open in each graph, by feature and key. */
const open = new Map();

const cut = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const draw = (tag, given = {}) => {
	const made = document.createElementNS(SVG, tag);
	for (const [name, value] of Object.entries(given)) made.setAttribute(name, value);
	return made;
};
/** From point to point, level at each of them. */
function soft(points) {
	return (x) => {
		const i = points.findIndex((point) => point[0] >= x);
		if (i < 0) return points.at(-1)[1];
		if (i === 0) return points[0][1];
		const [[fromX, fromY], [toX, toY]] = [points[i - 1], points[i]];
		const share = (x - fromX) / Math.max(1e-9, toX - fromX);
		return fromY + (toY - fromY) * share * share * (3 - 2 * share);
	};
}
/** The curve of a clip's speed: in the middle as recorded, and five times slower and faster at its ends (place/pace_line.blood). */
const SPEEDS = "paceLine";
const speedAt = (y) => {
	const rate = 5 ** (2 * y - 1);
	return `${Number(rate.toFixed(rate < 1 ? 2 : 1))}x`;
};
const written = (points) => points.map((point) => point.map((v) => Number(v.toFixed(3))).join("/")).join(" ");

export function curvePart({ key }, { hold, settle, isHeld }, feature) {
	const id = `${feature} ${key}`;
	const name = Object.assign(document.createElement("span"), { className: "name" });
	const row = Object.assign(document.createElement("div"), { className: "channels" });
	row.role = "tablist";
	const graph = draw("svg", { viewBox: `0 0 ${SIDE} ${SIDE}`, class: "graph" });
	const bars = draw("path", { class: "tones" });
	graph.append(bars);
	for (const share of [0.25, 0.5, 0.75]) graph.append(draw("path", { class: "grid", d: `M${share * SIDE} 0V${SIDE}M0 ${share * SIDE}H${SIDE}` }));
	const straight = draw("path", { class: "grid", d: `M0 ${SIDE}L${SIDE} 0` });
	const line = draw("path", { class: "line" });
	const dots = draw("g");
	graph.append(straight, line, dots);
	const isSpeed = key === SPEEDS;
	/** The speed of the point under the pointer, and what the ends of the graph are. */
	const says = draw("text", { class: "says", "text-anchor": "middle" });
	if (isSpeed) {
		for (const y of [1, 0]) graph.append(Object.assign(draw("text", { class: "end", x: SIDE - 5, y: y ? 13 : SIDE - 6, "text-anchor": "end" }), { textContent: speedAt(y) }));
		graph.append(says);
	}
	const element = document.createElement("div");
	element.className = "curve";
	const head = document.createElement("div");
	head.className = "row";
	head.append(name, row);
	element.append(head, graph);

	let part = null;
	let points = PLAIN;
	/** The tones of the shown frame: a list of bars for each color. */
	let tones = null;
	let timer = 0;
	let asked = 0;
	/** The point that is dragged: its place in `points`, or -1 while it is out of the graph. */
	let drag = null;

	const channel = () => part.channels.find((one) => one.key === open.get(id)) ?? part.channels[0];
	const least = () => part.least ?? 2;
	const lineOf = (list) => (part.soft ? soft(list) : curve(list));
	const at = (event) => {
		const { left, top, width, height } = graph.getBoundingClientRect();
		return [(event.clientX - left) / width, 1 - (event.clientY - top) / height];
	};

	function drawTones() {
		const [color] = /(red|green|blue)$/.exec(channel().key) ?? ["all"];
		const list = tones?.[color] ?? [];
		const wide = SIDE / list.length;
		bars.setAttribute("d", list.length ? `M0 ${SIDE}${list.map((n, i) => `V${SIDE * (1 - n / 100)}H${(i + 1) * wide}`).join("")}V${SIDE}Z` : "");
	}
	/** Asks for them once nothing changed for a moment. A folded graph waits until it is seen. */
	function look() {
		clearTimeout(timer);
		const mine = ++asked;
		if (!part?.behind) {
			tones = null;
			return;
		}
		timer = setTimeout(async () => {
			if (!graph.checkVisibility() || report()?.playing) return;
			const found = await tonesOf(part.behind).catch((error) => {
				console.info(`No tones behind the curves: ${error.message}`);
				return null;
			});
			if (mine !== asked) return;
			tones = found;
			drawTones();
		}, STILL);
	}
	new IntersectionObserver(([{ isIntersecting }]) => isIntersecting && look()).observe(graph);

	function show() {
		const now = channel();
		graph.style.color = now.color ?? "";
		graph.classList.toggle("differ", !now.side && !drag);
		const high = lineOf(points);
		let path = "";
		for (let i = 0; i <= 100; i++) path += `${i ? "L" : "M"}${(i / 100) * SIDE} ${((1 - cut(high(i / 100))) * SIDE).toFixed(1)}`;
		line.setAttribute("d", path);
		while (dots.childElementCount > points.length) dots.lastChild.remove();
		while (dots.childElementCount < points.length) dots.append(draw("circle", { r: 5, tabindex: 0, role: "slider" }));
		points.forEach(([x, y], i) => {
			const dot = dots.children[i];
			dot.setAttribute("cx", x * SIDE);
			dot.setAttribute("cy", (1 - y) * SIDE);
			dot.setAttribute("aria-label", `${now.label} ${i + 1}`);
			dot.setAttribute("aria-valuenow", Math.round(y * 100));
			dot.setAttribute("aria-valuetext", isSpeed ? speedAt(y) : `${Math.round(x * 100)}, ${Math.round(y * 100)}`);
		});
		sayAt(drag ? (drag.gone ? -1 : drag.i) : [...dots.children].indexOf(document.activeElement));
	}
	/** Writes its speed beside a point, or nothing for -1. */
	function sayAt(i) {
		if (!isSpeed) return;
		const [x, y] = points[i] ?? [0, 0];
		says.textContent = points[i] ? speedAt(y) : "";
		says.setAttribute("x", cut(x * SIDE, 16, SIDE - 16));
		says.setAttribute("y", y > 0.85 ? (1 - y) * SIDE + 21 : (1 - y) * SIDE - 10);
	}
	function read() {
		points = curvePoints(channel().side);
		show();
	}
	/** Between its neighbours. */
	const between = (i, x) => cut(x, i > 0 ? points[i - 1][0] + APART : 0, i < points.length - 1 ? points[i + 1][0] - APART : 1);
	const done = () => settle(channel().key, written(points));
	function without(i) {
		if (points.length <= least()) return false;
		points = points.filter((_, k) => k !== i);
		return true;
	}

	/** The point under the pointer, or -1. A press that is captured names only the graph as its target. */
	const under = (event) => {
		const [x, y] = at(event);
		return points.findIndex((point) => Math.hypot(point[0] - x, point[1] - y) * SIDE < 9);
	};
	let added = 0;

	graph.addEventListener("pointerdown", (event) => {
		if (event.button !== 0 || element.ariaDisabled === "true") return;
		event.preventDefault();
		let i = under(event);
		const isNew = i < 0;
		if (isNew) {
			const [x, y] = at(event).map((v) => cut(v));
			if (points.length >= (part.most ?? 16) || Math.abs(lineOf(points)(x) - y) * SIDE > NEAR) return;
			i = points.findIndex((point) => point[0] > x);
			if (i < 0) i = points.length;
			points = [...points.slice(0, i), [x, y], ...points.slice(i)];
			// No room beside a point that is there.
			if (points.some((point, k) => k > 0 && point[0] - points[k - 1][0] < APART)) return read();
		}
		drag = { i, point: points[i], changed: isNew };
		if (isNew) added = performance.now();
		graph.setPointerCapture(event.pointerId);
		show();
		dots.children[i]?.focus({ preventScroll: true });
	});
	graph.addEventListener("pointermove", (event) => {
		if (!drag) return sayAt(under(event));
		const [x, y] = at(event);
		const out = x < -OUT || x > 1 + OUT || y < -OUT || y > 1 + OUT;
		if (out && !drag.gone && points.length > least()) {
			without(drag.i);
			drag.gone = true;
		} else if (!out && drag.gone) {
			points = [...points.slice(0, drag.i), drag.point, ...points.slice(drag.i)];
			drag.gone = false;
		}
		if (!drag.gone) points = points.map((point, k) => (k === drag.i ? [between(k, cut(x)), cut(y)] : point));
		drag.changed = true;
		show();
		hold(channel().key, written(points));
	});
	for (const kind of ["pointerup", "pointercancel"])
		graph.addEventListener(kind, () => {
			const was = drag;
			drag = null;
			if (was?.changed) done();
		});
	graph.addEventListener("pointerleave", () => drag || sayAt(-1));
	graph.addEventListener("dblclick", (event) => {
		const i = under(event);
		// The first of the two presses put it there.
		if (i < 0 || performance.now() - added < 700 || !without(i)) return;
		show();
		done();
	});
	graph.addEventListener("keydown", (event) => {
		const i = [...dots.children].indexOf(event.target);
		if (i < 0 || event.ctrlKey || event.metaKey || event.altKey) return;
		const step = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, STEP], ArrowDown: [0, -STEP] }[event.key];
		if (step) points = points.map(([x, y], k) => (k === i ? [between(k, x + step[0]), cut(y + step[1])] : [x, y]));
		else if ((event.key !== "Delete" && event.key !== "Backspace") || !without(i)) return;
		event.preventDefault();
		event.stopPropagation();
		show();
		done();
	});

	function channels() {
		const now = channel();
		row.replaceChildren(
			...(part.channels.length < 2 ? [] : part.channels).map((one) => {
				const button = Object.assign(document.createElement("button"), { type: "button", ariaLabel: one.label });
				button.role = "tab";
				button.ariaSelected = String(one === now);
				button.dataset.tip = one.label;
				button.style.setProperty("--of", one.color ?? "currentColor");
				button.addEventListener("click", () => {
					open.set(id, one.key);
					channels();
					read();
					drawTones();
				});
				return button;
			}),
		);
	}

	return {
		element,
		set(next) {
			const before = JSON.stringify(part?.channels.map(({ key, label, color }) => [key, label, color]));
			part = next;
			// Straight up is only the usual line of a curve of colors.
			straight.setAttribute("d", next.level === undefined ? `M0 ${SIDE}L${SIDE} 0` : `M0 ${(1 - next.level) * SIDE}H${SIDE}`);
			if (name.textContent !== next.label) name.textContent = next.label;
			element.ariaDisabled = next.on === false ? "true" : null;
			if (before !== JSON.stringify(next.channels.map(({ key, label, color }) => [key, label, color]))) channels();
			if (drag || isHeld(channel().key)) return;
			read();
			look();
			drawTones();
		},
	};
}

/** How the ready-made changes of speed go, as in the curve: from left to right, up is faster. */
const RAMPS = { none: "M3 12H37", "slow-in": "M3 9H14C21 9 19 19 26 19H37", "slow-out": "M3 19H14C21 19 19 9 26 9H37", "fast-middle": "M3 16H8C16 16 14 5 20 5S24 16 32 16H37", "slow-moment": "M3 8H8C16 8 14 19 20 19S24 8 32 8H37" };

/** The ready-made changes of speed as small drawings. The one a clip has by hand is the curve under them. */
export function rampsPart({ key }, { settle }) {
	const name = Object.assign(document.createElement("span"), { className: "name" });
	const list = Object.assign(document.createElement("div"), { className: "list" });
	const element = Object.assign(document.createElement("div"), { className: "ramps" });
	element.append(name, list);
	const buttons = new Map();
	for (const [ramp, d] of Object.entries(RAMPS)) {
		const button = Object.assign(document.createElement("button"), { type: "button" });
		const drawing = draw("svg", { viewBox: "0 0 40 24" });
		drawing.append(draw("path", { d }));
		button.append(drawing);
		button.dataset.ramp = ramp;
		button.addEventListener("click", () => button.ariaDisabled === "true" || settle(key, ramp));
		buttons.set(ramp, button);
		list.append(button);
	}
	return {
		element,
		set({ label, items, side, on }) {
			if (name.textContent !== label) name.textContent = label;
			for (const [ramp, button] of buttons) {
				const item = items.find((one) => one.key === ramp);
				button.hidden = !item;
				if (item && button.ariaLabel !== item.label) button.ariaLabel = button.dataset.tip = item.label;
				button.ariaPressed = String(side === ramp);
				button.ariaDisabled = on === false ? "true" : null;
			}
		},
	};
}
