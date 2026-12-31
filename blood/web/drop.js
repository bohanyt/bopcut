// Files dropped on the page. The interface hears of a drop at once, and gets the file when it is open.
import { arrive } from "./arrive.js";
import { ready, send } from "./bridge.js";
import { bringIn, newDrop, placeFile, takeTicket } from "./bin.js";
import { draggedIn, holdsFiles } from "./drop-parse.js";
import { bringPicture, takeLink } from "./links.js";
import { isForServer, isTable, lottieOf } from "./open-file.js";
import { TILE } from "./panel.js";
import { positionIn } from "./pointer.js";
import { swapFor } from "./swap.js";
import { cannotOpen, isProjectFile, isShared, openProjectFile, takeIn } from "./projects.js";
import { isSubtitles } from "./subtitle-file.js";

const onProjects = (event) => !!event.target.closest?.("#projects");
/** On the timeline, or on the preview, over which the handles lie. */
const isOn = (surface, event) => surface.contains(event.target) || !!event.target.closest?.("#handles");
const onBin = (event) => !!event.target.closest?.("#bin");
const note = (text) => send({ kind: "note", text });

export function acceptDrops(surface) {
	window.addEventListener("dragover", (event) => {
		event.preventDefault();
		const tile = event.dataTransfer.types.includes(TILE);
		// Files go in wherever they are let go.
		const over = isOn(surface, event) || (!tile && (onProjects(event) || onBin(event) || holdsFiles(event.dataTransfer)));
		event.dataTransfer.dropEffect = over ? "copy" : "none";
	});
	window.addEventListener("drop", (event) => {
		event.preventDefault();
		if (!ready()) return;
		const tile = event.dataTransfer.getData(TILE);
		if (tile) {
			if (isOn(surface, event)) putTile(JSON.parse(tile), positionIn(surface, event), event.altKey);
			return;
		}
		const { files = [], picture, instead, link } = draggedIn(event.dataTransfer);
		if (picture || link) {
			if (!onBin(event) && !isOn(surface, event)) return;
			const at = onBin(event) ? null : positionIn(surface, event);
			if (picture) bringPicture(picture, at, instead);
			else takeLink(link, at);
			return;
		}
		if (onBin(event)) {
			bringIn(files);
			return;
		}
		const projects = files.filter(isProjectFile);
		// The page of projects takes a project file, and closes over it. Other files get a new project there.
		if (onProjects(event)) {
			const [file] = projects;
			if (file)
				openProjectFile(file).then((opened) => opened && send({ kind: "press", part: "projects", key: "close" }));
			else if (files.length && isShared()) arrive({ files }, note);
			return;
		}
		if (!files.length) return;
		// Beside the timeline and the preview they go after the end, as from the bin.
		putFiles(files, ...(isOn(surface, event) ? positionIn(surface, event) : [0, 0]));
	});
}

/** Puts files on the timeline at this point of the window, or where the playhead is (AT_PLAYHEAD in links.js). */
export function putFiles(files, x, y) {
	const projects = files.filter(isProjectFile);
	const subtitles = files.filter(isSubtitles);
	const others = files.filter((file) => !projects.includes(file) && !subtitles.includes(file));
	if (subtitles.length) bringIn(subtitles);
	for (const file of projects) lottieOf(file).then((picture) => (picture ? take(picture, x, y, 0) : openProjectFile(file)));
	// One file goes where it was dropped.
	const drop = others.length > 1 ? newDrop() : 0;
	for (const file of others) take(file, x, y, drop);
}

/** A tile of a panel was let go over the timeline. A file with Alt held goes into the clip under it, in place of its own. */
function putTile({ feature, key }, [x, y], isSwap) {
	if (feature === "media" && isSwap) swapFor({ x, y }, key);
	else if (feature === "media") placeFile(key, x, y);
	else send({ kind: "tile", feature, key, x, y });
}

async function take(file, x, y, drop) {
	// What it is, is known when it is there. A photo with its light is for a 3D scene.
	if (isTable(file) || isForServer(file)) {
		try {
			const taken = await takeIn(file);
			if (taken && taken.what !== "font" && !/\.hdr$/i.test(file.name)) placeFile(taken.info.id, x, y);
		} catch (error) {
			send({ kind: "note", text: cannotOpen(file.name, error) });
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
