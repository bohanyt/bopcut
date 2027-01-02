// The earlier versions of the open project, which the server keeps: before an agent's draft, at an export, and when the
// person asks for one. Bringing one back is one step, which undo takes back (server/versions-http.js).
import { send, wake } from "./bridge.js";
import { serverOnly, serverRoot, sharedSeat } from "./projects.js";
import { refusedFor } from "./refusals.js";
import { sign } from "./signs.js";
import { say } from "./words.js";

const KINDS = {
	draft: ["Before an agent's edit", "Sebelum diedit agent"],
	export: ["At an export", "Saat ekspor"],
	saved: ["Saved", "Disimpan"],
	restore: ["Before going back", "Sebelum dikembalikan"],
	update: ["Before an update of the editor", "Sebelum editor diperbarui"],
};
const note = (text) => send({ kind: "note", text });
const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};

/** Asks the server. It keeps what it has, so what this page did last has to be there first. */
async function ask(rest = "", body) {
	await sharedSeat().settled();
	const response = await fetch(`${serverRoot("versions")}${rest}`, { cache: "no-store", ...(body && { method: "POST", body: JSON.stringify(body) }) });
	if (rest && response.ok) return new Uint8Array(await response.arrayBuffer());
	const answer = await response.json();
	if (!answer.ok) throw refusedFor(answer.why);
	return answer;
}

/** Keeps the project as it is now. `kind`: saved, export or restore. */
export async function keepVersion(kind) {
	if (sharedSeat()) await ask("", { kind });
}

async function bringBack({ id }) {
	const seat = sharedSeat();
	const text = await ask(`/${id}`);
	await keepVersion("restore");
	if (seat !== sharedSeat()) return;
	const answer = seat.message("review.restore", { person: true }, text);
	wake();
	if (!answer.ok) throw refusedFor(answer.why);
}

/** Answers what opens the window. */
export function versionsDialog(surface) {
	const title = make("h2", { id: "versions-title" });
	const close = make("button", { type: "button", className: "signed" }, sign("close"));
	const list = make("ul");
	const save = make("button", { type: "button", className: "go" }, make("span", { className: "label" }));
	const line = make("p", { className: "text line" });
	line.setAttribute("role", "status");
	const dialog = make("dialog", { id: "versions" }, make("header", {}, title, close), list, make("footer", {}, line, save));
	dialog.setAttribute("aria-labelledby", title.id);
	document.body.append(dialog);

	const shut = () => {
		dialog.close();
		surface.focus({ preventScroll: true });
		setTimeout(wake);
	};
	const tries = async (does) => {
		dialog.inert = true;
		line.textContent = "";
		try {
			await does();
		} catch (error) {
			line.textContent = error.message;
		}
		dialog.inert = false;
		if (dialog.open && !dialog.contains(document.activeElement)) save.focus();
	};

	let asked = 0;
	async function fill() {
		const mine = ++asked;
		const { versions } = await ask();
		// Another one was kept meanwhile, and a list with that comes.
		if (mine !== asked) return;
		const when = new Intl.DateTimeFormat(document.documentElement.lang, { dateStyle: "medium", timeStyle: "short" });
		list.replaceChildren(
			...versions.map((one) => {
				const button = make(
					"button",
					{ type: "button" },
					make("span", { className: "label", textContent: one.label || say(...(KINDS[one.kind] ?? KINDS.saved)) }),
					make("span", { className: "side", textContent: when.format(new Date(one.at)) }),
				);
				button.addEventListener("click", () =>
					tries(async () => {
						await bringBack(one);
						shut();
						note(say("This is the earlier version. Undo takes you back.", "Ini versi sebelumnya. Undo untuk batal."));
					}),
				);
				return make("li", {}, button);
			}),
		);
		if (!versions.length) list.replaceChildren(make("li", { className: "text", textContent: say("None yet", "Belum ada") }));
	}

	close.addEventListener("click", shut);
	save.addEventListener("click", () =>
		tries(async () => {
			const { made } = await ask("", { kind: "saved" });
			if (!made) line.textContent = say("Nothing changed since the last one", "Belum ada yang berubah");
			await fill();
		}),
	);
	dialog.addEventListener("cancel", (event) => {
		event.preventDefault();
		shut();
	});

	return () => {
		if (!sharedSeat()) {
			note(serverOnly());
			return;
		}
		title.textContent = say("Earlier versions", "Versi sebelumnya");
		close.ariaLabel = say("Close", "Tutup");
		save.firstChild.textContent = say("Save this one", "Simpan yang ini");
		list.replaceChildren();
		line.textContent = "";
		dialog.showModal();
		save.focus();
		// The buttons can be pressed before the list is there.
		fill().catch((error) => (line.textContent = error.message));
	};
}
