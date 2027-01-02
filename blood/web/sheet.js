// The sheet of a phone: the bin or the settings over the timeline (editor/phone.blood keeps the room for it). Here it is
// pulled down and away by its top. Its close button is a part like any other, and a press beside it is the interface's.
import { held } from "./hands.js";

/** Points: less is a press, and from so many on, or as fast as this in a millisecond, the sheet goes. */
const SLACK = 8;
const FAR = 70;
const FAST = 0.5;

/** `tops` are the elements it is held by. `isOpen()` says whether there is a sheet, and `close()` shuts it. */
export function pullSheet(tops, isOpen, close) {
	let press = null;
	const lie = (by) => document.body.style.setProperty("--pulled", by ? `${Math.round(by)}px` : "");
	const giveUp = (event) => {
		if (event.pointerId !== press?.pointer) return;
		press = null;
		lie(0);
	};
	for (const top of tops) {
		top.addEventListener("pointerdown", (event) => {
			if (press || !event.isPrimary || event.button || !isOpen()) return;
			press = { pointer: event.pointerId, y: event.clientY, at: event.timeStamp, last: event.clientY, speed: 0, isDrag: false };
		});
		top.addEventListener("pointermove", (event) => {
			if (event.pointerId !== press?.pointer) return;
			const by = event.clientY - press.y;
			if (!press.isDrag) {
				if (by < SLACK) return;
				press.isDrag = true;
				top.setPointerCapture(event.pointerId);
			}
			press.speed = (event.clientY - press.last) / Math.max(1, event.timeStamp - press.at);
			press.last = event.clientY;
			press.at = event.timeStamp;
			lie(Math.max(0, by));
		});
		top.addEventListener("pointerup", (event) => {
			if (event.pointerId !== press?.pointer) return;
			const { isDrag, y, speed } = press;
			const goes = isDrag && (event.clientY - y > FAR || speed > FAST);
			press = null;
			// It goes from where it is: the interface takes its room away with the next frame.
			if (goes) close();
			lie(0);
		});
		for (const lost of ["pointercancel", "lostpointercapture"]) top.addEventListener(lost, giveUp);
	}
}

/**
 * The way back of a phone or a tablet (a button or a swipe) shuts what was opened last in place of leaving the page, where
 * the browser can tell. Answers what hears whether it is open. Under a mouse nothing is asked of the browser.
 */
export function goBack(close) {
	let watcher = null;
	return (isOpen) => {
		if (!window.CloseWatcher || isOpen === !!watcher || (isOpen && !held().fingers)) return;
		if (!isOpen) {
			const was = watcher;
			watcher = null;
			return was.destroy();
		}
		const mine = (watcher = new CloseWatcher());
		mine.onclose = () => {
			if (watcher !== mine) return;
			watcher = null;
			close();
		};
	};
}
