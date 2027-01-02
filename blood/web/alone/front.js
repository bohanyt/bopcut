// The first page (app/home.html) as a page of a website, with no server behind it. The projects are those of this browser.
// A file that is put here is kept first, and the editor opens with it.
import { MISSED } from "../arrive.js";
import { asKnown, openFile } from "../open-file.js";
import { onlyInstalled, say } from "../words.js";
import { ask, askToKeep, newId } from "./ask.js";
import { bringAllBack } from "./late.js";
import { removedHere } from "./removed.js";
import { forList, whereTheyAre, whyNoProject, whyNot } from "./says.js";
import { besideName } from "./store.js";

const lang = () => document.documentElement.lang;
/** Where a project of this browser opens. */
export const addressOf = (id) => `web/?${new URLSearchParams({ here: id })}`;

/** The projects of this browser, the one changed last first. None when it keeps nothing. */
export const projects = () => bringAllBack().then(() => ask("list")).then(forList, () => []);

/** Throws one away. Answers by what key it comes back (../removed.js). */
export async function remove(id) {
	if (!(await ask("remove", [id]))) throw Error(whyNot({ kind: "elsewhere" }));
	return `project/${id}`;
}
removedHere();

/** The words of the page that are others than with a server. */
export async function dress() {
	document.getElementById("new").search = `?lang=${lang()}`;
	document.querySelector("#none span").textContent = say("Drop a video here", "Taruh video di sini");
	const [about, where, whose] = ["about", "where", "whose"].map((id) => document.getElementById(id));
	about.textContent = say("A video editor that runs in this browser. Your files stay on this device.", "Editor video yang jalan di browser ini. File-mu tetap di perangkat ini.");
	about.hidden = whose.hidden = false;
	whose.textContent = say("Licenses", "Lisensi");
	where.textContent = await whereTheyAre();
	where.hidden = !document.querySelector("li");
}

/** A file of the person that holds a project: what `save` of the store takes, with a `blob` of each file. */
async function projectIn(file, tell) {
	if (/\.bopcut$/i.test(file.name)) {
		return ask("unpack", [file], { tell }).catch((error) => {
			throw Error(whyNoProject(error));
		});
	}
	const text = new Uint8Array(await file.arrayBuffer());
	try {
		if (!Array.isArray(JSON.parse(new TextDecoder().decode(text)).scenes)) throw Error();
	} catch {
		throw Error(whyNoProject({ kind: "damage" }));
	}
	return { text, files: [], beside: [] };
}

/**
 * Keeps these files as a new project and opens the editor with it. `tell` hears what happens in a line. Answers false
 * when nothing could be used; the line says why then.
 */
export async function arrive({ files = [], link, why }, tell) {
	if (link) {
		tell(onlyInstalled("Links work", "Link"));
		return false;
	}
	const missed = why ? [why] : [];
	const cannot = (file, why) => tell(missed[missed.push(`${say(`Can't open ${file.name}`, `${file.name} tidak bisa dibuka`)}: ${why}`) - 1]);
	const id = newId();
	const far = (file) => (bytes) => tell(`${file.name}: ${Math.floor((file.size ? bytes / file.size : 1) * 100)}%`);
	// What `openFile` knows of each, and a project that one of them holds: the others are in its bin then. Files that are
	// added to `files` meanwhile come too.
	const there = [];
	let project = { text: new Uint8Array(0), files: [], beside: [] };
	for (const given of files) {
		let file = given;
		try {
			file = await asKnown(given);
			if (/\.(json|bopcut)$/i.test(file.name)) {
				if (project.text.length) throw Error(say("one project at a time", "satu proyek dulu"));
				project = await projectIn(file, far(file));
				continue;
			}
			const { url, ...facts } = await openFile(file);
			URL.revokeObjectURL(url);
			there.push({ ...facts, bytes: file.size, type: file.type, blob: file });
		} catch (error) {
			cannot(file, error.message);
		}
	}
	if (!there.length && !project.text.length) return false;
	try {
		askToKeep();
		await ask("take", [id]);
		const all = [...project.files, ...there];
		for (const { id: name, name: called, blob } of all) if (blob) await ask("putFile", [id, name, blob], { tell: far({ name: called, size: blob.size }) });
		for (const { path, blob } of project.beside) await ask("putFile", [id, besideName(path), blob, "beside"]);
		await ask("save", [id, { text: project.text, files: all.map(({ blob: _, ...one }) => one) }]);
	} catch (error) {
		// Nothing of it stays behind. In the editor the same file can be used without being kept.
		await ask("end", [id]).catch(() => {});
		tell(`${whyNot(error)} ${say("You can put the file in a new project, but it is gone when you close that tab.", "File-nya bisa ditaruh di proyek baru, tapi hilang kalau tab-nya ditutup.")}`);
		return false;
	}
	if (missed.length) sessionStorage.setItem(MISSED, missed.join(". "));
	location.assign(addressOf(id));
	return true;
}
