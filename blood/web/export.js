// Exports the open scene as a video. The package `export` says how large and how good the file gets
// (`export.presets`, `export.plan`), and the drawer of the preview writes it (sources/README.md). What is written is
// the project as it was when the export began, so the person can go on.
import { frozenFilm, projectHost, report, send, wake } from "./bridge.js";
import { media } from "./media.js";
import { panelIn } from "./panel.js";
import { givenBy, sharedSeat } from "./projects.js";
import { sign } from "./signs.js";
import { fileList } from "./wants.js";
import { say } from "./words.js";

const QUALITIES = { very_high: ["Best", "Terbaik"], high: ["High", "Tinggi"], medium: ["Medium", "Sedang"], low: ["Low", "Rendah"] };
const MB = 1e6;

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};
const note = (text) => send({ kind: "note", text });

/** Asks the package of exports. Nothing in the project changes. */
async function ask(name, fields = {}) {
	const { fields: given, after } = await givenBy(name, fields);
	const answer = (sharedSeat() ?? projectHost()).message(name, given, after);
	if (!answer.ok) throw Error(answer.why);
	return answer.got;
}

/** `view` is the preview: its `export` writes a film, and is missing where the browser can't draw one. */
export function exportDialog(surface, view) {
	const title = make("h2", { id: "export-title" });
	const close = make("button", { type: "button", className: "signed" }, sign("close"));
	const form = make("div", { className: "panel" });
	const line = make("p", { className: "text line" });
	const bar = make("progress", { max: 1, value: 0, hidden: true });
	const go = make("button", { type: "button", className: "go" }, make("span", { className: "label" }));
	const dialog = make("dialog", { id: "export" }, make("header", {}, title, close), form, make("footer", {}, line, bar, go));
	dialog.setAttribute("aria-labelledby", title.id);
	line.setAttribute("role", "status");
	document.body.append(dialog);

	let choice = { size: "", fps: "", quality: "very_high", name: "", skip: true };
	let presets = null;
	let plan = null;
	/** While a film is written: what stops it, and how far it is. */
	let writing = null;
	/** Resolves when the plan is that of the last choice. */
	let planning = null;
	const panel = panelIn(form, surface, ({ does, key, text }) => {
		if (does === "typed") choice[key] = text;
		else if (key === "skip") choice.skip = !choice.skip;
		else return;
		draw();
		planning = plans();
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
		const parts = [
			{ kind: "field", key: "name", label: say("Name", "Nama"), side: choice.name || (plan?.file.replace(/\.\w+$/, "") ?? "") },
			{
				kind: "choice",
				key: "size",
				label: say("Size", "Ukuran"),
				side: choice.size || String(own.size),
				items: presets.sizes.map(({ size, width, height, name }) => ({ key: String(size), label: `${name}  (${width} × ${height})` })),
			},
			{
				kind: "choice",
				key: "fps",
				label: say("Frame rate", "Frame rate"),
				side: choice.fps || String(fps),
				items: [...new Set([...presets.fps, fps])].sort((a, b) => a - b).map((rate) => ({ key: String(rate), label: `${Math.round(rate * 100) / 100} fps` })),
			},
			{
				kind: "choice",
				key: "quality",
				label: say("Quality", "Kualitas"),
				side: choice.quality,
				items: presets.qualities.map(({ quality }) => ({ key: quality, label: say(...QUALITIES[quality]) })),
			},
		];
		if (plan?.emptyStart)
			parts.push({ kind: "switch", key: "skip", label: say("Skip the empty start", "Lewati awal yang kosong"), side: choice.skip ? "on" : "" });
		panel.show("export", parts);
		if (!writing && plan) line.textContent = say(`About ${sizeOf(plan.bytes)}`, `Sekitar ${sizeOf(plan.bytes)}`);
	}

	/** Asks for the plan of what is chosen. A later choice wins over an answer that is on its way. */
	let asked = 0;
	async function plans() {
		const mine = ++asked;
		const { size, fps, quality, name } = choice;
		try {
			// The server knows its files itself.
			const files = sharedSeat() ? {} : { media: fileList() };
			const made = await ask("export.plan", { ...files, quality, ...(size && { size: Number(size) }), ...(fps && { fps: Number(fps) }), ...(name.trim() && { name }) });
			if (mine !== asked) return;
			plan = made;
		} catch (error) {
			if (mine !== asked) return;
			plan = null;
			line.textContent = error.message;
		}
		draw();
	}

	async function open() {
		if (!view.export) {
			note(say("This browser can't export: it has no WebGPU.", "Browser ini tidak bisa mengekspor: tidak ada WebGPU."));
			return;
		}
		if (dialog.open) return;
		if (!writing) {
			plan = null;
			line.textContent = "";
			choice = { ...choice, name: "", size: "", fps: "" };
		}
		draw();
		dialog.showModal();
		if (writing) return;
		try {
			presets = await ask("export.presets");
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
		let file = null;
		if (window.showSaveFilePicker) {
			try {
				file = await showSaveFilePicker({ suggestedName: mine.file, types: [{ description: "MP4", accept: { "video/mp4": [".mp4"] } }] });
			} catch {
				// The person closed the window.
				return;
			}
		}
		writing = new AbortController();
		bar.value = 0;
		line.textContent = say("Getting ready", "Bersiap");
		draw();
		const [top, under] = mine.fps;
		let film = null;
		try {
			film = await frozenFilm(media.facts());
			const from = choice.skip && mine.emptyStart ? mine.emptyStart : mine.from;
			const made = await view.export({
				film,
				from,
				to: mine.to,
				width: mine.width,
				height: mine.height,
				fps: top / under,
				bitrate: mine.bitrate,
				sound: !!mine.sound,
				...(file && { file }),
				signal: writing.signal,
				progress(share) {
					bar.value = share;
					line.textContent = `${Math.floor(share * 100)}%`;
				},
			});
			if (made.bytes) download(made.bytes, mine.file);
			line.textContent = say(`Done: ${mine.file}, ${sizeOf(made.size)}`, `Selesai: ${mine.file}, ${sizeOf(made.size)}`);
			const problems = made.notes.map(({ name, problem }) => (name ? `${media.get(name)?.info.name ?? name}: ${problem}` : problem));
			note([line.textContent, ...new Set(problems)].join(". "));
		} catch (error) {
			line.textContent = writing.signal.aborted ? say("Stopped", "Dihentikan") : error.message;
			if (!dialog.open) note(line.textContent);
		}
		film?.close();
		writing = null;
		const said = line.textContent;
		draw();
		line.textContent = said;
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

const sizeOf = (bytes) => (bytes < MB ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${Math.round((bytes / MB) * 10) / 10} MB`);

function download(bytes, name) {
	const url = URL.createObjectURL(new Blob([bytes], { type: "video/mp4" }));
	make("a", { href: url, download: name }).click();
	setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
