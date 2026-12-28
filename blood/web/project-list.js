// The projects of this page's server, for the page of projects: each opens, is saved as one file, or is deleted
// (server/projects-http.js). A page that came from no such server has none.
import { openId, projectsAddress, sharedSeat } from "./projects.js";
import { sign } from "./signs.js";
import { say } from "./words.js";

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};

/** The projects as `{ id, name, changed }`, the one changed last first. Null without a server. */
export async function serverProjects() {
	try {
		const response = await fetch(`${projectsAddress()}?names=1`, { cache: "no-store" });
		return response.ok ? ((await response.json()).projects ?? null) : null;
	} catch {
		return null;
	}
}

/**
 * One line of the list, with the day it was changed and a button that saves it, or else `side`. `gone()` is called when the project was deleted, `fails(why)` when something
 * did not work.
 */
export function projectLine({ id, name, changed }, { side, gone, fails }) {
	const address = `${projectsAddress()}/${encodeURIComponent(id)}`;
	const isOpen = sharedSeat() && id === openId();
	const when = new Intl.DateTimeFormat(document.documentElement.lang, { dateStyle: "medium", timeStyle: "short" });
	const link = make("a", { href: `?shared=${encodeURIComponent(id)}`, className: "label", textContent: name });
	if (isOpen) link.ariaCurrent = "page";
	const button = (drawn, label, does) => {
		const made = make("button", { type: "button", className: "signed", ariaLabel: `${label}: ${name}` }, sign(drawn));
		made.dataset.tip = label;
		made.addEventListener("click", () => Promise.resolve(does()).catch((error) => fails(error.message)));
		return made;
	};
	const save = button("save", say("Save as a file", "Simpan jadi file"), async () => {
		// The file has what the server has.
		if (isOpen) await sharedSeat().settled();
		make("a", { href: `${address}/file`, download: "" }).click();
	});
	const tools = make("span", { className: "tools" }, ...(side ? [] : [save]));
	const beside = side ? make("span", { className: "side", textContent: side }) : make("time", { className: "side", dateTime: changed, textContent: when.format(new Date(changed)) });
	const line = make("li", {}, link, beside, tools);
	if (isOpen) return line;

	const shown = [...line.childNodes];
	const remove = async () => {
		const response = await fetch(address, { method: "DELETE" });
		const { ok, why } = await response.json();
		if (!ok) throw Error(why);
		gone();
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
		line.replaceChildren(make("span", { className: "label", textContent: say(`Delete ${name} for good?`, `Hapus ${name} selamanya?`) }), keep, sure);
		keep.focus();
	});
	tools.append(ask);
	return line;
}
