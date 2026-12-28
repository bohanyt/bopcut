// Files dropped on the page. The interface hears of a drop at once, and gets the file when it is open.
import { ready, send } from "./bridge.js";
import { bringIn, newDrop, placeFile, takeTicket } from "./bin.js";
import { linkIn, openLinks } from "./links.js";
import { isForServer, isTable } from "./open-file.js";
import { TILE } from "./panel.js";
import { positionIn } from "./pointer.js";
import { isProjectFile, openProjectFile, takeIn } from "./projects.js";

const onProjects = (event) => !!event.target.closest?.("#projects");
/** On the timeline, or on the preview, over which the handles lie. */
const isOn = (surface, event) => surface.contains(event.target) || !!event.target.closest?.("#handles");
const onBin = (event) => !!event.target.closest?.("#bin");
/** The link that is dragged out of another tab or window. */
const linkOf = ({ dataTransfer }) => {
	const [first] = dataTransfer.getData("text/uri-list").split(/\r?\n/).filter((line) => line && !line.startsWith("#"));
	return linkIn(first) ?? linkIn(dataTransfer.getData("text/plain"));
};

export function acceptDrops(surface) {
	window.addEventListener("dragover", (event) => {
		event.preventDefault();
		const tile = event.dataTransfer.types.includes(TILE);
		const over = isOn(surface, event) || (!tile && (onProjects(event) || onBin(event)));
		event.dataTransfer.dropEffect = over ? "copy" : "none";
	});
	window.addEventListener("drop", (event) => {
		event.preventDefault();
		if (!ready()) return;
		const tile = event.dataTransfer.getData(TILE);
		if (tile) {
			if (isOn(surface, event)) putTile(JSON.parse(tile), positionIn(surface, event));
			return;
		}
		const files = [...event.dataTransfer.files];
		const link = files.length ? null : linkOf(event);
		if (link) {
			if (onBin(event)) openLinks(link);
			else if (isOn(surface, event)) openLinks(link, positionIn(surface, event));
			return;
		}
		if (onBin(event)) {
			bringIn(files);
			return;
		}
		const projects = files.filter(isProjectFile);
		// The page of projects takes a project file, and closes over it.
		if (onProjects(event)) {
			const [file] = projects;
			if (file)
				openProjectFile(file).then((opened) => opened && send({ kind: "press", part: "projects", key: "close" }));
			return;
		}
		if (!isOn(surface, event)) return;
		const [x, y] = positionIn(surface, event);
		const others = files.filter((file) => !projects.includes(file));
		for (const file of projects) openProjectFile(file);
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
	// What it is, is known when it is there. A photo with its light is for a 3D scene.
	if (isTable(file) || isForServer(file)) {
		try {
			const taken = await takeIn(file);
			if (taken && taken.what !== "font" && !/\.hdr$/i.test(file.name)) placeFile(taken.info.id, x, y);
		} catch (error) {
			send({ kind: "note", text: `Can't open ${file.name}: ${error.message}` });
		}
		return;
	}
	const ticket = takeTicket();
	send({ kind: "dropped", ticket, name: file.name, x, y, drop });
	try {
		const taken = await takeIn(file);
		if (taken) send({ kind: "opened", ticket, what: taken.what, media: taken.info });
	} catch (error) {
		send({ kind: "failed", ticket, why: error.message });
	}
}
