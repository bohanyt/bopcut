// The card that divides a video into its shots (moments/shots.blood). It looks through the part the clip plays in a worker,
// beside the editor, says how far it is, and can be stopped or made small. Then the cuts stand in a list and on the clip:
// each can be looked at and taken out, how faint a cut may be and how short a shot can be changed, and one press divides it.
import { makeRoom, styleFrom } from "./aside.js";
import { onFrame, projectHost, report, send, tell, wake, where } from "./bridge.js";
import { addressOf, media, SECOND } from "./media.js";
import { post, sharedSeat } from "./projects.js";
import { say } from "./words.js";

const MESSAGE = "moments.shots";
/** What a person leaves here stays for the next clip, until the page is loaded anew. */
const wish = { sensitivity: 50, shortest: 0.5 };
const RANGES = { sensitivity: [0, 100, 1], shortest: [0.1, 3, 0.1] };

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};
const title = () => say("Split into shots", "Bagi per shot");
const into = (n) => say(`Split into ${n} clips`, `Bagi jadi ${n} klip`);
/** A time of the timeline, as "1:04.50". */
const clock = (ticks) => {
	const seconds = ticks / SECOND;
	const minutes = Math.floor(seconds / 60);
	return `${minutes}:${(seconds - minutes * 60).toFixed(2).padStart(5, "0")}`;
};

let card = null;
/**
 * What the card is open for: `{ fields, host, stop, rows, cuts, ids, off, seen }`. `rows` is null while it looks. `ids` says
 * which row each of `cuts` is, and `off` has the rows that are taken out: the clip can move meanwhile.
 */
let now = null;

function build() {
	styleFrom(new URL("./speech/card.css", import.meta.url).href);
	const room = makeRoom("shots", title);
	const small = make("button", { type: "button", className: "signed small", textContent: "–", ariaLabel: say("Make it small", "Kecilkan") });
	small.addEventListener("click", () => room.small());
	const line = make("p");
	line.setAttribute("role", "status");
	const sliders = {};
	const settings = make("div", { className: "settings" });
	const names = { sensitivity: say("Sensitivity", "Kepekaan"), shortest: say("Shortest shot", "Shot terpendek") };
	for (const [key, [min, max, step]] of Object.entries(RANGES)) {
		const slider = make("input", { type: "range", id: `shots-${key}`, min, max, step });
		const chosen = make("output", { htmlFor: slider.id });
		slider.addEventListener("input", () => {
			wish[key] = Number(slider.value);
			count();
		});
		sliders[key] = { slider, chosen };
		settings.append(make("label", { htmlFor: slider.id }, make("span", { textContent: names[key] }), chosen), slider);
	}
	const list = make("ul");
	const close = make("button", { type: "button", textContent: say("Cancel", "Batal") });
	close.addEventListener("click", shut);
	const go = make("button", { type: "button", className: "go" });
	go.addEventListener("click", divide);
	const section = make("section", { className: "speech shots", ariaLabel: title() }, make("header", {}, make("h2", { textContent: title() }), small), make("div", { className: "inside" }, line, settings, list), make("footer", {}, close, go));
	// A key that is pressed here is not one for the timeline.
	section.addEventListener("keydown", (event) => event.stopPropagation());
	room.element.append(section);
	// After a change of the project the cuts stand elsewhere, or the clip is gone.
	onFrame(({ state }) => {
		if (!now) return;
		if (projectHost() !== now.host) return void setTimeout(shut);
		if (now.rows && state.revision !== now.seen && !state.playing) setTimeout(count);
	});
	return { room, line, settings, sliders, list, close, go };
}

const mark = (clip, at, off) => send({ kind: "shots", clip, at, off });

function shut() {
	if (!now) return;
	now.stop.abort();
	now = null;
	mark("", [], []);
	card.list.replaceChildren();
	card.room.close();
	setTimeout(wake);
}

/** Opens the card for what `moments.press` answered, and looks through the clip. */
export async function openShots(got) {
	card ??= build();
	if (now?.fields.clip === got.clip && projectHost() === now.host) return card.room.open();
	shut();
	const { v: _v, do: _do, mode: _m, ...fields } = got.send;
	const mine = (now = { fields, host: projectHost(), stop: new AbortController(), rows: null, cuts: [], ids: [], off: new Set(), seen: -1 });
	const { room, line, settings, go } = card;
	const said = (share) => say(`Looking through it: ${Math.floor(share * 100)}%`, `Sedang dicari: ${Math.floor(share * 100)}%`);
	settings.hidden = true;
	go.hidden = true;
	line.textContent = said(0);
	room.progress(0);
	room.open();
	card.close.focus({ preventScroll: true });
	try {
		const file = media.get(got.media);
		if (!file?.url) throw Error(say("This file is gone.", "File ini sudah tidak ada."));
		const { cutsOf, findCuts } = await import("./measure/measure.js");
		// A small copy has the same pictures at the same times, and is read sooner.
		const found = await findCuts(addressOf("light", got.media) ?? file.url, {
			from: got.from,
			to: got.to,
			faint: true,
			signal: mine.stop.signal,
			progress(share) {
				line.textContent = said(share);
				room.progress(share);
			},
		});
		if (now !== mine) return;
		mine.rows = cutsOf(found);
		settings.hidden = false;
		go.hidden = false;
		room.progress(null);
		count();
		if (room.element.hidden) send({ kind: "note", text: `${title()}: ${line.textContent}` });
	} catch (error) {
		if (now !== mine) return;
		room.progress(null);
		line.textContent = error.message;
		if (room.element.hidden) send({ kind: "note", text: `${title()}: ${error.message}` });
	}
}

/** What goes with the message beside what it is about. */
const given = () => ({ ...now.fields, ...wish, cuts: now.rows });

/** Asks where the clip would be cut now, without cutting it, and shows that. */
function count() {
	if (!now?.rows) return;
	now.seen = report()?.revision ?? -1;
	for (const [key, { slider, chosen }] of Object.entries(card.sliders)) {
		slider.value = wish[key];
		chosen.textContent = key === "sensitivity" ? String(wish[key]) : say(`${wish[key].toFixed(1)} s`, `${wish[key].toFixed(1).replace(".", ",")} dtk`);
	}
	const answer = (sharedSeat() ?? projectHost()).message(MESSAGE, { ...given(), try: true });
	now.why = answer.ok ? "" : answer.why;
	now.cuts = answer.got?.ticks ?? [];
	now.ids = answer.got?.rows ?? [];
	show();
}

/** The list, its line and the button, and the marks on the clip. */
function show() {
	const { cuts, ids, off, fields } = now;
	const kept = ids.filter((id) => !off.has(id));
	card.line.textContent = now.why || (cuts.length ? say(`${cuts.length} ${cuts.length === 1 ? "cut" : "cuts"} found`, `${cuts.length} potongan ditemukan`) : say("No other shot in it. Fainter cuts come with more sensitivity.", "Tidak ada shot lain. Naikkan kepekaan untuk yang lebih samar."));
	card.go.disabled = !kept.length;
	card.go.textContent = kept.length ? into(kept.length + 1) : title();
	card.list.replaceChildren(
		...cuts.map((at, i) => {
			const box = make("input", { type: "checkbox", checked: !off.has(ids[i]) });
			box.addEventListener("change", () => {
				if (box.checked) off.delete(ids[i]);
				else off.add(ids[i]);
				const { scrollTop } = card.list.parentElement;
				show();
				card.list.parentElement.scrollTop = scrollTop;
				card.list.querySelectorAll("input")[i]?.focus({ preventScroll: true });
			});
			const see = make("button", { type: "button", textContent: say("Show", "Lihat"), ariaLabel: `${say("Show", "Lihat")} ${clock(at)}` });
			see.addEventListener("click", () => send({ kind: "go", scene: fields.scene, at }));
			return make("li", {}, make("label", {}, box, make("span", { className: "time", textContent: clock(at) })), see);
		}),
	);
	mark(fields.clip, cuts, ids.map((id) => off.has(id)));
}

async function divide() {
	if (!now?.rows || card.go.disabled) return;
	const mine = now;
	const { cuts, ids, off } = mine;
	const skip = cuts.filter((_, i) => off.has(ids[i])).map((at) => at / SECOND);
	card.go.disabled = true;
	try {
		const { parts } = await post(MESSAGE, { ...given(), ...(skip.length && { skip }) });
		if (now === mine) shut();
		// Each by itself, and none twice: that would take it out again, as one of a group that is chosen already.
		tell({ kind: "pickIn", clips: parts, more: false });
		for (const part of parts) if (!where().picked.includes(part)) tell({ kind: "pickIn", clips: [part], more: true });
		send({ kind: "note", text: say(`Split into ${parts.length} clips`, `Dibagi jadi ${parts.length} klip`) });
	} catch (error) {
		if (now !== mine) return;
		card.line.textContent = error.message;
		card.go.disabled = false;
	}
}
