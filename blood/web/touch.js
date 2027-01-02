// Fingers on the timeline. One that goes along pulls the film under the playhead, or the tracks up and down; one that
// lies still takes the clip under it up; the handles of the selected clip trim it at once, and its knob is pulled up and
// down for its volume; two change the zoom. A short
// press is given to the host as a press of the pointer, so it does what a click does. What was held when the system
// takes the fingers away, or a third one comes, is put back (editor/touch.blood).
import { inject, onFrame, ready, report, send, wake } from "./bridge.js";
import { held } from "./hands.js";
import { sendQuick } from "./quick.js";
import { EV } from "./ui/abi.js";

/** The rooms of editor/touch.blood. */
const ROOMS = { 15: "ruler", 16: "lanes", 17: "start", 18: "end", 22: "loud" };
const RIGHT_BUTTON = 1 << 16;
/** Points a finger moves by without meaning it, and milliseconds until a still one has taken hold. */
const SLACK = 8;
const HOLD = 420;
/** Between two steps of the zoom the fingers go apart by this factor. */
const APART = 1.15;
/** This near to the sides of the tracks a held clip pulls the film along, at most so many points in a millisecond. */
const EDGE = 40;
const PULL = 0.5;
/** Points in a millisecond from which the film runs on when it is let go, and by which it has stopped; it slows down over so long. */
const RUNS = 0.25;
const STOPS = 0.03;
const SLOWS = 280;

export function feelTimeline(surface) {
	const rooms = {};
	onFrame(({ surfaces }) => {
		for (const name of Object.values(ROOMS)) rooms[name] = null;
		for (const { slotId, visible, rect } of surfaces) if (ROOMS[slotId] && visible) rooms[ROOMS[slotId]] = rect;
	});
	/** The fingers that are down, by number: `[x, y]` in the surface. */
	const fingers = new Map();
	/** What they do: "" nothing yet, "along", "down", "hold", "end" (of a clip), "loud" (its volume), "zoom", or "over" until all are lifted. */
	let does = "";
	let from = null;
	let last = null;
	let speed = 0;
	let hasMoved = false;
	let apart = 0;
	let timer = 0;
	let next = 0;
	/** Where the finger is that was not told yet. */
	let told = null;

	const holds = (what) => what === "hold" || what === "end" || what === "loud";
	const pointOf = (event) => {
		const box = surface.getBoundingClientRect();
		return [event.clientX - box.left, event.clientY - box.top];
	};
	const isIn = (rect, [x, y]) => !!rect && x >= rect[0] && x < rect[0] + rect[2] && y >= rect[1] && y < rect[1] + rect[3];
	const finger = (what, [x, y]) => send({ kind: "finger", does: what, x, y });
	/** A press of the pointer at a point, with this button. */
	const click = ([x, y], button = 0) => {
		const at = [Math.round(x * 16), Math.round(y * 16)];
		inject(EV.down, button, ...at);
		inject(EV.up, button, ...at);
	};
	const between = () => {
		const [a, b] = [...fingers.values()];
		return Math.hypot(a[0] - b[0], a[1] - b[1]);
	};
	const rest = () => {
		clearTimeout(timer);
		cancelAnimationFrame(next);
		next = 0;
		told = null;
	};

	/** Ends what is going on. `stays`: as it is now, else as it was. */
	function end(stays, lets = "drop") {
		const was = does;
		// Where it was let go, if that was not told yet.
		const to = stays && holds(was) && told;
		rest();
		if (to) finger("move", (last = to));
		does = "over";
		if (was === "along") send({ kind: "slid", stays });
		else if (holds(was)) finger(stays ? lets : "leave", last);
		else if (was === "down") wake();
	}

	/** One step for each picture of the screen, however often a finger is told of. */
	function follow() {
		next ||= requestAnimationFrame((now) => {
			next = 0;
			if (!ready()) return;
			if (does === "along" || does === "down") {
				if (!told) return;
				const [dx, dy] = [last[0] - told[0], last[1] - told[1]];
				told = null;
				last = [last[0] - dx, last[1] - dy];
				sendQuick({ kind: "slide", dx: does === "along" ? dx : 0, dy: does === "down" ? dy : 0 });
			} else if (holds(does)) {
				const lanes = rooms.lanes;
				if (told) last = told;
				// A box over empty ground: the interface knows where its edges pull (editor/lasso.blood).
				if (report()?.box) {
					if (!hasMoved) return;
					sendQuick({ kind: "lasso", x: last[0], y: last[1], ms: follow.at ? now - follow.at : 0 });
					told = null;
					follow.at = report()?.box === 2 ? now : 0;
					if (follow.at) follow();
					return;
				}
				let by = lanes && hasMoved && does !== "loud" ? edge(last[0] - lanes[0], lanes[2]) : 0;
				// Only for a finger that went there, not for one that began there.
				if (by * (last[0] - from[0]) <= 0) by = 0;
				if (by) {
					const passed = Math.min(50, follow.at ? now - follow.at : 16);
					sendQuick({ kind: "slide", dx: by * passed, dy: 0 });
				}
				follow.at = by ? now : 0;
				if (told || by) sendQuick({ kind: "finger", does: "move", x: last[0], y: last[1] });
				told = null;
				if (by) follow();
			}
		});
	}
	/** How fast the film is pulled along for a clip that is held near a side: from -PULL to PULL. */
	function edge(x, width) {
		if (x < EDGE) return (-PULL * Math.min(EDGE, EDGE - x)) / EDGE;
		if (x > width - EDGE) return (PULL * Math.min(EDGE, x - width + EDGE)) / EDGE;
		return 0;
	}

	/** Let go while it moves, the film runs on and slows down. */
	function runOn() {
		does = "runs";
		let before = performance.now();
		let at = report()?.playhead;
		let still = 0;
		const run = (now) => {
			next = 0;
			if (does !== "runs" || !ready()) return;
			const passed = Math.max(0, now - before);
			before = now;
			sendQuick({ kind: "slide", dx: speed * passed, dy: 0 });
			speed *= Math.exp(-passed / SLOWS);
			// At its start or its end it goes no further.
			const there = report()?.playhead;
			still = there === at ? still + 1 : 0;
			at = there;
			if (Math.abs(speed) > STOPS && still < 8) next = requestAnimationFrame(run);
			else stopRunning();
		};
		next = requestAnimationFrame(run);
	}
	function stopRunning() {
		rest();
		does = "";
		send({ kind: "slid", stays: true });
	}

	function takeHold() {
		if (does !== "" || fingers.size !== 1) return;
		does = "hold";
		hasMoved = false;
		finger("take", from);
		navigator.vibrate?.(12);
	}

	/** One step of a finger that goes along. */
	function goes(event) {
		const passed = event.timeStamp - follow.time;
		if (!(passed > 0)) return;
		const [x] = pointOf(event);
		speed = 0.6 * speed + (0.4 * (follow.x - x)) / passed;
		[follow.time, follow.x] = [event.timeStamp, x];
	}

	const mine = (event) => event.pointerType === "touch" && held().fingers;
	const quiet = (event) => {
		event.preventDefault();
		event.stopImmediatePropagation();
	};

	document.addEventListener(
		"pointerdown",
		(event) => {
			if (!mine(event) || !surface.contains(event.target)) return;
			const at = pointOf(event);
			// A second finger counts wherever it comes down.
			if (!fingers.size && ![rooms.ruler, rooms.lanes, rooms.start, rooms.end].some((room) => isIn(room, at))) return;
			quiet(event);
			if (!ready()) return;
			surface.setPointerCapture(event.pointerId);
			fingers.set(event.pointerId, at);
			if (fingers.size === 1) {
				if (does === "runs") stopRunning();
				rest();
				surface.focus({ preventScroll: true });
				from = last = at;
				speed = 0;
				[follow.time, follow.x] = [event.timeStamp, at[0]];
				hasMoved = false;
				does = "";
				const side = ["start", "end"].find((name) => isIn(rooms[name], at));
				if (side) {
					does = "end";
					finger(side, at);
				} else timer = setTimeout(takeHold, HOLD);
			} else if (fingers.size === 2 && does !== "over") {
				// A time that was reached stays; what was held goes back.
				end(does === "along" || does === "down");
				does = "zoom";
				apart = between();
			} else if (fingers.size > 2) end(false);
		},
		true,
	);

	document.addEventListener(
		"pointermove",
		(event) => {
			if (!fingers.has(event.pointerId)) return;
			quiet(event);
			const at = pointOf(event);
			fingers.set(event.pointerId, at);
			if (does === "zoom") {
				const now = between();
				const ratio = now / Math.max(apart, 1);
				if (ratio < APART && ratio > 1 / APART) return;
				apart = now;
				return void send({ kind: "pinch", closer: ratio > 1 });
			}
			if (does === "over" || fingers.size > 1) return;
			// A page that is held up gets many steps of a quick finger as one: its speed is in all of them.
			if (does === "" || does === "along") {
				const steps = event.getCoalescedEvents?.() ?? [];
				for (const step of steps.length ? steps : [event]) goes(step);
			}
			const [dx, dy] = [at[0] - from[0], at[1] - from[1]];
			if (does === "") {
				if (Math.hypot(dx, dy) < SLACK) return;
				clearTimeout(timer);
				// A fine trim from the menu of a clip: the next drag is it (editor/fine.blood).
				if (document.body.dataset.hand !== "select" && isIn(rooms.lanes, from)) {
					takeHold();
					hasMoved = true;
					told = at;
					return follow();
				}
				if (isIn(rooms.loud, from) && Math.abs(dy) > Math.abs(dx)) {
					does = "loud";
					hasMoved = true;
					last = at;
					return finger("loud", at);
				}
				does = Math.abs(dx) >= Math.abs(dy) ? "along" : "down";
				// It begins where it is now, without a jump.
				last = at;
				return;
			}
			if (Math.hypot(dx, dy) >= SLACK) hasMoved = true;
			// An edge or a clip that is only touched stays where it is.
			if (holds(does) && !hasMoved) return;
			told = at;
			follow();
		},
		true,
	);

	document.addEventListener(
		"pointerup",
		(event) => {
			if (!fingers.has(event.pointerId)) return;
			quiet(event);
			fingers.delete(event.pointerId);
			if (fingers.size) {
				if (does === "zoom") does = "over";
				return;
			}
			if (does === "") {
				rest();
				click(from);
			} else if (does === "along" && Math.abs(speed) > RUNS && event.timeStamp - follow.time < 60 && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
				rest();
				runOn();
				return;
			} else if (does === "hold" && !hasMoved) {
				// It lay still: what can be done with it.
				end(true, "rest");
				click(from, RIGHT_BUTTON);
			} else if (does !== "over" && does !== "zoom") end(true);
			does = "";
		},
		true,
	);

	const cut = (event) => {
		if (!fingers.has(event.pointerId)) return;
		event.stopImmediatePropagation();
		fingers.delete(event.pointerId);
		if (does !== "over") end(false);
		if (!fingers.size) does = "";
	};
	document.addEventListener("pointercancel", cut, true);
	document.addEventListener("lostpointercapture", cut, true);
	// A call, or another app in front.
	document.addEventListener("visibilitychange", () => {
		if (!document.hidden) return;
		if (does === "runs") return stopRunning();
		if (fingers.size && does !== "over") end(false);
		fingers.clear();
		does = "";
	});
	// The browser's own long press would press a second time.
	document.addEventListener("contextmenu", (event) => held().fingers && fingers.size && quiet(event), true);
}
