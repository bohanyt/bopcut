// "Paste settings": the small window that asks which settings of the copied clip the selected ones get (editor/like.blood).
// What was picked last is picked again the next time.
import { send, wake } from "./bridge.js";
import { say } from "./words.js";

const GROUPS = [
	["look", "Look", "Tampilan"],
	["place", "Position", "Posisi"],
	["keys", "Animation", "Animasi"],
	["speed", "Speed", "Kecepatan"],
	["sound", "Sound", "Suara"],
];
/** Where the browser keeps the groups the person took out. */
const LEFT_OUT = "editor.like.out";

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};

function leftOut() {
	try {
		return new Set(JSON.parse(localStorage.getItem(LEFT_OUT) ?? "[]"));
	} catch {
		return new Set();
	}
}

/** Answers what opens the window. */
export function likeDialog(surface) {
	let out = leftOut();
	const title = make("h2", { id: "like-title" });
	const boxes = GROUPS.map(([key]) => {
		const box = make("input", { type: "checkbox" });
		box.dataset.key = key;
		return box;
	});
	const lines = boxes.map((box) => make("label", {}, box, make("span")));
	const cancel = make("button", { type: "button" });
	const done = make("button", { type: "submit", className: "go" });
	const form = make("form", { method: "dialog" }, title, make("div", { className: "groups" }, ...lines), make("div", { className: "buttons" }, cancel, done));
	const dialog = make("dialog", { id: "like" }, form);
	dialog.setAttribute("aria-labelledby", title.id);
	document.body.append(dialog);

	const picked = () => boxes.filter((box) => box.checked && !box.disabled).map((box) => box.dataset.key);
	const shut = () => {
		dialog.close();
		surface.focus({ preventScroll: true });
		setTimeout(wake);
	};
	form.addEventListener("change", ({ target }) => {
		if (target.checked) out.delete(target.dataset.key);
		else out.add(target.dataset.key);
		done.disabled = !picked().length;
	});
	form.addEventListener("submit", (event) => {
		event.preventDefault();
		const what = picked();
		try {
			localStorage.setItem(LEFT_OUT, JSON.stringify([...out]));
		} catch {
			// No storage: it is remembered as long as the page lives.
		}
		shut();
		send({ kind: "like", what });
	});
	cancel.addEventListener("click", shut);
	dialog.addEventListener("cancel", (event) => {
		event.preventDefault();
		shut();
	});
	// Enter in a box pastes, as it does on the button.
	form.addEventListener("keydown", (event) => {
		if (event.key !== "Enter" || event.target.type !== "checkbox" || done.disabled) return;
		event.preventDefault();
		form.requestSubmit(done);
	});
	/** `has` are the groups that the copied clip has something in, with commas between them, and then what the command is called. */
	return (has, ...called) => {
		if (dialog.open) return;
		const some = has.split(",");
		title.textContent = called.join(" ");
		GROUPS.forEach(([key, english, indonesian], i) => {
			lines[i].lastChild.textContent = say(english, indonesian);
			boxes[i].disabled = !some.includes(key);
			boxes[i].checked = some.includes(key) && !out.has(key);
		});
		cancel.textContent = say("Cancel", "Batal");
		done.textContent = say("Paste", "Tempel");
		done.disabled = !picked().length;
		dialog.showModal();
		(done.disabled ? boxes.find((box) => !box.disabled) : done).focus();
	};
}
