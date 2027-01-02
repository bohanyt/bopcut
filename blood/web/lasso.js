// The box that is pulled over the empty part of the timeline (editor/lasso.blood). The interface hears of the pointer once
// for each picture of the screen, and past the host, as while it scrolls (quick.js): the host moves the button of every
// clip in each of its steps, and a box is pulled over hundreds. While the pointer rests at an edge the tracks go on under
// the box. A finger that pulls one is told of in touch.js.
import { onFrame, ready } from "./bridge.js";
import { positionIn } from "./pointer.js";
import { sendQuick } from "./quick.js";

/** `box` of the report: the tracks go along under the box. */
const GOES_ON = 2;

export function pullBoxes(surface) {
	let box = 0;
	/** Where the pointer is, and the time of the picture before, both while there is a box. */
	let at = null;
	let before = 0;
	let next = 0;
	const step = (now) => {
		next = 0;
		if (!box || !at || !ready()) return;
		const ms = before ? Math.min(50, now - before) : 0;
		before = now;
		sendQuick({ kind: "lasso", x: at[0], y: at[1], ms });
	};
	const go = () => {
		next ||= requestAnimationFrame(step);
	};
	onFrame(({ state }) => {
		box = state.box;
		if (box !== GOES_ON) before = 0;
		if (!box) at = null;
		else if (at && box === GOES_ON) go();
	});
	document.addEventListener(
		"pointermove",
		(event) => {
			if (!box || !event.isPrimary) return;
			event.stopImmediatePropagation();
			at = positionIn(surface, event);
			go();
		},
		true,
	);
}
