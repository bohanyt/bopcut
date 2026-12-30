// Files of the project that are somewhere else now, and newer versions of files. "Find" looks for one in the opened folders.
// When nothing there is surely the same recording, a small window shows what has its name, and the person says which it is.
// "Newer versions…" of a folder shows what would change before anything does. The server does both (`media.found`,
// `media.renew`: media/README.md).
import { send, wake } from "./bridge.js";
import { canOpenFolders, openFolderHere } from "./folders.js";
import { askMedia } from "./projects.js";
import { say } from "./words.js";

const KINDS = { video: ["a video", "video"], audio: ["a sound", "suara"], image: ["a picture", "gambar"], model: ["a 3D model", "model 3D"], lut: ["a file of colors", "file warna"], font: ["a font", "font"] };

const note = (text) => send({ kind: "note", text });
const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};
const kindOf = (kind) => say(...(KINDS[kind] ?? ["another file", "file lain"]));
const seconds = (long) => `${Math.round(long * 10) / 10} s`;
const several = (count, one, more) => (count === 1 ? one : more);

/** Shows a window with this inside, one at a time, and answers what shuts it. */
function open(title, ...inside) {
	document.getElementById("again")?.remove();
	const head = make("h2", { id: "again-title", textContent: title, title });
	const dialog = make("dialog", { id: "again" }, make("form", { method: "dialog" }, head, ...inside));
	dialog.setAttribute("aria-labelledby", head.id);
	// Escape closes it as well.
	dialog.addEventListener("close", () => {
		dialog.remove();
		setTimeout(wake);
	});
	document.body.append(dialog);
	dialog.showModal();
	return dialog;
}

const cancelIn = (text = say("Cancel", "Batal")) => {
	const button = make("button", { type: "button", textContent: text });
	button.addEventListener("click", () => button.closest("dialog").close());
	return button;
};

/** What tells a file from the one that is gone, in plain words. */
function differs(was, now) {
	const told = [];
	// Clips that know no more than a picture take a 3D model as well: that is no difference.
	const isKind = !now.over || !now.kind || was.kind === now.kind;
	if (!isKind) told.push(say(`This is ${kindOf(now.kind)}, the old one was ${kindOf(was.kind)}`, `Ini ${kindOf(now.kind)}, yang lama ${kindOf(was.kind)}`));
	const isKnown = was.duration > 0 && now.duration > 0;
	const more = isKnown ? now.duration - was.duration : 0;
	if (Math.abs(more) > 0.1) told.push(more > 0 ? say(`${seconds(more)} longer`, `${seconds(more)} lebih panjang`) : say(`${seconds(-more)} shorter`, `${seconds(-more)} lebih pendek`));
	else if (now.over && was.duration > 0 && !isKnown && isKind) told.push(say("Its length can't be read", "Panjangnya tidak terbaca"));
	else if (now.over && now.duration > 0 && !isKnown && isKind) told.push(say("Too short for a clip", "Terlalu pendek untuk klipnya"));
	if (was.width > 0 && now.width > 0 && (was.width !== now.width || was.height !== now.height)) told.push(say(`${now.width}×${now.height}, the old one was ${was.width}×${was.height}`, `${now.width}×${now.height}, yang lama ${was.width}×${was.height}`));
	if (told.length) return told.join(". ");
	if (was.bytes === undefined) return say("The same name. No more is known of the old one", "Namanya sama. Yang lama tidak tercatat lengkap");
	return isKnown ? say("As long, but not the very same file", "Sama panjang, tapi bukan file yang persis sama") : say("Not the very same file", "Bukan file yang persis sama");
}

/** One file it may be. `take` is what the button does. */
function choice(was, file, take) {
	const use = make("button", { type: "button", className: "use", textContent: say("Use this one", "Pakai ini") });
	use.setAttribute("aria-label", `${use.textContent}: ${file.name}, ${file.folder}`);
	use.addEventListener("click", () => take());
	const long = file.duration > 0 ? seconds(file.duration) : "";
	return make(
		"li",
		{},
		make("div", { className: "about" }, make("span", { className: "name", textContent: file.name, title: file.name }), make("span", { className: "side", textContent: long }), make("span", { className: "folder", textContent: file.folder, title: file.folder }), make("span", { className: "differs", textContent: differs(was, file) })),
		use,
	);
}

/** The button that opens a folder and has the file looked for again. */
function folderButton(file, className = "") {
	const button = make("button", { type: "button", className, textContent: say("Open folder", "Buka folder") });
	button.addEventListener("click", async () => {
		const dialog = button.closest("dialog");
		button.disabled = true;
		try {
			// Null when no folder was chosen. A window that was shut meanwhile wants nothing more.
			if ((await openFolderHere()) && dialog.open) {
				dialog.close();
				return await findAgain(file);
			}
		} catch (error) {
			note(error.message);
		}
		button.disabled = false;
	});
	return button;
}

/** Looks for a file that is gone in the opened folders. */
export async function findAgain(file) {
	note(say(`Looking for ${file.name}`, `Mencari ${file.name}`));
	try {
		tellFound(file, await askMedia({ do: "found", media: file.id }));
	} catch (error) {
		const { may, was, unfit } = error;
		// It is there after all, or the server can't be reached.
		if (!may) return note(error.message);
		note("");
		if (may.length) askWhich(file, was, may);
		else askFolder(file, unfit);
	}
}

/** Nothing has its name: the folder it is in may not be open yet. */
function askFolder(file, unfit) {
	const why = unfit
		? say(`There are files called ${file.name}, but its clips can't use them. Open the folder it is in.`, `Ada file bernama ${file.name}, tapi klipnya tidak bisa memakainya. Buka folder aslinya.`)
		: say(`${file.name} is in none of the opened folders. Open its folder first.`, `${file.name} tidak ada di folder yang dibuka. Buka foldernya dulu.`);
	if (!canOpenFolders()) return note(why);
	const go = folderButton(file, "go");
	open(say(`Can't find ${file.name}`, `${file.name} tidak ketemu`), make("p", { textContent: why }), make("div", { className: "buttons" }, cancelIn(), go));
	go.focus();
}

function askWhich(file, was, may) {
	const list = make("ul", {}, ...may.map((one) => choice(was, one, () => take(file, one).then((got) => tellFound(file, got)))));
	const title = may.length === 1 ? say(`Is this ${file.name}?`, `Apa ini ${file.name}?`) : say(`Which one is ${file.name}?`, `Yang mana ${file.name}?`);
	open(title, list, make("div", { className: "buttons" }, cancelIn(), ...(canOpenFolders() ? [folderButton(file)] : [])));
	list.querySelector("button").focus();
}

/** Puts a file in the place of the one that is gone, and answers what the server says. */
async function take(file, { path, over }) {
	document.getElementById("again")?.close();
	try {
		return await askMedia({ do: "found", media: file.id, path, ...(over && { over }) });
	} catch (error) {
		note(error.message);
		return null;
	}
}

/** Says what came back. Others of the same folder that are not surely the same are asked about. */
function tellFound(file, got) {
	// Another project was opened meanwhile.
	if (!got) return;
	const { also = [], left = [] } = got;
	note(also.length ? say(`${file.name} is back, and ${also.length} more from its folder`, `${file.name} sudah ketemu, dan ${also.length} lagi dari foldernya`) : say(`${file.name} is back`, `${file.name} sudah ketemu`));
	if (left.length) askOthers(left);
}

function askOthers(left) {
	const lines = left.flatMap(({ media, name, was, may }) =>
		may.map((one) => {
			const line = choice(was, one, async () => {
				line.querySelector("button").disabled = true;
				try {
					await askMedia({ do: "found", media, path: one.path, ...(one.over && { over: true }) });
					note(say(`${name} is back`, `${name} sudah ketemu`));
				} catch (error) {
					note(error.message);
				}
				const list = line.parentElement;
				line.remove();
				if (!list.children.length) list.closest("dialog")?.close();
				else list.querySelector("button").focus();
			});
			return line;
		}),
	);
	const text = say("These are missing too, and their folder has files with the same names.", "File-file ini juga hilang, dan di foldernya ada yang namanya sama.");
	open(say("Use these too?", "Pakai ini juga?"), make("p", { textContent: text }), make("ul", {}, ...lines), make("div", { className: "buttons" }, cancelIn(say("Done", "Selesai"))));
	lines[0].querySelector("button").focus();
}

/** What a newer file would do, or why it can't take the place of the old one. */
function changeOf({ is, clips, was, now, needs }) {
	if (is === "short") return say(`${seconds(needs)} too short for a clip`, `Kurang ${seconds(needs)} untuk klipnya`);
	if (is === "length") return say("Its length can't be read", "Panjangnya tidak terbaca");
	if (is === "kind") return say("Another kind of file", "Jenis filenya lain");
	if (is === "font") return say("Another font", "Font lain");
	if (is === "unread") return say("Can't be read", "Tidak terbaca");
	const used = clips ? say(`${clips} ${several(clips, "clip", "clips")}`, `${clips} klip`) : say("In no clip", "Belum dipakai");
	return now > 0 ? say(`${used}, ${seconds(was)} → ${seconds(now)}`, `${used}, ${seconds(was)} → ${seconds(now)}`) : used;
}

/** Shows which files of a folder are newer than those of the project, and takes the ones that stay ticked. */
export async function renewFrom({ path, name }) {
	note(say(`Looking in ${name}`, `Melihat isi ${name}`));
	let seen;
	try {
		seen = await askMedia({ do: "renew", path, check: true, person: true });
	} catch (error) {
		return note(error.message);
	}
	note("");
	if (!seen) return;
	const { files = [], unsure = [], same = 0 } = seen;
	const title = say(`Newer versions in ${name}`, `Versi baru di ${name}`);
	const boxes = [];
	const row = (label, side, box) => make("label", {}, box, make("span", { className: "name", textContent: label, title: label }), make("span", { className: "side", textContent: side }));
	const boxOf = (one) => {
		const box = make("input", { type: "checkbox", checked: one.is === "newer", disabled: !["newer", "short", "length"].includes(one.is) });
		if (!box.disabled) boxes.push([box, one]);
		return box;
	};
	const rows = [
		...files.map((one) => row(one.name, changeOf(one), boxOf(one))),
		...unsure.map((shown) => row(shown, say("Several have this name", "Ada beberapa yang namanya sama"), make("input", { type: "checkbox", disabled: true }))),
	];
	if (!rows.length) {
		const none = same ? say("The project has all of them as they are here.", "Isi proyek sudah sama dengan yang di sini.") : say("No file here has the name of a file in the project.", "Tidak ada file di sini yang namanya sama dengan file di proyek.");
		const shut = cancelIn(say("Close", "Tutup"));
		open(title, make("p", { textContent: none }), make("div", { className: "buttons" }, shut));
		return shut.focus();
	}
	const picked = () => boxes.filter(([box]) => box.checked).map(([, one]) => one);
	const go = make("button", { type: "submit", className: "go", textContent: say("Use the newer ones", "Pakai yang baru") });
	const lines = make("div", { className: "groups" }, ...rows);
	const text = say("Your clips and cuts stay. Undo doesn't bring the old files back.", "Klip dan potonganmu tetap. File lama tidak kembali dengan undo.");
	const dialog = open(title, lines, make("p", { textContent: text }), make("div", { className: "buttons" }, cancelIn(), go));
	const look = () => (go.disabled = !picked().length);
	look();
	lines.addEventListener("change", look);
	dialog.querySelector("form").addEventListener("submit", async (event) => {
		event.preventDefault();
		const all = picked();
		dialog.close();
		// Only the ones that are named are taken, so "over" is for those of them that were ticked in spite of what stood there.
		const over = all.some(({ is }) => is !== "newer");
		try {
			const done = await askMedia({ do: "renew", path, only: all.map(({ media }) => media), person: true, ...(over && { over }) });
			const count = (done?.files ?? []).filter(({ is }) => is === "newer").length;
			note(say(`${count} ${several(count, "file is", "files are")} the newer ${several(count, "one", "ones")} now`, `${count} file sekarang versi baru`));
		} catch (error) {
			note(error.message);
		}
	});
	(go.disabled ? dialog.querySelector(".buttons button") : go).focus();
}
