// Exports the open scene. The package `export` says how large and how good the file gets (`export.presets`,
// `export.plan`) and what is worth a look before (`export.check`), and the drawer of the preview writes it
// (sources/README.md). What is written is the project as it was when the export began, so the person can go on.
import { stayAwake } from "./awake.js";
import { holdClose } from "./before-close.js";
import { frozenFilm, projectHost, projectText, report, send, wake, where } from "./bridge.js";
import { fullOf, onFull } from "./full.js";
import { goneFont } from "./get-font.js";
import { findingRows, firstOf } from "./look-first.js";
import { keepVersion } from "./versions.js";
import { media, SECOND } from "./media.js";
import { panelIn } from "./panel.js";
import { givenBy, post, sharedSeat } from "./projects.js";
import { giving, saveAs } from "./save-as.js";
import { sign } from "./signs.js";
import { dropEmpty } from "./sources/target.js";
import { fileList, fontsHere, keepFonts } from "./wants.js";
import { pauseCopies } from "./small.js";
import { clearGround, turnGround } from "./still.js";
import { ownFile } from "./export-room.js";
import { asksWhere, chooseInWindow, overInWindow } from "./in-window.js";
import { holdUpdate } from "./updates.js";
import { say, sizeOf } from "./words.js";

const QUALITIES = { very_high: ["Best", "Terbaik"], high: ["High", "Tinggi"], medium: ["Normal", "Sedang"], low: ["Low", "Rendah"] };
const FORMATS = { mp4: ["Video (MP4)", "Video (MP4)"], webm: ["Video (WebM)", "Video (WebM)"], gif: ["GIF", "GIF"], wav: ["Sound only (WAV)", "Suara saja (WAV)"] };
const TYPES = { mp4: "video/mp4", webm: "video/webm", gif: "image/gif", wav: "audio/wav" };
/** The timeline itself, to go on with it in another editor (the package `handover`). */
const EDITORS = { premiere: ["Timeline for Premiere", "Timeline untuk Premiere"], resolve: ["Timeline for DaVinci Resolve", "Timeline untuk DaVinci Resolve"] };
/** The picture at the playhead, as "Save frame" gives it: what a cover is for. */
const PICTURE = { png: ["Picture (PNG)", "Gambar (PNG)"] };
/** Those that need no plan. */
const PLANLESS = { ...EDITORS, ...PICTURE };
/** A picture and a sound: the sound can be left out. */
const HAS_BOTH = ["mp4", "webm"];
/** What `export.check` finds that only matters where there is a sound. */
const ABOUT_SOUND = ["music-low", "cut-word"];
/** What each kind of file is asked with, besides its name and part. */
const ASKED = { mp4: ["size", "fps", "quality", "loudness"], webm: ["size", "fps", "quality", "loudness"], gif: ["width", "colors"], wav: ["loudness"] };

/** What stays chosen for the next export, also after the page was loaded again: what each choice can be. The rest belongs to one project. */
const STAYS = { as: Object.keys(FORMATS), quality: Object.keys(QUALITIES), loudness: ["", "-14", "-16"], colors: ["smaller", "better"], sound: [true, false], gently: [true, false], ends: [false] };
const CHOSEN = "editor.export";

function chosenLast() {
	try {
		const kept = JSON.parse(localStorage.getItem(CHOSEN)) ?? {};
		return Object.fromEntries(Object.entries(STAYS).flatMap(([key, can]) => (can.includes(kept[key]) ? [[key, kept[key]]] : [])));
	} catch {
		return {};
	}
}

function keepChosen(choice) {
	// A cover or a timeline for another editor is for once.
	const as = choice.as in FORMATS ? choice.as : chosenLast().as;
	try {
		localStorage.setItem(CHOSEN, JSON.stringify(Object.fromEntries(Object.keys(STAYS).map((key) => [key, key === "as" ? as : choice[key]]))));
	} catch {
		// Without room to keep it, it is chosen again next time.
	}
}

/** A second tap or Enter so soon after the first, in milliseconds, is no wish to stop. The mouse tells it itself (one-press.js). */
const TWICE = 500;

/** How much of the film is written, in hundredths, or null while none is. */
let written = null;
let tellWritten = () => {};
export const exported = () => written;
/** `does` is called when that is another number. */
export function onExport(does) {
	tellWritten = does;
}
function setWritten(share) {
	const now = share === null ? null : Math.floor(share * 100);
	if (now === written) return;
	if ((now === null) !== (written === null)) stayAwake(now !== null);
	written = now;
	tellWritten();
}

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};
const note = (text) => send({ kind: "note", text });

/** Asks a package. Nothing in the project changes. */
async function answerOf(name, fields = {}) {
	const { fields: given, after } = await givenBy(name, fields);
	const answer = (sharedSeat() ?? projectHost()).message(name, given, after);
	if (!answer.ok) throw Error(answer.why);
	return answer;
}
const ask = async (name, fields) => (await answerOf(name, fields)).got;

/** In and Out of the open scene in seconds, or null when neither is set. */
function marked() {
	const { scene, marked: on, from, to } = where();
	if (on !== scene || (from < 0 && to < 0)) return null;
	return { ...(from >= 0 && { from: from / SECOND }), ...(to >= 0 && { to: to / SECOND }) };
}

/** What a browser can't make, for a person who reads Indonesian. */
const INDONESIAN = [
	[/^This browser cannot make a video file: .*$/, "Browser ini tidak bisa membuat file video (tidak ada WebCodecs)."],
	[/^This browser cannot make (.+) of (\d+) by (\d+) pixels\.$/, "Browser ini tidak bisa membuat $1 berukuran $2 × $3 piksel."],
	[/^This browser cannot make (.+) at this size, so the picture is (.+): .*$/, "Browser ini tidak bisa membuat $1 di ukuran ini, jadi gambarnya $2: beberapa pemutar tidak bisa membacanya."],
	[/^This browser cannot pack sound into a file: .*$/, "Browser ini tidak bisa memasukkan suara ke file: videonya jadi tanpa suara."],
	[/^This browser cannot make (.+), so the sound is (.+): .*$/, "Browser ini tidak bisa membuat $1, jadi suaranya $2: beberapa pemutar dan HP tidak bisa memutarnya."],
	[/^The picture is (\d+) by (\d+) pixels, .*$/, "Gambarnya $1 × $2 piksel: ukuran video harus genap di kedua sisi."],
];
const inWords = (problem) => {
	const [found, words] = INDONESIAN.find(([one]) => one.test(problem)) ?? [];
	return say(problem, found ? problem.replace(found, words) : problem);
};

/** `view` is the preview: its `export` writes a film, and is missing where the browser can't draw one. */
export function exportDialog(surface, view) {
	const title = make("h2", { id: "export-title" });
	const close = make("button", { type: "button", className: "signed" }, sign("close"));
	const form = make("div", { className: "panel" });
	const line = make("p", { className: "text line" });
	/** After an export: what to do with the file. It takes the place of the form until the next one. */
	const ready = make("div", { className: "ready", hidden: true });
	const looks = make("div", { className: "looks" });
	/** After an export: what goes with the file where it is posted. */
	const texts = make("div", { className: "texts" });
	const bar = make("progress", { max: 1, value: 0, hidden: true });
	/** Beside it while a film would be made of small copies: waits for the full versions, or waits no longer. */
	const later = make("button", { type: "button", className: "later", hidden: true });
	const go = make("button", { type: "button", className: "go" }, make("span", { className: "label" }));
	const dialog = make("dialog", { id: "export", tabIndex: -1 }, make("header", {}, title, close), make("div", { className: "inside" }, ready, form, looks, texts), make("footer", {}, line, bar, later, go));
	dialog.setAttribute("aria-labelledby", title.id);
	line.setAttribute("role", "status");
	document.body.append(dialog);

	let choice = { as: "mp4", part: "all", size: "", fps: "", quality: "very_high", width: "", colors: "smaller", loudness: "", name: "", skip: true, ends: null, gently: false, sound: true, ...chosenLast() };
	let presets = null;
	let plan = null;
	/** While a film is written: what stops it, and how far it is. */
	let writing = null;
	/** When that began. */
	let begun = 0;
	/** From the press until a film is written, as while the person chooses a file: another press asks for nothing more. */
	let beginning = null;
	/** While a full version is waited for: `{ opened, scene, file, letGo }`, the project, the scene, and the file that was chosen. */
	let waiting = null;
	/** The files that clips of the scene play and that are only here as a small copy yet. */
	let lights = [];
	/** Resolves when the plan is that of the last choice. */
	let planning = null;
	/** Which state of the project the plan was made for: an agent goes on while the window is open. */
	let plannedAt = -1;
	const panel = panelIn(form, surface, ({ does, key, text }) => {
		if (key === "as") texts.replaceChildren();
		if (key === "transparent") {
			turnGround();
			draw();
			return;
		}
		const wasSilent = isSilent();
		if (does === "typed") choice[key] = text;
		else if (key === "ends") choice.ends = !endsNow();
		else if (["skip", "gently", "sound"].includes(key)) choice[key] = !choice[key];
		else {
			if (does === "press") EXTRAS[key]?.().catch((error) => (line.textContent = error.message));
			return;
		}
		keepChosen(choice);
		draw();
		planning = plans();
		if (key === "part" || key === "ends" || isSilent() !== wasSilent) look();
	});

	/**
	 * What was exported last: `{ how, scene, name, opened, address, comesBack }`. `how` is what `view.look` takes, `opened`
	 * says in which project, `address` is for playing it, and with `comesBack` the window shows it once more when it is opened.
	 * `own` is the file of the browser it lies in until it is among the downloads (export-room.js), if it was long.
	 */
	let last = null;
	/** The format that was chosen before a cover was opened here, or nothing. */
	let beforeCover = "";
	/** That before the menu of the project opened it on another editor's timeline, or nothing. */
	let beforeOther = "";
	/** Whether the window shows that it is ready, and not the form. */
	const isReady = () => !ready.hidden;

	/** The last export is no more to be looked at. */
	async function forget() {
		const gone = last;
		if (!gone) return;
		last = null;
		ready.hidden = true;
		// One that still reads would look for what is gone.
		for (const shown of ready.querySelectorAll("video, audio")) {
			shown.removeAttribute("src");
			shown.load();
		}
		ready.replaceChildren();
		URL.revokeObjectURL(gone.address);
		await noLook();
		gone.how.film.close();
		gone.own?.dropLater();
	}

	/** Stops the look through the last file, and waits until it is over: it reads the film. */
	async function noLook() {
		while (checking) {
			checking.stop.abort();
			await checking.over;
		}
	}

	/** Says that it is ready, with what can be done with it now. */
	function showReady() {
		const names = { gif: ["Your GIF is ready", "GIF-mu sudah jadi"], wav: ["Your sound is ready", "Suaramu sudah jadi"] };
		const { how, name } = last;
		const button = (words, does) => {
			const made = make("button", { type: "button", textContent: say(...words) });
			made.addEventListener("click", () => Promise.resolve(does(made)).catch((error) => (line.textContent = error.message)));
			return made;
		};
		const shown = make("div", { className: "shown", hidden: true });
		const play = async (made) => {
			if (!last.address) last.address = URL.createObjectURL(how.file.getFile ? await how.file.getFile() : how.file);
			shown.hidden = false;
			made.hidden = true;
			const what = how.as === "gif" ? make("img", { alt: name }) : make(how.as === "wav" ? "audio" : "video", { controls: true, playsInline: true, ariaLabel: name });
			what.addEventListener("error", () => (line.textContent = say("This browser can't play the file", "Browser ini tidak bisa memutar filenya")));
			what.src = last.address;
			shown.replaceChildren(what);
			if (how.as === "gif") return;
			what.focus();
			// One that can't be played says so by itself.
			await what.play().catch(() => {});
		};
		ready.replaceChildren(
			make("h3", { textContent: say(...(names[how.as] ?? ["Your video is ready", "Videomu sudah jadi"])) }),
			shown,
			make(
				"div",
				{ className: "row" },
				button(["Play", "Putar"], play),
				button(how.as === "wav" ? ["Check the sound", "Cek suaranya"] : ["Check the video", "Cek videonya"], () => lookThrough(true)),
				button(["Export again", "Ekspor lagi"], again),
				button(["Make another clip", "Buat klip lain"], another),
			),
		);
		ready.hidden = false;
		looks.replaceChildren();
	}

	/** Back to the form, with what was chosen. */
	function again() {
		forget();
		looks.replaceChildren();
		texts.replaceChildren();
		draw();
		go.focus();
		look();
	}

	/** An empty timeline in the same project: the files and their words are there already. */
	async function another() {
		const { scene } = last;
		const { scene: made, name } = await post("scenes.new", { from: scene, empty: true, person: true });
		send({ kind: "openCut", scene: made });
		shut();
		note(say(`${name}: empty, and your files are in the bin`, `${name}: masih kosong, file-filemu ada di bin`));
	}

	/** Waiting for full quality helps only when all that the scene plays is on its way. */
	const isWorthIt = () => lights.length > 0 && lights.every((id) => fullOf(id) === "coming");
	const lightsIn = (list = []) => list.filter(({ kind }) => kind === "light").map(({ media }) => media);

	function draw() {
		title.textContent = say("Export", "Ekspor");
		close.ariaLabel = say("Close", "Tutup");
		const canWait = !writing && !!plan && !(plan.as in PLANLESS) && isWorthIt();
		go.firstChild.textContent = writing ? say("Stop", "Hentikan") : waiting ? say("Cancel", "Batal") : canWait ? say("Export anyway", "Ekspor saja") : say("Export", "Ekspor");
		go.classList.toggle("stops", !!writing || !!waiting);
		go.disabled = !writing && !waiting && !plan;
		go.hidden = isReady();
		later.textContent = waiting ? say("Export now", "Ekspor sekarang") : say("Export when full quality is in", "Ekspor setelah kualitas penuh masuk");
		later.hidden = isReady() || !(waiting || canWait);
		form.hidden = isReady();
		form.inert = !!writing || !!waiting;
		bar.hidden = !writing;
		bar.ariaLabel = say("Export", "Ekspor");
		if (!presets) return;
		const [own] = presets.sizes;
		const { fps } = report();
		const formats = [...view.formats, ...(view.draws ? Object.keys(PICTURE) : []), ...Object.keys(EDITORS)];
		const goesOn = choice.as in PLANLESS;
		if (!formats.includes(choice.as)) choice.as = formats[0];
		const listed = (names, wanted) => wanted.map((key) => ({ key, label: say(...names[key]) }));
		const parts = goesOn ? [] : [{ kind: "field", key: "name", label: say("Name", "Nama"), side: choice.name || (plan?.file?.replace(/\.\w+$/, "") ?? "") }];
		parts.push({ kind: "choice", key: "as", label: "Format", side: choice.as, items: listed({ ...FORMATS, ...PLANLESS }, formats) });
		if (marked() && !goesOn)
			parts.push({ kind: "choice", key: "part", label: say("Part", "Bagian"), side: choice.part, items: [{ key: "all", label: say("All", "Semua") }, { key: "marks", label: say("In to Out", "Yang ditandai") }] });
		const asked = {
			size: () => ({
				kind: "choice",
				key: "size",
				label: say("Size", "Ukuran"),
				side: choice.size || String(own.size),
				items: presets.sizes.map(({ size, width, height, name }) => ({ key: String(size), label: `${name}  (${width} × ${height})` })),
			}),
			fps: () => ({
				kind: "choice",
				key: "fps",
				label: "FPS",
				side: choice.fps || String(fps),
				items: [...new Set([...presets.fps, fps])].sort((a, b) => a - b).map((rate) => ({ key: String(rate), label: `${Math.round(rate * 100) / 100}` })),
			}),
			quality: () => ({
				kind: "choice",
				key: "quality",
				label: say("Quality", "Kualitas"),
				side: choice.quality,
				items: listed(QUALITIES, presets.qualities.map(({ quality }) => quality)),
			}),
			width: () => ({
				kind: "choice",
				key: "width",
				label: say("Width", "Lebar"),
				side: choice.width || String(plan?.width ?? ""),
				items: presets.gifWidths.map((width) => ({ key: String(width), label: `${width} px` })),
			}),
			colors: () => ({
				kind: "choice",
				key: "colors",
				label: say("Colors", "Warna"),
				side: choice.colors,
				items: [{ key: "smaller", label: say("Smaller file", "File lebih kecil") }, { key: "better", label: say("Better", "Lebih bagus") }],
			}),
			loudness: () => ({
				kind: "choice",
				key: "loudness",
				label: say("Loudness", "Keras suara"),
				side: choice.loudness,
				items: [{ key: "", label: say("As it is", "Apa adanya") }, { key: "-14", label: "-14 LUFS (YouTube, TikTok)" }, { key: "-16", label: "-16 LUFS (podcast)" }],
			}),
		};
		// Loudness comes with the writers that measure the sound.
		for (const key of ASKED[choice.as] ?? []) if (key !== "loudness" || (formats.includes("wav") && !isMute())) parts.push(asked[key]());
		if (HAS_BOTH.includes(choice.as)) parts.push({ kind: "switch", key: "sound", label: say("With sound", "Dengan suara"), side: choice.sound ? "on" : "" });
		if (plan?.emptyStart)
			parts.push({ kind: "switch", key: "skip", label: say("Skip the empty start", "Lewati awal yang kosong"), side: choice.skip ? "on" : "" });
		if (plan?.emptyEnd)
			parts.push({ kind: "switch", key: "ends", label: say("End with the picture", "Berhenti saat gambar habis"), side: endsNow() ? "on" : "" });
		if (!goesOn) parts.push({ kind: "switch", key: "gently", label: say("Keep my computer usable (up to twice as long)", "Komputer tetap ringan (sampai 2x lebih lama)"), side: choice.gently ? "on" : "" });
		if (choice.as in PICTURE) {
			parts.push({ kind: "switch", key: "transparent", label: say("Transparent background", "Latar transparan"), side: clearGround() ? "on" : "" });
			parts.push({ kind: "button", key: "copyPicture", label: say("Copy picture", "Salin gambar") });
		}
		const extras = [
			[plan?.subtitles, "srt", say("Subtitles (SRT)", "Subtitle (SRT)")],
			[plan?.subtitles, "vtt", say("Subtitles (VTT)", "Subtitle (VTT)")],
		];
		for (const [there, key, label] of extras) if (there) parts.push({ kind: "button", key, label });
		panel.show("export", parts);
		if (waiting) line.textContent = say("The export starts once full quality is in", "Ekspor mulai begitu kualitas penuh masuk");
		else if (!writing && plan?.bytes) line.textContent = say(`About ${sizeOf(plan.bytes)}`, `Sekitar ${sizeOf(plan.bytes)}`);
	}

	/** What goes along to another editor, what does not, and what to do there. */
	async function handOver(as) {
		line.textContent = say("Getting ready", "Bersiap");
		try {
			const { text, got } = await answerOf("handover.write", { ...ownFiles(), for: as, lang: document.documentElement.lang });
			saveAs(new Blob([text], { type: "application/xml" }), got.save);
			for (const { do: name, save, ...fields } of got.also ?? []) saveAs(new Blob([(await answerOf(name, fields)).text]), save);
			line.textContent = say(`Done: ${got.save}`, `Selesai: ${got.save}`);
			const left = (got.left ?? []).map(({ what, count }) => make("li", { textContent: count > 1 ? `${what} (${count})` : what }));
			texts.replaceChildren(
				...(left.length ? [make("section", {}, make("div", {}, make("h3", { textContent: say("Does not go along", "Tidak ikut") })), make("ul", {}, ...left))] : []),
				...(got.next ? [make("p", { textContent: got.next })] : []),
			);
			texts.scrollIntoView({ block: "nearest" });
		} catch (error) {
			line.textContent = error.message;
		}
	}

	function showTexts({ chapters, credits: named }) {
		const both = [[say("Chapters", "Bab"), chapters], [say("Credits", "Kredit"), named]].filter(([, text]) => text);
		texts.replaceChildren(
			...both.map(([name, text]) => {
				const copy = make("button", { type: "button", textContent: say("Copy", "Salin"), ariaLabel: `${say("Copy", "Salin")}: ${name}` });
				copy.addEventListener("click", async () => {
					try {
						await navigator.clipboard.writeText(text);
						line.textContent = say("Copied", "Disalin");
					} catch (error) {
						line.textContent = error.message;
					}
				});
				return make("section", {}, make("div", {}, make("h3", { textContent: name }), copy), make("pre", { textContent: text }));
			}),
		);
		texts.scrollIntoView({ block: "nearest" });
	}
	async function saveSubtitles(as, type) {
		const { do: name, ...fields } = plan.subtitles;
		const { text } = await answerOf(name, { ...fields, as });
		saveAs(new Blob([text], { type }), plan.file.replace(/\.\w+$/, `.${as}`));
	}
	const EXTRAS = { copyPicture: () => view.copyFrame((text) => (line.textContent = text)), srt: () => saveSubtitles("srt", "application/x-subrip"), vtt: () => saveSubtitles("vtt", "text/vtt") };

	const goIn = (scene) => (at) => {
		shut();
		send({ kind: "go", scene, at: Math.round(at * SECOND) });
	};

	/** The look through the last file that goes on: what stops it, and when it is over. */
	let checking = null;
	/**
	 * Looks through what was written, with the settings it was written with, while the person may go on. By itself after
	 * each export for what is not as on the timeline; `whole` when it was asked for: from end to end, and black and silence
	 * are told even when they were meant.
	 */
	async function lookThrough(whole = false) {
		await noLook();
		const exported = last;
		if (!exported) return;
		const { how, scene, name } = exported;
		const stop = new AbortController();
		let isOver = () => {};
		const now = { stop, over: new Promise((done) => (isOver = done)) };
		checking = now;
		const said = line.textContent;
		const looking = whole ? say("Looking through it", "Sedang dicek") : `${said}. ${say("Looking through it", "Sedang dicek")}`;
		line.textContent = looking;
		let seen = null;
		let why = "";
		try {
			seen = await view.look({
				...how,
				whole,
				signal: stop.signal,
				progress(share) {
					if (whole && line.textContent.startsWith(looking)) line.textContent = `${looking}: ${Math.floor(share * 100)}%`;
				},
			});
		} catch (error) {
			if (!stop.signal.aborted) console.info(`No look through the file: ${error.message}`);
			why = error.message;
		}
		if (!seen && !why) why = say("The preview has to start first", "Pratinjaunya harus jalan dulu");
		checking = null;
		isOver();
		if (line.textContent.startsWith(looking)) line.textContent = whole ? "" : said;
		if (stop.signal.aborted) return;
		const found = seen?.found ?? [];
		if (whole || found.length) {
			looked++;
			const back = goIn(scene);
			const rows = findingRows(
				found,
				(at) => {
					// The rest of what was found is there when the window is opened again.
					exported.comesBack = true;
					back(at);
				},
				say("In the finished file", "Di file yang sudah jadi"),
				whole,
			);
			looks.replaceChildren(...rows);
			const fine = how.as === "wav" ? say("No missing sound from start to end", "Suaranya lengkap dari awal sampai akhir") : say("Nothing black and no missing sound from start to end", "Tidak ada yang hitam atau hilang suaranya, dari awal sampai akhir");
			if (whole) line.textContent = why || (rows.length ? say("Press one to go there", "Tekan untuk ke sana") : fine);
			looks.scrollIntoView({ block: "nearest" });
		}
		if (dialog.open) return;
		if (found.length) {
			exported.comesBack = true;
			note(`${name}: ${firstOf(found)}`);
		} else if (whole) note(`${name}: ${line.textContent}`);
		if (last === exported && !last.comesBack) await forget();
	}

	/** What is worth a look before. A later question wins. */
	let looked = 0;
	async function look() {
		const mine = ++looked;
		const found = await ask("export.check", { ...ownFiles(), fonts: fontsHere(), ...partOf(), list: true }).catch((error) => {
			console.info(`No look at the film: ${error.message}`);
			return {};
		});
		await planning;
		if (mine !== looked) return;
		const isLeftOut = (kind) => (isSilent() && ABOUT_SOUND.includes(kind)) || (kind === "empty-end" && endsNow());
		looks.replaceChildren(...findingRows((found.list ?? []).filter(({ kind }) => !isLeftOut(kind)), goIn(where().scene)));
		const was = isWorthIt();
		lights = lightsIn(found.list);
		if (was !== isWorthIt() && !writing && !isReady()) draw();
	}

	/** Waits for the full versions, and exports then. The file is chosen now: a browser lets a page ask for it only at a press. */
	async function wait() {
		await planning;
		if (!plan) return;
		const { scene } = where();
		const { opened } = report();
		const file = await chooseFile(plan);
		if (file === undefined || waiting || writing) return;
		waiting = { opened, scene, file, letGo: holdUpdate("export") };
		draw();
		go.focus();
		goOnWhenFull();
	}

	/** No longer waits. Answers what was waited with, or null. `why` is told when nothing comes of it, and the file that was chosen goes when it is new. */
	async function waitNoMore(why = null) {
		const was = waiting;
		if (!was) return null;
		waiting = null;
		was.letGo();
		draw();
		if (why === null) return was;
		if (why) {
			line.textContent = why;
			if (!dialog.open) note(why);
		}
		await notWritten(was.file);
		return was;
	}

	/** Takes the file away that was chosen for a film that is not written, when it is new. */
	async function notWritten(file) {
		await dropEmpty(file);
		overInWindow(file, false);
	}

	async function goOnWhenFull() {
		const mine = waiting;
		if (!mine) return;
		if (report().opened !== mine.opened) return waitNoMore(say("Another project was opened, so nothing was exported", "Proyek lain dibuka, jadi tidak ada yang diekspor"));
		// One that failed or was stopped is enough: the film would not be the one that was asked for.
		const isMissed = () => lights.some((id) => ["failed", "stopped"].includes(fullOf(id)));
		const found = await ask("export.check", { ...ownFiles(), scene: mine.scene, ...partOf(), list: true }).catch(() => null);
		if (waiting !== mine) return;
		lights = found ? lightsIn(found.list) : lights.filter(fullOf);
		if (lights.length) {
			if (isMissed()) await waitNoMore(say("Full quality did not come, so nothing was exported", "Kualitas penuh tidak masuk, jadi tidak ada yang diekspor"));
			return;
		}
		if (where().scene !== mine.scene) return waitNoMore(say("Full quality is in: you can export now", "Kualitas penuh sudah masuk: bisa diekspor sekarang"));
		await waitNoMore();
		write(mine);
	}
	onFull(() => {
		if (waiting) goOnWhenFull();
		else if (dialog.open && !writing && !isReady()) {
			look();
			draw();
		}
	});

	/** The scene that is seen, which the project need not have open, and the files: the server knows its own itself. */
	const ownFiles = () => ({ scene: where().scene, ...(!sharedSeat() && { media: fileList() }) });
	const partOf = () => (choice.part === "marks" && marked()) || {};

	/**
	 * Whether the film ends with its last picture: where only a whole song goes on, unless the person turned it off, which is
	 * kept. Anything else that goes on is heard to its end until they turn it on, for this project.
	 */
	const endsNow = (made = plan) => !!made?.emptyEnd && (choice.ends ?? !!made.songGoesOn);
	/** Whether the film is to be written without its sound. */
	const isMute = () => HAS_BOTH.includes(choice.as) && !choice.sound;
	/** Whether the file will have no sound, as a GIF never has. */
	const isSilent = () => choice.as === "gif" || isMute();

	/** Asks for the plan of what is chosen. A later choice wins over an answer that is on its way. */
	let asked = 0;
	async function plans() {
		const mine = ++asked;
		const { as, name } = choice;
		if (as in PLANLESS) {
			plan = { as };
			line.textContent = "";
			draw();
			return;
		}
		try {
			// A missing file is among what is worth a look, and holds nothing back.
			const fields = { as, lang: document.documentElement.lang, allowMissing: true, ...partOf(), ...(name.trim() && { name }), ...(as !== "gif" && { subtitles: "srt" }) };
			for (const key of ASKED[as]) if (choice[key] && !(key === "loudness" && isMute())) fields[key] = Number(choice[key]) || choice[key];
			if (isMute()) fields.sound = false;
			let made = await ask("export.plan", { ...ownFiles(), ...fields });
			// Chapters and subtitles count from where the file begins.
			const { emptyStart, emptyEnd, songGoesOn, file } = made;
			const shown = { ...(emptyStart && choice.skip && { from: emptyStart }), ...(endsNow(made) && { to: emptyEnd }) };
			if (Object.keys(shown).length) made = { ...(await ask("export.plan", { ...ownFiles(), ...fields, ...shown })), emptyStart, emptyEnd, songGoesOn, file };
			if (mine !== asked) return;
			plan = made;
			plannedAt = report().revision;
		} catch (error) {
			if (mine !== asked) return;
			plan = null;
			// That line is for an agent.
			line.textContent = /^(Nothing (shows|is heard)|The timeline is empty)/.test(error.message) ? say("There is nothing here to export", "Tidak ada yang bisa diekspor di sini") : error.message;
		}
		draw();
	}

	/** `as`: the format to begin with, where something else than the button of the export opens it. */
	async function open(as) {
		if (!view.export) {
			note(view.missing);
			// Who pressed it while the editor still opens does not press twice.
			if (view.blind || !view.started) return;
			await view.started;
			note(view.export ? "" : view.missing);
			if (!view.export) return;
		}
		if (dialog.open) return;
		// It was not seen yet, or the person went from it to a place of the film.
		if (!writing && !waiting && last?.comesBack && last.opened === report().opened) {
			last.comesBack = false;
			dialog.showModal();
			ready.querySelector("button:not([hidden])").focus();
			return;
		}
		if (!writing && !waiting) {
			forget();
			plan = null;
			lights = [];
			line.textContent = "";
			choice = { ...choice, name: "", size: "", fps: "", width: "", part: "all", ends: choice.ends === false ? false : null };
			if (beforeOther) [choice.as, beforeOther] = [beforeOther, ""];
			if (as in EDITORS) [beforeOther, choice.as] = [choice.as, as];
			// A cover is a picture, and what comes after it is a film again.
			const isCover = /^cover/.test(where().scene) && view.draws;
			if (isCover && !beforeCover) [beforeCover, choice.as] = [choice.as, "png"];
			else if (!isCover && beforeCover) [beforeCover, choice.as] = ["", choice.as === "png" ? beforeCover : choice.as];
			looks.replaceChildren();
			texts.replaceChildren();
		}
		draw();
		dialog.showModal();
		// The first button of the window is the one that shuts it: Enter is for the export, once that is worked out.
		dialog.focus({ preventScroll: true });
		if (writing || waiting) return;
		try {
			presets = await ask("export.presets", { scene: where().scene });
			planning = plans();
			look();
			await planning;
			if (document.activeElement === dialog) go.focus({ preventScroll: true });
		} catch (error) {
			line.textContent = error.message;
		}
	}

	function shut() {
		ready.querySelector("video, audio")?.pause();
		dialog.close();
		surface.focus({ preventScroll: true });
		setTimeout(wake);
		if (last && !last.comesBack && !checking) forget();
	}

	/** The file the person chooses for the film, null where the browser puts it among the downloads, and undefined when they chose none. */
	async function chooseFile({ as, file }) {
		if (asksWhere()) {
			const chosen = await chooseInWindow({ name: file, ending: as });
			if (chosen !== null) return chosen;
		}
		if (!window.showSaveFilePicker) return null;
		const asked = performance.now();
		try {
			return await showSaveFilePicker({ suggestedName: file, types: [{ description: as.toUpperCase(), accept: { [TYPES[as]]: [`.${as}`] } }] });
		} catch (error) {
			// The person closed the window of the system. Where it did not come at all, the film goes to the downloads: nobody closes one this fast.
			if (error.name === "AbortError" && performance.now() - asked > 150) return undefined;
			console.info(`No window to save in: ${error.message}`);
			return null;
		}
	}

	/** Writes the film. `chosen` has the file when it was chosen before. */
	async function write(chosen = null) {
		// The name may just have been typed.
		await planning;
		if (plan && !(plan.as in PLANLESS) && plannedAt !== report().revision) await (planning = plans());
		const mine = plan;
		if (!mine) {
			if (!chosen) return;
			// It waited, and what it waited with is gone from the timeline.
			if (!dialog.open) note(line.textContent);
			return notWritten(chosen.file);
		}
		// The film is the edit at the press, however long the person takes to choose a file.
		const { scene } = where();
		const text = projectText();
		if (mine.as in EDITORS) return giving(handOver(mine.as));
		if (mine.as in PICTURE) {
			await view.saveFrame();
			return shut();
		}
		const file = chosen ? chosen.file : await chooseFile(mine);
		if (file === undefined) return;
		await forget();
		beginning = null;
		writing = new AbortController();
		begun = performance.now();
		setWritten(0);
		const letGo = holdUpdate("export");
		const { opened } = report();
		bar.value = 0;
		texts.replaceChildren();
		line.textContent = say("Getting ready", "Bersiap");
		draw();
		const [top, under] = mine.fps ?? [30, 1];
		let film = null;
		let own = null;
		const goOn = pauseCopies();
		const release = keepFonts(text);
		try {
			film = await frozenFilm(media.facts(), { text, scene });
			own = file ? null : await ownFile(mine.bytes, mine.as);
			const into = file ?? own?.file;
			keepVersion("export").catch((error) => console.info(`No version kept: ${error.message}`));
			const how = {
				film,
				as: mine.as,
				from: mine.from,
				to: mine.to,
				...(mine.width && { width: mine.width, height: mine.height, fps: top / under }),
				bitrate: mine.bitrate,
				colors: mine.colors,
				loop: mine.loop,
				sound: !!mine.sound,
				loudness: mine.sound?.loudness,
				ceiling: mine.sound?.ceiling,
				gently: choice.gently,
			};
			const made = await view.export({
				...how,
				...(into && { file: into }),
				signal: writing.signal,
				progress(share) {
					bar.value = share;
					setWritten(share);
					line.textContent = `${Math.floor(share * 100)}%`;
				},
			});
			console.info(`Export: ${made.frames} pictures, ${made.plainly ?? 0} of them without a shader; milliseconds: ${Object.entries(made.times ?? {}).map(([what, long]) => `${what} ${Math.round(long)}`).join(", ")}`);
			const { file: kept, name, stays } = await overInWindow(file, true);
			last = { how: { ...how, file: kept ?? own?.file ?? new Blob([made.bytes], { type: TYPES[mine.as] }) }, scene, name: mine.file, opened, address: "", comesBack: !dialog.open, own };
			if (own) saveAs(await own.file.getFile(), mine.file);
			else if (made.bytes) saveAs(new Blob([made.bytes], { type: TYPES[mine.as] }), mine.file);
			line.textContent = kept
				? say(`Done: ${name}, ${sizeOf(made.size)}, in the folder you chose`, `Selesai: ${name}, ${sizeOf(made.size)}, di folder yang kamu pilih`)
				: say(`Done: ${mine.file}, ${sizeOf(made.size)}, in your downloads`, `Selesai: ${mine.file}, ${sizeOf(made.size)}, di folder unduhan`);
			showTexts(mine);
			const problems = made.notes.map(({ name, problem, instead }) => (instead ? goneFont(name, instead) : name ? `${media.get(name)?.info.name ?? name}: ${problem}` : inWords(problem)));
			if (stays) problems.unshift(say(`${stays} is open in another program, so it stays as it was`, `${stays} sedang dibuka program lain, jadi tetap yang lama`));
			line.textContent = [line.textContent, ...new Set(problems.map((problem) => problem.replace(/\.$/, "")))].join(". ");
			if (!dialog.open) note(line.textContent);
		} catch (error) {
			// It may not have got as far as the file.
			await notWritten(file);
			line.textContent = writing.signal.aborted ? say("Stopped", "Dihentikan") : inWords(error.message);
			if (!dialog.open) note(line.textContent);
			if (!last) own?.drop();
		}
		writing = null;
		setWritten(null);
		letGo();
		const said = line.textContent;
		if (last) showReady();
		draw();
		line.textContent = said;
		if (!last) film?.close();
		else {
			if (dialog.open) ready.querySelector("button").focus({ preventScroll: true });
			await lookThrough();
		}
		release();
		goOn();
	}

	close.addEventListener("click", shut);
	go.addEventListener("click", ({ pointerType }) => {
		if (writing) return void ((pointerType === "mouse" || performance.now() - begun > TWICE) && writing.abort());
		if (waiting) return void waitNoMore("").then(() => plans());
		if (beginning) return;
		const mine = write().finally(() => beginning === mine && (beginning = null));
		beginning = mine;
	});
	later.addEventListener("click", async () => (waiting ? write(await waitNoMore()) : wait()));
	// Escape. What is being written goes on.
	dialog.addEventListener("cancel", (event) => {
		event.preventDefault();
		shut();
	});
	// A press beside it, where it hangs under its button.
	dialog.addEventListener("pointerdown", ({ target, clientX, clientY }) => {
		if (target !== dialog || !document.body.classList.contains("cards")) return;
		const { left, right, top, bottom } = dialog.getBoundingClientRect();
		if (clientX < left || clientX > right || clientY < top || clientY > bottom) shut();
	});
	holdClose("export", () => !!writing || !!waiting);
	window.addEventListener("beforeunload", (event) => {
		if (writing || waiting) event.preventDefault();
	});
	return open;
}
