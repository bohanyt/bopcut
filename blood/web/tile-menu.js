// The menu of a file in the bin: a new name, another place for a file that is gone, and out of the project. That of a
// folder: newer versions of the project's files out of it, and to close it. And that of several chosen files (chosen.js):
// what makes sense for all of them, and nothing else.
import { askFirst, findAgain, relink, renewFrom } from "./again.js";
import { goesOnTimeline, placeFiles } from "./bin.js";
import { projectText, send } from "./bridge.js";
import { choosesIn } from "./choosing.js";
import { allChosen, choose, chooseByTaps, isChosen, offersTaps, takeForMenu } from "./chosen.js";
import { missingFiles, RELINK } from "./missing.js";
import { closeFolder, folderAt } from "./folders.js";
import { keysFirst } from "./keys.js";
import { media } from "./media.js";
import { canHear, hearFile } from "./needs.js";
import { askMedia, isShared } from "./projects.js";
import { openModel } from "./model-view.js";
import { camerasItem, camerasOfChosen } from "./recordings.js";
import { fullOf, getFull } from "./full.js";
import { templateItems } from "./templates.js";
import { openTrimmer } from "./trimmer.js";
import { say } from "./words.js";

const note = (text) => send({ kind: "note", text });

/** Opens it with the right button, or with the key for menus, on a tile in `bin`. */
export function tileMenus(bin) {
	const menu = Object.assign(document.createElement("div"), { id: "tile-menu", popover: "auto", role: "menu" });
	document.body.append(menu);
	const open = (event) => {
		const tile = event.target.closest('.tile, .more, [data-key^="template:own:"]');
		if (!tile) return;
		const key = tile.dataset.key;
		if (tile.matches("[data-many]")) takeForMenu(key);
		const all = isChosen(key) ? allChosen() : [];
		// A key opens it at the tile.
		const at = event.clientX || event.clientY ? event : null;
		show(all.length > 1 ? itemsOfMany(all) : key?.startsWith("template:") ? templateItems(key) : [...tapsItem(tile, key), ...itemsOf(tile, key)], tile, at);
	};
	/** `beside`: the element it belongs to, where there is no point `at` of the window. */
	const show = (items, beside, at = null) => {
		if (!items.length) return;
		menu.replaceChildren(...items.map(([label, does]) => itemOf(menu, label, does)));
		menu.showPopover();
		const box = beside.getBoundingClientRect();
		const [x, y] = at ? [at.clientX, at.clientY] : [box.left, box.bottom];
		const { width, height } = menu.getBoundingClientRect();
		menu.style.left = `${Math.max(0, Math.min(x, innerWidth - width))}px`;
		menu.style.top = `${Math.max(0, Math.min(y, innerHeight - height))}px`;
		menu.firstElementChild.focus();
	};
	bin.addEventListener("contextmenu", (event) => {
		event.preventDefault();
		// The browser's own long press.
		if (finger) finger.isLong = true;
		else open(event);
	});
	bin.addEventListener("dragstart", (event) => finger && event.preventDefault(), true);

	// A finger that lies still on a tile opens it, once it is lifted: a menu that is there before goes with that.
	let finger = null;
	const forget = () => {
		clearTimeout(finger?.timer);
		finger = null;
	};
	bin.addEventListener("pointerdown", (event) => {
		forget();
		if (event.pointerType !== "touch" || !event.isPrimary) return;
		const mine = { x: event.clientX, y: event.clientY, isLong: false };
		mine.timer = setTimeout(() => {
			mine.isLong = true;
			navigator.vibrate?.(12);
		}, 480);
		finger = mine;
	});
	bin.addEventListener("pointermove", (event) => finger && Math.hypot(event.clientX - finger.x, event.clientY - finger.y) > 10 && forget());
	// Some browsers take the finger away once it lay still for long.
	for (const over of ["pointerup", "pointercancel"])
		bin.addEventListener(over, (event) => {
			const isLong = finger?.isLong;
			forget();
			if (!isLong) return;
			quietUntil = performance.now() + 400;
			// The browser can still make a press of it, which would shut the menu again.
			const now = () => {
				clearTimeout(late);
				waits = null;
				open(event);
			};
			const late = setTimeout(now, 150);
			waits = now;
		});
	let waits = null;
	// Neither is that finger a press on the tile, nor one that shut the menu.
	let quietUntil = 0;
	let isBeside = false;
	window.addEventListener("pointerdown", () => (isBeside = menu.matches(":popover-open")), true);
	bin.addEventListener(
		"click",
		(event) => {
			if (event.pointerType === "mouse" || !event.detail || (!isBeside && performance.now() > quietUntil)) return;
			event.preventDefault();
			event.stopImmediatePropagation();
			if (waits) setTimeout(waits);
		},
		true,
	);
	menu.addEventListener("contextmenu", (event) => event.preventDefault());
	// Escape shuts the menu, and not what is behind it too.
	keysFirst(({ key }) => {
		if (key !== "Escape" || !menu.matches(":popover-open")) return false;
		menu.hidePopover();
		return true;
	});
	menu.addEventListener("keydown", (event) => {
		const all = [...menu.children];
		const at = all.indexOf(document.activeElement);
		const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[event.key];
		if (to === undefined) return;
		event.preventDefault();
		all.at(to % all.length).focus();
	});
	choosesIn(bin, { add: addAll, remove: (keys) => removeAll(filesOf(keys)), goes: goesOnTimeline, menu: (keys, button) => keys.length && show(keys.length > 1 ? itemsOfMany(keys) : itemsOf(tileOf(bin, keys[0]), keys[0]), button) });
}

const tileOf = (bin, key) => bin.querySelector(`[data-key="${CSS.escape(key)}"]`);
/** Under fingers a long press leads to choosing: after it a tap is enough. */
const tapsItem = (tile, key) => (tile.matches("[data-many]") && offersTaps() ? [[say("Choose several", "Pilih beberapa"), () => chooseByTaps(key)]] : []);

const canGetWords = (key) => {
	const there = media.get(key);
	return !!there?.url && ["video", "sound"].includes(there.what) && there.unheard !== false && !there.silent && canHear();
};
/** Those of them that the project has and can let go. What only its clips know is not in its list. */
const filesOf = (keys) => (isShared() ? keys.map((key) => media.get(key)?.info ?? missingFiles().find(({ id, lost }) => id === key && !lost)).filter(Boolean) : []);

/** The menu of several files. Each line that is not for all of them says for how many. */
function itemsOfMany(keys) {
	const items = [];
	const go = keys.filter(goesOnTimeline);
	if (go.length) items.push([say(`Add ${go.length} to the timeline`, `Tambah ${go.length} ke timeline`), () => addAll(keys)]);
	const cameras = camerasOfChosen();
	if (cameras) items.push(cameras);
	if (keys.some((key) => missingFiles().some(({ id }) => id === key) && !media.get(key))) items.push([say(...RELINK), relink]);
	const unheard = keys.filter(canGetWords);
	if (unheard.length) items.push([unheard.length < keys.length ? say(`Get words of ${unheard.length}`, `Ambil kata dari ${unheard.length}`) : say("Get words", "Ambil kata"), () => hearAll(unheard)]);
	const files = filesOf(keys);
	if (files.length) items.push([say(`Remove ${files.length} from the project`, `Keluarkan ${files.length} dari proyek`), () => removeAll(files)]);
	return items;
}

function addAll(keys) {
	choose([]);
	placeFiles(keys.filter(goesOnTimeline), 0, 0).catch((error) => note(error.message));
}

async function hearAll(ids) {
	for (const id of ids) await hearFile(id);
}

/** How many clips of all scenes use one of these files: as their own, in a mask, or as the font of their text. */
function usersOf(files) {
	const names = files.flatMap(({ id }) => [id, ...(media.get(id)?.font ? [media.get(id).font.family] : [])]);
	const tracks = JSON.parse(projectText()).scenes.flatMap(({ tracks: { overlay = [], main, audio = [] } }) => [...overlay, ...(main ? [main] : []), ...audio]);
	return tracks.flatMap(({ elements = [] }) => elements).filter((clip) => {
		const text = JSON.stringify({ ...clip, id: "" });
		// "mask-1 0 4.5;mask-2 4.5 9": the masks of a clip and the seconds they are for.
		return names.some((name) => text.includes(JSON.stringify(name)) || text.includes(`"${name} `) || text.includes(`;${name} `));
	}).length;
}

/**
 * Takes files out of the project. Those that clips use stay, and that is said once. It asks first: a copy in the project is
 * deleted, as that of a recording, and undo is about the film alone.
 */
async function removeAll(files) {
	if (!files.length) return;
	// The server would refuse those.
	const stay = files.filter((file) => usersOf([file]));
	const go = files.filter((file) => !stay.includes(file));
	if (go.length) {
		const title = go.length === 1 ? say(`Remove ${go[0].name}?`, `Keluarkan ${go[0].name}?`) : say(`Remove ${go.length} files from the project?`, `Keluarkan ${go.length} file dari proyek?`);
		if (!(await askFirst(title, say(`Undo does not bring ${go.length === 1 ? "it" : "them"} back.`, "Urungkan tidak bisa mengembalikannya."), say("Remove", "Keluarkan")))) return;
	}
	let gone = 0;
	for (const file of go)
		try {
			await askMedia({ do: "remove", media: file.id });
			gone++;
		} catch (error) {
			if (!error.refused) return note(error.message);
			stay.push(file);
		}
	const taken = say(`${gone} ${gone === 1 ? "file" : "files"} removed.`, `${gone} file dikeluarkan.`);
	if (!stay.length) return note(taken);
	const clips = usersOf(stay);
	const why = clips === 1 ? say(`1 clip still uses ${stay.length === 1 ? stay[0].name : `${stay.length} files`}. Delete that clip first.`, `1 klip masih memakai ${stay.length === 1 ? stay[0].name : `${stay.length} file`}. Hapus klipnya dulu.`) : say(`${clips} clips still use ${stay.length === 1 ? stay[0].name : `${stay.length} files`}. Delete those clips first.`, `${clips} klip masih memakai ${stay.length === 1 ? stay[0].name : `${stay.length} file`}. Hapus klipnya dulu.`);
	note(gone ? `${taken} ${why}` : why);
}

function itemsOf(tile, key) {
	const there = media.get(key);
	const picks = there?.url && ["video", "sound"].includes(there.what) ? [[say("Pick a part", "Ambil sebagian"), () => openTrimmer(key).catch((error) => note(error.message))]] : [];
	if (picks.length && canHear()) {
		picks.push([say("Find moments", "Cari momen"), () => openTrimmer(key, { reads: true }).catch((error) => note(error.message))]);
		if (there.unheard !== false && !there.silent) picks.push([say("Get words", "Ambil kata"), () => hearFile(key)]);
	}
	const cameras = camerasItem(key);
	if (cameras) picks.push(cameras);
	if (there?.what === "model") picks.push([say("View 3D model", "Lihat model 3D"), () => openModel(key).catch((error) => note(error.message))]);
	const gone = there ? null : missingFiles().find(({ id }) => id === key);
	if (gone) picks.push([say(...RELINK), () => findAgain(gone)]);
	// The rest is the server's to do.
	if (!isShared()) return picks;
	const folder = folderAt(key);
	if (folder)
		return [
			[say("Newer versions…", "Versi baru…"), () => renewFrom(folder)],
			...(folder.isOpened ? [[say("Close folder", "Tutup folder"), () => closeFolder(folder.path).catch((error) => note(error.message))]] : []),
		];
	// One that only clips know can't get another name: the bin does not have it.
	if (gone?.lost) return picks;
	const file = there?.info ?? gone;
	if (!file) return [];
	return [
		...picks,
		...(["stopped", "failed"].includes(fullOf(key)) ? [[say("Get full quality", "Ambil kualitas penuh"), () => getFull(key)]] : []),
		[say("Rename", "Ganti nama"), () => rename(tile, file)],
		[say("Remove", "Keluarkan"), () => remove(file)],
	];
}

function itemOf(menu, label, does) {
	const button = Object.assign(document.createElement("button"), { type: "button", role: "menuitem" });
	button.append(Object.assign(document.createElement("span"), { className: "label", textContent: label }));
	button.addEventListener("click", () => {
		menu.hidePopover();
		does();
	});
	return button;
}

/** The name on the tile becomes a field. */
function rename(tile, { id, name }) {
	const label = tile.querySelector(".label");
	const box = label.getBoundingClientRect();
	const input = Object.assign(document.createElement("input"), { type: "text", value: name, id: "tile-name", ariaLabel: say("Name", "Nama") });
	Object.assign(input.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${Math.max(120, box.width)}px` });
	document.body.append(input);
	input.focus();
	// The ending of the file stays unless it is typed over.
	input.setSelectionRange(0, /\.\w{2,4}$/.test(name) ? name.lastIndexOf(".") : name.length);
	let left = false;
	const done = (takes) => {
		if (left) return;
		left = true;
		const typed = input.value.trim();
		input.remove();
		if (takes && typed && typed !== name) askMedia({ do: "rename", media: id, name: typed }).catch((error) => note(error.message));
	};
	input.addEventListener("blur", () => done(true));
	input.addEventListener("keydown", (event) => {
		event.stopPropagation();
		if (event.isComposing) return;
		if (event.key === "Enter" || event.key === "Escape") done(event.key === "Enter");
	});
}

async function remove({ id, name }) {
	try {
		await askMedia({ do: "remove", media: id });
	} catch {
		note(say(`A clip still uses ${name}. Delete that clip first.`, `${name} masih dipakai klip. Hapus klipnya dulu.`));
	}
}
