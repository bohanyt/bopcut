// The picture at the playhead for a person: as a file, or in the clipboard to paste somewhere else. Both have one switch,
// whether it stands on a see-through ground. It is in the menu of the preview and in the export window, for as long as the
// page is open, and in no project.
import { send, wake } from "./bridge.js";
import { saveAs } from "./save-as.js";
import { say } from "./words.js";

let isClear = false;
/** Whether pictures are saved and copied without the background of the project. */
export const clearGround = () => isClear;
/** The menu says it: "clear" or "full". */
export const setGround = (ground) => (isClear = ground === "clear");
/** The export window says it, and the menu shows it. */
export function turnGround() {
	isClear = !isClear;
	send({ kind: "ground", clear: isClear });
}

/** `{ blob, name, notes }` as a download. Answers what to tell. */
export function savePicture({ blob, name, notes }) {
	saveAs(blob, name);
	return [name, ...notes].join("  ");
}

/** Copies the PNG that `made` promises. Answers what to tell, or nothing. */
export async function copyPicture(made) {
	try {
		// A browser wants to hear of it right after the press, and waits for the picture then.
		await navigator.clipboard.write([new ClipboardItem({ "image/png": made.then(({ blob }) => blob) })]);
	} catch (error) {
		// When it can't be drawn, that is what is told.
		const picture = await made;
		console.info(`The picture was not copied: ${error.message}`);
		return (await wantsFile()) ? savePicture(picture) : "";
	}
	const { notes } = await made;
	return [say("Picture copied", "Gambar disalin"), ...notes].join("  ");
}

/** Says that the browser refused, and asks whether a file will do. */
function wantsFile() {
	const make = (tag, properties, ...inside) => {
		const made = Object.assign(document.createElement(tag), properties);
		made.append(...inside);
		return made;
	};
	const words = make("p", { id: "save-it-words", textContent: say("The browser doesn't let this page copy pictures. Save it as a file?", "Browser tidak mengizinkan halaman ini menyalin gambar. Simpan sebagai file?") });
	const no = make("button", { type: "button", textContent: say("Cancel", "Batal") });
	const yes = make("button", { type: "button", className: "go", textContent: say("Save", "Simpan") });
	const dialog = make("dialog", { id: "save-it" }, make("form", { method: "dialog" }, words, make("div", { className: "buttons" }, no, yes)));
	dialog.setAttribute("aria-labelledby", words.id);
	document.body.append(dialog);
	return new Promise((done) => {
		let answer = false;
		no.addEventListener("click", () => dialog.close());
		yes.addEventListener("click", () => {
			answer = true;
			dialog.close();
		});
		// Escape closes it as well.
		dialog.addEventListener("close", () => {
			dialog.remove();
			setTimeout(wake);
			done(answer);
		});
		dialog.showModal();
		yes.focus();
	});
}
