// While the server's project is on its way there is nothing of it here yet: this lies over the editor then, so that
// nobody takes the empty one below it for the project, or edits there. When it does not open, it stays and says why.
import { inWords } from "./refusals.js";
import { say } from "./words.js";

/** After so long it is more than a slow start, in milliseconds. */
const LONG = 10_000;

const make = (tag, properties, ...inside) => {
	const element = Object.assign(document.createElement(tag), properties);
	element.append(...inside);
	return element;
};

/** Lays it over the editor. Answers `{ close(), failed(why) }`. */
export function opening() {
	const [line, word, why] = [make("i", { ariaHidden: "true" }), make("span"), make("p", { hidden: true })];
	const home = make("button", { type: "button", onclick: () => location.assign("../") });
	const again = make("button", { type: "button", className: "go", onclick: () => location.reload() });
	const buttons = make("div", { className: "buttons", hidden: true }, home, again);
	const veil = make("dialog", { id: "opening" }, make("div", {}, make("div", { className: "line", role: "status" }, line, word), why, buttons));
	/** Why it does not open. "": it takes long. */
	let reason = null;
	const write = () => {
		word.textContent = veil.ariaLabel = reason ? say("Can't open the project", "Proyek ini tidak bisa dibuka") : say("Opening the project", "Membuka proyek");
		home.textContent = say("To the projects", "Ke daftar proyek");
		again.textContent = say("Try again", "Coba lagi");
		why.textContent = reason ? inWords(reason) : say("This takes longer than usual. Is bopcut still running on this computer?", "Lebih lama dari biasanya. Bopcut masih jalan di komputer ini?");
		line.hidden = !!reason;
		why.hidden = buttons.hidden = reason === null;
	};
	const tell = (text) => {
		reason = text;
		write();
	};
	// Nothing goes past it into the empty editor (keys.js knows it too).
	for (const kind of ["dragover", "drop", "paste"])
		veil.addEventListener(kind, (event) => {
			event.preventDefault();
			event.stopPropagation();
			if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
		});
	// Escape does not take it away: there is nothing behind it.
	veil.addEventListener("cancel", (event) => event.preventDefault());
	// A browser does it all the same when it is pressed twice.
	veil.addEventListener("close", () => veil.isConnected && veil.showModal());
	// The language of the page is known with the settings, a moment after its first frame.
	const lang = new MutationObserver(write);
	lang.observe(document.documentElement, { attributeFilter: ["lang"] });
	write();
	document.body.append(veil);
	veil.showModal();
	const timer = setTimeout(tell, LONG, "");
	return {
		close() {
			clearTimeout(timer);
			lang.disconnect();
			veil.close();
			veil.remove();
		},
		failed(text) {
			clearTimeout(timer);
			tell(text || "?");
		},
	};
}
