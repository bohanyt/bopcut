// Files dropped on the page. The interface hears of a drop at once, and gets the file when it is open.
import { arrive } from "./arrive.js";
import { ready, send } from "./bridge.js";
import { bringIn, newDrop, placeFile, placeFiles, takeTicket } from "./bin.js";
import { choose } from "./chosen.js";
import { openDropped } from "./dropped-folders.js";
import { draggedIn, holdsFiles } from "./drop-parse.js";
import { bringPicture, takeLink } from "./links.js";
import { isForServer, isTable, lottieOf } from "./open-file.js";
import { media } from "./media.js";
import { infoFor } from "./rate.js";
import { draggedTile, TILE } from "./panel.js";
import { positionIn } from "./pointer.js";
import { swapFor } from "./swap.js";
import { bring, isProjectFile, isShared, openProjectFile, sameIn } from "./projects.js";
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
		show(surface, event);
	});
	// It left the window, or was let go where nothing takes it.
	window.addEventListener("dragleave", (event) => event.relatedTarget ?? showNothing());
	window.addEventListener("dragend", showNothing);
	window.addEventListener("drop", (event) => {
		event.preventDefault();
		showNothing();
		if (!ready()) return;
		// What was let go there is what the next keys are for, and no file of Media any more.
		if (isOn(surface, event)) {
			choose([]);
			surface.focus({ preventScroll: true });
		}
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
		const inside = openDropped(event.dataTransfer);
		if (!inside) return takeFiles(files, "");
		// Last what was left out: the news that the others were added would take its place.
		inside.then(async ({ files, why }) => {
			if (files.length && ready()) await takeFiles(files, why);
			if (why) note(why);
		});

		function takeFiles(files, why) {
			if (onBin(event)) {
				// They are seen there, whichever tab was open. Captions and fonts are for the texts, which may be the open one.
				const isForTexts = (file) => isSubtitles(file) || /\.(ttf|otf|woff2?)$/i.test(file.name);
				if (!files.every(isForTexts)) send({ kind: "press", part: "tabs", key: "media" });
				return bringIn(files);
			}
			const projects = files.filter(isProjectFile);
			// The page of projects takes a project file, and closes over it. Other files get a new project there.
			if (onProjects(event)) {
				const [file] = projects;
				if (file)
					openProjectFile(file).then((opened) => opened && send({ kind: "press", part: "projects", key: "close" }));
				else if (files.length && isShared()) arrive({ files, why }, note);
				return;
			}
			if (!files.length) return;
			// Beside the timeline and the preview they go after the end, as from the bin.
			return putFiles(files, ...(isOn(surface, event) ? positionIn(surface, event) : [0, 0]));
		}
	});
}

let shown = "";

/** Shows where what is dragged would go: on the timeline, and around the picture or the bin when it is over one. */
function show(surface, event) {
	if (!ready()) return;
	const what = heldIn(event.dataTransfer);
	const isInBin = onBin(event) && what?.isFile;
	const isOver = what && !isInBin && !onProjects(event) && (what.isFile || isOn(surface, event));
	const [x, y] = isOn(surface, event) ? positionIn(surface, event).map(Math.round) : [0, 0];
	const { left, right, top, bottom } = document.getElementById("preview").getBoundingClientRect();
	const isOnPicture = isOver && event.clientX >= left && event.clientX <= right && event.clientY >= top && event.clientY <= bottom;
	document.getElementById("preview").classList.toggle("takes", !!isOnPicture);
	document.getElementById("bin").classList.toggle("takes", !!isInBin);
	const news = isOver ? { kind: "held", what: what.kind, x, y, len: what.len ?? 0 } : { kind: "held", what: "", x: 0, y: 0, len: 0 };
	if (JSON.stringify(news) === shown) return;
	shown = JSON.stringify(news);
	send(news);
}

function showNothing() {
	for (const taker of document.querySelectorAll(".takes")) taker.classList.remove("takes");
	if (!shown || JSON.parse(shown).what === "") return;
	shown = "";
	if (ready()) send({ kind: "held", what: "", x: 0, y: 0, len: 0 });
}

/** What is held, as `{ kind, len?, isFile? }` of `News.Held`. */
function heldIn(data) {
	const tile = draggedTile();
	if (tile?.feature === "media") {
		const file = media.get(tile.key);
		return { kind: { image: "image", model: "image", sound: "sound", lut: "effect" }[file?.what] ?? "video", len: file?.info.len };
	}
	if (tile) return { kind: tile.key.startsWith("cut:") ? "cut" : tile.feature === "looks" ? "effect" : tile.feature === "sound" ? "sound" : "tile" };
	if (!holdsFiles(data)) return null;
	// The first video, as the frame goes by that one too. Of some files the browser knows no kind.
	const kinds = [...data.items].filter(({ kind }) => kind === "file").map(({ type }) => type.split("/")[0]);
	const [kind] = ["video", "image", "audio"].filter((one) => kinds.includes(one));
	return { kind: kind === "audio" ? "sound" : (kind ?? "video"), isFile: true };
}

/** Puts files on the timeline at this point of the window, or where the playhead is (AT_PLAYHEAD in links.js). */
export function putFiles(files, x, y) {
	const projects = files.filter(isProjectFile);
	const subtitles = files.filter(isSubtitles);
	const others = files.filter((file) => !projects.includes(file) && !subtitles.includes(file));
	if (subtitles.length) bringIn(subtitles);
	for (const file of projects) lottieOf(file).then((picture) => (picture ? take(picture, x, y, 0) : openProjectFile(file)));
	// One file goes where it was dropped, and beside the timeline and the picture after the end.
	const drop = others.length > 1 || (!x && !y) ? newDrop() : 0;
	const same = [];
	const group = {};
	const all = others.map(async (file) => {
		const how = await take(file, x, y, drop, group);
		if (how === "same") same.push(file.name);
		return how;
	});
	// After the news that they were added. What could not be opened is the more important one.
	return Promise.all(all).then((each) => same.length && !each.includes("missed") && note(sameIn(same)));
}

/** A tile of a panel was let go over the timeline: `keys` when it is one of several files. A file with Alt held goes into the clip under it, in place of its own. */
function putTile({ feature, key, keys = [key] }, [x, y], isSwap) {
	if (feature === "media" && isSwap) swapFor({ x, y }, key);
	else if (feature === "media") placeFiles(keys, x, y);
	else send({ kind: "tile", feature, key, x, y });
}

/** Answers "same" for a file the project had already, and "missed" for one that can't be opened. */
async function take(file, x, y, drop, group) {
	const ticket = takeTicket();
	send({ kind: "dropped", ticket, name: file.name, x, y, drop });
	try {
		const taken = await bring(file, group);
		// What it is, is known when it is there. A font has no clip, and a photo with its light is for a 3D scene.
		if (isTable(file) || isForServer(file)) {
			send({ kind: "failed", ticket, why: "" });
			if (taken && taken.what !== "font" && !/\.hdr$/i.test(file.name)) await placeFile(taken.info.id, x, y);
			else note("");
		} else if (taken) send({ kind: "opened", ticket, what: taken.what, media: (await infoFor(taken.info.id)) ?? taken.info });
		return taken?.isSame ? "same" : "";
	} catch (error) {
		// Who stopped it knows that, and "Opening" is not true any more.
		if (error.isStop) note("");
		send({ kind: "failed", ticket, why: error.isStop ? "" : error.message });
		return error.isStop ? "" : "missed";
	}
}
