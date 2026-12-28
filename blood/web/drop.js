// Files dropped on the page. The interface hears of a drop at once, and gets the file when it is open.
import { ready, report, send } from "./bridge.js";
import { media } from "./media.js";
import { openFile } from "./open-file.js";
import { positionIn } from "./pointer.js";
import { openProject } from "./projects.js";

let nextTicket = 1;
/** Files that were dropped together have the same number, so that they go in one after another. */
let nextDrop = 1;

const onProjects = (event) => !!event.target.closest?.("#projects");

export function acceptDrops(surface) {
	window.addEventListener("dragover", (event) => {
		event.preventDefault();
		const over = surface.contains(event.target) || onProjects(event);
		event.dataTransfer.dropEffect = over ? "copy" : "none";
	});
	window.addEventListener("drop", (event) => {
		event.preventDefault();
		if (!ready()) return;
		const files = [...event.dataTransfer.files];
		const projects = files.filter((file) => /\.json$/i.test(file.name));
		// The page of projects takes a project file, and closes over it.
		if (onProjects(event)) {
			const [file] = projects;
			file?.text().then(async (text) => {
				if (await openProject(text))
					send({ kind: "press", part: "projects", key: "close" });
			});
			return;
		}
		if (!surface.contains(event.target)) return;
		const [x, y] = positionIn(surface, event);
		const others = files.filter((file) => !projects.includes(file));
		for (const file of projects) file.text().then(openProject);
		// One file goes where it was dropped.
		const drop = others.length > 1 ? nextDrop++ : 0;
		for (const file of others) take(file, x, y, drop);
	});
}

async function take(file, x, y, drop) {
	const ticket = nextTicket++;
	send({ kind: "dropped", ticket, name: file.name, x, y, drop });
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
