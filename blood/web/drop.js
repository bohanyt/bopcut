// Files dropped on the page. The interface hears of a drop at once, and gets the file when it is open.
import { learn, ready, send } from "./bridge.js";
import { openFile } from "./open-file.js";
import { positionIn } from "./pointer.js";

let nextTicket = 1;

export function acceptDrops(surface) {
	window.addEventListener("dragover", (event) => {
		event.preventDefault();
		const over = surface.contains(event.target);
		event.dataTransfer.dropEffect = over ? "copy" : "none";
	});
	window.addEventListener("drop", (event) => {
		event.preventDefault();
		if (!surface.contains(event.target) || !ready()) return;
		const [x, y] = positionIn(surface, event);
		for (const file of event.dataTransfer.files) take(file, x, y);
	});
}

async function take(file, x, y) {
	if (/\.json$/i.test(file.name)) return openProject(await file.text());
	const ticket = nextTicket++;
	learn(file.name);
	send({ kind: "dropped", ticket, name: file.name, x, y });
	try {
		send({ kind: "opened", ticket, media: await openFile(file) });
	} catch (error) {
		send({ kind: "failed", ticket, why: error.message });
	}
}

/** Opens the text of a project file. The interface checks it and says what is wrong with it. */
export function openProject(text) {
	learn(text);
	return send({ kind: "project", text });
}
