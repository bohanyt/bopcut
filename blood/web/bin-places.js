// The signs at the left of the bin in a style with cards: a few places, and over the panel the names of what is in one.
// A name is a tab of the interface, or a part of its panel: the texts, the templates and the captions are one panel there.
import { soundPlaces } from "./finding.js";
import { say } from "./words.js";

/** The features of each place, with the sign of the first unless it has its own. */
const PLACES = [["media", "shapes", "model"], ["text"], ["sound"], ["looks"], ["transitions"], ["moments", "scenes"]];
const SIGNS = { moments: "ai" };
/** CapCut has the stickers and the captions beside the rest. The captions are a part of the texts: theirs is a tab of the page's own. */
const AS_CAPCUT = [["media"], ["sound"], ["text"], ["shapes", "model"], ["looks"], ["transitions"], ["captions"], ["moments", "scenes"]];
const CAPTIONS = "part captions";
/** The parts of a panel that are shown one at a time. The first is what no other one takes. */
const SPLITS = {
	// The page has the brief itself (brief.js), and only where a server lets an agent in.
	moments: [{ part: "brief", name: () => "Brief", keys: /^$/ }, { part: "" }],
	text: [
		{ part: "", name: () => say("Text", "Teks") },
		{ part: "templates", name: () => say("Templates", "Template"), from: ["mine"], keys: /^(saveTemplate$|addTemplate$|template:|forget-template:)/ },
		{ part: "captions", name: () => say("Captions", "Caption"), from: ["captions"], keys: /^fillers$/, folds: ["listen", "looks"] },
	],
	sound: [
		{ part: "", name: () => say("Library", "Pustaka") },
		{ part: "music", name: () => say("Music", "Musik"), keys: /^find:music$/ },
		{ part: "voice", name: () => say("Voice", "Suara"), keys: /^speak$/ },
	],
	looks: [
		{ part: "", name: () => say("Effects", "Efek") },
		{ part: "cuts", name: () => say("Transitions", "Transisi"), from: ["cuts"], keys: /^cut:/ },
	],
};

/** Which part of a split panel takes each of its parts. A title takes what comes after it, up to the next one, and a fold what is in it. */
function partsOf(split, parts) {
	let under = "";
	let fold = null;
	// What was found stands with the field it was typed in.
	const isMusic = parts.some(({ key, side }) => key === "find:music" && side);
	return parts.map((one) => {
		if (isMusic && one.key.startsWith("found")) return "music";
		if (one.kind === "text" && one.side === "title") under = split.find(({ from }) => from?.includes(one.key))?.part ?? "";
		if (one.kind === "more") {
			fold = split.find(({ folds }) => folds?.includes(one.key))?.part ?? null;
			if (fold === null) under = "";
		}
		const at = fold ?? split.find(({ keys }) => keys?.test(one.key))?.part ?? under;
		if (one.kind === "end") fold = null;
		return at;
	});
}

/** What to type in the fields that look for something, which are as wide as the tab. */
const HINTS = {
	"find:effect": () => say("Search sounds, e.g. vine boom", "Cari suara, misalnya vine boom"),
	"find:music": () => say("Search songs, e.g. nocturne op 9", "Cari lagu, misalnya nocturne op 9"),
};
/** What stands under a field until something was looked for: where it looks. */
const WHERE = {
	"find:effect": () => say("Search your own sound folders, Myinstants and Openverse (only sounds free for commercial use). Added sounds are kept with your own.", "Cari di folder suaramu, Myinstants, dan Openverse (hanya suara yang boleh dipakai komersial). Suara yang ditambahkan disimpan di foldermu."),
	"find:music": () => say("Search your own music folders, online (sound only) or Openverse (only songs free for commercial use). Fetched songs are evened out in loudness and kept with your own.", "Cari di folder musikmu, secara online (audio saja), atau di Openverse (hanya lagu yang boleh dipakai komersial). Volume lagu yang diunduh diratakan dan lagunya disimpan di foldermu."),
};
const withWhere = (parts) => {
	const isFound = parts.some(({ key }) => key.startsWith("found:"));
	return parts.flatMap((one) => (WHERE[one.key] ? [one, ...soundPlaces(one.key.slice(5)), ...(isFound ? [] : [{ kind: "text", key: `where ${one.key}`, label: WHERE[one.key](), side: "quiet where" }])] : [one]));
};
const searching = (parts) => parts.map((one) => (HINTS[one.key] ? { ...one, wide: true, hint: HINTS[one.key]() } : one));

/** Letters with a thickness, as well as a tile can show them. */
const SOLID = { color: "#ffffff", bold: true, thick: true };

/** The texts as tiles first, each drawn in its style, and the plain and the thick one before them. */
function stylesFirst(parts) {
	if (!parts.some(({ kind }) => kind === "sample")) return parts;
	const tile = (key, shows, look) => parts.filter((one) => one.key === key).map((one) => ({ ...one, kind: "sample", shows, look }));
	// The name of the style is enough here: every tile is a text.
	const samples = parts.filter(({ kind }) => kind === "sample").map((one) => ({ ...one, shows: one.key.slice("style:".length) }));
	const rest = parts.filter((one) => one.kind !== "sample" && !["add", "addSolid", "styles"].includes(one.key));
	return [...tile("add", say("Default text", "Teks biasa")), ...tile("addSolid", say("3D text", "Teks 3D"), SOLID), ...samples, ...rest];
}

/** The button for captions that somebody has as a file. The page opens it by itself (chrome.js). */
export const BRING_CAPTIONS = "bring captions";
/** The button for a song or a sound of the person's own, which goes into the film. The page does it too. */
export const BRING_SOUND = "bring sound";
const ownSound = () => ({ kind: "button", key: BRING_SOUND, label: say("Import", "Impor"), sign: "import" });
/** How many words a caption can have, as a list. */
const WORDS = Array.from({ length: 12 }, (_, i) => ({ key: String(i + 1), label: String(i + 1) }));

/** The captions: what they are made of first, each under its name, and the button that makes them below it all. */
function asForm(parts) {
	const take = (wanted) => parts.filter(wanted);
	const listen = take(({ key }) => key.startsWith("listen:"));
	const heading = take(({ key }) => key === "listen").map(({ label }) => ({ kind: "text", key: "listen to", label, side: "over" }));
	// A style counts for the captions that are here and for those to come.
	const styles = take(({ key }) => key === "looks").map(({ label }) => ({ kind: "text", key: "looks of captions", label, side: "over" }));
	const samples = take(({ kind }) => kind === "sample").map((one) => ({ ...one, shows: one.key.slice("wear:".length) }));
	const count = take(({ key }) => key === "count").map((one) => ({ kind: "choice", key: one.key, label: one.label, side: one.side, items: WORDS }));
	return [
		{ kind: "button", key: BRING_CAPTIONS, label: say("Import", "Impor"), sign: "import" },
		...take(({ key }) => key === "language"),
		...count,
		...(samples.length ? styles : []),
		...samples,
		...take(({ key }) => key === "back:captions"),
		...heading,
		...listen,
		...take(({ key }) => key === "names"),
		...take(({ key }) => ["caption", "review", "fillers"].includes(key)),
	];
}

/**
 * `press(key)` opens a tab of the interface, `again()` shows the panel anew, `has` tells of a part of the page's own
 * whether there is one. Answers `{ box, rail, show, only, turnTo }`.
 */
export function binPlaces(press, again, has = {}) {
	const box = document.createElement("div");
	box.id = "bin-places";
	box.setAttribute("role", "tablist");
	box.hidden = true;
	/** The part that is shown, by feature. */
	const shown = new Map();
	let isOn = false;
	let hasMore = false;
	/** The tabs of the interface as `{ key, label, side, sign }`, `sign` being the feature. */
	let tabs = [];

	/** The parts of a panel that there are, and the one that is shown: the first until another was chosen. */
	const splitOf = (feature) => SPLITS[feature]?.filter(({ part }) => has[part]?.() ?? !(part === "cuts" && tabs.some(({ sign }) => sign === "transitions")));
	const partOf = (feature) => {
		const split = splitOf(feature);
		return split?.some(({ part }) => part === shown.get(feature)) ? shown.get(feature) : (split?.[0].part ?? "");
	};
	const placeOf = (feature) => (hasMore ? AS_CAPCUT : PLACES).find((place) => place.includes(feature)) ?? [feature];
	const inCaptions = () => hasMore && open() === "text" && partOf("text") === "captions";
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

	const asCapCut = (parts) => {
		const now = inCaptions() ? "captions" : placeOf(open())[0];
		const captions = { ...parts.find(({ sign }) => sign === "text"), key: CAPTIONS, label: say("Captions", "Caption"), sign: "captions" };
		return AS_CAPCUT.flatMap(([first]) => {
			const tab = first === "captions" ? captions : parts.find(({ sign }) => sign === first);
			if (!tab) return [];
			const label = { moments: "AI", shapes: say("Stickers", "Stiker") }[first] ?? tab.label;
			return [{ ...tab, label, sign: SIGNS[first] ?? tab.sign, side: first === now ? "open" : "" }];
		});
	};

	return {
		box,
		/** A press on a tab. Answers whether it is done here: those of the texts and the captions open one panel. */
		opens(key) {
			if (!hasMore) return false;
			if (key === CAPTIONS) choose("text", "captions");
			else if (key && key === tabs.find(({ sign }) => sign === "text")?.key && partOf("text") === "captions") choose("text", "");
			else return false;
			return true;
		},
		/** The tabs of the room as they stand at the left or at the top, in the order the style has them. */
		rail(parts, on, more = false) {
			isOn = on;
			hasMore = on && more;
			tabs = parts;
			if (!on) return parts;
			if (hasMore) return asCapCut(parts);
			const now = placeOf(open());
			const where = (place) => parts.findIndex(({ sign }) => sign === place[0]);
			return PLACES.filter((place) => where(place) >= 0).toSorted((a, b) => where(a) - where(b)).map((place) => {
				const first = parts[where(place)];
				return { ...first, label: place[0] === "moments" ? "AI" : first.label, sign: SIGNS[place[0]] ?? first.sign, side: place === now ? "open" : "" };
			});
		},
		/** The names of what is in the open place. */
		show() {
			const feature = open();
			const names = !isOn
				? []
				: inCaptions()
					? []
					: placeOf(feature).flatMap((one) => {
						const tab = tabs.find(({ sign }) => sign === one);
						if (!tab) return [];
						return (splitOf(one) ?? [{ part: "" }]).filter(({ part }) => !hasMore || part !== "captions").map(({ part, name }) => ({ feature: one, part, name: name?.() ?? tab.label }));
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
				const isOpen = one === feature && part === partOf(one);
				button.ariaSelected = String(isOpen);
				button.tabIndex = isOpen ? 0 : -1;
			});
		},
		/** The part of a split panel that is open, for how it is laid out. */
		part: (feature) => (isOn ? partOf(feature) : ""),
		/** The parts of the open panel that are to be seen. */
		only(feature, parts) {
			const split = isOn && splitOf(feature);
			if (!split) return feature === "sound" ? [ownSound(), ...parts] : parts;
			const now = partOf(feature);
			const where = partsOf(split, parts);
			const seen = [];
			let fold = null;
			parts.forEach((one, i) => {
				if (one.kind === "more") fold = { one, has: false };
				else if (one.kind === "end") {
					if (fold?.has) seen.push(one);
					fold = null;
				} else if (where[i] === now) {
					// A fold that lost all it had goes too.
					if (fold && !fold.has) {
						seen.push(fold.one);
						fold.has = true;
					}
					seen.push(one);
				}
			});
			if (feature === "text") return now === "captions" ? asForm(seen) : now ? seen : stylesFirst(seen);
			const found = searching(withWhere(seen));
			return feature === "sound" && now !== "voice" ? [ownSound(), ...found] : found;
		},
		/** Before a part is looked for: shows where it is. */
		turnTo(feature, parts, key) {
			const split = isOn && splitOf(feature);
			const at = split ? parts.findIndex((one) => one.key === key) : -1;
			if (at < 0) return;
			const part = partsOf(split, parts)[at];
			if (part === partOf(feature)) return;
			shown.set(feature, part);
			again();
		},
	};
}
