// Which program with an AI is here and what it does, in the header: "Connect your AI" while there is none. A press on it
// says how one gets in. The server tells when something changed (server/present.js); between that only its age moves on.
import { onFrame } from "./bridge.js";
import { showConnect } from "./connect.js";
import { isShared, onAi, openId } from "./projects.js";
import { sign } from "./signs.js";
import { styleTools } from "./tools.js";
import { say } from "./words.js";

/** So long after its last call a program counts as working, and as connected, in milliseconds. */
const WORKS = 120000;
const HERE = 30 * 60000;
const WORDS = {
	timeline: () => say("reading the timeline", "membaca timeline"),
	brief: () => say("reading the brief", "membaca brief"),
	script: () => say("writing the script", "menulis naskah"),
	"reads-script": () => say("reading the script", "membaca naskah"),
	looks: () => say("looking at frames", "melihat frame"),
	files: () => say("searching your files", "mencari file kamu"),
	words: () => say("reading what is said", "membaca yang diucapkan"),
	notes: () => say("reading your notes", "membaca catatanmu"),
	voice: () => say("making narration", "membuat narasi"),
	export: () => say("exporting", "meng-export"),
	guide: () => say("reading the guide", "membaca panduan"),
	edits: () => say("editing the timeline", "mengedit timeline"),
};

const word = Object.assign(document.createElement("span"), { className: "word" });
const dot = Object.assign(document.createElement("span"), { className: "dot", ariaHidden: "true" });
dot.append(sign("check"));
export const aiSign = Object.assign(document.createElement("button"), { type: "button", className: "ai", hidden: true });
aiSign.append(dot, word);

/** What the server answered last, with its clock beside ours. */
let known = { ai: null, work: null, ahead: 0 };
let of = "";
let timer = 0;

/** `[state, words, all of it]` for what is known at the moment `now` of the server. */
export function signOf({ ai, work }, now) {
	const nameOf = (one) => one.name || say("An AI app", "Aplikasi AI");
	const ago = (at) => {
		const seconds = Math.max(0, Math.round((now - at) / 1000));
		const text = new Intl.RelativeTimeFormat(document.documentElement.lang || "en", { numeric: "auto" });
		return seconds < 90 ? text.format(-seconds, "second") : text.format(-Math.round(seconds / 60), "minute");
	};
	if (work && now - work.at < WORKS) {
		const does = work.done === undefined ? (WORDS[work.what] ?? WORDS.edits)() : work.done ? say("changed the timeline", "mengubah timeline") : say("changes refused", "perubahan ditolak");
		return [work.done === undefined ? "busy" : work.done ? "done" : "refused", `${nameOf(work)} · ${does}`, say(`Last on this video: ${nameOf(work)}, ${does}, ${ago(work.at)}.`, `Terakhir di video ini: ${nameOf(work)}, ${does}, ${ago(work.at)}.`)];
	}
	if (ai && now - ai.at < HERE) return ["connected", say(`${nameOf(ai)} connected`, `${nameOf(ai)} terhubung`), say(`${nameOf(ai)} is connected (last active ${ago(ai.at)}).`, `${nameOf(ai)} terhubung (terakhir aktif ${ago(ai.at)}).`)];
	return ["none", say("Connect your AI", "Hubungkan AI kamu"), ""];
}

const nowThere = () => Date.now() + known.ahead;
function draw() {
	const [state, words, all] = signOf(known, nowThere());
	aiSign.hidden = !isShared();
	if (aiSign.dataset.now !== state) aiSign.dataset.now = state;
	if (word.textContent !== words) word.textContent = words;
	const name = all ? `${words}. ${all}` : words;
	if (aiSign.ariaLabel !== name) aiSign.ariaLabel = name;
	const tip = all || say("No AI app is connected to this editor yet.", "Belum ada aplikasi AI yang terhubung ke editor ini.");
	if (aiSign.dataset.tip !== tip) aiSign.dataset.tip = tip;
	clearTimeout(timer);
	// The next moment at which it reads differently without a word of the server.
	const ends = [known.work && known.work.at + WORKS, known.ai && known.ai.at + HERE].filter((at) => at > nowThere());
	if (ends.length) timer = setTimeout(draw, Math.min(...ends) - nowThere() + 50);
}

async function look() {
	of = openId();
	if (!isShared()) return draw();
	const mine = of;
	try {
		const response = await fetch(new URL(`../agent/now?project=${encodeURIComponent(mine)}`, location.href), { cache: "no-store" });
		if (!response.ok) return draw();
		const { ai, work, now } = await response.json();
		if (mine === of) known = { ai, work, ahead: now - Date.now() };
	} catch {
		// The header says already that the server is away.
	}
	draw();
}

aiSign.addEventListener("click", () => {
	styleTools();
	const [, , all] = signOf(known, nowThere());
	showConnect(`http://127.0.0.1:${location.port}`, all);
});
onAi(look);
let shown = "";
onFrame(() => {
	const now = `${isShared() ? openId() : ""} ${document.documentElement.lang}`;
	if (now === shown) return;
	const isOther = shown.split(" ")[0] !== now.split(" ")[0];
	shown = now;
	setTimeout(isOther ? look : draw);
});
