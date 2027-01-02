// Recording a voice in a style with cards: a small window at the microphone's button with what is chosen before, and one at
// the corner while a take is made and until it is kept. What is done is the recorder's (voice/recorder.js); in the other
// styles, and on a phone, the same parts stand in the tab of the sounds (sound/recorder.blood).
import { projectText } from "./bridge.js";
import { held } from "./hands.js";
import { sign } from "./signs.js";
import { COUNTS } from "./voice/recorder.js";
import { say } from "./words.js";

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};

/** Whether the window of this file shows the recorder. */
export const hasCard = () => document.body.classList.contains("cards") && !held().phone;


/** What the recorder tells, as a person reads it. */
export function toldLine(told) {
	switch (told) {
		case "opening": return say("Opening the microphone…", "Membuka mikrofon…");
		case "listening": return say("Say something to test the microphone.", "Coba ngomong sebentar untuk mengetes mikrofonnya.");
		case "quiet": return say("Only very soft sound so far. Say something, or move closer.", "Baru terdengar pelan sekali. Coba ngomong, atau dekatkan mikrofonnya.");
		case "good": return say("Your voice comes through.", "Suaramu masuk.");
		case "silent": return say("No sound at all from this microphone. It may be muted, or another one is the right one.", "Tidak ada suara dari mikrofon ini. Mungkin dibisukan, atau yang benar mikrofon lain.");
		case "woke": return say("The microphone gave no sound for a moment. Say your last words again.", "Mikrofonnya sempat tidak mengirim suara. Ucapkan lagi kata-kata terakhirmu.");
		case "loud": return say("Too loud, so your voice breaks. Move back a little.", "Terlalu keras, jadi suaranya pecah. Mundur sedikit.");
		case "denied": return say("The browser may not use the microphone. Allow it beside the address, then try again.", "Browser belum boleh memakai mikrofon. Izinkan di samping alamatnya, lalu coba lagi.");
		case "none": return say("No microphone found. Connect one and try again.", "Mikrofon tidak ditemukan. Hubungkan dulu, lalu coba lagi.");
		case "busy": return say("Another program uses this microphone. Close it and try again.", "Mikrofonnya dipakai aplikasi lain. Tutup dulu, lalu coba lagi.");
		case "unplugged": return say("The microphone came loose. What you said is kept.", "Mikrofonnya terlepas. Yang sudah kamu ucapkan tersimpan.");
		case "slept": return say("The computer slept, so the recording ended there. What you said before is kept.", "Komputernya tidur, jadi rekamannya berhenti di situ. Yang kamu ucapkan sebelumnya tersimpan.");
		case "full": return say("The disk is full. The take is safe here and is kept by itself once there is room.", "Disk penuh. Rekamannya aman di sini dan tersimpan sendiri begitu ada tempat.");
		case "away": return say("The project can't be reached. The take is safe here and is kept by itself later.", "Proyeknya belum bisa dihubungi. Rekamannya aman di sini dan nanti tersimpan sendiri.");
		case "tighten": return say("The project can't be reached, so the pauses are still as they were. Press the same button again.", "Proyeknya belum bisa dihubungi, jadi jedanya masih seperti semula. Tekan tombol yang sama lagi.");
		case "gone": return say("The project can't be reached, so the take is not back on the timeline yet. Press the same button again.", "Proyeknya belum bisa dihubungi, jadi take-nya belum kembali ke timeline. Tekan tombol yang sama lagi.");
		case "take-loud": return say("This take is too loud in places, so it breaks.", "Take ini terlalu keras di beberapa bagian, jadi suaranya pecah.");
		case "take-quiet": return say("This take is very soft.", "Suara di take ini pelan sekali.");
		case "take-gaps": return say("A little of this take is missing. Listen to it before you keep it.", "Ada sedikit bagian yang hilang. Dengarkan dulu sebelum disimpan.");
		case "take-silent": return say("This take is silent.", "Take ini tidak ada suaranya.");
		case "filed": return say("The file is in your downloads. Here the take stays until you close this.", "Filenya ada di unduhanmu. Di sini rekamannya tetap ada sampai ini ditutup.");
		case "before": return say("A take from before was not kept yet.", "Ada rekaman sebelumnya yang belum tersimpan.");
		default: return told ? say("This take could not be kept.", "Take ini tidak bisa disimpan.") : "";
	}
}
/** What the button does that begins a take anew. */
export const overTip = () => say("Misread? The take begins again where it began, and what was said so far is dropped.", "Salah baca? Rekamannya mulai lagi dari titik awal, dan yang tadi diucapkan dibuang.");
/** The same while the whole script is read. */
export const lineTip = () => say("Misread? Say this line once more. Backspace does the same.", "Salah baca? Ucapkan baris ini sekali lagi. Backspace juga bisa.");
export const isTrouble = (told) => ["silent", "woke", "loud", "denied", "none", "busy", "unplugged", "slept", "full", "away", "failed", "tighten", "gone", "take-loud", "take-gaps", "take-silent"].includes(told);
/** A voice that is hard to hear, while it is recorded and after: that is told too. */
export const isLow = (phase, told) => (phase === "recording" && told === "quiet") || (phase === "review" && told === "take-quiet");
/** What the button does that says a take once more. */
export const againTip = () => say("Says it once more, and the other takes stay. R does the same.", "Ucapkan sekali lagi, take lainnya tetap ada. Tombol R juga bisa.");
/** What the button does that plays it. */
export const listenTip = () => say("Space does the same.", "Tombol Spasi juga bisa.");
/** What the button is called that puts a take on the timeline which is not there yet. */
export const retryName = (told) => (told === "before" ? ["Keep it", "Simpan"] : ["Try again", "Coba lagi"]);

/** `recorder` is the recorder, and `script` `{ isOpen(), turn(), focus(), meter() }` its neighbour, the card of the script, with an element that shows how loud it is. */
export function voiceCard(recorder, script) {
	const does = (what, value) => () => void recorder.do({ do: what, ...(value !== undefined && { value }) });
	const button = (does, className = "") => {
		const made = make("button", { type: "button", className });
		made.addEventListener("click", does);
		return made;
	};
	const tick = (key) => {
		const box = make("input", { type: "checkbox" });
		box.addEventListener("change", does(key));
		const words = make("span");
		return { row: make("label", { className: "tick" }, box, words), box, words };
	};
	const choice = (key) => {
		const select = make("select");
		select.addEventListener("change", () => void recorder.do({ do: key, value: select.value }));
		return select;
	};

	// Before a take.
	const deviceName = make("span");
	const device = choice("device");
	const meter = make("i");
	const bar = () => make("div", { className: "level", ariaHidden: "true" });
	const setupBar = bar();
	const told = make("p", { className: "quiet", role: "status" });
	const turnScript = button(() => script.turn());
	const whole = button(() => script.whole());
	const files = button(does("files"));
	const muted = tick("muted");
	const quieter = tick("quieter");
	const countName = make("span");
	const count = choice("countIn");
	const start = button(does("start"), "go-record");
	const before = make("section", { id: "voice-before", role: "dialog", tabIndex: -1, hidden: true }, make("label", { className: "over" }, deviceName, device), setupBar, told, turnScript, whole, files, muted.row, make("label", { className: "tick" }, countName, count), quieter.row, start);

	// While and after.
	const title = make("b");
	const time = make("span", { className: "time" });
	const takeBar = bar();
	const micName = make("span");
	const mic = make("p", { className: "mic quiet" }, sign("record"), micName);
	const takes = make("div", { className: "voices", role: "group" });
	const line = make("p", { role: "status" });
	const tighten = tick("tighten");
	const buttons = make("div", { className: "buttons" });
	const during = make("section", { id: "voice-during", role: "region", hidden: true }, make("header", {}, make("i"), title, time), takeBar, mic, takes, line, tighten.row, buttons);
	document.body.append(before, during);

	const shut = () => recorder.state.phase === "setup" && void recorder.close();
	before.addEventListener("keydown", (event) => {
		event.stopPropagation();
		if (event.key === "Escape") shut();
	});
	during.addEventListener("keydown", (event) => {
		event.stopPropagation();
		// As Done.
		if (event.key === "Escape" && recorder.state.phase === "review") void recorder.do({ do: "keep" });
		// A key that is held presses a button again and again: what follows would be over before it is seen.
		if (event.key === "Enter" && event.repeat) event.preventDefault();
	});
	/** The button for the next step gets the focus: that of the script, or the first one here. */
	const goOn = () => {
		if (script.isOpen() && recorder.state.phase !== "recovery") script.focus();
		else if (!during.hidden) buttons.querySelector(".first")?.focus({ preventScroll: true });
	};
	// After the mouse, and after a take was chosen, the keys go on with that step.
	during.addEventListener("click", ({ detail, target }) => (detail || takes.contains(target)) && setTimeout(goOn));
	addEventListener("pointerdown", (event) => {
		if (before.hidden || event.target.closest?.('#voice-before, #script, #bar [data-key="script"], #bar [data-key="record"]')) return;
		shut();
	}, true);

	let shown = "";
	function drawBefore({ told: what, ready, mic: open = "", countIn, quieter: isQuieter, muted: isMuted, device: now, devices = [] }) {
		before.ariaLabel = say("Record a voice", "Rekam suara");
		deviceName.textContent = say("Microphone", "Mikrofon");
		const names = JSON.stringify(devices);
		// The one of the system under its own name: which microphone hears it is what a person wants to know.
		const usual = ready && open && !devices.some(({ id }) => id === now && id !== "default") ? say(`${open} (system default)`, `${open} (bawaan sistem)`) : say("System default", "Bawaan sistem");
		if (device.dataset.names !== names + document.documentElement.lang) {
			device.dataset.names = names + document.documentElement.lang;
			device.replaceChildren(make("option", { value: "", textContent: usual }), ...devices.filter(({ id }) => id !== "default").map(({ id, name }) => make("option", { value: id, textContent: name })));
		}
		if (device.options[0].textContent !== usual) device.options[0].textContent = usual;
		device.value = devices.some(({ id }) => id === now) && now !== "default" ? now : "";
		told.textContent = toldLine(what);
		told.classList.toggle("trouble", isTrouble(what));
		turnScript.textContent = script.isOpen() ? say("Hide the script", "Sembunyikan naskah") : say("Show the script", "Tampilkan naskah");
		whole.hidden = !script.canWhole();
		whole.textContent = say("Record the whole script", "Rekam seluruh naskah");
		files.textContent = say("Save all takes as files", "Simpan semua take sebagai file");
		muted.words.textContent = say("Mute the video while recording", "Bisukan video saat merekam");
		muted.box.checked = isMuted;
		quieter.words.textContent = say("Noise reduction", "Reduksi bising");
		quieter.box.checked = isQuieter;
		countName.textContent = say("Count-in", "Hitung mundur");
		if (!count.children.length || count.dataset.lang !== document.documentElement.lang) {
			count.dataset.lang = document.documentElement.lang;
			count.replaceChildren(...COUNTS.map((seconds) => make("option", { value: String(seconds), textContent: seconds ? say(`${seconds} s`, `${seconds} dtk`) : say("None", "Tanpa") })));
		}
		count.value = String(countIn);
		const fails = ["denied", "none", "busy"].includes(what);
		start.replaceChildren(...(fails ? [] : [make("i")]), fails ? say("Try again", "Coba lagi") : say("Record", "Rekam"));
		start.disabled = !ready && !fails;
		start.dataset.fails = String(fails);
	}
	// After a microphone that did not open, the same button asks again.
	start.addEventListener("click", () => start.dataset.fails === "true" && void recorder.do({ do: "open" }));

	/** The buttons under a take, by its phase: `[key, English, Indonesian, isFirst]`. */
	const UNDER = {
		count: [["stop", "Stop recording", "Berhenti merekam"]],
		starting: [["stop", "Stop recording", "Berhenti merekam"]],
		recording: [["stop", "Stop recording", "Berhenti merekam", true], ["over", "Start over", "Ulang dari awal"]],
		review: [["listen", "Listen", "Dengarkan"], ["again", "Retake", "Rekam ulang"], ["keep", "Done", "Selesai", true]],
		filed: [["file", "Save WAV", "Simpan WAV"], ["retry", "Try again", "Coba lagi"], ["discard", "Close", "Tutup", true]],
		recovery: [["discard", "Discard", "Buang"], ["file", "Save WAV", "Simpan WAV"], ["retry", "Try again", "Coba lagi", true], ["anew", "Record again", "Rekam lagi", true]],
	};
	/** One button for each take of this clip: the one that is pressed plays. */
	function drawTakes(many, now) {
		takes.hidden = !many;
		takes.ariaLabel = say("Which take plays", "Take yang dipakai");
		while (takes.children.length > many) takes.lastChild.remove();
		while (takes.children.length < many) {
			const number = takes.children.length + 1;
			const one = button(does("swap", number));
			one.textContent = `Take ${number}`;
			if (number < 10) one.dataset.tip = say(`Key ${number}`, `Tombol ${number}`);
			takes.append(one);
		}
		[...takes.children].forEach((one, i) => (one.ariaPressed = String(i + 1 === now)));
	}
	function drawDuring({ phase, told: what, mic: open = "", count: left, seconds = 0, saves = 0, take = 0, takes: many = 0, tighten: tightens, retry, whole: isWhole }) {
		during.ariaLabel = say("Record a voice", "Rekam suara");
		during.dataset.phase = phase;
		title.textContent = {
			count: say(`Recording in ${left}`, `Mulai merekam dalam ${left}`), starting: say("Starting…", "Memulai…"), recording: isWhole ? say("Recording the script", "Merekam naskah") : say("Recording", "Sedang merekam"),
			saving: say("Keeping it…", "Menyimpan…"), review: say("Voice takes", "Take suara"), recovery: say("Not kept yet", "Belum tersimpan"),
		}[phase] ?? "";
		time.textContent = phase === "recording" ? `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}` : "";
		takeBar.hidden = phase !== "recording";
		mic.hidden = !open;
		if (micName.textContent !== open) {
			micName.textContent = micName.title = open;
			mic.ariaLabel = `${say("Microphone", "Mikrofon")}: ${open}`;
		}
		drawTakes(phase === "review" ? many : 0, take);
		// Its text is read meanwhile: only what is wrong.
		const isTold = isTrouble(what) || isLow(phase, what);
		line.textContent = ["review", "recovery"].includes(phase) || isTold ? toldLine(what) : "";
		line.classList.toggle("trouble", isTold);
		const shorter = Math.round(saves * 10) / 10;
		tighten.row.hidden = phase !== "review" || !shorter;
		tighten.box.checked = !!tightens;
		tighten.words.textContent = say(`Tighten its pauses when I keep it (${shorter} s shorter)`, `Rapatkan jedanya waktu disimpan (${shorter} dtk lebih pendek)`);
		const under = (what === "filed" ? UNDER.filed : (UNDER[phase] ?? [])).filter(([key]) => (key === "retry" ? retry : key !== "anew" || !retry));
		const [keeps] = retryName(what);
		const wanted = under.map(([, english]) => english).join() + keeps + isWhole + document.documentElement.lang;
		if (buttons.dataset.has === wanted) return;
		buttons.dataset.has = wanted;
		buttons.replaceChildren(
			...under.map(([key, english, indonesian, isFirst]) => {
				const one = button(does(key), isFirst ? "first" : "");
				one.dataset.key = key;
				const isLine = isWhole && key === "over";
				one.textContent = isLine ? say("This line again", "Ulangi baris ini") : key === "retry" ? say(...retryName(what)) : say(english, indonesian);
				if (key === "again") one.dataset.tip = againTip();
				if (key === "listen") one.dataset.tip = listenTip();
				if (key === "stop" && isFirst) one.prepend(make("i"));
				if (key === "keep") one.dataset.tip = say("Keeps this take and stops here", "Simpan take ini dan berhenti di sini");
				if (key === "over") {
					one.prepend(sign("again"));
					one.append(make("kbd", { textContent: "Backspace" }));
					one.dataset.tip = isLine ? lineTip() : overTip();
					// The button that ends the take keeps the focus.
					one.addEventListener("pointerdown", (event) => event.preventDefault());
				}
				return one;
			}),
		);
	}

	/** Beside the button that opened it, over the timeline. */
	function stand() {
		const from = document.querySelector('#bar [data-key="record"]')?.getBoundingClientRect();
		const { offsetWidth: w, offsetHeight: h } = before;
		const left = Math.max(8, Math.min(from?.left ?? 8, innerWidth - w - 8));
		const over = (from?.top ?? innerHeight) - h - 6;
		before.style.left = `${left}px`;
		before.style.top = `${over >= 8 ? over : Math.max(8, Math.min((from?.bottom ?? 0) + 6, innerHeight - h - 8))}px`;
	}

	/** How loud it was a moment ago: a short sound stays to be seen, and goes down by itself. */
	let loudest = 0;

	return {
		/** After every change of the recorder. `isQuick`: the button of the script began it, which shows no choices. */
		draw(isQuick) {
			const { state } = recorder;
			const has = hasCard();
			const isBefore = has && state.phase === "setup" && (!isQuick || isTrouble(state.told));
			const isDuring = has && !["idle", "setup"].includes(state.phase);
			if (isBefore) drawBefore(state);
			if (isDuring) drawDuring(state);
			// The microphone in the bar is red as long as it hears.
			document.body.classList.toggle("records", isDuring && ["starting", "count", "recording"].includes(state.phase));
			const wasHidden = before.hidden;
			// Only where something was recorded already.
			if (isBefore && wasHidden) files.hidden = !/"(voice\.)?takes"/.test(projectText());
			// What is hidden loses the focus, and the keys would go nowhere.
			const isLeft = (one, stays) => !stays && one.contains(document.activeElement);
			if (isLeft(before, isBefore) || isLeft(during, isDuring)) document.getElementById("surface")?.focus({ preventScroll: true });
			before.hidden = !isBefore;
			during.hidden = !isDuring;
			if (isBefore) stand();
			// Until there is something to press, its keys go to the window itself: Escape shuts it.
			if (isBefore && (wasHidden || document.activeElement === before)) (start.disabled ? before : start).focus({ preventScroll: true });
			// The button that was pressed is gone: the one for the next step gets the focus, also once the take is kept.
			const now = isDuring ? state.phase : "";
			if (!isBefore && (now !== shown || !wasHidden)) goOn();
			shown = now;
			if (isBefore) setupBar.append(meter);
			else if (isDuring) takeBar.append(meter);
		},
		/** How loud the microphone is now, from 0 to 1. */
		level(peak) {
			loudest = Math.max(peak, loudest * 0.88);
			for (const one of [meter, script.meter()]) {
				one.style.width = `${Math.min(100, Math.sqrt(loudest) * 100)}%`;
				one.classList.toggle("high", loudest > 0.85);
			}
		},
	};
}
