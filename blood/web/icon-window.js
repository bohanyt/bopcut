// Icons for the film: a window with a field to look for one in the free library Lucide (lucide.dev, ISC), which
// api.iconify.design answers for. It gets the words that are typed and the names of the icons whose pictures are in view or
// that is picked, and nothing of the project. A press puts the icon at the playhead, with
// its drawing in the clip (shapes/icon.blood).
import { report, send, wake } from "./bridge.js";
import { SECOND } from "./media.js";
import { post } from "./projects.js";
import { say } from "./words.js";

const AT = "https://api.iconify.design";
const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MOST = 96;
/** Shown before anything is typed. */
const FIRST = "star heart check x plus minus arrow-right arrow-left arrow-up arrow-down thumbs-up thumbs-down flame zap sparkles sun moon cloud music play pause camera video mic bell mail phone map-pin house search settings user users gift trophy crown rocket lightbulb clock calendar shopping-cart dollar-sign lock eye hand megaphone party-popper target flag bookmark info circle-alert gamepad-2 skull".split(" ");

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};
const note = (text) => send({ kind: "note", text });

const away = () => say("The icons can't be reached now. Try again in a minute.", "Ikonnya sedang tidak bisa dimuat. Coba lagi sebentar.");

/** Asks the library. It fails the same when it is busy as when there is no network. */
async function ask(path, signal) {
	const answer = await fetch(`${AT}/${path}`, { signal }).catch((error) => {
		if (signal?.aborted) throw error;
		return null;
	});
	if (!answer?.ok) throw Error(away());
	return answer;
}

async function find(word, signal) {
	if (!word) return FIRST;
	const { icons = [] } = await (await ask(`search?query=${encodeURIComponent(word)}&prefixes=lucide&limit=${MOST}`, signal)).json();
	return icons.map((one) => String(one).replace(/^lucide:/, "")).filter((one) => NAME.test(one));
}

let dialog = null;

export function openIcons() {
	if (dialog) return;
	const title = make("h2", { id: "icons-title", textContent: say("Icons", "Ikon") });
	const field = make("input", { type: "search", placeholder: say("Search in English", "Cari dalam bahasa Inggris"), ariaLabel: say("Search for an icon", "Cari ikon"), autocomplete: "off", spellcheck: false });
	const close = make("button", { type: "button", textContent: say("Close", "Tutup") });
	const list = make("div", { className: "list" });
	const line = make("p", { role: "status" });
	dialog = make("dialog", { id: "icons" }, make("form", { method: "dialog" }, title, field, list, line, make("div", { className: "buttons" }, make("span", { className: "from", textContent: say("Searches on iconify.design", "Mencari di iconify.design") }), close)));
	dialog.setAttribute("aria-labelledby", title.id);
	let asked = null;
	let timer = 0;
	let isAdding = false;

	async function show() {
		asked?.abort();
		const mine = (asked = new AbortController());
		const word = field.value.trim();
		try {
			const names = await find(word, mine.signal);
			if (mine !== asked) return;
			line.textContent = names.length ? "" : say("No icon like that", "Tidak ada ikon seperti itu");
			list.replaceChildren(
				...names.map((name) => {
					const picture = make("img", { src: `${AT}/lucide/${name}.svg?color=white`, alt: "", loading: "lazy", width: 28, height: 28 });
					const button = make("button", { type: "button", ariaLabel: name.replaceAll("-", " "), title: name.replaceAll("-", " ") }, picture);
					button.dataset.icon = name;
					// Without a network there is nothing to choose from, and the reason stands below.
					picture.addEventListener("error", () => {
						button.hidden = true;
						if (mine === asked) line.textContent = away();
					});
					button.addEventListener("click", () => add(name));
					return button;
				}),
			);
		} catch (error) {
			if (mine === asked && !mine.signal.aborted) line.textContent = error.message;
		}
	}
	async function add(name) {
		if (isAdding) return;
		isAdding = true;
		try {
			const svg = (await (await ask(`lucide/${name}.svg`)).text()).trim();
			const { clip } = await post("shapes.icon", { icon: `lucide:${name}`, svg, start: (report()?.playhead ?? 0) / SECOND, lang: document.documentElement.lang === "id" ? "id" : "en", person: true });
			dialog?.close();
			if (clip) send({ kind: "pickIn", clips: [clip], more: false });
		} catch (error) {
			if (dialog) line.textContent = error.message;
			else note(error.message);
		}
		isAdding = false;
	}

	field.addEventListener("input", () => {
		clearTimeout(timer);
		timer = setTimeout(show, 250);
	});
	field.addEventListener("keydown", (event) => {
		if (event.key !== "Enter") return;
		event.preventDefault();
		clearTimeout(timer);
		show();
	});
	close.addEventListener("click", () => dialog.close());
	dialog.addEventListener("close", () => {
		asked?.abort();
		clearTimeout(timer);
		dialog.remove();
		dialog = null;
		setTimeout(wake);
	});
	document.body.append(dialog);
	dialog.showModal();
	field.focus();
	show();
}
