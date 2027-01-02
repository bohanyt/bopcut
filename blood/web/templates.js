// The person's own templates: the window that makes one of the selected clips and asks what of them changes each time
// (text/choices.blood), and a template as a file, to give to somebody and to take in (server/template-file.js).
import { send, wake, where } from "./bridge.js";
import { media } from "./media.js";
import { isShared, post, serverOnly, templatesAddress } from "./projects.js";
import { giving, saveAs } from "./save-as.js";
import { askAgain, keptList } from "./wants.js";
import { goneLine, offerBack, removedNow } from "./removed.js";
import { say } from "./words.js";

const ENDING = ".bopcut-template.json";
/** Also "Name.bopcut-template (1).json", as browsers call the second one. */
export const isTemplateFile = (file) => /\.bopcut-template[^.]*\.json$/i.test(file.name);

const note = (text) => send({ kind: "note", text });
const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};
/** Those that are not of a pack. */
const own = () => keptList("templates").filter(({ pack }) => !pack);

/** A window in the middle, `#template`, with what to do in `buttons`. It is taken out of the page when it shuts; then
 * `after()` is called. */
function windowOf(surface, title, inside, buttons, after = () => {}) {
	const head = make("h2", { id: "template-title", textContent: title });
	const form = make("form", { method: "dialog" }, head, ...inside, make("div", { className: "buttons" }, ...buttons));
	const dialog = make("dialog", { id: "template" }, form);
	dialog.setAttribute("aria-labelledby", head.id);
	document.body.append(dialog);
	const shut = () => {
		dialog.remove();
		surface.focus({ preventScroll: true });
		setTimeout(wake);
		after();
	};
	dialog.addEventListener("cancel", (event) => {
		event.preventDefault();
		shut();
	});
	dialog.showModal();
	return { form, shut };
}
const buttonOf = (label, press, type = "button") => {
	const button = make("button", { type, textContent: label, className: type === "submit" ? "go" : "" });
	if (press) button.addEventListener("click", press);
	return button;
};
let surface = null;
const isOpen = () => !!document.querySelector("#template");

/** What a choice has now: its words, its picture or its color. */
function shownOf({ kind, value }) {
	if (kind === "color") {
		const patch = make("i", { className: "color", title: String(value) });
		patch.style.backgroundColor = value;
		return patch;
	}
	const picture = kind === "picture" ? media.get(value) : null;
	if (picture?.url) return make("img", { src: picture.url, alt: picture.info.name });
	const text = picture?.info.name ?? (typeof value === "boolean" ? (value ? say("On", "Nyala") : say("Off", "Mati")) : String(value ?? "").replace(/\s+/g, " "));
	return make("span", { className: "words", textContent: text, title: text });
}

/** Answers what opens the window for the selected clips. */
export function templateDialog(over) {
	surface = over;
	return async () => {
		if (isOpen()) return;
		const { scene, picked: clips = [] } = where();
		if (!isShared()) return note(serverOnly());
		let found;
		try {
			found = await post("text.template_choices", { scene, clips, lang: document.documentElement.lang });
		} catch (error) {
			return error.message && note(error.message);
		}
		if (isOpen()) return;
		const name = make("input", { type: "text", id: "template-name", maxLength: 80, value: found.name, autocomplete: "off" });
		const rows = found.choices.map((choice) => {
			const box = make("input", { type: "checkbox", checked: choice.on });
			const label = make("input", { type: "text", value: choice.name, maxLength: 60, autocomplete: "off", ariaLabel: say("What it is called", "Namanya") });
			box.ariaLabel = `${choice.name}: ${choice.value}`;
			const row = make("div", { className: "choice" }, make("label", {}, box, shownOf(choice)), label);
			row.dataset.field = choice.id;
			return { choice, box, label, row };
		});
		const why = make("p", { className: "why", role: "status" });
		const anew = buttonOf(say("Save as new", "Simpan baru"), () => save(freeName(typed())));
		const go = buttonOf("", null, "submit");
		const inside = [make("label", { className: "name" }, make("span", { textContent: say("Name", "Nama") }), name)];
		if (rows.length) inside.push(make("p", { textContent: say("What changes each time", "Yang bisa diganti tiap dipakai") }), make("div", { className: "choices" }, ...rows.map(({ row }) => row)));
		inside.push(why);
		const { form, shut } = windowOf(surface, say("Save as template", "Simpan sebagai template"), inside, [buttonOf(say("Cancel", "Batal"), () => shut()), anew, go]);

		const typed = () => name.value.trim();
		const ticked = () => rows.filter(({ box }) => box.checked);
		const show = () => {
			const there = own().some((one) => one.name === typed());
			const many = ticked().length > found.most;
			go.textContent = there ? say("Replace", "Timpa") : say("Save", "Simpan");
			anew.hidden = !there;
			why.textContent = many ? say(`At most ${found.most} can change.`, `Paling banyak ${found.most}.`) : there ? say("You have a template with this name.", "Sudah ada template dengan nama ini.") : "";
			go.disabled = anew.disabled = many || !typed();
			for (const { box, label } of rows) label.disabled = !box.checked;
		};
		const save = async (called, id) => {
			go.disabled = anew.disabled = true;
			const fields = Object.fromEntries(ticked().map(({ choice, label }) => [choice.id, { name: label.value.trim() || choice.name, set: choice.set }]));
			try {
				await post("text.save_template", { scene, clips, name: called, fields, ...(id && { id }) });
				await askAgain();
				shut();
				note(say(`Saved under Text, Templates: ${called}`, `Tersimpan di Teks, Template: ${called}`));
			} catch (error) {
				show();
				why.textContent = error.message;
			}
		};
		form.addEventListener("input", show);
		form.addEventListener("submit", (event) => {
			event.preventDefault();
			if (!go.disabled) save(typed(), own().find((one) => one.name === typed())?.id);
		});
		show();
		name.focus();
		name.select();
	};
}

/** The name, or with a number behind it when one of the person's own has it. */
function freeName(name) {
	const has = (one) => own().some((other) => other.name === one);
	let free = name;
	for (let n = 2; has(free); n += 1) free = `${name} ${n}`;
	return free;
}

/** What a template in the bin offers, for its menu: nothing for one of the editor or of a pack. */
export function templateItems(key) {
	const id = /^template:own:(.+)$/.exec(key)?.[1];
	const one = isShared() && own().find((other) => other.id === id);
	if (!one) return [];
	return [
		// Who gives the file to somebody gives these too.
		[one.plays ? say("Download with its files", "Download beserta filenya") : say("Download", "Download"), () => giving(give(one))],
		[say("Rename", "Ganti nama"), () => rename(one)],
		[say("Delete", "Hapus"), () => remove(one)],
	];
}

async function give({ id, name }) {
	try {
		const response = await fetch(templatesAddress(id), { cache: "no-store" });
		if (!response.ok) throw Error((await response.json()).why);
		saveAs(await response.blob(), `${name.replace(/[\\/:*?"<>|]/g, " ").trim() || id}${ENDING}`);
	} catch (error) {
		note(error.message);
	}
}

const ask = async (address, body) => {
	const answer = await (await fetch(address, { method: "POST", body })).json();
	if (!answer.ok) throw Error(answer.why);
	return answer;
};

function rename({ id, name: was }) {
	if (isOpen()) return;
	const name = make("input", { type: "text", id: "template-name", maxLength: 80, value: was, autocomplete: "off", ariaLabel: say("Name", "Nama") });
	const why = make("p", { className: "why", role: "status" });
	const { form, shut } = windowOf(surface, say("Rename template", "Ganti nama template"), [name, why], [buttonOf(say("Cancel", "Batal"), () => shut()), buttonOf(say("Rename", "Ganti nama"), null, "submit")]);
	form.addEventListener("submit", async (event) => {
		event.preventDefault();
		try {
			if (name.value.trim() !== was) await ask(templatesAddress(id), JSON.stringify({ name: name.value }));
			await askAgain();
			shut();
		} catch (error) {
			why.textContent = error.message;
		}
	});
	name.select();
}

function remove({ id, name }) {
	if (isOpen()) return;
	const gone = async () => {
		shut();
		try {
			await post("text.forget_template", { template: `own:${id}` });
			await askAgain();
			const one = (await removedNow()).find((other) => other.what === "template" && other.name === name);
			if (one) offerBack(goneLine(name), [one.key]);
		} catch (error) {
			note(error.message);
		}
	};
	const { shut } = windowOf(surface, say(`Delete ${name}?`, `Hapus ${name}?`), [make("p", { textContent: say("What you made with it stays in your projects.", "Yang sudah kamu buat dengannya tetap ada di proyekmu.") })], [buttonOf(say("Cancel", "Batal"), () => shut()), buttonOf(say("Delete", "Hapus"), gone)]);
}

/** Opens the browser's window to choose files of templates. */
export function chooseTemplates() {
	const input = make("input", { type: "file", multiple: true, accept: ".json" });
	input.addEventListener("change", () => {
		for (const file of input.files) takeTemplate(file);
	});
	input.click();
}

/** One file after another: each may ask. */
let line = Promise.resolve();
/** Takes a file in. When another template has its name, the person says what becomes of that one. */
export const takeTemplate = (file) => (line = line.then(() => take(file)).catch((error) => note(error.message)));

async function take(file) {
	if (!isShared()) return note(serverOnly());
	const sent = (how) => ask(`${templatesAddress()}${how ? `?as=${how}` : ""}`, file);
	const answer = await sent();
	if (!answer.taken) return told(answer);
	// Another window of templates may be open: this one waits for it.
	while (isOpen()) await new Promise((done) => setTimeout(done, 200));
	const how = await new Promise((done) => {
		let chosen = "";
		const choose = (one) => () => {
			chosen = one;
			shut();
		};
		const { shut } = windowOf(
			surface,
			say(`You have a template ${answer.taken}`, `Sudah ada template ${answer.taken}`),
			[],
			[buttonOf(say("Cancel", "Batal"), choose("")), buttonOf(say("Save as new", "Simpan baru"), choose("new")), buttonOf(say("Replace", "Timpa"), choose("replace"))],
			() => done(chosen),
		);
	});
	if (how) await told(await sent(how));
}

async function told({ name, known }) {
	await askAgain();
	note(known ? say(`You have this template already: ${name}`, `Template ini sudah ada: ${name}`) : say(`Added under Text, Templates: ${name}`, `Masuk di Teks, Template: ${name}`));
}
