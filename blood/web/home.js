// The first page (app/home.html): the projects, what an AI did, and what this computer has for the editor. It loads
// nothing of the editor itself. Without a server the projects are those of this browser (alone/front.js).
import "./one-press.js";
import { arrive } from "./arrive.js";
import { showConnect } from "./connect.js";
import { openDropped } from "./dropped-folders.js";
import { draggedIn, holdsFiles, holdsLink, linkIn } from "./drop-parse.js";
import { elsewhereOn } from "./elsewhere.js";
import { askNew } from "./home-new.js";
import { askAway, askName, showAbout, showMenu, showRemoved } from "./home-asks.js";
import { lengthOf } from "./project-facts.js";
import { olderOn } from "./older.js";
import { goneLine, offerBack, removedNow } from "./removed.js";
import { inWords } from "./refusals.js";
import { hasServer } from "./server-there.js";
import { download } from "./save-as.js";
import { showSetup } from "./setup.js";
import { sign } from "./signs.js";
import { aboutOf, bringTools, namesOf, sayOf, toolsNow } from "./tools.js";
import { lookForUpdate, onUpdate, showEdition, showUpdate, updateSign } from "./updates.js";
import { say, sizeOf, speaksIndonesian } from "./words.js";

const byId = (id) => document.getElementById(id);
const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};
const signed = (drawn, label, does, properties = {}) => {
	const button = make("button", { type: "button", ariaLabel: label, title: label, ...properties }, sign(drawn));
	button.addEventListener("click", does);
	return button;
};
function read(name) {
	try {
		return JSON.parse(localStorage.getItem(name)) ?? null;
	} catch {
		return null;
	}
}
function keep(name, value) {
	try {
		localStorage.setItem(name, JSON.stringify(value));
	} catch {
		// No storage: it lasts as long as the page.
	}
}

// The language and the theme of the editor.
const SETTINGS = "editor.settings";
const settings = read(SETTINGS);
const lang = (settings?.lang ?? (speaksIndonesian() ? "id" : "en")) === "id" ? "id" : "en";
document.documentElement.lang = lang;
const daylight = matchMedia("(prefers-color-scheme: light)");
const shade = () => (document.documentElement.dataset.shade = settings?.shade === "light" || (settings?.shade !== "dark" && daylight.matches) ? "light" : "dark");
shade();
daylight.addEventListener("change", shade);

const alone = hasServer ? null : await import("./alone/front.js");
const line = byId("line");
const tell = (text) => (line.textContent = text);

// The head

const TABS = [["projects", say("Projects", "Proyek")], ...(alone ? [] : [["agent", say("From the agent", "Dari AI")]]), ["setup", say("Setup", "Persiapan")]];
const isTab = (name) => TABS.some(([key]) => key === name);
let tab = new URLSearchParams(location.search).get("tab");
if (!isTab(tab)) tab = "projects";
document.title = TABS[0][1];
byId("tabs").ariaLabel = say("Pages", "Halaman");
byId("tabs").append(
	...TABS.map(([key, label]) => {
		const button = make("button", { type: "button", id: `tab-${key}`, role: "tab", textContent: label });
		button.setAttribute("aria-controls", key);
		byId(key).setAttribute("aria-labelledby", button.id);
		button.addEventListener("click", () => turnTo(key));
		return button;
	}),
);
byId("tabs").addEventListener("keydown", ({ key }) => {
	const by = { ArrowRight: 1, ArrowLeft: -1 }[key];
	if (!by) return;
	const at = TABS.findIndex(([name]) => name === tab);
	turnTo(TABS[(at + by + TABS.length) % TABS.length][0]);
	byId(`tab-${tab}`).focus();
});
function turnTo(name) {
	tab = name;
	const address = new URL(location.href);
	if (name === "projects") address.searchParams.delete("tab");
	else address.searchParams.set("tab", name);
	history.replaceState(null, "", address);
	for (const [key] of TABS) {
		const isOpen = key === name;
		byId(key).hidden = !isOpen;
		byId(`tab-${key}`).ariaSelected = String(isOpen);
		byId(`tab-${key}`).tabIndex = isOpen ? 0 : -1;
	}
	for (const id of ["views", "search", "open-file", "new", "tools-row"]) byId(id).hidden = name !== "projects" || (id === "open-file" && !!alone);
	if (name === "setup") drawSetup();
	if (name === "agent") showAgent();
}

/** How the list is shown: kept for the next visit. */
const LIST = "editor.projects";
const how = { view: "grid", sort: "changed", up: false, ...read(LIST), query: "", mode: "", away: false };
const change = (what) => {
	Object.assign(how, what);
	keep(LIST, { view: how.view, sort: how.sort, up: how.up });
	draw();
};
byId("views").ariaLabel = say("View", "Tampilan");
for (const [view, label] of [["grid", say("Grid view", "Tampilan kotak")], ["list", say("List view", "Tampilan daftar")]]) byId("views").append(signed(view, label, () => change({ view }), { value: view }));
const search = byId("search").firstElementChild;
search.before(sign("search"));
search.placeholder = say("Search...", "Cari...");
search.ariaLabel = say("Search projects", "Cari proyek");
search.addEventListener("input", () => change({ query: search.value }));

const language = byId("lang");
language.append(sign("translate"), lang.toUpperCase());
language.ariaLabel = language.title = say("Language", "Bahasa");
language.addEventListener("click", () =>
	showMenu(
		language,
		[["en", "English"], ["id", "Bahasa Indonesia"]].map(([key, label]) => ({
			label, sign: key === lang ? "check" : "",
			does() {
				keep(SETTINGS, { style: "", upper: 0, bin: 0, settings: 0, given: [], taken: [], ...settings, lang: key });
				location.reload();
			},
		})),
	),
);
const pick = (accept, multiple) => {
	const input = make("input", { type: "file", accept, multiple });
	input.addEventListener("change", () => take({ files: [...input.files] }));
	input.click();
};
byId("open-file").append(sign("import-file"));
byId("open-file").ariaLabel = byId("open-file").title = say("Open a project file", "Buka file proyek");
byId("open-file").addEventListener("click", () => pick(".bopcut", false));
byId("new").textContent = say("New project", "Proyek baru");
byId("new").search = `?lang=${lang}`;
byId("new").addEventListener("click", (event) => {
	// The browser itself has one kind of new project. With Ctrl it opens in another tab, as every link.
	if (alone || event.ctrlKey || event.metaKey || event.shiftKey) return;
	event.preventDefault();
	askNew(lang);
});

// The list

let projects = [];
/** The ids that are picked, and the last one, from which Shift goes on. */
const picked = new Set();
let last = null;
const MODES = { editing: say("Editing", "Mengedit"), creating: say("Creating", "Membuat"), generating: say("Generating", "Menghasilkan") };
const SORTS = { made: say("Created", "Dibuat"), changed: say("Modified", "Diubah"), name: say("Name", "Nama"), seconds: say("Duration", "Durasi") };
const dayOf = (time) => (time && !Number.isNaN(Date.parse(time)) ? new Intl.DateTimeFormat(lang, { dateStyle: "medium" }).format(new Date(time)) : "");

/** The projects this view has, in its order. */
function inView() {
	const words = how.query.toLowerCase().trim();
	const key = ({ [how.sort]: value }) => (how.sort === "name" ? "" : (value ?? 0));
	const order = how.up ? 1 : -1;
	return projects
		.filter((one) => !!one.archived === how.away && (!how.mode || one.mode === how.mode) && one.name.toLowerCase().includes(words))
		.sort((a, b) => order * (how.sort === "name" ? a.name.localeCompare(b.name, lang, { numeric: true }) : key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

const addressOf = ({ id }) => `projects/${encodeURIComponent(id)}`;
/** Asks the server to do something with a project. Answers what it said, or null; the line has the reason then. */
async function ask(project, method, body) {
	const answer = await fetch(addressOf(project), { method, ...(body && { body: JSON.stringify(body) }) }).then((response) => response.json(), () => ({}));
	if (answer.ok) return answer;
	tell(`${project.name}: ${inWords(answer.why) ?? say("The editor does not answer", "Editornya tidak menjawab")}`);
	return null;
}
/** The same for each of them, then the list as it is now. */
async function withAll(some, work) {
	tell("");
	for (const one of some) await work(one);
	picked.clear();
	await show();
}
const copyAll = (some) => withAll(some, (one) => ask(one, "POST", { copy: true }));
const putAway = (some) => withAll(some, (one) => ask(one, "POST", { archived: !one.archived }));
const removeAll = (some) =>
	askAway(some.map(({ name }) => name), async () => {
		const gone = [];
		await withAll(some, async (one) => {
			const key = alone ? await alone.remove(one.id).catch((error) => tell(`${one.name}: ${error.message}`)) : (await ask(one, "DELETE"))?.key;
			if (key) gone.push([key, one.name]);
		});
		if (gone.length) offerBack(goneLine(gone.length === 1 ? gone[0][1] : say(`${gone.length} of your projects`, `${gone.length} proyekmu`)), gone.map(([key]) => key), { after: show });
	});

/** What can still come back: a button under the list, when there is something. */
const thrown = byId("removed");
thrown.addEventListener("click", () => showRemoved(show).catch((error) => tell(error.message)));
async function lookRemoved() {
	const count = (await removedNow().catch(() => [])).length;
	thrown.hidden = !count;
	thrown.textContent = `${say("Recently deleted", "Baru dihapus")} (${count})`;
}

function actionsOf(project) {
	const one = [project];
	const remove = { label: say("Delete", "Hapus"), sign: "delete", bad: true, does: () => removeAll(one) };
	const about = { label: say("Details", "Rincian"), sign: "info", does: () => showAbout(project, dayOf) };
	if (alone) return [about, null, remove];
	const save = { label: say("Save as one file", "Simpan jadi satu file"), sign: "save-file", does: () => download(`${addressOf(project)}/file`) };
	const away = { label: project.archived ? say("Restore", "Kembalikan") : say("Archive", "Arsipkan"), sign: project.archived ? "restore" : "archive", does: () => putAway(one) };
	// A newer version of the editor wrote it: this one leaves it as it is.
	if (project.newer) return [away, about, null, remove];
	return [
		{ label: say("Rename", "Ganti nama"), sign: "edit", does: () => askName(project.name, (name) => ask(project, "POST", { name }).then((did) => did && show())) },
		{ label: say("Duplicate", "Gandakan"), sign: "duplicate", does: () => copyAll(one) },
		save, away, about, null, remove,
	];
}

function pickOne(project, isOn, isRange, shown) {
	const from = isRange && last !== null ? shown.findIndex(({ id }) => id === last) : -1;
	const to = shown.indexOf(project);
	const some = from < 0 ? [project] : shown.slice(Math.min(from, to), Math.max(from, to) + 1);
	for (const { id } of some) picked[isOn ? "add" : "delete"](id);
	last = project.id;
	draw();
	byId("list").children[to]?.querySelector(".pick")?.focus();
}

/** The picture of a project, or a drawing where there is none. */
function pictureOf({ id, picture, src }) {
	const room = make("span", { className: "room" }, sign("film"));
	if (picture !== undefined || src) {
		const image = make("img", { alt: "", loading: "lazy", decoding: "async", draggable: false });
		image.addEventListener("error", () => image.remove());
		image.src = src ?? `projects/${encodeURIComponent(id)}/picture?v=${picture}`;
		room.append(image);
	}
	return room;
}

function card(project, shown) {
	const { id, name, seconds, mode, newer } = project;
	const day = dayOf(how.sort === "made" ? project.made : project.changed);
	const long = seconds > 0 ? make("span", { className: "long", textContent: lengthOf(seconds).padStart(5, "0") }) : null;
	const room = pictureOf(project);
	const isGrid = how.view === "grid";
	if (long && isGrid) room.append(long);
	const label = make("span", { className: "name", textContent: name });
	const when = make("span", { className: "when" }, sign("calendar"), isGrid && day ? (how.sort === "made" ? say(`Created ${day}`, `Dibuat ${day}`) : say(`Modified ${day}`, `Diubah ${day}`)) : day);
	if (newer) when.replaceChildren(say("Changed in a newer version of the editor", "Diubah di versi editor yang lebih baru"));
	const parts = [room, label, ...(MODES[mode] || project.deep ? [make("span", { className: "marks" }, ...(MODES[mode] ? [make("span", { className: "mode", textContent: MODES[mode] })] : []), ...(project.deep ? [make("span", { className: "mode", title: say("It has a 3D scene", "Ada adegan 3D di dalamnya"), textContent: "3D" })] : []))] : []), ...(long && !isGrid ? [long] : []), when];
	const item = make("li", {});
	item.dataset.id = id;
	const body = newer ? make("span", { className: "shut", title: name }, ...parts) : make("a", { href: alone?.addressOf(id) ?? `web/?shared=${encodeURIComponent(id)}`, title: name }, ...parts);
	const box = make("input", { type: "checkbox", className: "pick", checked: picked.has(id), ariaLabel: say(`Select ${name}`, `Pilih ${name}`) });
	box.addEventListener("click", (event) => pickOne(project, box.checked, event.shiftKey, shown));
	item.classList.toggle("on", picked.has(id));
	item.append(...(isGrid ? [body, box] : [box, body]));
	if (newer && project.before) item.append(openBefore(project, when));
	const older = there?.lineOf(project);
	if (older) item.append(older);
	const apart = elsewhere?.lineOf(project);
	if (apart) item.append(apart);
	const more = signed("more", say("Project menu", "Menu proyek"), () => showMenu(more, actionsOf(project)), { className: "of", ariaHasPopup: "menu" });
	if (picked.size < 2) item.append(more);
	item.addEventListener("contextmenu", (event) => {
		event.preventDefault();
		showMenu([event.clientX, event.clientY], actionsOf(project), more);
	});
	return item;
}

/** One that a newer version of the editor changed: this one opens what it had before. */
function openBefore(project, when) {
	const open = make("button", { type: "button", className: "plain before", textContent: say("Open what it had before", "Buka isi sebelumnya") });
	open.addEventListener("click", async () => {
		open.disabled = true;
		const answer = await ask(project, "POST", { before: true, name: say(`${project.name} (before the update)`, `${project.name} (sebelum diperbarui)`) });
		if (answer) location.href = `web/?shared=${encodeURIComponent(answer.id)}`;
		else when.textContent = line.textContent;
		open.disabled = false;
	});
	return open;
}

/** The projects of the editor before this one (older.js). */
const there = alone ? null : olderOn(byId("older"), { dayOf, tell, again: (isNew) => (shown && draw(), isNew && show()) });

/** Projects that play files from another disk (elsewhere.js). */
const elsewhere = alone ? null : elsewhereOn({ tell, nameOf: (id) => projects.find((one) => one.id === id)?.name ?? id, again: () => shown && draw() });

function draw() {
	const shown = inView();
	elsewhere?.clear();
	there?.show(how.query.toLowerCase().trim(), how.away || !!how.mode);
	const isEmpty = !projects.some(({ archived }) => !archived === !how.away);
	byId("none").hidden = projects.length > 0;
	document.body.classList.toggle("bare", !projects.length);
	byId("views").querySelectorAll("button").forEach((button) => (button.ariaPressed = String(button.value === how.view)));
	const list = byId("list");
	list.classList.toggle("rows", how.view === "list");
	list.replaceChildren(...shown.map((one) => card(one, shown)));
	if (projects.length && !shown.length) list.append(nothing(isEmpty));
	drawRow(shown);
	alone?.dress();
}

/** Why the list has nothing to show, though there are projects. */
function nothing(isEmpty) {
	const all = make("button", { type: "button", className: "plain" });
	const [text, label, to] = how.query
		? [say(`Your search for "${how.query}" did not return any results.`, `Pencarian "${how.query}" tidak ada hasilnya.`), say("Show everything", "Lihat semuanya"), { query: "" }]
		: how.away
			? [say("No archived projects.", "Tidak ada proyek di arsip."), say("Back to the projects", "Kembali ke proyek"), { away: false }]
			: isEmpty
				? [say("All your projects are archived", "Semua proyekmu ada di arsip"), say("Show archived projects", "Lihat arsip"), { away: true }]
				: [say("No projects in this mode", "Tidak ada proyek dengan mode ini"), say("Show all modes", "Lihat semua mode"), { mode: "" }];
	all.textContent = label;
	all.addEventListener("click", () => {
		if (to.query === "") search.value = "";
		change(to);
	});
	return make("li", { className: "empty", style: "grid-column: 1 / -1" }, sign(how.away || isEmpty ? "archive" : "search"), make("p", { textContent: text }), all);
}

/** The row over the list: all of them, their order, and what is done with those that are picked. */
function drawRow(shown) {
	const row = byId("tools-row");
	const focus = document.activeElement?.closest("#tools-row") && document.activeElement.dataset.key;
	const bar = () => make("i", {});
	const button = (key, label, does, properties = {}) => {
		const made = make("button", { type: "button", textContent: label, ...properties });
		made.dataset.key = key;
		made.addEventListener("click", does);
		return made;
	};
	const mine = shown.filter(({ id }) => picked.has(id));
	const all = make("input", { type: "checkbox", checked: shown.length > 0 && mine.length === shown.length, indeterminate: mine.length > 0 && mine.length < shown.length });
	all.dataset.key = "all";
	all.addEventListener("change", () => {
		picked.clear();
		if (all.checked) for (const { id } of shown) picked.add(id);
		draw();
	});
	const sort = button("sort", SORTS[how.sort], () => showMenu(sort, Object.entries(SORTS).map(([key, label]) => ({ label, sign: key === how.sort ? "check" : "", does: () => change({ sort: key }) }))), { ariaHasPopup: "menu" });
	const order = signed("down", how.up ? say("Sort ascending", "Urut naik") : say("Sort descending", "Urut turun"), () => change({ up: !how.up }), { id: "order", className: how.up ? "up" : "" });
	order.dataset.key = "order";
	const away = projects.filter(({ archived }) => archived).length;
	const parts = [make("label", {}, all, say("Select all", "Pilih semua")), bar(), sort, order];
	if (away || how.away) parts.push(bar(), button("away", how.away ? say("Back to the projects", "Kembali ke proyek") : say(`Archived (${away})`, `Arsip (${away})`), () => (picked.clear(), change({ away: !how.away })), { ariaPressed: String(how.away) }));
	const modes = Object.keys(MODES).filter((mode) => projects.some((one) => one.mode === mode));
	if (modes.length || how.mode) {
		const group = make("span", { style: "display: flex" }, ...[["", say("All", "Semua")], ...modes.map((mode) => [mode, MODES[mode]])].map(([mode, label]) => button(`mode ${mode}`, label, () => (picked.clear(), change({ mode })), { ariaPressed: String(how.mode === mode) })));
		group.role = "group";
		group.ariaLabel = say("Show projects by mode", "Lihat proyek menurut mode");
		parts.push(bar(), group);
	}
	if (mine.length) {
		const tools = make("span", { id: "picked" });
		if (!alone) tools.append(signed(how.away ? "restore" : "archive", how.away ? say("Restore", "Kembalikan") : say("Archive", "Arsipkan"), () => putAway(mine)), signed("duplicate", say("Duplicate", "Gandakan"), () => copyAll(mine)));
		tools.append(signed("delete", say("Delete", "Hapus"), () => removeAll(mine), { className: "bad" }));
		parts.push(tools);
	}
	row.replaceChildren(...parts);
	if (focus) row.querySelector(`[data-key="${focus}"]`)?.focus();
}

let shown = "";
async function show() {
	// The list does not wait for them.
	there?.look();
	lookRemoved();
	elsewhere?.look();
	const all = alone ? await alone.projects() : await fetch("projects?names=1", { cache: "no-store" }).then((response) => response.json(), () => ({ why: true })).then((answer) => answer.projects ?? (tell(say("Could not load your projects. Is the editor still running?", "Daftar proyek tidak bisa dimuat. Apa editornya masih jalan?")), null));
	// Who comes back to the same list keeps the place and the pictures.
	if (!all || (JSON.stringify(all) === shown && !picked.size)) return;
	shown = JSON.stringify(all);
	projects = all;
	for (const id of picked) if (!all.some((one) => one.id === id)) picked.delete(id);
	draw();
	if (tab === "agent") showAgent();
}

// A video or a link that is put here gets a project of its own, and the editor opens with it.

byId("none").querySelector("h2").textContent = say("Your first project starts here", "Proyek pertamamu mulai dari sini");
byId("none").prepend(sign("film"));
byId("none").querySelector("span").textContent = say("Drop a video here, or paste a link", "Taruh video di sini, atau tempel link");
byId("pick").textContent = say("Choose a file", "Pilih file");
byId("pick").dataset.once = "";
byId("pick").addEventListener("click", () => pick("", true));
/** A line for a file that takes long: how far it is, and a button that stops it. */
function row(name, stopped) {
	const far = make("span", { className: "side" });
	const bar = make("i", {});
	const stop = signed("close", say(`Stop: ${name}`, `Hentikan: ${name}`), () => {
		stopped();
		line.remove();
	});
	const line = make("li", {}, make("span", { className: "label", textContent: name }), far, stop, bar);
	byId("arriving").append(line);
	return {
		far(text, share = 0) {
			far.textContent = text;
			bar.style.width = `${Math.round(share * 100)}%`;
		},
		gone: () => line.remove(),
	};
}
let coming = null;
async function take(what) {
	// What is put here meanwhile comes along.
	if (coming) {
		if (coming.add) coming.add(what.files);
		else coming.files.push(...what.files);
		if (what.why) tell(what.why);
		if (what.link) tell(say("Paste the link again in a moment", "Tempel link-nya lagi sebentar lagi"));
		return;
	}
	coming = { ...what, files: [...what.files] };
	turnTo("projects");
	// It stays so while the editor opens.
	if (!(await (alone?.arrive ?? arrive)(coming, tell, row))) coming = null;
}
const isHeld = ({ dataTransfer }) => holdsFiles(dataTransfer) || holdsLink(dataTransfer);
// A project of the list is not something that is put here.
window.addEventListener("dragstart", (event) => event.preventDefault());
window.addEventListener("dragover", (event) => {
	event.preventDefault();
	event.dataTransfer.dropEffect = isHeld(event) ? "copy" : "none";
	document.body.classList.toggle("over", isHeld(event));
});
window.addEventListener("dragleave", (event) => event.relatedTarget ?? document.body.classList.remove("over"));
window.addEventListener("drop", (event) => {
	event.preventDefault();
	document.body.classList.remove("over");
	const inside = openDropped(event.dataTransfer);
	if (inside) return void inside.then(({ files, why }) => (files.length ? take({ files, why }) : tell(why)));
	const { files = [], picture, link } = draggedIn(event.dataTransfer);
	if (files.length || picture || link) take({ files, link: picture ?? link });
});
window.addEventListener("paste", (event) => {
	if (event.target.closest?.("input")) return;
	const files = [...event.clipboardData.files];
	const link = linkIn(event.clipboardData.getData("text/plain"));
	if (files.length || link) take({ files, link: files.length ? null : link });
});

// What this is and what it needs, until the person said something about it. Everything else works meanwhile.

const needs = byId("needs");
async function tellNeeds() {
	if (alone || needs.dataset.busy) return;
	const all = ((await toolsNow()) ?? []).filter(({ here, can }) => can && !here);
	const comes = all.filter(({ part, asked }) => asked && part !== undefined);
	const tools = comes.length ? comes : all.filter(({ asked, needed }) => asked === undefined || needed);
	needs.hidden = !tools.length;
	if (!tools.length) return;
	const later = make("button", { type: "button", className: "later", textContent: say("Later", "Nanti") });
	const yes = make("button", { type: "button", className: "yes", textContent: say(`Get ${namesOf(tools)}`, `Ambil ${namesOf(tools)}`) });
	const room = sizeOf(tools.reduce((sum, one) => sum + one.room, 0));
	const text = make("p", {
		textContent: [
			say("A video editor that runs on this computer.", "Editor video yang jalan di komputer ini."),
			say(`It does more with ${tools.length > 1 ? "two free tools" : "a free tool"} by others: ${tools.map((one) => `${one.name} ${aboutOf(one)}`).join(", and ")}.`, `Bisa lebih banyak dengan ${tools.length > 1 ? "dua alat gratis" : "satu alat gratis"} dari pembuat lain: ${tools.map((one) => `${one.name} ${aboutOf(one)}`).join(", dan ")}.`),
			say(`They stay in the editor's own folder and take ${room}.`, `Disimpan di folder editor sendiri dan makan tempat ${room}.`),
		].join(" "),
	});
	const progress = make("progress", { max: 1, value: 0, hidden: true, ariaLabel: namesOf(tools) });
	const far = make("p", { className: "line", hidden: true });
	far.setAttribute("role", "status");
	const footer = make("footer", {}, later, yes);
	needs.replaceChildren(text, progress, far, footer);
	const bring = async () => {
		needs.dataset.busy = "yes";
		footer.hidden = true;
		progress.hidden = far.hidden = false;
		const why = await bringTools(tools, (part) => {
			progress.value = part;
			far.textContent = say(`Getting ${namesOf(tools)}, ${Math.floor(part * 100)}%`, `Mengambil ${namesOf(tools)}, ${Math.floor(part * 100)}%`);
		});
		delete needs.dataset.busy;
		if (!why) return tellNeeds();
		far.textContent = why;
		progress.hidden = true;
		footer.hidden = false;
		yes.textContent = say("Try again", "Coba lagi");
	};
	yes.addEventListener("click", bring);
	later.addEventListener("click", async () => {
		await toolsNow(sayOf(tools, false));
		needs.hidden = true;
	});
	if (comes.length) bring();
}

// What an AI did

// By this name, not "localhost": the server listens there and nowhere else.
const connect = (className) => {
	const button = make("button", { type: "button", id: "ai", className, textContent: say("Connect your AI", "Hubungkan AI kamu") });
	button.addEventListener("click", () => showConnect(`http://127.0.0.1:${location.port}`));
	return button;
};
function showAgent() {
	const did = projects.filter(({ agent }) => agent).sort((a, b) => (a.agent < b.agent ? 1 : -1));
	if (!did.length) {
		const text = make("p", { textContent: say("When an AI edits a project, you find it here.", "Kalau AI mengedit proyek, kamu menemukannya di sini.") });
		return byId("agent").replaceChildren(make("div", { className: "empty" }, sign("looks"), make("h2", { textContent: say("Nothing from the agent yet", "Belum ada apa-apa dari AI") }), text, connect("main")));
	}
	const all = did.map((project) => {
		const open = make("a", { className: "plain", href: `web/?shared=${encodeURIComponent(project.id)}`, textContent: say("Open project", "Buka proyek") });
		const what = make("span", {}, make("b", { textContent: project.name }), make("small", { textContent: say(`An AI edited it on ${dayOf(project.agent)}`, `Diedit AI pada ${dayOf(project.agent)}`) }));
		return make("section", { className: "card" }, make("div", { className: "row" }, what, open));
	});
	byId("agent").replaceChildren(make("div", { className: "narrow" }, ...all, connect("plain")));
}

// What this computer has for the editor

const drawSetup = () => showSetup(byId("cards"), { alone: !!alone, connect, own: own.onclick ? own : null });

/** An own window, for who wants one: the browser says when it can. */
const own = make("button", { id: "own", type: "button", className: "plain", textContent: say("Open in its own window", "Buka di jendela sendiri") });
window.addEventListener("beforeinstallprompt", (event) => {
	event.preventDefault();
	own.onclick = () => event.prompt();
	if (tab === "setup") drawSetup();
});
window.addEventListener("appinstalled", () => {
	own.onclick = null;
	if (tab === "setup") drawSetup();
});

// A newer version of the editor, and which one this is.
const newer = byId("newer");
newer.addEventListener("click", () => showUpdate());
onUpdate(
	() => {
		const [there] = updateSign();
		newer.hidden = !there;
		newer.textContent = there?.label ?? "";
	},
	{ leave: () => (location.reload(), true), line: (text) => tell(text ?? ""), note: tell },
);

showEdition(byId("edition"));
turnTo(tab);
show();
tellNeeds();
lookForUpdate();
// Who comes back from a project sees its new name.
window.addEventListener("pageshow", ({ persisted }) => persisted && show());
window.addEventListener("focus", () => {
	show();
	tellNeeds();
	lookForUpdate();
});
