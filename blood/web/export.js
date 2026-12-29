// Exports the open scene. The package `export` says how large and how good the file gets (`export.presets`,
// `export.plan`) and what is worth a look before (`export.check`), and the drawer of the preview writes it
// (sources/README.md). What is written is the project as it was when the export began, so the person can go on.
import { frozenFilm, projectHost, report, send, wake, where } from "./bridge.js";
import { findingRows, firstOf } from "./look-first.js";
import { keepVersion } from "./versions.js";
import { media, SECOND } from "./media.js";
import { panelIn } from "./panel.js";
import { givenBy, sharedSeat } from "./projects.js";
import { saveAs } from "./save-as.js";
import { sign } from "./signs.js";
import { fileList } from "./wants.js";
import { pauseCopies } from "./small.js";
import { say, sizeOf } from "./words.js";

const QUALITIES = { very_high: ["Best", "Terbaik"], high: ["High", "Tinggi"], medium: ["Normal", "Sedang"], low: ["Low", "Rendah"] };
const FORMATS = { mp4: ["Video (MP4)", "Video (MP4)"], webm: ["Video (WebM)", "Video (WebM)"], gif: ["GIF", "GIF"], wav: ["Sound only (WAV)", "Suara saja (WAV)"] };
const TYPES = { mp4: "video/mp4", webm: "video/webm", gif: "image/gif", wav: "audio/wav" };
/** The timeline itself, to go on with it in another editor (the package `handover`). */
const EDITORS = { premiere: ["Timeline for Premiere", "Timeline untuk Premiere"], resolve: ["Timeline for DaVinci Resolve", "Timeline untuk DaVinci Resolve"] };
/** What each kind of file is asked with, besides its name and part. */
const ASKED = { mp4: ["size", "fps", "quality", "loudness"], webm: ["size", "fps", "quality", "loudness"], gif: ["width", "colors"], wav: ["loudness"] };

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
	const looks = make("div", { className: "looks" });
	/** After an export: what goes with the file where it is posted. */
	const texts = make("div", { className: "texts" });
	const bar = make("progress", { max: 1, value: 0, hidden: true });
	const go = make("button", { type: "button", className: "go" }, make("span", { className: "label" }));
	const dialog = make("dialog", { id: "export" }, make("header", {}, title, close), make("div", { className: "inside" }, form, looks, texts), make("footer", {}, line, bar, go));
	dialog.setAttribute("aria-labelledby", title.id);
	line.setAttribute("role", "status");
	document.body.append(dialog);

	let choice = { as: "mp4", part: "all", size: "", fps: "", quality: "very_high", width: "", colors: "smaller", loudness: "", name: "", skip: true };
	let presets = null;
	let plan = null;
	/** While a film is written: what stops it, and how far it is. */
	let writing = null;
	/** Resolves when the plan is that of the last choice. */
	let planning = null;
	const panel = panelIn(form, surface, ({ does, key, text }) => {
		if (key === "as") texts.replaceChildren();
		if (does === "typed") choice[key] = text;
		else if (key === "skip") choice.skip = !choice.skip;
		else {
			if (does === "press") EXTRAS[key]?.().catch((error) => (line.textContent = error.message));
			return;
		}
		draw();
		planning = plans();
		if (key === "part") look();
	});

	function draw() {
		title.textContent = say("Export", "Ekspor");
		close.ariaLabel = say("Close", "Tutup");
		go.firstChild.textContent = writing ? say("Stop", "Hentikan") : say("Export", "Ekspor");
		go.classList.toggle("stops", !!writing);
		go.disabled = !writing && !plan;
		form.inert = !!writing;
		bar.hidden = !writing;
		bar.ariaLabel = say("Export", "Ekspor");
		if (!presets) return;
		const [own] = presets.sizes;
		const { fps } = report();
		const formats = [...view.formats, ...Object.keys(EDITORS)];
		const goesOn = choice.as in EDITORS;
		if (!formats.includes(choice.as)) choice.as = formats[0];
		const listed = (names, wanted) => wanted.map((key) => ({ key, label: say(...names[key]) }));
		const parts = goesOn ? [] : [{ kind: "field", key: "name", label: say("Name", "Nama"), side: choice.name || (plan?.file?.replace(/\.\w+$/, "") ?? "") }];
		parts.push({ kind: "choice", key: "as", label: "Format", side: choice.as, items: listed({ ...FORMATS, ...EDITORS }, formats) });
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
		for (const key of ASKED[choice.as] ?? []) if (key !== "loudness" || formats.includes("wav")) parts.push(asked[key]());
		if (plan?.emptyStart)
			parts.push({ kind: "switch", key: "skip", label: say("Skip the empty start", "Lewati awal yang kosong"), side: choice.skip ? "on" : "" });
		const extras = [
			[plan?.subtitles, "srt", say("Subtitles (SRT)", "Subtitle (SRT)")],
			[plan?.subtitles, "vtt", say("Subtitles (VTT)", "Subtitle (VTT)")],
		];
		for (const [there, key, label] of extras) if (there) parts.push({ kind: "button", key, label });
		panel.show("export", parts);
		if (!writing && plan?.bytes) line.textContent = say(`About ${sizeOf(plan.bytes)}`, `Sekitar ${sizeOf(plan.bytes)}`);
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
	const EXTRAS = { srt: () => saveSubtitles("srt", "application/x-subrip"), vtt: () => saveSubtitles("vtt", "text/vtt") };

	const goIn = (scene) => (at) => {
		shut();
		send({ kind: "go", scene, at: Math.round(at * SECOND) });
	};

	/** What stops the look through the last file. */
	let checking = null;
	/** Looks through what was written, with the settings it was written with, while the person may go on. */
	async function lookThrough(how, scene, name) {
		const stop = new AbortController();
		checking = stop;
		const said = line.textContent;
		const looking = `${said}. ${say("Looking through it", "Sedang dicek")}`;
		line.textContent = looking;
		const seen = await view.look({ ...how, signal: stop.signal }).catch((error) => {
			if (!stop.signal.aborted) console.info(`No look through the file: ${error.message}`);
			return null;
		});
		if (line.textContent === looking) line.textContent = said;
		if (stop.signal.aborted) return;
		checking = null;
		if (!seen?.found?.length) return;
		looked++;
		looks.replaceChildren(...findingRows(seen.found, goIn(scene), say("In the finished file", "Di file yang sudah jadi")));
		if (!dialog.open) note(`${name}: ${firstOf(seen.found)}`);
	}

	/** What is worth a look before. A later question wins. */
	let looked = 0;
	async function look() {
		const mine = ++looked;
		const found = await ask("export.check", { ...ownFiles(), ...partOf(), list: true }).catch((error) => {
			console.info(`No look at the film: ${error.message}`);
			return {};
		});
		if (mine !== looked) return;
		looks.replaceChildren(...findingRows(found.list ?? [], goIn(where().scene)));
	}

	/** The server knows its files itself. */
	const ownFiles = () => (sharedSeat() ? {} : { media: fileList() });
	const partOf = () => (choice.part === "marks" && marked()) || {};

	/** Asks for the plan of what is chosen. A later choice wins over an answer that is on its way. */
	let asked = 0;
	async function plans() {
		const mine = ++asked;
		const { as, name } = choice;
		if (as in EDITORS) {
			plan = { as };
			line.textContent = "";
			draw();
			return;
		}
		try {
			// A missing file is among what is worth a look, and holds nothing back.
			const fields = { as, allowMissing: true, ...partOf(), ...(name.trim() && { name }), ...(as !== "gif" && { subtitles: "srt" }) };
			for (const key of ASKED[as]) if (choice[key]) fields[key] = Number(choice[key]) || choice[key];
			let made = await ask("export.plan", { ...ownFiles(), ...fields });
			// Chapters and subtitles count from where the file begins.
			if (made.emptyStart && choice.skip) made = { ...(await ask("export.plan", { ...ownFiles(), ...fields, from: made.emptyStart })), emptyStart: made.emptyStart, file: made.file };
			if (mine !== asked) return;
			plan = made;
		} catch (error) {
			if (mine !== asked) return;
			plan = null;
			// That line is for an agent.
			line.textContent = /^Nothing (shows|is heard)/.test(error.message) ? say("There is nothing here to export", "Tidak ada yang bisa diekspor di sini") : error.message;
		}
		draw();
	}

	async function open() {
		if (!view.export) {
			note(view.missing);
			return;
		}
		if (dialog.open) return;
		if (!writing) {
			plan = null;
			line.textContent = "";
			choice = { ...choice, name: "", size: "", fps: "", width: "", part: "all" };
			looks.replaceChildren();
			texts.replaceChildren();
		}
		draw();
		dialog.showModal();
		if (writing) return;
		try {
			presets = await ask("export.presets");
			look();
			await (planning = plans());
		} catch (error) {
			line.textContent = error.message;
		}
	}

	function shut() {
		dialog.close();
		surface.focus({ preventScroll: true });
		setTimeout(wake);
	}

	async function write() {
		// The name may just have been typed.
		await planning;
		const mine = plan;
		if (!mine) return;
		if (mine.as in EDITORS) return handOver(mine.as);
		let file = null;
		if (window.showSaveFilePicker) {
			try {
				file = await showSaveFilePicker({ suggestedName: mine.file, types: [{ description: mine.as.toUpperCase(), accept: { [TYPES[mine.as]]: [`.${mine.as}`] } }] });
			} catch {
				// The person closed the window.
				return;
			}
		}
		checking?.abort();
		writing = new AbortController();
		const { scene } = where();
		bar.value = 0;
		texts.replaceChildren();
		line.textContent = say("Getting ready", "Bersiap");
		draw();
		const [top, under] = mine.fps ?? [30, 1];
		let film = null;
		let looking = null;
		const goOn = pauseCopies();
		try {
			film = await frozenFilm(media.facts());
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
			};
			const made = await view.export({
				...how,
				...(file && { file }),
				signal: writing.signal,
				progress(share) {
					bar.value = share;
					line.textContent = `${Math.floor(share * 100)}%`;
				},
			});
			console.info(`Export: ${made.frames} pictures; milliseconds: ${Object.entries(made.times ?? {}).map(([what, long]) => `${what} ${Math.round(long)}`).join(", ")}`);
			looking = { ...how, file: file ?? new Blob([made.bytes], { type: TYPES[mine.as] }) };
			if (made.bytes) saveAs(new Blob([made.bytes], { type: TYPES[mine.as] }), mine.file);
			line.textContent = say(`Done: ${mine.file}, ${sizeOf(made.size)}`, `Selesai: ${mine.file}, ${sizeOf(made.size)}`);
			showTexts(mine);
			const problems = made.notes.map(({ name, problem }) => (name ? `${media.get(name)?.info.name ?? name}: ${problem}` : inWords(problem)));
			line.textContent = [line.textContent, ...new Set(problems.map((problem) => problem.replace(/\.$/, "")))].join(". ");
			if (!dialog.open) note(line.textContent);
		} catch (error) {
			line.textContent = writing.signal.aborted ? say("Stopped", "Dihentikan") : inWords(error.message);
			if (!dialog.open) note(line.textContent);
		}
		writing = null;
		const said = line.textContent;
		draw();
		line.textContent = said;
		if (looking) await lookThrough(looking, scene, mine.file);
		goOn();
		film?.close();
	}

	close.addEventListener("click", shut);
	go.addEventListener("click", () => (writing ? writing.abort() : write()));
	// Escape. What is being written goes on.
	dialog.addEventListener("cancel", (event) => {
		event.preventDefault();
		shut();
	});
	window.addEventListener("beforeunload", (event) => {
		if (writing) event.preventDefault();
	});
	return open;
}
