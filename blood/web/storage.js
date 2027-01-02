// What takes space on the disk (server/projects-http.js): the projects, the largest first, and what the editor made or
// fetched beside them. It is measured when the window opens, never before.
import { send, wake } from "./bridge.js";
import { projectLine, serverProjects } from "./project-list.js";
import { keptHere, projectsAddress } from "./projects.js";
import { removedList } from "./removed.js";
import { refusedFor } from "./refusals.js";
import { sign } from "./signs.js";
import { say, sizeOf } from "./words.js";

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};

async function ask(rest = "", body, address = projectsAddress()) {
	const response = await fetch(`${address}${rest}`, { cache: "no-store", ...(body && { method: "POST", body: JSON.stringify(body) }) });
	const answer = await response.json();
	if (!answer.ok) throw refusedFor(answer.why);
	return answer;
}
/** The small copies are of all projects, whichever is asked. */
const askSmall = (id, clear) => ask("", { do: "small", ...(clear && { clear }) }, new URL(`../media/${encodeURIComponent(id)}`, location.href).href);

/** A part of a project smaller than this is not worth a word, in bytes. */
const SMALL = 1e6;

/** Answers what opens the window. */
export function storageDialog(surface) {
	const title = make("h2", { id: "storage-title" });
	const close = make("button", { type: "button", className: "signed" }, sign("close"));
	const projects = make("ul");
	const heading = make("h3", { className: "quiet" });
	const others = make("ul");
	const thrown = removedList({
		changed: (bytes) => look().then(() => {
			line.textContent = bytes === undefined ? "" : freed(bytes);
			close.focus();
		}, fails),
		fails: (error) => fails(error),
	});
	const inside = make("div", { className: "inside" }, projects, thrown.element, heading, others);
	const line = make("p", { className: "line" });
	line.setAttribute("role", "status");
	const total = make("span", { className: "total" });
	const dialog = make("dialog", { id: "storage" }, make("header", {}, title, close), inside, make("footer", {}, line, total));
	dialog.setAttribute("aria-labelledby", title.id);
	document.body.append(dialog);

	/** Goes up with every look: what an older one finds is not shown. */
	let turn = 0;
	const fails = (error) => (line.textContent = error.message);
	const freed = (bytes) => (bytes ? say(`${sizeOf(bytes)} freed`, `${sizeOf(bytes)} dikosongkan`) : say("Nothing could go yet", "Belum ada yang bisa dihapus"));

	/** A line of the second list. `does()` answers how many bytes it made free. */
	function other(label, side, name, does) {
		const made = make("li", {}, make("span", { className: "label", textContent: label }), make("span", { className: "side", textContent: side }));
		if (!does) return made;
		const button = make("button", { type: "button", textContent: name, ariaLabel: `${name}: ${label}` });
		button.addEventListener("click", async () => {
			inside.inert = true;
			line.textContent = "";
			try {
				const bytes = await does();
				await look();
				line.textContent = freed(bytes);
			} catch (error) {
				fails(error);
			}
			inside.inert = false;
			close.focus();
		});
		made.append(button);
		return made;
	}

	async function look() {
		const mine = ++turn;
		thrown.show().catch(fails);
		if (keptHere()) {
			const all = await serverProjects();
			projects.replaceChildren(...all.map((one) => projectLine(one, { side: sizeOf(one.bytes), gone: () => look().catch(fails), opened: () => shut(), fails: (why) => fails({ message: why }) })));
			total.textContent = say(`${sizeOf(all.reduce((sum, { bytes }) => sum + bytes, 0))} in all`, `Total ${sizeOf(all.reduce((sum, { bytes }) => sum + bytes, 0))}`);
			line.textContent = await keptHere().words();
			return;
		}
		const [names, sizes] = await Promise.all([serverProjects(), ask()]);
		const [first] = sizes.projects;
		// An editor without ffmpeg makes none.
		const small = first ? await askSmall(first.id).catch(() => null) : null;
		// How loud recordings are, and the editor's own files.
		const inBrowser = (await navigator.storage?.estimate?.().catch(() => null))?.usage ?? 0;
		if (mine !== turn) return;
		projects.replaceChildren(
			...sizes.projects.map(({ id, bytes, shared, versions, films }) =>
				projectLine(names?.find((one) => one.id === id) ?? { id, name: id }, {
					// What other projects have too stays when this one goes.
					side: shared ? say(`${sizeOf(bytes)} + ${sizeOf(shared)} shared`, `${sizeOf(bytes)} + ${sizeOf(shared)} bersama`) : sizeOf(bytes),
					// Parts of it, where they are worth a word.
					more: [
						...(films >= SMALL ? [say(`exported videos ${sizeOf(films)}`, `video jadi ${sizeOf(films)}`)] : []),
						...(versions >= SMALL ? [say(`earlier versions ${sizeOf(versions)}`, `versi lama ${sizeOf(versions)}`)] : []),
					],
					gone: () => look().catch(fails),
					fails: (why) => fails({ message: why }),
				}),
			),
		);
		const clear = say("Clear", "Kosongkan");
		const loose = sizes.projects.filter((one) => one.loose > 0);
		const looseBytes = loose.reduce((sum, one) => sum + one.loose, 0);
		const rows = [
			[small?.bytes, say("Small copies of videos", "Salinan kecil video"), async () => (await askSmall(first.id, true), small.bytes)],
			[looseBytes, say("Files no project uses", "File yang tidak dipakai proyek"), async () => {
				let bytes = 0;
				for (const { id } of loose) bytes += (await ask(`/${encodeURIComponent(id)}`, { clear: true })).bytes;
				return bytes;
			}],
			[sizes.left, say("Deleted projects, not removed yet", "Proyek terhapus yang belum hilang"), async () => (await ask("", { left: true })).bytes],
			[sizes.models, say("Models for the AI tools", "Model untuk alat AI")],
			[sizes.library, say("Your sounds, styles and templates", "Suara, gaya, dan template kamu")],
			[sizes.fetching, say("On their way from links", "Sedang diambil dari link")],
			[sizes.app, say("The editor itself", "Editornya sendiri")],
			[inBrowser, say("In this browser", "Di browser ini")],
		];
		others.replaceChildren(
			...rows
				.filter(([bytes]) => bytes > 0)
				.sort(([a], [b]) => b - a)
				.map(([bytes, label, does]) => other(label, sizeOf(bytes), clear, does)),
		);
		heading.hidden = !others.children.length;
		// The loose files are in the folders of the projects already.
		const all = [...sizes.projects.map(({ bytes }) => bytes), small?.bytes ?? 0, sizes.shared ?? 0, sizes.models, sizes.library, sizes.fetching, sizes.left, sizes.removed ?? 0, sizes.app ?? 0, inBrowser].reduce((sum, bytes) => sum + bytes, 0);
		total.textContent = say(`${sizeOf(all)} in all`, `Total ${sizeOf(all)}`);
		// It reads whole files, so the rest does not wait for it.
		repeats(mine).catch(fails);
	}

	async function repeats(mine) {
		const { files, bytes, left } = await ask("?repeated=1");
		if (mine !== turn || !dialog.open || (!files && !left)) return;
		const label = say("Files stored more than once", "File yang tersimpan dobel");
		const merge = async () => (await ask("", { merge: true })).bytes;
		heading.hidden = false;
		others.prepend(files ? other(label, sizeOf(bytes), say("Merge", "Gabungkan"), merge) : other(label, say("in an open project", "di proyek yang terbuka")));
	}

	const shut = () => {
		turn++;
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
		if (!(await serverProjects())) return send({ kind: "note", text: say("The files of this project are only in this browser.", "File proyek ini hanya ada di browser ini.") });
		title.textContent = say("Storage", "Penyimpanan");
		close.ariaLabel = say("Close", "Tutup");
		heading.textContent = say("Besides the projects", "Selain proyek");
		projects.replaceChildren();
		others.replaceChildren();
		heading.hidden = true;
		total.textContent = "";
		const measuring = say("Measuring", "Sedang diukur");
		line.textContent = measuring;
		dialog.showModal();
		await look().catch(fails);
		if (line.textContent === measuring) line.textContent = "";
	};
}
