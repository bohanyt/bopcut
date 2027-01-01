// Several recordings of the bin as the cameras of one clip: chosen there with Ctrl or Shift, or ticked in a small window,
// which also works with fingers and by keys. They are lined up by their sound (`camerasOf` in needs.js).
import { send, wake } from "./bridge.js";
import { media } from "./media.js";
import { camerasOf } from "./needs.js";
import { say } from "./words.js";

/** The chosen files, in the order they were chosen in: the first video is the first camera. */
const chosen = new Set();

const isRecording = (file) => !!file?.url && !file.role && (file.what === "video" || file.what === "sound");
const recordings = () => media.all().filter(isRecording);
/** Two or more, and a picture among them. */
const canBe = (files) => files.length > 1 && files.some(({ what }) => what === "video");

export const isChosen = (id) => chosen.has(id);
export const anyChosen = () => chosen.size > 0;

/** Chooses a file, or lets go of it. Without one it lets go of all. */
export function choose(id) {
	if (!id) chosen.clear();
	else if (!chosen.delete(id)) chosen.add(id);
	media.changes++;
	wake();
}

/** What the menu of this file has for it, or nothing. */
export function camerasItem(id) {
	if (!isRecording(media.get(id))) return null;
	const mine = [...chosen].filter((one) => isRecording(media.get(one)));
	const ready = chosen.has(id) && canBe(mine.map((one) => media.get(one)));
	if (!ready && !canBe(recordings())) return null;
	return [ready ? say("Make a multicam clip", "Jadikan klip multikamera") : say("Multicam clip with…", "Klip multikamera dengan…"), () => (ready ? makeOf(mine) : ask(id))];
}

function makeOf(ids) {
	choose("");
	camerasOf(ids).catch((error) => send({ kind: "note", text: error.message }));
}

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};

/** The window with all recordings of the project, this one and the chosen ones ticked. */
function ask(id) {
	const files = recordings().sort((one, other) => (other.info.id === id) - (one.info.id === id));
	const boxes = files.map(({ info }) => {
		const box = make("input", { type: "checkbox", checked: info.id === id || chosen.has(info.id) });
		box.dataset.key = info.id;
		return box;
	});
	const lines = files.map(({ info }, i) => make("label", {}, boxes[i], make("span", { textContent: info.name })));
	const title = make("h2", { id: "cameras-title", textContent: say("Multicam clip", "Klip multikamera") });
	const cancel = make("button", { type: "button", textContent: say("Cancel", "Batal") });
	const done = make("button", { type: "submit", className: "go", textContent: say("Make", "Buat") });
	const form = make("form", { method: "dialog" }, title, make("div", { className: "groups" }, ...lines), make("div", { className: "buttons" }, cancel, done));
	const dialog = make("dialog", { id: "cameras" }, form);
	dialog.setAttribute("aria-labelledby", title.id);
	const picked = () => boxes.filter(({ checked }) => checked).map(({ dataset }) => dataset.key);
	const mind = () => (done.disabled = !canBe(picked().map((one) => media.get(one)).filter(Boolean)));
	form.addEventListener("change", mind);
	form.addEventListener("submit", (event) => {
		event.preventDefault();
		const ids = picked();
		dialog.close();
		makeOf(ids);
	});
	cancel.addEventListener("click", () => dialog.close());
	dialog.addEventListener("close", () => {
		dialog.remove();
		setTimeout(wake);
	});
	document.body.append(dialog);
	mind();
	dialog.showModal();
	boxes[Math.min(1, boxes.length - 1)].focus();
}
