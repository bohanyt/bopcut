// The rules for an agent that a person agreed to, and what they may be asked about (habits/README.md). They belong to
// the person and are no part of a project, so nothing here is a step: the package answers the parts and the new book.
import { projectHost, send, wake } from "./bridge.js";
import { panelIn } from "./panel.js";
import { giveBack, givenBy, isShared, sharedSeat } from "./projects.js";
import { sign } from "./signs.js";
import { say } from "./words.js";

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};

/** Answers what opens the window. */
export function rulesDialog(surface) {
	const title = make("h2", { id: "rules-title" });
	const close = make("button", { type: "button", className: "signed" }, sign("close"));
	const box = make("div", { className: "panel" });
	const line = make("p", { className: "text line" });
	line.setAttribute("role", "status");
	const dialog = make("dialog", { id: "rules" }, make("header", {}, title, close), make("div", { className: "inside" }, box), line);
	dialog.setAttribute("aria-labelledby", title.id);
	document.body.append(dialog);

	/** The book after the last change: the server may not have it yet. */
	let book = null;
	async function ask(name, fields = {}, text) {
		const { fields: given } = await givenBy(name, fields);
		const { ok, why, got } = (sharedSeat() ?? projectHost()).message(name, { ...given, lang: document.documentElement.lang, ...(book && { library: book }) }, text);
		if (!ok) throw Error(why);
		if (got?.library !== undefined) {
			book = got.library;
			giveBack(name, { library: book });
		}
		return got;
	}

	const draw = async () => {
		const { parts } = await ask("habits.panel");
		// The window has that name already.
		const isAsked = parts.some(({ key }) => key === "asked");
		panel.show("habits", isAsked ? parts : parts.filter(({ key }) => key !== "rules"));
	};
	/** One after the other, each with the book of the one before. */
	let last = Promise.resolve();
	const next = (does) => {
		last = last.then(does).then(
			() => (line.textContent = ""),
			(error) => (line.textContent = error.message),
		);
		return last;
	};
	const panel = panelIn(box, surface, ({ does, key, text, held }) => {
		if (held) return;
		next(async () => {
			if (does === "typed") await ask("habits.typed", { key }, text);
			else await ask("habits.press", { key });
			await draw();
		});
	});

	const shut = () => {
		dialog.close();
		surface.focus({ preventScroll: true });
		setTimeout(wake);
	};
	close.addEventListener("click", shut);
	dialog.addEventListener("cancel", (event) => {
		event.preventDefault();
		shut();
	});
	return async () => {
		if (dialog.open) return;
		if (!isShared()) return send({ kind: "note", text: say("Open a project of the server first.", "Buka dulu proyek yang ada di server.") });
		title.textContent = say("Rules for the AI", "Aturan untuk AI");
		close.ariaLabel = say("Close", "Tutup");
		book = null;
		dialog.showModal();
		await next(draw);
	};
}
