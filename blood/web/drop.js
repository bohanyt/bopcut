// Files dropped on the page. The interface hears of a drop at once, and gets the file when it is open.
import { learn, ready, report, send } from "./bridge.js";
import { media } from "./media.js";
import { openFile } from "./open-file.js";
import { positionIn } from "./pointer.js";
import { openProject } from "./projects.js";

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
		const project = report()?.opened;
		const opened = await openFile(file);
		if (report()?.opened !== project) {
			// Another project was opened meanwhile, which didn't ask for this file.
			URL.revokeObjectURL(opened.url);
			return;
		}
		const info = media.add(opened);
		send({ kind: "opened", ticket, what: opened.what, media: info });
	} catch (error) {
		send({ kind: "failed", ticket, why: error.message });
	}
}
