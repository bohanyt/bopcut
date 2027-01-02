// Newer versions of the editor, as a page has them: a quiet sign, what a press on it says, and what the page does while
// the editor changes (app/updates-http.js). It asks for nothing in an editor that looks for no newer versions, and says
// what it does that must not be cut off (`holdUpdate`).
import { PAGE } from "./before-close.js";
import { inWords } from "./refusals.js";
import { styleTools } from "./tools.js";
import { say } from "./words.js";

const ADDRESS = new URL("../updates", import.meta.url).href;
/** The editor's server says it in a header of its pages (app/pages.js). */
const serverSays = (what) => !!globalThis.performance?.getEntriesByType?.("navigation")[0]?.serverTiming?.some(({ name }) => name === what);
export const hasUpdates = serverSays("updates");
/** Who ends this editor, for an update or with its window, asks there what goes on. A website has nobody to ask. */
const GOING = serverSays("going") && new URL("../going", import.meta.url).href;
/** How often is asked how far it is while the editor changes, in milliseconds, and how long it may be away. */
const OFTEN = 500;
const PATIENCE = 120000;
/** So long may the page take to go, in milliseconds. */
const GOES = 10000;
/** How often the page says that it goes on with something. */
const BEAT = 30000;

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** What the server says of the versions, or null. `said` is what the person said. */
async function ask(said) {
	try {
		const response = await fetch(ADDRESS, said ? { method: "POST", body: JSON.stringify(said) } : { cache: "no-store" });
		const answer = await response.json();
		return answer.ok ? answer : null;
	} catch {
		return null;
	}
}

/** What the server said last, and the start of the editor and the version that this page is of. */
let now = null;
let mine = null;
const listeners = new Set();
/** How this page comes back in the new version, and where it says what goes on (`onUpdate`). */
let page = { leave: () => (location.reload(), true), line: () => {}, note: () => {} };

function heard(state) {
	if (!state) return;
	mine ??= state;
	now = state;
	// Before somebody presses the sign: the question would stand there without its style for a moment.
	if (state.waits) styleTools();
	for (const listener of listeners) listener(now);
	// The editor changed while this page did not hear it.
	if (state.run !== mine.run && !isChanging) changing();
}

/** `listener(state)` hears of every change. `is`: what this page does: `leave()`, `line(text or null)`, `note(text)`, and
 * `again()`, which resolves when it is connected again, where it is at all. */
export function onUpdate(listener, is) {
	if (is) page = is;
	if (!hasUpdates) return;
	listeners.add(listener);
	if (now) listener(now);
}

/** Asks what there is. One question at a time. */
export const lookForUpdate = () => {
	if (hasUpdates) looking ??= ask().then(heard).finally(() => (looking = null));
	return looking;
};
let looking = null;

const held = new Map();
/** Says that something runs that an update, or the end of the editor, must not cut off. Answers what says that it is over. */
export function holdUpdate(what) {
	if (!GOING) return () => {};
	const tell = (on) => navigator.sendBeacon(GOING, JSON.stringify({ hold: what, page: PAGE, on }));
	const all = held.get(what) ?? { count: 0, timer: null, tell };
	held.set(what, all);
	if (!all.count++) {
		tell(true);
		all.timer = setInterval(tell, BEAT, true);
	}
	let isOver = false;
	return () => {
		if (isOver) return;
		isOver = true;
		if (--all.count) return;
		clearInterval(all.timer);
		held.delete(what);
		tell(false);
	};
}
/** The same as long as `work`, a promise, runs. Answers it. */
export function heldWhile(what, work) {
	const letGo = holdUpdate(what);
	return work.finally(letGo);
}
if (GOING) addEventListener("pagehide", () => held.forEach(({ tell }) => tell(false)));

/** Nothing is taken from under a hand that holds something. */
let isDown = false;
if (hasUpdates) for (const [event, down] of Object.entries({ pointerdown: true, pointerup: false, pointercancel: false })) addEventListener(event, () => (isDown = down), true);

/**
 * Whether the editor shows its first page and this one. A version that answers but has none is ended soon by who looks
 * after it (app/starter.js): a page that went there would stay empty when the one before is back.
 */
const isThere = async () => (await Promise.all([new URL("../", import.meta.url), location.href].map((at) => fetch(at, { cache: "no-store" }).then(({ ok }) => ok, () => false)))).every(Boolean);

let isChanging = false;
export const isUpdating = () => isChanging;
/** The editor changes: waits for the one that comes, and goes on in it. `told`: the server said so, or the person. */
export async function changing({ told = false } = {}) {
	if (isChanging || !hasUpdates) return;
	isChanging = true;
	box?.close();
	page.line(say("Updating. Your changes stay.", "Memperbarui. Perubahanmu tetap ada."));
	for (const until = Date.now() + PATIENCE; ; ) {
		const state = await ask();
		if (state?.taking) mine ??= state;
		// It waits for what follows, and then for the version that comes in the place of this one.
		else if (state && mine && state.id !== mine.id && !(await isThere()));
		else if (state && state.run !== mine?.run) {
			while (isDown) await sleep(100);
			if (!mine || state.id !== mine.id) {
				// Who was asked by the browser whether to go may have stayed.
				if (page.leave()) await sleep(GOES);
				page.line(say("The editor is another version now. Load this page again.", "Editornya sudah versi lain. Muat ulang halaman ini."));
				return;
			}
			// What the page says when it is connected again would take the place of the note.
			await Promise.race([page.again?.(), sleep(10000)]).catch(() => {});
			page.line(null);
			// It was started again without a change, or the other version did not come up.
			if (told) page.note(say("The other version did not start, so this one is back.", "Versi yang lain tidak mau jalan, jadi versi ini kembali."));
			mine = state;
			break;
		}
		// It is still the same one, and does not change after all.
		else if (state) {
			page.line(null);
			break;
		}
		if (Date.now() > until) {
			page.line(say("The editor does not answer. Open it again.", "Editornya tidak menjawab. Buka lagi editornya."));
			await sleep(5000);
		}
		await sleep(OFTEN);
	}
	isChanging = false;
	heard(await ask());
}

const WHAT = {
	export: ["an export", "ekspor"],
	recording: ["a recording", "rekaman"],
	cutout: ["a cutout", "potong latar"],
	speech: ["the captions", "caption"],
	typed: ["text you have not saved", "tulisan yang belum disimpan"],
	agent: ["an AI's edit", "editan AI"],
	small: ["a small copy of a video", "salinan kecil video"],
	file: ["a file on its way", "file yang sedang masuk"],
	work: ["something that still runs", "pekerjaan yang masih jalan"],
};
const and = (words) => [words.slice(0, -1).join(", "), words.at(-1)].filter(Boolean).join(say(" and ", " dan "));
/** What a change waits for, in a sentence. */
const waitsFor = ({ waits }) => {
	// A request of an AI is in both.
	const all = waits.filter((what) => what !== "work" || !waits.includes("agent"));
	return say(`Waiting for ${and(all.map((what) => WHAT[what][0]))}. It goes on by itself then.`, `Menunggu ${and(all.map((what) => WHAT[what][1]))}. Setelah itu lanjut sendiri.`);
};

let box = null;
/** What a press on the sign says. `back`: about the version before instead. */
export function showUpdate({ back = false } = {}) {
	if (box || !now) return;
	styleTools();
	const wanted = back ? now.back : now.waits;
	if (!wanted) return;
	const isOlder = back && !now.back.newer;
	const title = make("h2", { id: "update-title", textContent: isOlder ? say("Go back to the version before?", "Kembali ke versi sebelumnya?") : say("A newer version is here", "Ada versi yang lebih baru") });
	const news = (back ? [] : (wanted.news[document.documentElement.lang === "id" ? "id" : "en"] ?? [])).map((line) => make("p", { textContent: line }));
	const about = make("p", {
		textContent: isOlder
			? say(
					"This takes about ten seconds. A project that only this version can open stays as it is, and the list offers it as it was before the update.",
					"Butuh sekitar sepuluh detik. Proyek yang cuma bisa dibuka versi ini tetap utuh, dan daftar proyek menawarkan isinya sebelum diperbarui.",
				)
			: say("This takes about ten seconds. Your project opens again where you were.", "Butuh sekitar sepuluh detik. Proyekmu terbuka lagi di tempat yang sama."),
	});
	const line = make("p", { className: "line" });
	line.setAttribute("role", "status");
	const later = make("button", { type: "button", className: "later" });
	const yes = make("button", { type: "button", className: "yes", textContent: isOlder ? say("Use the one before", "Pakai yang sebelumnya") : say("Update", "Perbarui") });
	const dialog = (box = make("dialog", { id: "update" }, title, ...news, about, line, make("footer", {}, later, yes)));
	dialog.setAttribute("aria-labelledby", title.id);
	let isPressed = false;
	const show = () => {
		const { taking } = now;
		yes.hidden = !!taking;
		later.textContent = taking ? say("Stop waiting", "Tidak jadi") : isOlder ? say("Stay here", "Tetap di sini") : say("Later", "Nanti");
		line.textContent = taking?.waits.length ? waitsFor(taking) : !taking && isPressed && now.why ? inWords(now.why) : "";
	};
	yes.addEventListener("click", async () => {
		yes.disabled = true;
		isPressed = true;
		const state = await ask({ take: wanted.id });
		yes.disabled = false;
		if (!state) {
			// Another page may have changed the editor since this one asked: then this one comes along.
			const there = await ask();
			if (!there) return void (line.textContent = say("The editor does not answer. Try again.", "Editornya tidak menjawab. Coba lagi."));
			// A still newer one came while this stood here: it is asked about that one.
			if (!back && there.run === mine.run && there.waits && there.waits.id !== wanted.id) dialog.addEventListener("close", () => showUpdate(), { once: true });
			dialog.close();
			return heard(there);
		}
		heard(state);
		watch();
	});
	later.addEventListener("click", async () => {
		if (now.taking) heard(await ask({ cancel: true }));
		dialog.close();
	});
	dialog.addEventListener("click", (event) => event.target === dialog && dialog.close());
	// The keys of the editor are not for this.
	dialog.addEventListener("keydown", (event) => event.stopPropagation());
	listeners.add(show);
	dialog.addEventListener("close", () => {
		listeners.delete(show);
		dialog.remove();
		box = null;
	});
	show();
	document.body.append(dialog);
	dialog.showModal();
	yes.focus();
	if (now.taking) watch();
}

let isWatching = false;
/** Follows a change that waits, until it goes or is off. */
async function watch() {
	if (isWatching) return;
	isWatching = true;
	while (now.taking && !isChanging) {
		// Nothing is under way any more: it goes now.
		if (!now.taking.waits.length) {
			changing({ told: true });
			break;
		}
		await sleep(1000);
		if (isChanging) break;
		const state = await ask();
		if (!state) changing({ told: true });
		else heard(state);
	}
	// It could not be begun after all, and the box that says why was closed while it waited.
	if (now.why && !now.taking && !isChanging && !box) page.note(inWords(now.why));
	isWatching = false;
}

/** The sign for the head of a page: a part as the header has them, or none. */
export function updateSign() {
	if (!now?.waits && !now?.taking) return [];
	const label = now.taking ? say("Waiting", "Menunggu") : say("Update", "Perbarui");
	return [{ kind: "button", key: "update", label, says: say("Update the editor", "Perbarui editornya"), side: "", on: true }];
}

/** What stands at the foot of the first page: which version this is, whether it looks for newer ones, and the way back. */
export function showEdition(place) {
	const number = make("span");
	const on = make("input", { type: "checkbox", id: "looks" });
	const looks = make("label", { htmlFor: "looks" }, on, " ", make("span"));
	const again = make("button", { type: "button" });
	const back = make("button", { type: "button" });
	const line = make("span");
	line.setAttribute("role", "status");
	on.addEventListener("change", async () => {
		const state = await ask({ on: on.checked });
		line.textContent = state ? "" : say("This could not be kept.", "Ini tidak bisa disimpan.");
		// It stands as it is, not as it was pressed.
		if (state) heard(state);
		else on.checked = now.on;
	});
	again.addEventListener("click", async () => {
		again.disabled = true;
		line.textContent = say("Looking", "Mencari");
		const clock = setInterval(async () => {
			const comes = (await ask())?.comes;
			if (comes && again.disabled) line.textContent = say(`Fetching version ${comes.id.split("-")[0]}, ${Math.floor(comes.part * 100)}%`, `Mengambil versi ${comes.id.split("-")[0]}, ${Math.floor(comes.part * 100)}%`);
		}, 1000);
		const state = await ask({ look: true });
		clearInterval(clock);
		again.disabled = false;
		if (!state) return void (line.textContent = say("The editor does not answer.", "Editornya tidak menjawab."));
		line.textContent = state.why ? inWords(state.why) : state.waits ? "" : say("This is the newest.", "Ini sudah yang terbaru.");
		heard(state);
	});
	back.addEventListener("click", () => showUpdate({ back: true }));
	place.append(number, looks, again, back, line);
	onUpdate((state) => {
		place.hidden = false;
		number.textContent = say(`Version ${state.id.split("-")[0]}`, `Versi ${state.id.split("-")[0]}`);
		looks.lastChild.textContent = say("Look for newer versions", "Cari versi baru sendiri");
		on.checked = state.on;
		again.textContent = say("Look now", "Cari sekarang");
		back.hidden = !state.back;
		back.textContent = state.back?.newer ? say("Use the newer version again", "Pakai lagi versi yang lebih baru") : say("Go back to the version before", "Kembali ke versi sebelumnya");
	});
}
