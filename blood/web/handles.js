// The handles over the preview: a press takes a clip where it is seen, and dragging moves, sizes and turns what is
// selected. The package `place` does it (place/README.md, "A drag in a host"): it hears the whole way of the pointer each
// time, and says where the clips are and which lines they stopped at (editor/handles.blood).
import { report, send, where } from "./bridge.js";
import { ABOVE, boxesOf, cursorOf, held, isIn, turned } from "./box.js";
import { isBusy, isChanging, onOver } from "./over.js";
import { clipsAt, isDeep, isStill, kindOf, placeOf } from "./placed.js";
import { held as inHand } from "./hands.js";
import { isPosing, onPosing } from "./posing.js";
import { boxAround, cutsOf } from "./stand.js";
import { typeIn } from "./type-in.js";
import { say } from "./words.js";

const SVG = "http://www.w3.org/2000/svg";
/** Points: how far the pointer goes before a press is a drag, how near a line pulls, and the same in degrees for a turn. */
const SLACK = 3;
const PULL = 7;
const PULL_TURN = 4;
/** Two presses on a text within so many milliseconds and points open its words. */
const TWICE = 500;
const BESIDE = 6;
/** A finger shakes more than a mouse, and comes down a second time less exactly. */
const SHAKES = 8;
const NEAR = 24;
/** Turning in 3D: degrees for each point the pointer goes, and the points up or down that do nothing yet, so that a turn to the side stays one. */
const SPIN = 0.5;
const LEVEL = 12;
/** Half as wide as the handle for turning. */
const KNOB = 9;
/** So far around the preview a handle can still be seen and held. */
const MARGIN = 7;
const CORNERS = { "top-left": [-1, -1], "top-right": [1, -1], "bottom-right": [1, 1], "bottom-left": [-1, 1] };
const SIDES = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] };

const draw = (tag, given = {}) => {
	const made = document.createElementNS(SVG, tag);
	for (const [name, value] of Object.entries(given)) made.setAttribute(name, value);
	return made;
};

/** Starts typing in the selected text on the picture, if that can be: `(then, otherwise, second)`, see `typeIn`. */
let typesThere = () => false;
/** The parts beside the preview that are about the selected text or template: `textParts` of chrome.js. */
let textParts = () => [];

/** `player` answers how large texts are drawn and where: `textSizes(clips)`, and draws the one somebody types in: `typeIn`. */
export function showHandles(surface, player) {
	const layer = draw("svg", { id: "handles", "aria-hidden": "true" });
	const lines = draw("g");
	const boxes = draw("g");
	const stem = draw("line", { class: "stem" });
	const sides = Object.keys(SIDES).map((name) => draw("rect", { class: "handle side", "data-handle": name, width: 14, height: 5, rx: 2.5 }));
	const corners = Object.keys(CORNERS).map((name) => draw("circle", { class: "handle", "data-handle": name, r: 4.5 }));
	const turner = draw("g", { class: "handle turner", "data-handle": "turn" });
	turner.append(draw("circle", { r: 8.5 }), draw("path", { d: "M3.4-2.2A4 4 0 1 0 4 .6M3.6-4.6v2.6H1" }));
	const spinner = draw("g", { class: "handle turner", "data-handle": "spin" });
	const spins = draw("title");
	spinner.append(spins, draw("circle", { r: 8.5 }), draw("path", { d: "M4.6-1.4C3.8-2.5 2-3 0-3-2.8-3-5-1.7-5 0S-2.8 3 0 3M0 3l-1.9-1.9M0 3l-1.9 1.9M5 0c0 .9-.6 1.7-1.7 2.3" }));
	const ground = draw("rect", { class: "ground" });
	layer.append(ground, lines, boxes, stem, ...sides, ...corners, turner, spinner);
	layer.style.display = "none";
	// Said as soon as it is so, and not first by an export.
	const outside = Object.assign(document.createElement("div"), { id: "outside", role: "status", hidden: true });
	document.body.append(layer, outside);

	let answer = "";
	let state = null;
	/** Where the preview is: `[left, top, width, height]`, or null. */
	let room = null;
	/** A 3D scene has handles of its own (scene-hands.js). */
	let isAway = false;
	/** How much of it its card cuts off. */
	let cuts = [0, 0, 0, 0];
	let shown = null;
	/** The press: `{ id, x, y, handle, start, isDrag, ids, more, touch }`. `start` is the box of the clip then. With two fingers also `second`, how far they were `apart`, and whether that `sizes` already. */
	let press = null;
	let next = 0;
	let last = "";
	/** The handle for turning is under the box. */
	let isUnder = false;
	/** The last press without a drag: `{ x, y, at }`. */
	let before = null;

	const frameSize = () => {
		const { width, height } = report();
		return [width, height];
	};
	/** The place of the pointer in pixels of the frame, from its middle. */
	const at = (event) => {
		const [left, top, width, height] = room;
		const [wide, high] = frameSize();
		return [((event.clientX - left) / width - 0.5) * wide, ((event.clientY - top) / height - 0.5) * high];
	};

	/** A text that goes over the edge of the frame has another colour, and a line over the preview that says so. */
	function sayOutside(isOut) {
		layer.classList.toggle("outside", isOut);
		outside.hidden = !isOut;
		if (!isOut) return;
		const words = say("Part of this text is outside the frame", "Sebagian teks ini di luar frame");
		if (outside.textContent !== words) outside.textContent = words;
		const [left, top, width] = room;
		Object.assign(outside.style, { left: `${left + width / 2}px`, top: `${top + cuts[0] + 8}px`, maxWidth: `${width - 16}px` });
	}

	/** Lays the box, the handles and the lines over the preview. */
	function lay() {
		const isOn = !!room && !isBusy() && !isAway;
		const now = isOn ? [answer, room, cuts, state.width, state.height, state.playing, isChanging(), isPosing(), !!press?.isDrag].join() : "";
		if (now === last) return;
		last = now;
		layer.style.display = isOn ? "" : "none";
		if (!isOn) return void (outside.hidden = true);
		const [left, top, width, height] = room;
		const [wide, high] = [width + 2 * MARGIN, height + 2 * MARGIN];
		Object.assign(layer.style, { left: `${left - MARGIN}px`, top: `${top - MARGIN}px`, width: `${wide}px`, height: `${high}px`, clipPath: cuts.some(Boolean) ? `inset(${cuts.map((cut) => `${cut && cut + MARGIN}px`).join(" ")})` : "" });
		layer.setAttribute("viewBox", `${-MARGIN} ${-MARGIN} ${wide} ${high}`);
		ground.setAttribute("width", width);
		ground.setAttribute("height", height);
		const frame = [state.width, state.height];
		const scale = width / frame[0];
		const on = ([x, y]) => [width / 2 + x * scale, height / 2 + y * scale];
		const list = state.playing || isChanging() || isPosing() ? [] : boxesOf(answer, frame);
		const cornersOf = ({ x, y, width: w, height: h, turn }) =>
			Object.values(CORNERS).map(([right, down]) => {
				const [dx, dy] = turned([(right * w) / 2, (down * h) / 2], turn);
				return on([x + dx, y + dy]);
			});
		boxes.replaceChildren(...list.map((one) => draw("polygon", { class: "box", points: cornersOf(one).map((point) => point.map((v) => v.toFixed(1)).join()).join(" ") })));
		shown = list.length === 1 ? list[0] : around(list, cornersOf, on, scale);
		const kind = list.length === 1 ? kindOf(list[0].clip) : null;
		for (const one of [...sides, ...corners, turner, stem, spinner]) one.style.display = shown ? "" : "none";
		lines.replaceChildren();
		if (!shown) return sayOutside(false);
		const [halfWide, halfHigh] = [(shown.width * scale) / 2, (shown.height * scale) / 2];
		const middle = on([shown.x, shown.y]);
		const spot = (dx, dy) => {
			const [x, y] = turned([dx, dy], shown.turn);
			return [middle[0] + x, middle[1] + y];
		};
		const put = (element, [x, y], more = "") => element.setAttribute("transform", `translate(${x.toFixed(1)} ${y.toFixed(1)})${more}`);
		corners.forEach((corner, i) => {
			const [right, down] = Object.values(CORNERS)[i];
			put(corner, spot(right * halfWide, down * halfHigh));
			corner.style.cursor = cursorOf(right, down, shown.turn);
		});
		// The sides stretch. A text is made wider in its own settings, and a small box has room for its corners only.
		sides.forEach((side, i) => {
			const [right, down] = Object.values(SIDES)[i];
			const room = right ? halfHigh : halfWide;
			side.style.display = list.length === 1 && kind !== "text" && room > 20 ? "" : "none";
			put(side, spot(right * halfWide, down * halfHigh), ` rotate(${(shown.turn + (right ? 90 : 0)).toFixed(2)}) translate(-7 -2.5)`);
			side.style.cursor = cursorOf(right, down, shown.turn);
		});
		const hasSpinner = list.length === 1 && isDeep(list[0].clip);
		// Over the box, or under it where that would put the handle on what it turns. A drag that is on its way keeps its side.
		const under = halfHigh + ABOVE * (hasSpinner ? 2 : 1);
		const isFree = (reach) => {
			const [x, y] = held(spot(0, reach), [width, height]);
			return x >= 0 && y >= 0 && x <= width && y <= height && !coversBox([x, y], middle, halfWide, halfHigh, shown.turn);
		};
		sayOutside(list.length === 1 && isStill(list[0].clip) && cornersOf(list[0]).some(([x, y]) => x < -1 || y < -1 || x > width + 1 || y > height + 1));
		if (!press?.isDrag) isUnder = !isFree(-halfHigh - ABOVE) && isFree(under);
		const reach = isUnder ? under : -halfHigh - ABOVE;
		const edge = spot(0, isUnder ? halfHigh : -halfHigh);
		const handle = held(spot(0, reach), [width, height], press?.touch);
		put(turner, handle);
		turner.style.display = press?.isDrag && press.handle !== "turn" ? "none" : "";
		stem.style.display = turner.style.display;
		// Under it, for what stands in 3D.
		spinner.style.display = hasSpinner && (!press?.isDrag || press.handle === "spin") ? "" : "none";
		spins.textContent = say("Turn in 3D", "Putar 3D");
		put(spinner, held(spot(0, halfHigh + ABOVE), [width, height], press?.touch));
		for (const [name, value] of Object.entries({ x1: edge[0], y1: edge[1], x2: handle[0], y2: handle[1] })) stem.setAttribute(name, value.toFixed(1));
		if (!press?.isDrag) return;
		for (const { vertical, horizontal } of JSON.parse(answer || "{}").got?.lines ?? []) {
			const [x, y] = on([vertical ?? 0, horizontal ?? 0]).map((v) => v.toFixed(1));
			lines.append(draw("line", vertical === undefined ? { x1: 0, x2: width, y1: y, y2: y } : { x1: x, x2: x, y1: 0, y2: height }));
		}
	}

	function drag(event, isHeld) {
		const { handle, start } = press;
		// The preview may have got another size since the press: both places are read in the one it has now.
		const from = at({ clientX: press.x, clientY: press.y });
		const to = at(event);
		const reach = (PULL * frameSize()[0]) / room[2];
		const near = event.ctrlKey || event.metaKey ? {} : { snap: Math.round(reach * 100) / 100, others: true };
		let does = "drag";
		let fields = { from, to, ...(event.shiftKey && { line: true }), ...near };
		if (handle === "spin") {
			const [aside, over] = [event.clientX - press.x, event.clientY - press.y];
			does = "scene-spin";
			fields = { spin: [aside, Math.sign(over) * Math.max(0, Math.abs(over) - LEVEL)].map((points) => Math.round(points * SPIN * 10) / 10 + 0) };
		} else if (handle === "turn") {
			does = "turn";
			fields = { from, to, ...(near.snap && { snap: PULL_TURN }) };
		} else if (handle) {
			does = "resize";
			// As if the pointer had taken the corner itself, else the size jumps when it lies on its middle.
			const [right, down] = CORNERS[handle] ?? SIDES[handle];
			const [dx, dy] = turned([(right * start.width) / 2, (down * start.height) / 2], start.turn);
			const corner = [start.x + dx, start.y + dy];
			fields = { handle, from: corner, to: [corner[0] + to[0] - from[0], corner[1] + to[1] - from[1]], ...near };
		}
		send({ kind: "hold", does, fields: JSON.stringify(fields), held: isHeld });
	}
	const stop = () => {
		cancelAnimationFrame(next);
		next = 0;
	};
	/** Two fingers size what is selected around its middle, as far as they go apart. */
	function pinch(isHeld) {
		const { apart, second, now } = press;
		const reach = Math.hypot(now.clientX - second.x, now.clientY - second.y);
		// Two that only lie there change nothing.
		if (!press.sizes && Math.abs(reach - apart) < SHAKES) return;
		press.sizes = true;
		send({ kind: "hold", does: "resize", fields: JSON.stringify({ times: reach / apart }), held: isHeld });
	}
	/** A second finger. What the first one did so far is taken back. */
	function takeSecond(event) {
		const now = press.now ?? { clientX: press.x, clientY: press.y };
		const apart = Math.hypot(event.clientX - now.clientX, event.clientY - now.clientY);
		if (press.second || press.handle || (!press.isOwn && !press.ids.length) || apart < 20) return;
		stop();
		if (press.isDrag) send({ kind: "hold", does: "", fields: "", held: false });
		if (report().playing) send({ kind: "pause" });
		Object.assign(press, { second: { id: event.pointerId, x: event.clientX, y: event.clientY }, apart, now: { clientX: now.clientX, clientY: now.clientY }, isDrag: true });
		layer.setPointerCapture(event.pointerId);
	}
	const moveOn = () =>
		(next ||= requestAnimationFrame(() => {
			next = 0;
			if (press?.isDrag) press.second ? pinch(true) : drag(press.now, true);
		}));

	const down = (event) => {
		if (event.button !== 0 || press || !room) return;
		event.preventDefault();
		surface.focus({ preventScroll: true });
		const from = at(event);
		const handle = event.target.closest(".handle")?.dataset.handle ?? "";
		const more = event.shiftKey || event.ctrlKey || event.metaKey;
		const ids = handle ? [] : clipsAt(from, player.textSizes);
		// What is selected is taken, also when something else lies on top of it.
		const isOwn = !handle && !more && boxesOf(answer, frameSize()).some((box) => isIn(from, box));
		if (!handle && !isOwn) send({ kind: "pickIn", clips: ids, more });
		press = { x: event.clientX, y: event.clientY, handle, ids, isOwn, more, isDrag: false, start: shown, touch: event.pointerType === "touch", id: event.pointerId };
		layer.setPointerCapture(event.pointerId);
	};
	layer.addEventListener("pointerdown", down);
	// It counts beside the picture too, above the row under it: of a phone's width an upright film has less than half.
	window.addEventListener(
		"pointerdown",
		(event) => {
			if (!press?.touch || event.pointerType !== "touch" || !room) return;
			const [picture, stage] = [boxAround(["preview"]), boxAround(["preview", "player"])];
			if (!picture || event.clientX < stage[0] || event.clientX > stage[0] + stage[2] || event.clientY < picture[1] - MARGIN || event.clientY > picture[1] + picture[3] + MARGIN) return;
			event.preventDefault();
			event.stopImmediatePropagation();
			takeSecond(event);
		},
		true,
	);
	typesThere = (then, otherwise, second) => {
		const [clip, ...more] = where().picked ?? [];
		// Letters with a thickness turn and lie in space: those are written beside the preview.
		if (!clip || more.length || isAway || !player.takesTyping || kindOf(clip) !== "text" || isDeep(clip)) return false;
		typeIn(clip, { player, surface, words: () => textParts().find(({ kind, key }) => kind === "lines" && key === "words") ?? null, second, elsewhere: down, then, otherwise });
		return true;
	};
	layer.addEventListener("pointermove", (event) => {
		if (!press) return;
		if (press.second) {
			if (event.pointerId === press.second.id) Object.assign(press.second, { x: event.clientX, y: event.clientY });
			else if (event.pointerId === press.id) press.now = { clientX: event.clientX, clientY: event.clientY };
			return void moveOn();
		}
		if (event.pointerId !== press.id) return;
		if (!press.isDrag) {
			if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < (press.touch ? SHAKES : SLACK)) return;
			// Nothing was there to be taken.
			if (press.more || (!press.handle && !press.isOwn && !press.ids.length)) return;
			if (report().playing) send({ kind: "pause" });
			press.isDrag = true;
		}
		// No more than the screen shows.
		press.now = event;
		moveOn();
	});
	layer.addEventListener("pointerup", (event) => {
		if (!press || (event.pointerId !== press.id && event.pointerId !== press.second?.id)) return;
		stop();
		const was = press;
		// The first finger that is lifted ends it, as the other one would only pull.
		if (was.second) pinch(false);
		else if (was.isDrag) drag(event, false);
		press = null;
		last = "";
		// A press without a drag goes to what lies on top.
		if (!was.isDrag && was.isOwn) send({ kind: "pickIn", clips: was.ids, more: false });
		lay();
		// Twice on a text: it is typed in there. They are counted here, as the browser makes no double press of two
		// when the box that was pressed is drawn anew in between.
		const isSecond = before && event.timeStamp - before.at < TWICE && Math.hypot(event.clientX - before.x, event.clientY - before.y) < (was.touch ? NEAR : BESIDE);
		const counts = !was.isDrag && !was.handle && !was.more;
		// A third one soon after opens them again: its press took the keys back to the timeline.
		before = counts ? { x: event.clientX, y: event.clientY, at: event.timeStamp } : null;
		if (!counts || !isSecond) return;
		const kind = kindOf(was.ids[0]);
		if (kind === "text") {
			// One of a group is meant alone.
			if (where().picked?.length > 1) send({ kind: "alone", clip: was.ids[0] });
			openWords(undefined, before);
		}
		else if (kind === "scene") openField(placeOf(was.ids[0]), at(event));
	});
	function giveUp() {
		if (!press) return;
		stop();
		if (press.isDrag) send({ kind: "hold", does: "", fields: "", held: false });
		press = null;
		last = "";
		lay();
	}
	layer.addEventListener("pointercancel", giveUp);
	window.addEventListener(
		"keydown",
		(event) => {
			if (event.key !== "Escape" || !press) return;
			event.preventDefault();
			event.stopImmediatePropagation();
			giveUp();
		},
		true,
	);
	// The menu of what is selected there, else of what lies on top.
	layer.addEventListener("contextmenu", (event) => {
		event.preventDefault();
		if (press || !room) return;
		const from = at(event);
		const own = boxesOf(answer, frameSize()).filter((box) => isIn(from, box));
		const { left, top } = surface.getBoundingClientRect();
		send({ kind: "menuIn", clips: [...own.map(({ clip }) => clip), ...clipsAt(from, player.textSizes)], x: event.clientX - left, y: event.clientY - top });
	});
	onOver(lay);
	onPosing(lay);
	return {
		/** An answer of `place` that says where the selected clips are. `away`: whether a 3D scene is open. `parts()`: see `textParts`. */
		show(now, away, parts) {
			answer = now;
			isAway = away;
			textParts = parts;
		},
		/** After every frame, with the place the interface has for the preview, and where the interface is on the page. */
		draw(now, slot, { left, top }) {
			state = now;
			room = null;
			if (slot?.visible && slot.rect[2] > 0) {
				const [x, y, width, height] = slot.rect;
				room = [x + left, y + top, width, height];
				cuts = cutsOf(slot);
			}
			lay();
		},
	};
}

/**
 * The words of the selected text, to write in: on the picture, or beside it where that can't be. `then` gets their field, or
 * nothing when there is none. `second` is the second press on the text that asked for it.
 */
export function openWords(then = () => {}, second = null) {
	const beside = (typed = "") =>
		openBeside(() => document.querySelector("#settings textarea"), (field) => {
			if (field && typed) {
				field.setRangeText(typed, 0, field.value.length, "end");
				field.dispatchEvent(new Event("input", { bubbles: true }));
			}
			then(field);
		});
	if (!typesThere(then, beside, second)) return beside();
	// Its panel has the same words. On a phone it would lie over the timeline.
	if (!inHand().phone) send({ kind: "press", part: "title", key: "text" });
}

/** The field for a text of a template that is pressed twice at `[x, y]`, a place of the film in its pixels from the middle. A compound clip without one stays as it is. */
function openField(place, [x, y]) {
	if (!place?.texts.length || !textParts().some(({ kind, key }) => kind === "lines" && key.startsWith("field:"))) return;
	const { width, height } = report();
	const spot = place.of(0.5 + x / width, 0.5 + y / height);
	const off = ({ at: [left, top] }) => Math.hypot(left - spot[0], top - spot[1]);
	const { says } = place.texts.toSorted((a, b) => off(a) - off(b))[0];
	const fields = () => [...document.querySelectorAll('#settings [data-key^="field:"] textarea')];
	openBeside(() => fields().find(({ value }) => value === says) ?? fields()[0], () => {});
}

/** The settings of a text, with the keys in the field that `find` answers. */
function openBeside(find, then) {
	send({ kind: "press", part: "title", key: "text" });
	// The panel of a text that was selected only now comes with one of the next frames.
	let left = 20;
	const look = () => {
		const field = find();
		if (!field && left-- > 0) return requestAnimationFrame(look);
		field?.focus();
		field?.select();
		then(field);
	};
	requestAnimationFrame(look);
}

/** Whether a handle at this place lies on the box, or so near that a press on one is a press on the other. */
function coversBox([x, y], [midX, midY], halfWide, halfHigh, turn) {
	const [dx, dy] = turned([x - midX, y - midY], -turn);
	return Math.abs(dx) < halfWide + KNOB && Math.abs(dy) < halfHigh + KNOB;
}

/** The box around several clips, or null. */
function around(list, cornersOf, on, scale) {
	if (list.length < 2) return null;
	const [zeroX, zeroY] = on([0, 0]);
	const points = list.flatMap(cornersOf).map(([x, y]) => [(x - zeroX) / scale, (y - zeroY) / scale]);
	const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
	const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
	return { x: (left + right) / 2, y: (top + bottom) / 2, width: right - left, height: bottom - top, turn: 0 };
}
