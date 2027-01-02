// A folder that is dropped on the page is what lies in it: the videos, pictures and sounds, also those of the folders in it.
import { kindOf } from "./open-file.js";
import { say } from "./words.js";

/** A camera's whole folder would be copied before anything shows. */
const MOST = 100;

/** All entries of a folder. The browser gives them in parts. */
async function entriesOf(folder) {
	const reader = folder.createReader();
	const all = [];
	for (let some; (some = await new Promise((done, fail) => reader.readEntries(done, fail))).length; ) all.push(...some);
	return all.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

async function filesOf(entry, into) {
	if (into.length >= MOST || entry.name.startsWith(".")) return;
	if (entry.isDirectory) for (const one of await entriesOf(entry)) await filesOf(one, into);
	else if (kindOf({ name: entry.name, type: "" })) into.push(await new Promise((done, fail) => entry.file(done, fail)));
}

/**
 * Null when no folder is among what was dropped, else a promise of `{ files, why }`: the files in their order, and a line
 * when something is left out. Call it while the drop is heard: later the browser tells nothing of it.
 */
export function openDropped(data) {
	const all = [...data.items].filter(({ kind }) => kind === "file").map((item) => ({ entry: item.webkitGetAsEntry?.(), file: item.getAsFile() }));
	if (!all.some(({ entry }) => entry?.isDirectory)) return null;
	return (async () => {
		const files = [];
		for (const { entry, file } of all) {
			if (entry?.isDirectory) await filesOf(entry, files);
			else if (file) files.push(file);
		}
		const names = all.filter(({ entry }) => entry?.isDirectory).map(({ entry }) => entry.name).join(", ");
		const why = !files.length ? say(`No video, picture or sound in ${names}`, `Tidak ada video, gambar, atau suara di ${names}`) : files.length >= MOST ? say(`The first ${MOST} files of ${names}`, `${MOST} file pertama dari ${names}`) : "";
		return { files, why };
	})().catch((error) => ({ files: [], why: error.message }));
}

/** The browser's own window for a folder, where the computer shows none. Answers the files in it that can be used. */
export const chooseFolderHere = () =>
	new Promise((done) => {
		const input = Object.assign(document.createElement("input"), { type: "file", webkitdirectory: true });
		input.addEventListener("change", () => done([...input.files].filter(({ name }) => !name.startsWith(".") && kindOf({ name, type: "" })).slice(0, MOST)));
		input.addEventListener("cancel", () => done([]));
		input.click();
	});
