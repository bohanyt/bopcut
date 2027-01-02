// The projects of this page's server, for the page of projects: each opens, is saved as one file, or is deleted
// (server/projects-http.js). Without a server they are those the browser keeps (alone/keep.js), and get another name here too.
import { forgetProject } from "./left.js";
import { lengthOf, shapeOf } from "./project-facts.js";
import { keptHere, openId, projectsAddress, sharedSeat } from "./projects.js";
import { goneLine, offerBack } from "./removed.js";
import { refusedFor } from "./refusals.js";
import { download } from "./save-as.js";
import { sign } from "./signs.js";
import { say, sizeOf } from "./words.js";

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};

/** The projects as `{ id, name, changed, seconds, width, height, picture }`, the one changed last first; those of the browser have the address of the picture as `src`. Null without a server. */
export async function serverProjects() {
	if (keptHere()) return keptHere().list().catch(() => null);
	try {
		const response = await fetch(`${projectsAddress()}?names=1`, { cache: "no-store" });
		return response.ok ? ((await response.json()).projects ?? null) : null;
	} catch {
		return null;
	}
}

/** How wide and high the room of a picture is, in points: a project stands in it in its own shape. */
const ROOM = [72, 44];

/** The picture of a project, or a quiet field of its shape. It says nothing that the line does not. */
function pictureOf(address, { width, height, picture, src }) {
	const shape = width > 0 && height > 0 ? width / height : 16 / 9;
	const wide = Math.min(ROOM[0], ROOM[1] * shape);
	const frame = make("span", { className: "frame" });
	frame.style.width = `${Math.max(12, Math.round(wide))}px`;
	frame.style.height = `${Math.max(12, Math.round(wide / shape))}px`;
	if (picture !== undefined || src) {
		const image = make("img", { alt: "", loading: "lazy", decoding: "async", draggable: false });
		image.addEventListener("error", () => image.remove());
		image.src = src ?? `${address}/picture?v=${picture}`;
		frame.append(image);
	}
	return make("span", { className: "picture" }, frame);
}

/**
 * One line of the list: its picture, its name over its length, shape and day, and a button that saves it, or else `side`. `more` are facts beside those, and come first. `gone()` is called when the project was deleted
 * or has another name, `opened()` when one of this browser took the place of the open one, `fails(why)` when something did not work.
 */
export function projectLine(project, { side, more = [], gone, opened = () => {}, fails }) {
	const { id, name, changed, seconds, width, height } = project;
	const address = `${projectsAddress()}/${encodeURIComponent(id)}`;
	const own = keptHere();
	const isOpen = (sharedSeat() || own) && id === openId();
	const when = (how) => new Intl.DateTimeFormat(document.documentElement.lang, how).format(new Date(changed));
	const link = make("a", { href: `?${own ? "here" : "shared"}=${encodeURIComponent(id)}`, className: "label", textContent: name });
	if (own)
		link.addEventListener("click", (event) => {
			// With Ctrl it opens in another tab, as every link.
			if (event.ctrlKey || event.metaKey || event.shiftKey) return;
			event.preventDefault();
			if (isOpen) opened();
			else own.open(id).then((did) => did && opened());
		});
	if (isOpen) link.ariaCurrent = "page";
	const button = (drawn, label, does) => {
		const made = make("button", { type: "button", className: "signed", ariaLabel: `${label}: ${name}` }, sign(drawn));
		made.dataset.tip = label;
		made.addEventListener("click", () => Promise.resolve(does()).catch((error) => fails(error.message)));
		return made;
	};
	const save = button("save", say("Save as a file", "Simpan jadi file"), async () => {
		if (own) return own.saveFile(id);
		// The file has what the server has.
		if (isOpen) await sharedSeat().settled();
		download(`${address}/file`);
	});
	const tools = make("span", { className: "tools" }, ...(side ? [] : [save]));
	const facts = make("span", { className: "facts" }, ...more.map((text) => make("span", { textContent: text })));
	if (seconds > 0) facts.append(make("span", { textContent: lengthOf(seconds) }));
	if (width > 0 && height > 0) facts.append(make("span", { textContent: shapeOf(width, height) }));
	if (own && !side) facts.append(make("span", { className: "size", textContent: sizeOf(project.bytes) }));
	// The hour goes where there is little room.
	if (changed) facts.append(make("time", { dateTime: changed }, when({ dateStyle: "medium" }), make("span", { className: "hour", textContent: when({ timeStyle: "short" }) })));
	const line = make("li", { className: "project" }, pictureOf(address, project), make("span", { className: "about" }, link, facts), ...(side ? [make("span", { className: "side", textContent: side })] : []), tools);
	const shown = [...line.childNodes];
	if (own && !side) tools.prepend(button("rename", say("Rename", "Ganti nama"), () => askName(line, shown, name, (to) => own.rename(id, to).then(gone, (error) => fails(error.message)))));
	if (isOpen && !own) return line;

	const remove = async () => {
		let key;
		if (own) key = await own.remove(id);
		else {
			const answer = await (await fetch(address, { method: "DELETE" })).json();
			if (!answer.ok) throw refusedFor(answer.why);
			key = answer.key;
			forgetProject(id);
		}
		gone();
		// The open one of this browser takes its page with it.
		if (key) offerBack(goneLine(name), [key], { after: gone });
	};
	const ask = button("delete", say("Delete", "Hapus"), () => {
		const keep = make("button", { type: "button", textContent: say("Keep", "Batal") });
		const sure = make("button", { type: "button", className: "bad", textContent: say("Delete", "Hapus") });
		keep.addEventListener("click", () => {
			line.replaceChildren(...shown);
			ask.focus();
		});
		sure.addEventListener("click", () => {
			line.inert = true;
			remove().catch((error) => {
				line.inert = false;
				line.replaceChildren(...shown);
				fails(error.message);
			});
		});
		line.replaceChildren(make("span", { className: "label", textContent: say(`Delete ${name}?`, `Hapus ${name}?`) }), keep, sure);
		keep.focus();
	});
	tools.append(ask);
	return line;
}

/** Asks in the line itself what a project is called from now on. Escape leaves it as it was. */
function askName(line, shown, name, does) {
	const field = make("input", { type: "text", value: name, maxLength: 200, autocomplete: "off", spellcheck: false, ariaLabel: say("Project name", "Nama proyek") });
	const form = make("form", { className: "name" }, field, make("button", { type: "submit", textContent: say("Rename", "Ganti nama") }));
	const back = () => {
		line.replaceChildren(...shown);
		line.querySelector(".tools button").focus();
	};
	form.addEventListener("submit", (event) => {
		event.preventDefault();
		const to = field.value.trim();
		if (!to || to === name) return back();
		line.inert = true;
		does(to).finally(() => {
			line.inert = false;
			back();
		});
	});
	form.addEventListener("keydown", (event) => {
		event.stopPropagation();
		if (event.key !== "Escape") return;
		event.preventDefault();
		back();
	});
	line.replaceChildren(form);
	field.select();
}
