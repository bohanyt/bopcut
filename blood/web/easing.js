// The part "easing" of a panel: the way from one keyframe to the next. A graph with two handles, as in CSS: across is the
// time, up the change, which can go past its end. Under it the ready ones as small drawings, and after them those the
// person kept (animation/own_curves.blood): their key is their two handles.
import { sign } from "./signs.js";
import { say } from "./words.js";

const SVG = "http://www.w3.org/2000/svg";
/** The graph in units: its width, and above and below the way there is room to go past it. */
const WIDE = 200;
const HIGH = 120;
const PAST = 40;
const STEP = 0.02;
/** How far past its ends a handle can be pulled, as a share of the way. */
const FAR = 1;

const cut = (value, low, high) => Math.min(high, Math.max(low, value));
const draw = (tag, given = {}, ...inside) => {
	const made = document.createElementNS(SVG, tag);
	for (const [name, value] of Object.entries(given)) made.setAttribute(name, value);
	made.append(...inside);
	return made;
};
const make = (tag, given = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), given);
	made.append(...inside);
	return made;
};

/** The handles of the ready ones, for their drawings. */
const READY = { linear: [0, 0, 1, 1], ease: [0.25, 0.1, 0.25, 1], "ease-in": [0.42, 0, 1, 1], "ease-out": [0, 0, 0.58, 1], "ease-in-out": [0.42, 0, 0.58, 1], "out-back": [0.34, 1.56, 0.64, 1] };
/** A ball that comes down and jumps up again, each time lower, as `BALL` in animation/curve.blood. */
const ball = (x) => {
	for (const [from, wide, low] of [[-0.36363636, 0.72727273, 0], [0.36363636, 0.36363636, 0.75], [0.72727273, 0.18181818, 0.9375], [0.90909091, 0.09090909, 0.984375]])
		if (x <= from + wide + 1e-9) {
			const way = ((x - from) / wide) * 2 - 1;
			return from < 0 ? (x / 0.36363636) ** 2 : low + (1 - low) * way * way;
		}
	return 1;
};

/** The handles of one of the list, and the room its drawing needs above and below for what goes past the ends. */
const isOwn = (key) => key.includes(" ");
const handlesOf = (key) => READY[key] ?? (isOwn(key) ? key.split(" ").map(Number) : READY.linear);
const roomOf = (key) => {
	const [, one, , other] = handlesOf(key);
	return key === "bounce" || key === "hold" ? 4 : Math.min(9, 4 + 4 * Math.max(0, one - 1, other - 1, -one, -other));
};

/** The line of a curve in a box of this size, with `past` left free above and below. */
function lineOf(four, key, wide, high, past) {
	const at = (x, y) => `${(x * wide).toFixed(1)} ${(past + (1 - y) * (high - 2 * past)).toFixed(1)}`;
	if (key === "hold") return `M${at(0, 0)}L${at(1, 0)}L${at(1, 1)}`;
	if (key === "bounce") return Array.from({ length: 65 }, (_, i) => `${i ? "L" : "M"}${at(i / 64, ball(i / 64))}`).join("");
	const [x1, y1, x2, y2] = four;
	return `M${at(0, 0)}C${at(x1, y1)} ${at(x2, y2)} ${at(1, 1)}`;
}

export function easingPart({ key }, { hold, settle, isHeld }) {
	const name = make("span", { className: "name" });
	const graph = draw("svg", { viewBox: `0 0 ${WIDE} ${HIGH + 2 * PAST}`, class: "graph ways" });
	const ends = [PAST, PAST + HIGH].map((y) => draw("path", { class: "grid", d: `M0 ${y}H${WIDE}` }));
	const line = draw("path", { class: "line" });
	const arms = [0, 1].map(() => draw("path", { class: "arm" }));
	const dots = [0, 1].map(() => draw("circle", { r: 5, tabindex: 0, role: "slider" }));
	graph.append(...ends, ...arms, line, ...dots);
	const list = make("div", { className: "ways" });
	const keep = make("button", { type: "button", className: "keep" });
	const element = make("div", { className: "easing" }, make("div", { className: "row" }, name, keep), graph, list);
	/** The four numbers, or null for a curve that has no handles. */
	let four = null;
	let side = "";
	let isOff = false;
	let canKeep = false;
	/** The curve that was kept by the keyboard: its drawing gets the keys once it is there. */
	let wanted = "";
	/** The handle that is dragged, or -1. */
	let held = -1;

	const written = () => four.map((v) => Number(v.toFixed(3))).join(" ");
	function show() {
		line.setAttribute("d", lineOf(four, side, WIDE, HIGH + 2 * PAST, PAST));
		// It keeps its room: the graph must not move under the pointer.
		keep.classList.toggle("none", !canKeep || !four || !!side);
		for (const i of [0, 1]) {
			for (const one of [arms[i], dots[i]]) one.style.display = four ? "" : "none";
			if (!four) continue;
			const [x, y] = [four[2 * i] * WIDE, PAST + (1 - four[2 * i + 1]) * HIGH];
			// One that stands far out is still in the graph, at its edge.
			const seen = cut(y, 5, HIGH + 2 * PAST - 5);
			arms[i].setAttribute("d", `M${i * WIDE} ${PAST + (1 - i) * HIGH}L${x} ${seen}`);
			dots[i].setAttribute("cx", x);
			dots[i].setAttribute("cy", seen);
			dots[i].setAttribute("aria-valuenow", Math.round(four[2 * i] * 100));
			dots[i].setAttribute("aria-valuetext", `${Math.round(four[2 * i] * 100)}, ${Math.round(four[2 * i + 1] * 100)}`);
			dots[i].setAttribute("aria-label", `${name.textContent} ${i + 1}`);
		}
	}
	const at = (event) => {
		const { left, top, width, height } = graph.getBoundingClientRect();
		return [(event.clientX - left) / width, 1 - (((event.clientY - top) / height) * (HIGH + 2 * PAST) - PAST) / HIGH];
	};
	/** Moves a handle. Near the start or the end of the way it stays level with it. */
	function pull(i, x, y) {
		four[2 * i] = cut(x, 0, 1);
		four[2 * i + 1] = cut(y, -FAR, 1 + FAR);
		side = "";
		show();
	}

	graph.addEventListener("pointerdown", (event) => {
		if (event.button !== 0 || isOff || !four) return;
		event.preventDefault();
		const [x, y] = at(event);
		const away = dots.map((dot) => Math.hypot(x * WIDE - dot.getAttribute("cx"), PAST + (1 - y) * HIGH - dot.getAttribute("cy")));
		held = away[0] < away[1] ? 0 : 1;
		// Both can stand on one end of the way: the one of that end.
		if (Math.abs(away[0] - away[1]) < 2) held = x < 0.5 ? 0 : 1;
		graph.setPointerCapture(event.pointerId);
		dots[held].focus({ preventScroll: true });
		pull(held, x, y);
	});
	graph.addEventListener("pointermove", (event) => {
		if (held < 0) return;
		pull(held, ...at(event));
		hold(key, written());
	});
	for (const kind of ["pointerup", "pointercancel"])
		graph.addEventListener(kind, () => {
			if (held < 0) return;
			held = -1;
			settle(key, written());
		});
	graph.addEventListener("keydown", (event) => {
		const i = dots.indexOf(event.target);
		const step = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, STEP], ArrowDown: [0, -STEP] }[event.key];
		if (i < 0 || !step || isOff || event.ctrlKey || event.metaKey || event.altKey) return;
		event.preventDefault();
		event.stopPropagation();
		pull(i, four[2 * i] + step[0], four[2 * i + 1] + step[1]);
		settle(key, written());
	});

	keep.addEventListener("click", ({ detail }) => {
		if (!four || side) return;
		if (!detail) wanted = written();
		settle("keepCurve", written());
	});
	/** Takes one of the person's own away. The next one gets the keys. */
	function drop(button) {
		const next = button.nextElementSibling ?? button.previousElementSibling;
		if (button.contains(document.activeElement)) wanted = next?.dataset.way ?? "";
		settle("dropCurve", button.dataset.way);
	}
	function drawingOf(one) {
		const own = isOwn(one.key);
		const button = make("button", { type: "button" }, draw("svg", { viewBox: "0 0 40 24" }, draw("path", { d: lineOf(handlesOf(one.key), one.key, 40, 24, roomOf(one.key)) })), make("span", { textContent: one.label.replace(/ \(.*/, "") }));
		button.dataset.way = one.key;
		button.dataset.tip = one.label;
		button.ariaLabel = one.label;
		const cross = own && make("span", { className: "away", title: say("Remove", "Hapus") }, sign("close"));
		if (cross) {
			button.append(cross);
			button.setAttribute("aria-keyshortcuts", "Delete");
			button.addEventListener("keydown", (event) => {
				if (event.key !== "Delete" && event.key !== "Backspace") return;
				event.preventDefault();
				event.stopPropagation();
				drop(button);
			});
		}
		button.addEventListener("click", ({ target }) => {
			if (cross && cross.contains(target)) drop(button);
			else if (!isOff) settle(key, one.key);
		});
		return button;
	}

	return {
		element,
		set({ label, items, side: now, handles, on, keeps }) {
			isOff = on === false;
			canKeep = !!keeps && !isOff;
			const word = say("Keep", "Simpan");
			if (keep.textContent !== word) {
				keep.textContent = word;
				keep.dataset.tip = keep.ariaLabel = say("Keep this curve", "Simpan kurva ini");
			}
			if (name.textContent !== label) name.textContent = label;
			graph.setAttribute("aria-label", label);
			const shape = items.map((one) => `${one.key} ${one.label}`).join();
			if (list.dataset.shape !== shape) {
				list.dataset.shape = shape;
				list.replaceChildren(...items.map(drawingOf));
				[...list.children].find(({ dataset }) => wanted && dataset.way === wanted)?.focus();
				wanted = "";
			}
			for (const button of list.children) {
				button.ariaPressed = String(button.dataset.way === now);
				button.ariaDisabled = isOff ? "true" : null;
			}
			if (held >= 0 || isHeld(key)) return;
			side = now;
			four = handles ? handles.split(" ").map(Number) : null;
			show();
		},
	};
}
