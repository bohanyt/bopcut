// Over the files of the bin, in a style with cards: as pictures or as a list, in which order, from a link, from a folder,
// from this computer; and below that a field to look for a name and the kinds of file. What is chosen stays with the browser,
// but for what was looked for, which goes with the project.
import { media } from "./media.js";
import { wake } from "./bridge.js";
import { sign } from "./signs.js";
import { say } from "./words.js";

const KEPT = "editor.bin";
/** The orders: by when a file came, or by one of these. */
const ORDERS = [
	["added", "Added", "Ditambahkan"],
	["name", "Name", "Nama"],
	["kind", "Kind", "Jenis"],
	["length", "Length", "Durasi"],
];
const KINDS = [
	["all", "All", "Semua"],
	["video", "Video", "Video"],
	["sound", "Audio", "Audio"],
	["image", "Image", "Gambar"],
	["model", "3D", "3D"],
];

const read = () => {
	try {
		return JSON.parse(localStorage.getItem(KEPT)) ?? {};
	} catch {
		return {};
	}
};
const how = { view: "grid", order: "name", down: false, ...read() };
const wanted = { text: "", kind: "all", project: -1 };

function keep(change) {
	Object.assign(how, change);
	try {
		localStorage.setItem(KEPT, JSON.stringify(how));
	} catch {
		// It holds as long as the page.
	}
	again();
}
function again() {
	media.changes++;
	wake();
}

/** Whether the bin has a head: only the styles with cards. */
export const hasHead = () => document.body.classList.contains("cards");
export const isList = () => hasHead() && how.view === "list";

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const COMPARE = {
	name: (a, b) => collator.compare(a.info.name, b.info.name),
	kind: (a, b) => a.what.localeCompare(b.what) || collator.compare(a.info.name, b.info.name),
	length: (a, b) => a.info.len - b.info.len,
};

/** The files as they are asked for: those of the kind with the text in their name, in their order. */
export function arranged(files) {
	if (!hasHead()) return files;
	const text = wanted.text.trim().toLocaleLowerCase();
	const out = files.filter(({ what, info }) => (wanted.kind === "all" || what === wanted.kind) && (!text || info.name.toLocaleLowerCase().includes(text)));
	const compare = COMPARE[how.order];
	if (compare) out.sort(compare);
	return how.down ? out.reverse() : out;
}
/** Files are there, and none of them is what is looked for. */
export const isFiltered = () => hasHead() && (wanted.kind !== "all" || !!wanted.text.trim());

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};
const button = (key, drawn, does) => {
	const made = make("button", { type: "button", className: "signed" }, sign(drawn));
	made.dataset.key = key;
	made.addEventListener("click", does);
	return made;
};
const named = (element, name) => {
	if (element.ariaLabel === name) return;
	element.ariaLabel = name;
	element.dataset.tip = name;
};

/** What the search on the web leaves out, each a filter of Google Images; they combine. */
const FILTERS = [
	["highRes", "High res", "HD", "isz:l"],
	["transparent", "Transparent", "Transparan", "ic:trans"],
	["gif", "GIF", "GIF", "itp:animated"],
];
/** Google's pictures for these words. */
export function picturesUrl(words, chosen) {
	const asked = new URLSearchParams({ q: words.trim(), udm: "2" });
	const filters = FILTERS.filter(([key]) => chosen.includes(key)).map(([, , , filter]) => filter);
	if (filters.length) asked.set("tbs", filters.join(","));
	return `https://www.google.com/search?${asked}`;
}

/**
 * A field that opens Google Images in a new tab, from where a picture is dragged back (drop.js). Google cannot be shown
 * inside of a page. What leaves something out is only there while there are words.
 */
function onTheWeb() {
	const field = make("input", { type: "search", autocomplete: "off", spellcheck: false });
	const go = make("button", { type: "submit", className: "signed" }, sign("search"));
	const filters = make("div", { className: "filters", role: "group" });
	const hint = make("p");
	const box = make("form", { className: "web", role: "search" }, make("div", { className: "line" }, field, go), filters, hint);
	const chosen = () => (Array.isArray(how.web) ? how.web : ["highRes"]);
	const fit = () => {
		const isAsked = field.value.trim() !== "";
		go.disabled = !isAsked;
		filters.hidden = hint.hidden = !isAsked;
	};
	field.addEventListener("input", fit);
	box.addEventListener("submit", (event) => {
		event.preventDefault();
		if (field.value.trim()) window.open(picturesUrl(field.value, chosen()), "_blank", "noopener,noreferrer");
	});
	function show() {
		const name = say("Search pictures on Google…", "Cari gambar di Google…");
		if (field.placeholder !== name) {
			field.placeholder = name;
			field.ariaLabel = name.slice(0, -1);
			named(go, say("Search on Google Images", "Cari di Google Images"));
			filters.ariaLabel = say("Filters for the Google search", "Filter pencarian Google");
			hint.textContent = say("Enter opens Google Images in a new tab. Drag a picture back here.", "Enter membuka Google Images di tab baru. Seret gambarnya ke sini.");
		}
		const shape = `${chosen().join()} ${name}`;
		if (filters.dataset.shape !== shape) {
			filters.dataset.shape = shape;
			filters.replaceChildren(
				...FILTERS.map(([key, english, indonesian]) => {
					const one = make("button", { type: "button", textContent: say(english, indonesian), ariaPressed: String(chosen().includes(key)) });
					one.addEventListener("click", () => keep({ web: chosen().includes(key) ? chosen().filter((other) => other !== key) : [...chosen(), key] }));
					return one;
				}),
			);
		}
		fit();
	}
	return { box, show };
}

/** `does` are what the buttons do: `{ files, folder, link }`; `can` says whether folders and links are there. */
export function binHead(does, can) {
	const view = button("view", "list", () => keep({ view: how.view === "grid" ? "list" : "grid" }));
	const order = button("order", "sort", () => (menu.hidden = !menu.hidden));
	order.setAttribute("aria-haspopup", "menu");
	const link = button("link", "link", () => does.link());
	const folder = button("folder", "media", () => does.folder());
	const word = make("span");
	const bring = make("button", { type: "button", className: "import" }, sign("import"), word);
	bring.dataset.key = "import";
	bring.addEventListener("click", () => does.files());
	const menu = make("div", { className: "orders", role: "menu", hidden: true });
	const tools = make("div", { className: "tools" }, view, order, link, folder, bring, menu);
	const field = make("input", { type: "search", autocomplete: "off", spellcheck: false });
	field.addEventListener("input", () => {
		wanted.text = field.value;
		again();
	});
	const kinds = make("div", { className: "kinds", role: "radiogroup" });
	const look = make("div", { className: "look" }, make("label", {}, sign("search"), field), kinds);
	const web = onTheWeb();
	const head = make("div", { id: "bin-head", hidden: true }, tools, web.box, look);

	addEventListener("pointerdown", ({ target }) => {
		if (!menu.hidden && !menu.contains(target) && !order.contains(target)) menu.hidden = true;
	});
	menu.addEventListener("keydown", (event) => {
		const all = [...menu.children];
		const at = all.indexOf(document.activeElement);
		if (event.key === "Escape") {
			menu.hidden = true;
			order.focus();
		} else if (event.key === "ArrowDown" || event.key === "ArrowUp") all.at((at + (event.key === "ArrowDown" ? 1 : -1)) % all.length)?.focus();
		else return;
		event.preventDefault();
		event.stopPropagation();
	});

	/** `isOpen`: the files are the open tab. `project` is another number for another project. */
	function show(isOpen, project) {
		head.hidden = !isOpen || !hasHead();
		if (head.hidden) return;
		if (wanted.project !== project) {
			Object.assign(wanted, { text: "", kind: "all", project });
			field.value = "";
		}
		web.show();
		const files = media.all().filter(({ role }) => !role);
		named(view, how.view === "grid" ? say("Show as a list", "Tampilkan sebagai daftar") : say("Show as pictures", "Tampilkan sebagai gambar"));
		if (view.dataset.now !== how.view) {
			view.dataset.now = how.view;
			view.replaceChildren(sign(how.view === "grid" ? "list" : "grid"));
		}
		named(order, say("Order", "Urutan"));
		named(link, say("Add from a link", "Tambah dari tautan"));
		named(folder, say("Open folder", "Buka folder"));
		word.textContent = say("Import", "Impor");
		link.hidden = !can.link();
		folder.hidden = !can.folder();
		menu.replaceChildren(
			...ORDERS.map(([key, english, indonesian]) => {
				const one = make("button", { type: "button", role: "menuitemradio", ariaChecked: String(how.order === key) }, make("span", { textContent: say(english, indonesian) }));
				if (how.order === key) one.append(make("span", { className: "side", textContent: how.down ? "↓" : "↑" }));
				// The one in use the other way round.
				one.addEventListener("click", () => {
					menu.hidden = true;
					keep(how.order === key ? { down: !how.down } : { order: key, down: false });
				});
				return one;
			}),
		);
		look.hidden = files.length < 2 && !isFiltered();
		const label = say("Search media", "Cari media");
		if (field.placeholder !== label) field.placeholder = field.ariaLabel = label;
		kinds.ariaLabel = say("Kind of file", "Jenis file");
		const there = KINDS.filter(([key]) => key === "all" || key === wanted.kind || files.some(({ what }) => what === key));
		kinds.hidden = there.length < 3;
		const shape = there.map(([key]) => `${key}${key === wanted.kind}`).join() + label;
		if (kinds.dataset.shape === shape) return;
		kinds.dataset.shape = shape;
		kinds.replaceChildren(
			...there.map(([key, english, indonesian]) => {
				const one = make("button", { type: "button", role: "radio", ariaChecked: String(key === wanted.kind), textContent: say(english, indonesian) });
				one.addEventListener("click", () => {
					wanted.kind = key;
					again();
				});
				return one;
			}),
		);
	}
	return {
		head,
		show,
		/** All files again, whatever was looked for. */
		showAll() {
			if (!isFiltered()) return;
			Object.assign(wanted, { text: "", kind: "all" });
			field.value = "";
			again();
		},
	};
}
