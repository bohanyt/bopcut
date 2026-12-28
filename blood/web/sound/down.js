// How much an effect turns the sound down while it plays: the part `meter` of a panel (contracts/features.md).
import { watchEffects } from "./ear.js";

/** The bar is full at so many decibels. */
const MOST = 36;
/** It comes back this fast, in decibels a second, so that a short hit can be seen. */
const BACK = 30;
/** Without news for this long, in milliseconds, nothing plays. */
const QUIET = 300;

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};

export const downText = (decibels) => (decibels < 0.05 ? "0 dB" : `-${decibels.toFixed(1)} dB`);

export function downPart() {
	const name = make("span", { className: "name" });
	const bar = make("i");
	const value = make("span", { className: "value" });
	const track = make("span", {}, bar);
	Object.assign(track.style, { display: "block", height: "6px", borderRadius: "3px", overflow: "hidden", background: "var(--field)" });
	// It grows from the right: the sound goes down.
	Object.assign(bar.style, { display: "block", height: "100%", marginInlineStart: "auto", width: "0", background: "var(--accent)" });
	Object.assign(value.style, { minWidth: "56px", textAlign: "end", fontVariantNumeric: "tabular-nums", gridColumn: "3 / -1" });
	const element = make("div", { className: "row down", role: "meter", ariaValueMin: "0", ariaValueMax: String(MOST) }, name, track, value);
	let part = {};
	let down = 0;
	let at = 0;
	let timer = 0;
	const draw = () => {
		bar.style.width = `${Math.min(100, (100 * down) / MOST).toFixed(1)}%`;
		value.textContent = downText(down);
		element.ariaValueNow = down.toFixed(1);
		element.ariaValueText = value.textContent;
	};
	watchEffects({
		element,
		of: () => (part.clip ? ["clip", part.clip] : ["track", part.track]),
		heard(values) {
			const now = performance.now();
			down = Math.max(0, -(values[part.effect]?.down ?? 0), down - (BACK * Math.min(200, now - at)) / 1000);
			at = now;
			draw();
			clearTimeout(timer);
			timer = setTimeout(() => {
				down = 0;
				draw();
			}, QUIET);
		},
	});
	draw();
	return {
		element,
		set(next) {
			part = next;
			name.textContent = next.label;
			element.ariaLabel = next.label;
		},
	};
}
