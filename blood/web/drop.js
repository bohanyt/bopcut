// Files dropped on the page. The interface hears of a drop at once, and gets the file when it is open.
import { ready, report, send } from "./bridge.js";
import { bringIn, newDrop, placeFile, takeTicket } from "./bin.js";
import { media } from "./media.js";
import { openFile } from "./open-file.js";
import { TILE } from "./panel.js";
import { positionIn } from "./pointer.js";
import { openProject } from "./projects.js";

const onProjects = (event) => !!event.target.closest?.("#projects");
const onBin = (event) => !!event.target.closest?.("#bin");

export function acceptDrops(surface) {
	window.addEventListener("dragover", (event) => {
		event.preventDefault();
		const tile = event.dataTransfer.types.includes(TILE);
		const over = surface.contains(event.target) || (!tile && (onProjects(event) || onBin(event)));
		event.dataTransfer.dropEffect = over ? "copy" : "none";
	});
	window.addEventListener("drop", (event) => {
		event.preventDefault();
		if (!ready()) return;
		const tile = event.dataTransfer.getData(TILE);
		if (tile) {
			if (surface.contains(event.target)) putTile(JSON.parse(tile), positionIn(surface, event));
			return;
		}
		const files = [...event.dataTransfer.files];
		if (onBin(event)) {
			bringIn(files);
			return;
		}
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
		const drop = others.length > 1 ? newDrop() : 0;
		for (const file of others) take(file, x, y, drop);
	});
}

/** A tile of a panel was let go over the timeline. */
function putTile({ feature, key }, [x, y]) {
	if (feature === "media") placeFile(key, x, y);
	else send({ kind: "tile", feature, key, x, y });
}

async function take(file, x, y, drop) {
	const ticket = takeTicket();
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
