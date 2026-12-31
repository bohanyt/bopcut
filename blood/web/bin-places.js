// The signs at the left of the bin in a style with cards: a few places, and over the panel the names of what is in one.
// A name is a tab of the interface, or a part of its panel: the texts, the templates and the captions are one panel there.
import { say } from "./words.js";

/** The features of each place, with the sign of the first unless it has its own. */
const PLACES = [["media", "shapes", "model"], ["text"], ["sound"], ["looks"], ["moments", "scenes"]];
const SIGNS = { moments: "ai" };
/** The parts of a panel that are shown one at a time. The first is what no other one takes. */
const SPLITS = {
	text: [
		{ part: "", name: () => say("Text", "Teks") },
		{ part: "templates", name: () => say("Templates", "Template"), from: ["mine"], keys: /^(saveTemplate$|template:|forget-template:)/ },
		{ part: "captions", name: () => say("Captions", "Caption"), from: ["captions"], keys: /^fillers$/ },
	],
	looks: [
		{ part: "", name: () => say("Effects", "Efek") },
		{ part: "cuts", name: () => say("Transitions", "Transisi"), from: ["cuts"], keys: /^cut:/ },
	],
};

/** Which part of a split panel takes each of its parts. A title takes what comes after it, up to the next one. */
function partsOf(split, parts) {
	let under = "";
	return parts.map((one) => {
		if (one.kind === "text" && one.side === "title") under = split.find(({ from }) => from?.includes(one.key))?.part ?? "";
		else if (one.kind === "more") under = "";
		return split.find(({ keys }) => keys?.test(one.key))?.part ?? under;
	});
}

/**
 * `press(key)` opens a tab of the interface, `again()` shows the panel anew. Answers `{ box, rail, show, only, turnTo }`.
 */
export function binPlaces(press, again) {
	const box = document.createElement("div");
	box.id = "bin-places";
	box.setAttribute("role", "tablist");
	box.hidden = true;
	/** The part that is shown, by feature. */
	const shown = new Map();
	let isOn = false;
	/** The tabs of the interface as `{ key, label, side, sign }`, `sign` being the feature. */
	let tabs = [];

	const placeOf = (feature) => PLACES.find((place) => place.includes(feature)) ?? [feature];
	const open = () => tabs.find(({ side }) => side === "open")?.sign ?? "";
	const choose = (feature, part) => {
		shown.set(feature, part);
		if (feature === open()) again();
		else press(tabs.find(({ sign }) => sign === feature).key);
	};

	box.addEventListener("click", ({ target }) => {
		const { feature, part } = target.closest("button")?.dataset ?? {};
		if (feature) choose(feature, part);
	});
	box.addEventListener("keydown", (event) => {
		const all = [...box.children];
		const at = all.indexOf(document.activeElement);
		const to = { ArrowRight: (at + 1) % all.length, ArrowLeft: (at + all.length - 1) % all.length, Home: 0, End: all.length - 1 }[event.key];
		if (at < 0 || to === undefined) return;
		event.preventDefault();
		event.stopPropagation();
		const { feature, part } = all[to].dataset;
		choose(feature, part);
		requestAnimationFrame(() => box.querySelector('[aria-selected="true"]')?.focus());
	});

	return {
		box,
		/** The tabs of the room as they stand at the left. */
		rail(parts, on) {
			isOn = on;
			tabs = parts;
			if (!on) return parts;
			const now = placeOf(open());
			return PLACES.flatMap((place) => {
				const first = parts.find(({ sign }) => sign === place[0]);
				if (!first) return [];
				return [{ ...first, label: place[0] === "moments" ? "AI" : first.label, sign: SIGNS[place[0]] ?? first.sign, side: place === now ? "open" : "" }];
			});
		},
		/** The names of what is in the open place. */
		show() {
			const feature = open();
			const names = !isOn
				? []
				: placeOf(feature).flatMap((one) => {
						const tab = tabs.find(({ sign }) => sign === one);
						if (!tab) return [];
						return (SPLITS[one] ?? [{ part: "", name: () => tab.label }]).map(({ part, name }) => ({ feature: one, part, name: name() }));
					});
			box.hidden = names.length < 2;
			if (box.hidden) return;
			const shape = names.map(({ feature, part }) => `${feature} ${part}`).join();
			if (box.dataset.shape !== shape) {
				box.dataset.shape = shape;
				box.replaceChildren(
					...names.map(({ feature, part }) => {
						const button = Object.assign(document.createElement("button"), { type: "button", role: "tab" });
						Object.assign(button.dataset, { feature, part });
						return button;
					}),
				);
			}
			names.forEach(({ feature: one, part, name }, i) => {
				const button = box.children[i];
				if (button.textContent !== name) button.textContent = name;
				const isOpen = one === feature && part === (SPLITS[one] ? (shown.get(one) ?? "") : "");
				button.ariaSelected = String(isOpen);
				button.tabIndex = isOpen ? 0 : -1;
			});
		},
		/** The parts of the open panel that are to be seen. */
		only(feature, parts) {
			const split = isOn && SPLITS[feature];
			if (!split) return parts;
			const now = shown.get(feature) ?? "";
			const where = partsOf(split, parts);
			const seen = parts.filter((one, i) => where[i] === now && one.kind !== "end");
			// A fold that lost all it had goes too.
			return seen.filter((one, i) => one.kind !== "more" || (seen[i + 1] && seen[i + 1].kind !== "more")).concat(seen.some(({ kind }) => kind === "more") ? parts.filter(({ kind }) => kind === "end").slice(-1) : []);
		},
		/** Before a part is looked for: shows where it is. */
		turnTo(feature, parts, key) {
			const split = isOn && SPLITS[feature];
			const at = split ? parts.findIndex((one) => one.key === key) : -1;
			if (at < 0) return;
			const part = partsOf(split, parts)[at];
			if (part === (shown.get(feature) ?? "")) return;
			shown.set(feature, part);
			again();
		},
	};
}
