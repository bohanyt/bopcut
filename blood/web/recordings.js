// Several recordings of the bin as the cameras of one clip: chosen there (chosen.js), or ticked in a small window,
// which also works with fingers and by keys. They are lined up by their sound (`camerasOf` in needs.js).
import { send, wake } from "./bridge.js";
import { asChosen, choose } from "./chosen.js";
import { media } from "./media.js";
import { camerasOf } from "./needs.js";
import { say } from "./words.js";

const isRecording = (file) => !!file?.url && !file.role && (file.what === "video" || file.what === "sound");
const recordings = () => media.all().filter(isRecording);
/** Two or more, and a picture among them. */
const canBe = (files) => files.length > 1 && files.some(({ what }) => what === "video");

/** What the menu of this file has for it, or nothing. */
export function camerasItem(id) {
	if (!isRecording(media.get(id)) || !canBe(recordings())) return null;
	return [say("Multicam clip with…", "Klip multikamera dengan…"), () => ask(id)];
}

/** What the menu of the chosen files has, when they can be the cameras of one clip. The first that was chosen is the first camera. */
export function camerasOfChosen() {
	const ids = asChosen();
	const files = ids.map((id) => media.get(id));
	return files.every(isRecording) && canBe(files) ? [say("Make a multicam clip", "Jadikan klip multikamera"), () => makeOf(ids)] : null;
}

function makeOf(ids) {
	choose([]);
	camerasOf(ids).catch((error) => send({ kind: "note", text: error.message }));
}

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};

/** The window with all recordings of the project, this one ticked. */
function ask(id) {
	const files = recordings().sort((one, other) => (other.info.id === id) - (one.info.id === id));
	const boxes = files.map(({ info }) => {
		const box = make("input", { type: "checkbox", checked: info.id === id });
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
