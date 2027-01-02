// Everything that is text and controls, as elements of the page: the header, the tabs and the places
// of the frame, the toolbar, the way back out of a scene, a menu and a dialog; the panels are drawn by
// panel.js. The interface says what is in them, as lists of parts (`Laid` in editor/parts.blood); the page builds, lays out and draws them, and answers with a
// press or with what was typed. So the browser gives them what it gives every page: text in any
// writing, the order of Tab, names and states for a screen reader, typing with an input method, and
// a dialog that keeps the rest of the page out of reach.
import { anglesRow } from "./angles.js";
import { cutView } from "./cut-view.js";
import { selectedNow } from "./aside.js";
import { binDid, binParts, chooseCaptions, chooseFiles } from "./bin.js";
import { changesCard, changesSign, onChanges } from "./ai-changes.js";
import { aiSign } from "./ai-sign.js";
import { binHead, isList } from "./bin-head.js";
import { chrome, inject, keepSettings, onFrame, report, send, wake } from "./bridge.js";
import { exportDialog, exported, onExport } from "./export.js";
import { setKeys, toEditor, typesIn } from "./keys.js";
import { goesQuick } from "./quick.js";
import { levels } from "./levels.js";
import { awayCard } from "./away.js";
import { likeDialog } from "./like.js";
import { putFiles } from "./drop.js";
import { bringCopied, keepCopied, tellCopied } from "./carry.js";
import { AT_PLAYHEAD, clipsCopied, openLinks } from "./links.js";
import { showCards } from "./dock.js";
import { drawNoteBox, showNoteBox } from "./note-box.js";
import { media } from "./media.js";
import { drawCorners } from "./corners.js";
import { drawOver } from "./over.js";
import { showOverlays } from "./overlays.js";
import { inStyle } from "./names.js";
import { panelIn } from "./panel.js";
import { turnSoundPlace } from "./finding.js";
import { openWords, showHandles } from "./handles.js";
import { sceneHands } from "./scene-hands.js";
import { goBack, pullSheet } from "./sheet.js";
import { drawPose } from "./posing.js";
import { rulesDialog } from "./rules.js";
import { saved } from "./saved.js";
import { hearLine } from "./recording.js";
import { allSaid, canReadAll, findLine, focusRecord, isScriptOpen, keepCodes, lettersNow, lineInView, nextLine, placeOfLine, pressRecord, readAll, scriptLine, scriptMeter, scriptText, showLine, scriptCard, turnScript } from "./script.js";
import { storageDialog } from "./storage.js";
import { smallCard } from "./small.js";
import { versionsDialog } from "./versions.js";
import { answerEdit, waitingCard } from "./waiting.js";
import { canOpenFolders, lookInFolders } from "./folders.js";
import { isShared, saveAsOne } from "./projects.js";
import { besideMenu, drawMenu, isDrawn } from "./menu.js";
import { tileMenus } from "./tile-menu.js";
import { sign } from "./signs.js";
import { showTrackEffects } from "./sound/ear.js";
import { settingsList } from "./settings-list.js";
import { setGround } from "./still.js";
import { chooseTemplates, templateDialog } from "./templates.js";
import { swapDialog } from "./swap.js";
import { binPlaces, BRING_CAPTIONS, BRING_SOUND } from "./bin-places.js";
import { briefPanel } from "./brief.js";
import { feedbackDialog } from "./feedback.js";
import { sceneCard } from "./scene-card.js";
import { freezeFrame } from "./freeze.js";
import { EV } from "./ui/abi.js";
import { halvesOf } from "./halves.js";
import { pickNose } from "./nose.js";
import { findAgain, relink } from "./again.js";
import { missingFiles, showMissing } from "./missing.js";
import { typeNext } from "./type-next.js";
import { onUpdate, showUpdate, updateSign } from "./updates.js";
import { panelDid } from "./wants.js";
import { say } from "./words.js";

/** The rooms the interface keeps free, see editor/parts.blood. */
const PREVIEW_SLOT = 1;
const BAR_SLOT = 2;
const PATH_SLOT = 3;
const ANGLES_SLOT = 12;
/** The features that stand in the panels of others (`guests_of` in shell/panels.blood). Their keys begin with their name. */
const GUESTS = ["moments", "cutout"];
const guestIn = (key) => GUESTS.find((guest) => key?.startsWith(`${guest} `));
/** News stays this long, in milliseconds. */
const NEWS = 8000;
const ESCAPE = 27;
/** The `side` of the command of a menu that is the one in use, such as the editor style. */
const NOW = "now";
/**
 * The rooms of the frame (`Editor.rooms` in editor/frame.blood), in the order of Tab: the name of each
 * in a press, its element and what a screen reader takes it for.
 */
const ROOMS = [
	["header", "header", null],
	["sheet", "div", null],
	["tabs", "div", "tablist"],
	["bin", "div", "tabpanel"],
	["stage", "div", null],
	["space", "div", "toolbar"],
	["offer", "div", "toolbar"],
	["player", "div", "toolbar"],
	["script", "div", null],
	["corner", "div", "toolbar"],
	["title", "div", null],
	["settings", "div", "region"],
];

/** For the checks: a panel to show in place of a feature's, as `{ place, parts, act }`. */
let sample = null;
let showAgain = () => {};
export function showSample(given) {
	sample = given;
	showAgain();
	drawOver();
}

/** The parts of the settings of the text that is selected, or of the template. */
function textParts({ panels }) {
	const found = panels.find(({ place, feature }) => place === "settings" && feature === "text");
	return found ? (JSON.parse(found.answer).got?.parts ?? []) : [];
}

/** The head with the sign for a newer version of the editor, before the button for the export, which says how far one is. */
function withUpdate(given) {
	const done = exported();
	const parts = done === null ? given : given.map((part) => (part.key === "export" ? { ...part, label: `${part.label} ${done}%` } : part));
	const at = parts.findIndex(({ key }) => key === "export");
	const all = parts.toSpliced(at < 0 ? parts.length : at, 0, ...updateSign());
	// What an AI changed stands where its edits that wait do: after the name of the project.
	const space = all.findIndex(({ kind }) => kind === "space");
	return all.toSpliced(space < 0 ? 0 : space + 1, 0, ...changesSign());
}

/** Opens the list of what an AI changed. */
let openChanges = () => {};

/** `player` is what `addPreview` answered, `recordKey` what the key for recording does. */
export function showPageChrome(surface, player, recordKey) {
	const bar = make("div", { id: "bar", role: "toolbar", ariaLabel: "Tools" });
	const path = make("nav", { id: "path", ariaLabel: "Scenes" });
	const details = make("div", { id: "details" });
	const news = make("p", { id: "note", role: "status", hidden: true });
	const shade = make("div", { id: "menu-shade", hidden: true });
	const menu = make("div", { id: "menu", role: "menu", hidden: true });
	const dialog = make("dialog", { id: "dialog" });
	dialog.setAttribute("aria-labelledby", "dialog-title");
	const rooms = ROOMS.map(([key, tag, role]) => {
		const box = make(tag, { id: key === "header" ? "head" : key, className: "room" });
		if (role) box.role = role;
		return { key, box, slot: -1, show: strip(box, key, surface) };
	});
	for (const row of [bar, path, ...rooms.map((room) => room.box)])
		row.hidden = true;
	const angles = anglesRow(surface);
	// In the order they have on the screen, which is the order of Tab.
	surface.before(...rooms.map((room) => room.box), bar, path);
	surface.after(shade, menu, dialog, news);
	const boxOf = (key) => rooms.find((room) => room.key === key).box;
	const fits = ["tabs", "title"].map((key) => tabsArrow(boxOf(key), surface));
	const inBin = make("div", { className: "panel" });
	const inSettings = make("div", { className: "panel" });
	const fromLink = () => openLinks("");
	const top = binHead({ files: () => chooseFiles(), folder: () => binDid({ does: "press", key: "folder" }), link: fromLink }, { folder: canOpenFolders, link: isShared });
	const places = binPlaces((key) => press("tabs", key), () => showAgain(), { brief: isShared });
	const brief = briefPanel();
	boxOf("bin").append(places.box, top.head, inBin, brief.box);
	boxOf("settings").append(details, inSettings);
	boxOf("player").before(angles.box);
	scriptCard(boxOf("script"), surface);
	hearLine(lineInView, { isOpen: isScriptOpen, turn: turnScript, line: scriptLine, show: showLine, find: findLine, text: scriptText, focus: focusRecord, press: pressRecord, place: placeOfLine, keep: keepCodes, next: nextLine, letters: lettersNow, allSaid, whole: readAll, canWhole: canReadAll, meter: scriptMeter });
	/** The features whose panels are open, and the words of the bin. */
	const open = { bin: "", settings: "" };
	let words = [];
	let guests = [];
	/** All parts of the open panel of the bin, also those that are not shown now. */
	let inOpen = [];
	const keepTemplate = templateDialog(surface);
	const did = (place) => (what) => {
		if (sample?.place === place) return sample.act(what);
		if (what.key === BRING_CAPTIONS) return void (what.does === "press" && chooseCaptions());
		if (what.key === BRING_SOUND) return void (what.does === "press" && chooseFiles(["audio/*"], (files) => putFiles(files, ...AT_PLAYHEAD)));
		if (place === "bin" && ["saveTemplate", "addTemplate"].includes(what.key)) return void (what.does === "press" && (what.key === "addTemplate" ? chooseTemplates : keepTemplate)());
		if (what.key.startsWith("from:")) {
			if (what.does === "press") turnSoundPlace(what.key);
			return showAgain();
		}
		const guest = guestIn(what.key);
		if (guest) panelDid({ place, feature: guest, ...what, key: what.key.slice(guest.length + 1) });
		else if (place === "bin" && open.bin === "media") binDid(what);
		else if (place === "bin" && open.bin === "text" && what.does === "press") addText(what);
		else panelDid({ place, feature: open[place], ...what });
	};
	/** What is typed after a text came in is for that one. */
	function addText(what) {
		const { clips } = report();
		const comes = async () => {
			await panelDid({ place: "bin", feature: "text", ...what });
			for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
			return report().clips === clips + 1 && report().selected === 1;
		};
		typeNext(comes());
	}
	const binPanel = panelIn(inBin, surface, did("bin"));
	const settingsPanel = panelIn(inSettings, surface, did("settings"));
	/** The panels under each other, in a style with cards. */
	const list = settingsList(
		boxOf("settings"),
		surface,
		(feature) => (what) => {
			const guest = guestIn(what.key);
			panelDid({ place: "settings", feature: guest ?? feature, ...what, key: guest ? what.key.slice(guest.length + 1) : what.key });
		},
		(feature) => press("title", feature),
	);
	boxOf("title").addEventListener("click", ({ target }) => {
		const { key } = target.closest('button[role="tab"]')?.dataset ?? {};
		if (key && document.body.classList.contains("cards")) list.jump(key);
	});
	tileMenus(inBin);
	/** Shows a file in the bin, which the interface has opened: whatever is looked for there gives way to it. */
	function revealFile(id) {
		top.showAll();
		let tries = 60;
		const look = () => {
			const tile = inBin.querySelector(`.tile[data-key="${CSS.escape(id)}"]`);
			if (!tile) return void (tries-- > 0 && requestAnimationFrame(look));
			tile.scrollIntoView({ block: "center" });
			tile.focus({ preventScroll: true });
			tile.classList.add("found");
			setTimeout(() => tile.classList.remove("found"), 1600);
		};
		requestAnimationFrame(look);
	}
	boxOf("tabs").addEventListener("click", (event) => places.opens(event.target.closest("button")?.dataset.key) && event.stopImmediatePropagation(), true);
	const showNews = newsIn(news);
	const showCut = cutView(surface);
	const handles = showHandles(surface, player);
	const hands = sceneHands(surface, player, boxOf("space"));
	const versions = versionsDialog(surface);
	const waits = waitingCard(surface);
	const changes = changesCard(surface);
	openChanges = changes.open;
	awayCard(surface, versions, changes.open);
	const answers = (keep) => (scene, ...note) => answerEdit(keep, scene, note.join(" "));
	const showOver = showOverlays(surface, { space: hands.does, reveal: (...id) => revealFile(id.join(" ")), export: exportDialog(surface, player), versions, waiting: waits.open, pack: saveAsOne, keep: answers(true), reject: answers(false), rules: rulesDialog(surface), storage: storageDialog(surface), small: smallCard(surface), like: likeDialog(surface), copied: () => (clipsCopied(), keepCopied()), bring: bringCopied, begun: tellCopied, face: pickNose, halves: halvesOf, swap: swapDialog(surface), template: keepTemplate, freeze: freezeFrame, relink: (...id) => findAgain(missingFiles().find((file) => file.id === id.join(" "))), home: () => (location.pathname.endsWith("/web/") ? location.assign("../") : send({ kind: "press", part: "header", key: "projects" })), feedback: feedbackDialog(surface, () => player.snapshot()), record: () => recordKey(), box: drawNoteBox, frame: () => player.saveFrame(), copyFrame: () => player.copyFrame(), ground: setGround, quality: (name) => (player.quality = name), effects: showTrackEffects, scenes: sceneCard(surface) });

	const showBar = strip(bar, "bar", surface);
	const showPath = strip(path, "path", surface);
	const showDetails = strip(details, "details", surface);
	const showMenu = popup(menu, shade, surface);
	const showDialog = modal(dialog);
	let showHead = () => {};
	onUpdate(() => showHead());
	onExport(() => showHead());
	onChanges(() => showHead());
	let staged = "";
	let seen = -1;
	let asked = null;
	/** What lies over the timeline of a phone: "bin", "settings", "script" or nothing. */
	let drawer = "";
	const shutSheet = () => press("sheet", "close");
	pullSheet(["sheet", "tabs", "title"].map(boxOf), () => drawer !== "", shutSheet);
	const wayBack = goBack(shutSheet);
	/** Whether the rows stand before the sheet on the page, as on a phone. */
	let isUnder = false;
	/** What the settings of a phone are about. */
	let about = "";
	function show(laid) {
		drawer = laid.drawer;
		wayBack(drawer !== "");
		// The sheet lies over them, and the cards, the news and the menus over the sheet: what comes later on the page lies on top.
		if (laid.phone !== isUnder) {
			isUnder = laid.phone;
			if (isUnder) boxOf("header").after(bar, path);
			else surface.before(bar, path);
		}
		setLook(laid.look);
		if (document.documentElement.lang !== laid.lang) {
			document.documentElement.lang = laid.lang;
			// Who listens to the frames was told of this one before: their words come with the next.
			setTimeout(wake);
			bar.ariaLabel = say("Tools", "Alat");
			path.ariaLabel = say("Scenes", "Daftar scene");
		}
		setKeys(laid.keys);
		keepSettings(laid.kept);
		for (const room of rooms) {
			const now = laid.rooms.find((one) => one.key === room.key);
			room.slot = now?.slot ?? -1;
			if (!now) continue;
			if (room.box.ariaLabel !== now.name) room.box.ariaLabel = now.name;
			if (room.key === "title") room.box.role = now.parts[0]?.kind === "tab" ? "tablist" : null;
			if (room.key === "header") showHead = () => room.show(withUpdate(now.parts));
			if (room.key === "header") showHead();
			else if (room.key === "tabs") showTabs(laid);
			else if (room.key !== "bin" && room.key !== "settings" && room.key !== "script" && room.key !== "space") room.show(now.parts);
		}
		angles.show(laid.angles);
		// What the panels show depends on it.
		document.body.classList.toggle("cards", laid.cards.length > 0);
		showPanels(laid);
		showCards(laid.cards);
		showMissing(laid, relink);
		// The own style has its tabs as signs in a column, the others by name in a row.
		const { style } = JSON.parse(laid.kept);
		const inColumn = laid.cards.length > 0 && style === "bopcut";
		document.body.classList.toggle("tops", laid.cards.length > 0 && !inColumn);
		document.body.dataset.style = style;
		for (const key of ["tabs", "title"]) boxOf(key).ariaOrientation = inColumn ? "vertical" : null;
		handles.show(laid.placed, laid.in_scene !== "", () => textParts(laid));
		hands.show(laid.in_scene);
		showNoteBox(laid.boxed);
		showNews(showCut(laid.cut_views[0], laid.note));
		// Which project is in which tab of the browser.
		const header = laid.rooms.find(({ key }) => key === "header")?.parts;
		const called = header?.find(({ kind }) => kind === "field")?.side;
		// Until something is in the film the files show how they get there.
		document.body.classList.toggle("no-film", header?.find(({ key }) => key === "export")?.on === false);
		if (called && document.title !== called) document.title = called;
		bar.classList.toggle("upright", laid.upright);
		document.body.dataset.hand = laid.hand;
		document.body.classList.toggle("plain-numbers", laid.plain_numbers);
		bar.ariaOrientation = laid.upright ? "vertical" : null;
		const first = bar.firstElementChild?.dataset.key;
		showBar(laid.bar);
		// Another row, for another thing that is selected: from its beginning.
		if (laid.phone && bar.firstElementChild?.dataset.key !== first) bar.scrollLeft = 0;
		showPath(laid.path);
		showDetails(laid.details);
		selectedNow(laid.details.find(({ kind }) => kind === "field")?.key ?? null);
		showMenu(laid);
		showDialog(laid);
		waits.show(laid.staged);
		// One the person answered there is none to look at here.
		const waiting = JSON.stringify(laid.staged);
		if (waiting !== staged) changes.look();
		staged = waiting;
		showOver(laid);
		// On a phone the settings roll as one: those of another clip or another tab begin at their top. A part that is asked for comes after it.
		const now = drawer === "settings" ? `${laid.open_settings} ${laid.details.find(({ kind }) => kind === "field")?.key}` : "";
		if (now && now !== about) requestAnimationFrame(() => (boxOf("settings").scrollTop = 0));
		about = now;
		// A command asked for a field, for example Rename.
		if (asked !== null && laid.asked !== asked) {
			const field = [...details.querySelectorAll("input")].find(
				(input) => input.dataset.key === laid.focus,
			);
			// The name of a clip is only there while it is written, in a style with cards.
			if (field && details.contains(field)) {
				details.classList.add("names");
				field.addEventListener("blur", () => details.classList.remove("names"), { once: true });
			}
			field?.focus({ preventScroll: true });
			field?.setSelectionRange(field.value.length, field.value.length);
			if (laid.focus === "words") openWords();
			// Or for a part of a panel. Its room is there after this frame.
			const part = /^part (.*)$/s.exec(laid.focus)?.[1];
			if (part) places.turnTo(laid.open, inOpen, part);
			if (part) requestAnimationFrame(() => (drawer !== "settings" && binPanel.reveal(part)) || (drawer !== "bin" && (settingsPanel.reveal(part) || list.reveal(part))));
		}
		asked = laid.asked;
	}
	function showTabs(laid) {
		const parts = laid.rooms.find(({ key }) => key === "tabs")?.parts;
		if (parts) rooms.find(({ key }) => key === "tabs").show(places.rail(parts, laid.cards.length > 0, JSON.parse(laid.kept).style === "capcut"));
	}
	function showPanels(laid) {
		const { style, lang } = JSON.parse(laid.kept);
		const partsOf = (place, feature) => {
			const found = laid.panels.find((one) => one.place === place && one.feature === feature);
			return inStyle(style, lang, feature, found ? (JSON.parse(found.answer).got?.parts ?? []) : []);
		};
		showAgain = () => {
			// Another part of a panel can have another tab.
			showTabs(laid);
			showPanels(laid);
		};
		/** What a guest has to do here; a hint alone is no reason to show it. */
		const partsOfGuest = (place, guest) => {
			const parts = partsOf(place, guest).map((part) => ({ ...part, key: `${guest} ${part.key}` }));
			return parts.some(({ kind }) => kind !== "text") ? parts : [];
		};
		const foldedGuest = (guest, name, parts) => (parts.length ? [{ kind: "more", key: guest, label: name }, ...parts, { kind: "end", key: `${guest} end` }] : []);
		open.bin = laid.open;
		open.settings = laid.open_settings;
		words = laid.bin_words;
		guests = partsOfGuest("bin", "moments");
		const inPlace = partsOf("bin", laid.open);
		if (laid.open !== "media") {
			top.show(false, project);
			inBin.classList.remove("as-list");
		}
		// A tab whose feature shows nothing yet has its name.
		const name = laid.rooms.find((room) => room.key === "bin")?.name ?? "";
		const empty = [{ kind: "text", key: "empty", label: name, side: "empty" }];
		places.show();
		inOpen = inPlace;
		inBin.classList.toggle("form", places.part(laid.open) === "captions");
		const isBrief = places.part(laid.open) === "brief" && sample?.place !== "bin";
		inBin.hidden = isBrief;
		brief.show(isBrief);
		if (sample?.place === "bin") binPanel.show("sample", sample.parts);
		else if (laid.open !== "media") binPanel.show(laid.open, inPlace.length ? places.only(laid.open, inPlace) : empty);
		else showFiles();
		// Another tab begins at its top, however far the one before was rolled.
		const place = `${laid.open} ${places.part(laid.open)}`;
		if (inBin.dataset.place !== place) {
			inBin.dataset.place = place;
			inBin.scrollTop = 0;
		}
		const beside = (feature) => {
			const parts = partsOf("settings", feature);
			if (feature === "looks") {
				// Taking the background away stands before the green screen. The fold has its heading.
				const away = partsOfGuest("settings", "cutout").filter(({ kind, side }) => kind !== "text" || side !== "title");
				const green = parts.findIndex(({ key }) => /(^|:)green-screen$/.test(key));
				const at = green < 0 ? parts.length : green - (parts[green - 1]?.kind === "more" ? 1 : 0);
				parts.splice(at, 0, ...foldedGuest("cutout", say("Background", "Latar"), away));
			}
			return parts;
		};
		if (sample?.place === "settings") {
			list.clear();
			settingsPanel.show("sample", sample.parts);
		} else if (laid.cards.length) {
			settingsPanel.show("", []);
			const tabs = laid.rooms.find(({ key }) => key === "title")?.parts.filter(({ kind }) => kind === "tab") ?? [];
			list.show([{ feature: "moments", name: "", parts: partsOfGuest("settings", "moments") }, ...tabs.map(({ key, label }) => ({ feature: key, name: label, parts: beside(key) }))], laid.open_settings);
		} else {
			list.clear();
			settingsPanel.show(laid.open_settings, [...foldedGuest("moments", say("Quick tools", "Alat cepat"), partsOfGuest("settings", "moments")), ...beside(laid.open_settings)]);
		}
	}
	// Files come into a folder while the person is elsewhere.
	window.addEventListener("focus", () => open.bin === "media" && lookInFolders());
	let files = -1;
	let project = -1;
	function showFiles() {
		files = media.changes;
		top.show(true, project);
		inBin.classList.toggle("as-list", isList());
		binPanel.show("media", [...binParts(words), ...guests]);
	}
	/** All but the rows that tell the time, as it was laid out last while it played, and when that was. */
	let rest = "";
	let restAt = 0;
	/** While it plays, a frame that has only another time in those rows leaves the rest of the page alone. */
	function onlyTime(laid) {
		const now = JSON.stringify({ ...laid, rooms: laid.rooms.map((one) => (TIMED.includes(one.key) ? one.key : one)) });
		if (now !== rest || performance.now() - restAt >= AGAIN) {
			rest = now;
			restAt = performance.now();
			return false;
		}
		for (const { key, parts } of laid.rooms) if (TIMED.includes(key)) rooms.find((one) => one.key === key).show(parts);
		return true;
	}
	onFrame(({ state, surfaces }) => {
		corner = surface.getBoundingClientRect();
		let changed = state.chrome !== seen;
		const runs = state.playing || goesQuick();
		if (!runs) rest = "";
		if (changed) {
			seen = state.chrome;
			const laid = chrome();
			if (laid && runs && onlyTime(laid)) changed = false;
			else if (laid) show(laid);
		}
		const slot = (id) => surfaces.find((slot) => slot.slotId === id);
		place(bar, surface, slot(BAR_SLOT));
		place(path, surface, slot(PATH_SLOT));
		place(angles.box, surface, slot(ANGLES_SLOT));
		angles.draw(state);
		for (const room of rooms)
			if (place(room.box, surface, slot(room.slot))) changed = true;
		if (changed) for (const fit of fits) fit();
		if (open.bin === "media" && project !== state.opened) {
			project = state.opened;
			lookInFolders();
		}
		if (open.bin === "media" && !sample && files !== media.changes) showFiles();
		binPanel.drawTiles();
		settingsPanel.drawTiles();
		list.drawTiles();
		drawCorners();
		drawOver();
		drawPose();
		handles.draw(state, slot(PREVIEW_SLOT), corner);
		hands.draw(state, slot(PREVIEW_SLOT), corner);
	});
}

/** Every text the page laid out, for the checks: `{ text, x, y, w, h, page }` like a text of a frame. */
export function pageTexts() {
	const found = document.querySelectorAll(
		":is(.room, #bar, #path, #menu, #dialog, #like, #keys, #projects, #export, #rules, #storage, #links, #small, #away, #waiting, #changes) :is(.label, .text, .side, .mark, .name, h2), #note",
	);
	return [...found]
		.filter((element) => element.textContent && element.getClientRects().length)
		.map((element) => {
			const { x, y, width: w, height: h } = element.getBoundingClientRect();
			// A panel is scrolled: what is above or below it is not on the screen.
			const panel = element.closest(".panel")?.getBoundingClientRect();
			if (panel && (y >= panel.bottom || y + h <= panel.top)) return null;
			return { text: element.textContent, x, y, w, h, page: true };
		})
		.filter(Boolean);
}

const press = (part, key) => send({ kind: "press", part, key });
/** The button that was pressed last: a menu it opened stands beside it. */
let pressed = null;
const isOff = (button) => button.ariaDisabled === "true" || button.disabled;

function make(tag, properties = {}) {
	return Object.assign(document.createElement(tag), properties);
}

/** The preview over the whole screen, with the row under it, and back. */
function wholeScreen() {
	if (document.fullscreenElement) return void document.exitFullscreen();
	document.getElementById("preview")?.requestFullscreen?.().catch((error) => console.info(`No full screen: ${error.message}`));
}

/** News for the person: there for a while, or until the next one. */
function newsIn(box) {
	let timer = 0;
	let shown = "";
	return (text) => {
		if (text === shown) return;
		shown = text;
		clearTimeout(timer);
		if (text) {
			box.textContent = text;
			// The same news can come again later.
			timer = setTimeout(() => send({ kind: "note", text: "" }), NEWS);
		}
		box.hidden = !text;
	};
}

/** The values of the theme, for chrome.css. */
function setLook(look) {
	const root = document.documentElement.style;
	for (const { name, kind, value } of look) {
		const text =
			kind === "color"
				? `#${value.toString(16).padStart(6, "0")}`
				: kind === "length"
					? `${value}px`
					: String(value);
		if (root.getPropertyValue(`--${name}`) !== text)
			root.setProperty(`--${name}`, text);
		// The fields and scroll bars of the browser go with it, and so does the line around what has the focus.
		if (name !== "panel") continue;
		const isLight = ((value >> 16) & 255) + ((value >> 8) & 255) + (value & 255) > 384;
		root.colorScheme = isLight ? "light" : "dark";
		root.setProperty("--focus", isLight ? "#3c4148" : "#dee2e7");
	}
}

/** In a film that plays the page is laid out whole at least this often, in milliseconds: something on it may have changed by itself. */
const AGAIN = 500;
/** The rows that may show the time: which of them does depends on the style. */
const TIMED = ["player", "corner", "stage"];

/** Where the surface is on the page, in this frame: the free edges of a phone move it (phone.css). */
let corner = null;

/** Moves the toolbar to the room the interface keeps free for it. True when it moved. */
function place(bar, surface, slot) {
	if (bar.hidden !== !slot?.visible) bar.hidden = !slot?.visible;
	if (bar.hidden) return false;
	const box = corner ?? surface.getBoundingClientRect();
	const wanted = `${slot.rect} ${box.left} ${box.top}`;
	if (bar.dataset.at === wanted) return false;
	bar.dataset.at = wanted;
	const [x, y, w, h] = slot.rect;
	Object.assign(bar.style, {
		left: `${box.left + x}px`,
		top: `${box.top + y}px`,
		width: `${w}px`,
		height: `${h}px`,
	});
	return true;
}

/**
 * An arrow at the end of the tabs that brings the next ones, while there are more than fit. For the
 * pointer only: the arrow keys reach every tab. Answers a function that looks again whether they fit.
 */
function tabsArrow(tabs, surface) {
	const arrow = make("button", {
		type: "button",
		id: `more-${tabs.id}`,
		className: "more-tabs",
		tabIndex: -1,
		ariaHidden: "true",
		hidden: true,
	});
	arrow.append(sign("next"));
	tabs.after(arrow);
	const atEnd = () => tabs.scrollLeft + tabs.clientWidth >= tabs.scrollWidth - 1;
	const turn = () => arrow.classList.toggle("back", atEnd());
	arrow.addEventListener("click", () => {
		if (atEnd()) tabs.scrollTo({ left: 0 });
		else tabs.scrollBy({ left: tabs.clientWidth * 0.7 });
		surface.focus({ preventScroll: true });
	});
	tabs.addEventListener("scroll", turn, { passive: true });
	tabs.addEventListener(
		"wheel",
		(event) => tabs.scrollBy({ left: event.deltaX || event.deltaY }),
		{ passive: true },
	);
	let seen = "";
	return () => {
		// Measuring makes the browser lay out the page, so only when something of the row is another.
		const now = [document.body.dataset.style, document.documentElement.lang, tabs.hidden, tabs.dataset.at, tabs.dataset.shape, tabs.textContent, tabs.querySelector('[aria-selected="true"]')?.dataset.key, document.fonts.status].join("|");
		if (now === seen) return;
		seen = now;
		tabs.classList.remove("more");
		const over = !tabs.hidden && tabs.scrollWidth > tabs.clientWidth;
		tabs.classList.toggle("more", over);
		arrow.hidden = !over;
		if (!over) return;
		const { right, top, height } = tabs.getBoundingClientRect();
		arrow.style.left = `${right - 24}px`;
		arrow.style.top = `${top + (height - 24) / 2}px`;
		tabs.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
		turn();
	};
}

/** An element for one part. */
function build({ kind, side, sign: drawn }) {
	if (kind === "space") return make("span", { className: "space" });
	if (kind === "gap") return make("span", { className: "gap" });
	if (kind === "levels") return levels;
	if (kind === "saved") return saved;
	if (kind === "ai") return aiSign;
	if (kind === "range") return make("input", { type: "range", min: "0", max: "100", step: "any" });
	if (kind === "text") return make("span", { className: "text" });
	if (kind === "mark") return make("span", { className: "mark", ariaHidden: "true" });
	if (kind === "field") {
		const input = make("input", { dir: "auto", autocomplete: "off" });
		input.spellcheck = false;
		return input;
	}
	const button = make("button", { type: "button" });
	if (kind === "tab") button.role = "tab";
	if (kind === "tab" && drawn && sign(drawn)) {
		button.className = "signed";
		return button;
	}
	// A drawing over its name, for a finger.
	if (kind === "large") {
		button.className = "large";
		button.append(sign(drawn) ?? make("span"), make("span", { className: "label" }));
		return button;
	}
	// A drawing in place of the words, which are its tip then.
	if (drawn && sign(drawn)) {
		button.className = "signed";
		return button;
	}
	button.append(make("span", { className: "label" }));
	// With a plus the drawing stands before the words.
	if (drawn?.startsWith("+")) button.append(sign(drawn.slice(1)));
	if (side === NOW) {
		// The one of several that is in use.
		const mark = make("span", { className: "side", ariaHidden: "true" });
		mark.append(sign("check"));
		button.append(mark);
		button.ariaCurrent = "true";
	} else if (side && kind === "button") {
		button.append(make("span", { className: "side", ariaHidden: "true" }));
		button.ariaKeyShortcuts = side;
	}
	return button;
}

/** Makes `box` show `parts`. Elements stay as long as their kinds and keys do, so the focus stays. */
function fill(box, parts, role) {
	const shape = parts.map(({ kind, key, side, sign: drawn }) =>
		kind === "button"
			? `${kind}/${key}/${!side}/${side === NOW}/${!drawn}`
			: kind === "tab"
				? `${kind}/${key}/${!drawn}`
				: `${kind}/${key}`,
	);
	// The meter is one element: another bar may have taken it since.
	const lost = Object.entries({ levels, saved, ai: aiSign }).some(([own, element]) => element.parentNode !== box && parts.some(({ kind }) => kind === own));
	if (lost || box.dataset.shape !== String(shape)) {
		box.dataset.shape = shape;
		box.replaceChildren(
			...parts.map((part) => {
				const element = build(part);
				element.dataset.key = part.key;
				if (role && part.kind === "button") element.role = role;
				return element;
			}),
		);
	}
	parts.forEach(({ kind, key, label, side, on, says, sign: drawn, held, hint }, i) => {
		const element = box.children[i];
		if (kind === "field") {
			if (element.ariaLabel !== label) element.ariaLabel = label;
			if (element.placeholder !== (hint ?? "")) element.placeholder = hint ?? "";
			// What is being typed is the page's: the interface only hears of it.
			if (document.activeElement !== element && element.value !== side)
				element.value = side;
			if (key === "now") {
				if (element.className !== "time now") element.className = "time now";
				if (element.style.width !== `${side.length + 1}ch`) element.style.width = `${side.length + 1}ch`;
			}
			return;
		}
		if (kind === "range") {
			if (element.ariaLabel !== label) element.ariaLabel = label;
			// While it is dragged it stands where the pointer is, between two steps.
			if (!element.matches(":active") && element.value !== side) element.value = side;
			element.style.setProperty("--at", `${element.value}%`);
			return;
		}
		if (["space", "gap", "levels", "saved", "ai"].includes(kind)) return;
		const signed = element.className === "signed";
		if (signed) {
			if (element.dataset.sign !== drawn) {
				element.dataset.sign = drawn;
				element.replaceChildren(sign(drawn));
			}
			const tip = [side && kind !== "tab" ? `${label}  ${side}` : label, hint].filter(Boolean).join("\n");
			if (element.ariaDescription !== (hint || null)) element.ariaDescription = hint || null;
			if (element.dataset.tip !== tip) element.dataset.tip = tip;
			const keys = (kind !== "tab" && side) || null;
			if (element.ariaKeyShortcuts !== keys) element.ariaKeyShortcuts = keys;
			if (kind === "tab" && element.ariaLabel !== label) element.ariaLabel = label;
		} else {
			if (kind === "large" && element.dataset.sign !== drawn) {
				element.dataset.sign = drawn;
				element.firstChild.replaceWith(sign(drawn) ?? make("span"));
			}
			const text = kind === "large" ? element.lastChild : kind === "button" || kind === "tab" ? element.firstChild : element;
			if (text.textContent !== label) text.textContent = label;
		}
		if (kind === "text" || kind === "mark") {
			const look = `${kind} ${side}`;
			if (element.className !== look) element.className = look;
			return;
		}
		if (kind === "tab") {
			const open = side === "open";
			if (element.ariaSelected !== String(open)) {
				element.ariaSelected = String(open);
				// In a row with more names than fit, the open one is in view.
				if (open) element.scrollIntoView({ block: "nearest", inline: "nearest" });
			}
			// Tab goes to the open one, the arrows to the others.
			if (element.tabIndex !== (open ? 0 : -1)) element.tabIndex = open ? 0 : -1;
			return;
		}
		if (kind === "button" && !signed && side && side !== NOW && element.lastChild.textContent !== side)
			element.lastChild.textContent = side;
		const name = says || (signed ? label : null);
		if (element.ariaLabel !== name) element.ariaLabel = name;
		// One of several tools: whether it is in hand.
		const pressed = held ? String(held === "on") : null;
		if (element.ariaPressed !== pressed) element.ariaPressed = pressed;
		// Not `disabled`: the focus would fall off a button that switches off under it.
		const off = on ? null : "true";
		if (element.ariaDisabled !== off) element.ariaDisabled = off;
	});
}

/** Among `buttons`, the one `by` steps from the one in focus, around the ends. */
function step(buttons, by) {
	const at = buttons.indexOf(document.activeElement);
	return buttons[(at + by + buttons.length) % buttons.length];
}

/** A row of parts in a room of the interface. `part` is its name there. */
function strip(box, part, surface) {
	box.addEventListener("click", (event) => {
		const button = event.target.closest("button");
		// The row of the chosen files does its own (choosing.js).
		if (!button || isOff(button) || button.closest("#chosen")) return;
		// The interface knows nothing of the program it is in.
		if (part === "header" && button.dataset.key === "update") return showUpdate();
		if (part === "header" && button.dataset.key === "changes") return openChanges();
		pressed = button;
		if (part === "player" && button.dataset.key === "whole-screen") return wholeScreen();
		// The tab of a panel begins at its top, that of a part goes to the part.
		if (part === "title" && !button.dataset.key.includes(":")) document.querySelector("#settings > .panel")?.scrollTo(0, 0);
		press(part, button.dataset.key);
		// A press with the pointer leaves the keys with the timeline. In the script they stay with its one button (script.js).
		// Nor do they leave a file that can be chosen with others (panel.js).
		if (event.detail > 0 && part !== "script" && button.dataset.many === undefined) surface.focus({ preventScroll: true });
	});
	box.addEventListener("input",({ target }) => {
		if (target.type === "range") {
			target.style.setProperty("--at", `${target.value}%`);
			return press(part, `${target.dataset.key} ${target.value}`);
		}
		send({ kind: "typed", key: target.dataset.key, text: target.value });
	});
	box.addEventListener("change", ({ target }) => target.type === "range" && surface.focus({ preventScroll: true }));
	// Done with a text: what was typed is one step, and others see it from here on.
	// A time is typed anew, and not changed digit by digit.
	for (const kind of ["focusin", "click"])
		box.addEventListener(kind, ({ target }) => target.matches('input[data-key="now"]') && target.selectionStart === target.selectionEnd && target.select());
	box.addEventListener("focusout", ({ target }) => {
		if (!(target instanceof HTMLInputElement) || target.type === "range") return;
		// An answer under a note has a time.
		if (target.dataset.key === "answer") send({ kind: "known", field: "now", json: JSON.stringify(new Date().toISOString()) });
		send({ kind: "done", key: target.dataset.key });
	});
	box.addEventListener("keydown", (event) => {
		if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented)
			return;
		const { key, target } = event;
		// A panel sees to its keys itself (panel.js): Enter is a new line in some of its fields.
		if (target.closest(".panel")) return;
		if (typesIn(target)) {
			if (event.isComposing || (key !== "Escape" && key !== "Enter")) return;
			// Done with the text: the keys are the timeline's again.
			event.preventDefault();
			// Leaving an answer sends it, and leaving a time goes there: Escape takes back what was typed first.
			if (key === "Escape" && ["answer", "now"].includes(target.dataset.key)) send({ kind: "typed", key: target.dataset.key, text: "" });
			surface.focus({ preventScroll: true });
			// The name of a clip and a note are about what is selected, which goes as well. Other fields are left alone.
			if (key === "Escape" && box.id !== "head" && target.dataset.key !== "now") inject(EV.key, 0, ESCAPE, 0);
			return;
		}
		const buttons = [...box.querySelectorAll("button")];
		const isColumn = box.ariaOrientation === "vertical";
		// The slider of the zoom goes with the arrows.
		if (target.type === "range" && key.startsWith("Arrow")) return;
		if (isColumn ? key === "ArrowDown" || key === "ArrowUp" : key === "ArrowRight" || key === "ArrowLeft") {
			event.preventDefault();
			step(buttons, key === "ArrowRight" || key === "ArrowDown" ? 1 : -1)?.focus();
		} else if (key === "Escape" || (key.length === 1 && key !== " ")) {
			// The keys of the editor work from here too.
			toEditor(event);
		}
	});
	return (parts) => fill(box, parts, null);
}

function popup(menu, shade, surface) {
	let open = "";
	let back = null;
	const close = () => press("menu", "close");
	const wayBack = goBack(close);
	const beside = besideMenu(menu);
	const items = () => beside.lines();

	shade.addEventListener("pointerdown", (event) => {
		event.preventDefault();
		close();
	});
	shade.addEventListener("contextmenu", (event) => event.preventDefault());
	menu.addEventListener("contextmenu", (event) => event.preventDefault());
	menu.addEventListener("click", (event) => {
		const button = event.target.closest("button");
		if (beside.isGroup(button)) beside.press(button);
		else if (button && !isOff(button)) press("menu", button.dataset.key);
	});
	menu.addEventListener("keydown", (event) => {
		const { key } = event;
		const all = items();
		if (beside.key(key)) event.stopPropagation();
		else if (key === "Escape" || key === "Tab") close();
		else if (key === "ArrowDown") step(all, 1)?.focus();
		else if (key === "ArrowUp") step(all, -1)?.focus();
		else if (key === "Home") all[0]?.focus();
		else if (key === "End") all.at(-1)?.focus();
		else return;
		event.preventDefault();
	});

	return ({ menu: parts, about, x, y }) => {
		const wanted = parts.length ? JSON.stringify([parts, about, x, y]) : "";
		if (wanted === open) return;
		const wasOpen = open !== "";
		open = wanted;
		wayBack(open !== "");
		if (!parts.length) {
			const inside = menu.contains(document.activeElement);
			menu.hidden = true;
			shade.hidden = true;
			menu.dataset.shape = "";
			menu.replaceChildren();
			// The keys go back to where they were.
			if (inside) {
				(back?.isConnected ? back : surface).focus({ preventScroll: true });
				// A command may have asked for the focus, which the host only gives from the surface.
				setTimeout(wake);
			}
			back = null;
			return;
		}
		if (!wasOpen) back = document.activeElement;
		menu.ariaLabel = about;
		if (isDrawn(parts)) {
			menu.dataset.shape = "";
			drawMenu(menu, parts);
		} else fill(menu, parts, "menuitem");
		menu.hidden = false;
		shade.hidden = false;
		// Inside the window, as near to the press as it fits.
		const box = surface.getBoundingClientRect();
		let [left, top] = [box.left + x, box.top + y];
		if (x < 0) {
			// Beside the button it came from: under it, or over it where there is no room, as under the preview.
			const button = pressed?.isConnected ? pressed : document.querySelector('[data-key="view"]');
			const from = button?.getBoundingClientRect() ?? box;
			const isUnder = !button?.closest("#player") && from.bottom + 4 + menu.offsetHeight <= innerHeight;
			left = from.left + from.width / 2 > innerWidth / 2 ? from.right - menu.offsetWidth : from.left;
			top = isUnder ? from.bottom + 4 : from.top - menu.offsetHeight - 4;
		}
		left = Math.min(left, innerWidth - menu.offsetWidth);
		top = Math.min(top, innerHeight - menu.offsetHeight);
		menu.style.left = `${Math.max(0, left)}px`;
		menu.style.top = `${Math.max(0, top)}px`;
		if (!menu.contains(document.activeElement))
			(items().find((item) => !isOff(item)) ?? menu).focus({
				preventScroll: true,
			});
	};
}

function modal(dialog) {
	const form = make("form", { method: "dialog" });
	const title = make("h2", { id: "dialog-title" });
	const fields = make("div", { className: "fields" });
	const buttons = make("div", { className: "buttons" });
	form.append(title, fields, buttons);
	dialog.append(form);

	// Enter in a field, when the button that does it is on.
	form.addEventListener("submit", (event) => {
		event.preventDefault();
		press("dialog", "done");
	});
	// Escape.
	dialog.addEventListener("cancel", (event) => {
		event.preventDefault();
		press("dialog", "close");
	});
	// A press beside it.
	dialog.addEventListener("pointerdown", (event) => {
		const { left, right, top, bottom } = dialog.getBoundingClientRect();
		const { clientX: x, clientY: y } = event;
		if (x < left || x >= right || y < top || y >= bottom)
			press("dialog", "close");
	});
	buttons.addEventListener("click", (event) => {
		const button = event.target.closest("button");
		if (!button || button.type === "submit") return;
		press("dialog", button.dataset.key);
	});
	fields.addEventListener("input", ({ target }) => {
		send({ kind: "typed", key: target.dataset.key, text: target.value });
	});

	return ({ dialog: parts, title: text }) => {
		if (!parts.length) {
			if (dialog.open) {
				dialog.close();
				setTimeout(wake);
			}
			fields.replaceChildren();
			return;
		}
		if (title.textContent !== text) title.textContent = text;
		const typed = parts.filter((part) => part.kind === "field");
		if (fields.children.length !== typed.length)
			fields.replaceChildren(
				...typed.map(({ key, label }) => {
					const input = make("input", { ariaLabel: label, dir: "auto" });
					input.dataset.key = key;
					input.autocomplete = "off";
					input.spellcheck = false;
					return input;
				}),
			);
		typed.forEach(({ side }, i) => {
			const input = fields.children[i];
			// What is being typed is the page's: the interface only hears of it.
			if (document.activeElement !== input && input.value !== side)
				input.value = side;
		});
		const pressed = parts.filter((part) => part.kind === "button");
		if (buttons.children.length !== pressed.length)
			buttons.replaceChildren(
				...pressed.map(({ key }) => {
					const button = make("button", {
						type: key === "done" ? "submit" : "button",
					});
					button.dataset.key = key;
					return button;
				}),
			);
		pressed.forEach(({ label, on }, i) => {
			const button = buttons.children[i];
			if (button.textContent !== label) button.textContent = label;
			// Really off: Enter in the field then does nothing either.
			if (button.disabled === on) button.disabled = !on;
		});
		if (dialog.open) return;
		dialog.showModal();
		fields.firstChild?.focus();
		fields.firstChild?.select();
	};
}
