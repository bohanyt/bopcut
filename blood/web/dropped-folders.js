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

/** Puts what can be used of an entry into `found.files`, until there are enough. */
async function filesOf(entry, found) {
	// Nor is the rest of a whole disk read only to say once more that there is more.
	if (found.hasMore || entry.name.startsWith(".")) return;
	if (entry.isDirectory) {
		for (const one of await entriesOf(entry)) await filesOf(one, found);
		return;
	}
	if (!kindOf({ name: entry.name, type: "" })) return;
	if (found.files.length >= MOST) return void (found.hasMore = true);
	// One that is gone or locked costs only itself.
	await new Promise((done, fail) => entry.file(done, fail)).then((file) => found.files.push(file), () => found.missed.push(entry.name));
}

/** What a person has to know of the folder `name`, or nothing. */
function whyOf(name, { files, hasMore, missed }) {
	const lines = [];
	if (missed.length) lines.push(`${say("Can't read", "Tidak bisa membaca")} ${missed.slice(0, 3).join(", ")}${missed.length > 3 ? " …" : ""}`);
	else if (!files.length) lines.push(say(`No video, picture or sound in ${name}`, `Tidak ada video, gambar, atau suara di ${name}`));
	if (hasMore) lines.push(say(`Only the first ${MOST} files of ${name}`, `Hanya ${MOST} file pertama dari ${name}`));
	return lines.join(". ");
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
		const why = [];
		for (const { entry, file } of all) {
			if (!entry?.isDirectory) {
				if (file) files.push(file);
				continue;
			}
			const found = { files: [], hasMore: false, missed: [] };
			await filesOf(entry, found).catch(() => found.missed.push(entry.name));
			files.push(...found.files);
			why.push(whyOf(entry.name, found));
		}
		return { files, why: why.filter(Boolean).join(". ") };
	})();
}

/** The browser's own window for a folder, where the computer shows none. Answers as `openDropped`, and no files when it was closed. */
export const chooseFolderHere = () =>
	new Promise((done) => {
		const input = Object.assign(document.createElement("input"), { type: "file", webkitdirectory: true });
		input.addEventListener("change", () => {
			const usable = [...input.files].filter(({ name, webkitRelativePath }) => !/(^|\/)\./.test(webkitRelativePath || name) && kindOf({ name, type: "" }));
			const found = { files: usable.slice(0, MOST), hasMore: usable.length > MOST, missed: [] };
			done({ files: found.files, why: whyOf(input.files[0]?.webkitRelativePath.split("/")[0] ?? "", found) });
		});
		input.addEventListener("cancel", () => done({ files: [], why: "" }));
		input.click();
	});
