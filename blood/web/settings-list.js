// What is beside the preview in a style with cards: the panels of all features under each other, each under its name, and
// the signs at the left jump to them. The one that is in view is the open one for the interface.
import { arranged } from "./arrange.js";
import { panelIn } from "./panel.js";

/** So many milliseconds after the last movement the panel in view is told. */
const REST = 120;

/** `actFor(feature)` answers what hears a person in the panel of a feature, `opened(feature)` that another one is in view. */
export function settingsList(place, surface, actFor, opened) {
	const box = document.createElement("div");
	box.className = "settings-list";
	place.append(box);
	/** By feature: `{ section, title, panel }`. */
	const made = new Map();
	let shown = [];
	let open = "";
	let timer = 0;
	/** A jump on its way: what it passes is not told. */
	let aim = null;

	/** The quick tools stay over the rest, but not in a low window (cards.css), where they scroll away with it. */
	const covered = () => {
		const quick = shown[0] && !shown[0].name ? made.get(shown[0].feature).section : null;
		return quick && getComputedStyle(quick).position === "sticky" ? quick.offsetHeight : 0;
	};

	/** What a key or a press scrolls into view comes out under them, not behind them. */
	const room = new ResizeObserver(() => (box.style.scrollPaddingTop = `${covered()}px`));

	function sectionOf(feature) {
		if (!made.has(feature)) {
			const section = document.createElement("section");
			const title = document.createElement("h2");
			const inside = document.createElement("div");
			inside.className = "panel";
			section.dataset.feature = feature;
			section.append(title, inside);
			room.observe(section);
			made.set(feature, { section, title, panel: panelIn(inside, surface, actFor(feature)) });
		}
		return made.get(feature);
	}

	box.addEventListener("scroll", () => {
		clearTimeout(timer);
		timer = setTimeout(() => {
			if (aim) return void (aim = null);
			const top = box.getBoundingClientRect().top + covered() + 40;
			const isAtEnd = box.scrollTop > 0 && box.scrollTop + box.clientHeight >= box.scrollHeight - 2;
			const named = shown.filter(({ name }) => name);
			const now = isAtEnd ? named.at(-1) : (named.findLast(({ feature }) => made.get(feature).section.getBoundingClientRect().top <= top) ?? named[0]);
			if (now && now.feature !== open) opened((open = now.feature));
		}, REST);
	});

	return {
		/** `list` are `{ feature, name, parts }` from the top down; without a name a panel has no heading and no sign. */
		show(list, now) {
			open = now;
			const before = shown.map(({ feature }) => feature).join();
			shown = list.filter(({ parts }) => parts.length);
			for (const { feature, name, parts } of shown) {
				const { title, section, panel } = sectionOf(feature);
				if (title.textContent !== name) title.textContent = name;
				title.hidden = !name;
				section.classList.toggle("quick", !name);
				panel.show(feature, arranged(feature, parts[0].side === "title" && parts[0].label === name ? parts.slice(1) : parts));
			}
			const order = shown.map(({ feature }) => feature);
			if (order.join() === before) return;
			// Something else is selected: from its beginning. Said afterwards, the browser would have to lay all of it out at once.
			box.scrollTop = 0;
			box.replaceChildren(...order.map((feature) => made.get(feature).section));
		},
		/** Brings the panel of a feature into view. */
		jump(feature) {
			const section = made.get(feature)?.section;
			if (!section?.isConnected) return;
			// The first one begins with the quick tools over it.
			const isFirst = shown.find(({ name }) => name)?.feature === feature;
			const by = isFirst ? -box.scrollTop : section.getBoundingClientRect().top - box.getBoundingClientRect().top - covered();
			if (Math.abs(by) < 1) return;
			aim = feature;
			box.scrollBy({ top: by, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
		},
		/** A part of one of the panels. The quick tools lie over the top of what is scrolled. */
		reveal(key) {
			const there = shown.some(({ feature }) => made.get(feature).panel.reveal(key));
			if (there) box.scrollBy({ top: -8 });
			return there;
		},
		drawTiles() {
			for (const { feature } of shown) made.get(feature).panel.drawTiles();
		},
		/** Nothing is shown here: another style, or nothing is selected. */
		clear() {
			if (!shown.length) return;
			shown = [];
			box.replaceChildren();
		},
	};
}
