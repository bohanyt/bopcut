// "Setup" of the first page: what this computer has for the editor, whose logins fetch a video that needs one, and the
// key of a service that writes down what is said. A key goes to this server and is never seen here again but for its end.
import { askOlder, chooseOlder } from "./older.js";
import { inWords } from "./refusals.js";
import { whereKeys } from "./speech/key.js";
import { sign } from "./signs.js";
import { aboutOf, bringTools, toolsNow, usedFor, withTool } from "./tools.js";
import { say } from "./words.js";

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};
const button = (textContent, does, properties = {}) => {
	const made = make("button", { type: "button", className: "plain", textContent, ...properties });
	made.addEventListener("click", () => does(made));
	return made;
};
const NAMES = { firefox: "Firefox", chrome: "Chrome", edge: "Edge", brave: "Brave", chromium: "Chromium", opera: "Opera", vivaldi: "Vivaldi", whale: "Whale", safari: "Safari" };
/** A setting can name a profile too: "firefox:work". */
const nameOf = (browser) => NAMES[browser] ?? browser;

/** Asks this server, or tells it something. Fails with the reason, in the words of the page. */
async function ask(path, message) {
	const answer = await fetch(new URL(`../${path}`, import.meta.url), message ? { method: "POST", body: JSON.stringify(message) } : { cache: "no-store" })
		.then((response) => response.json())
		.catch(() => ({ why: "" }));
	if (!answer.ok) throw Object.assign(Error(inWords(answer.why) || say("bopcut doesn't answer. Is it still running?", "bopcut tidak menjawab. Masih jalan?")), { english: answer.why });
	return answer;
}
const orNull = (path) => ask(path).catch(() => null);

function ago(time, now) {
	const seconds = Math.max(0, Math.round((now - time) / 1000));
	const text = new Intl.RelativeTimeFormat(document.documentElement.lang || "en", { numeric: "auto" });
	return seconds < 90 ? text.format(-seconds, "second") : seconds < 5400 ? text.format(-Math.round(seconds / 60), "minute") : text.format(-Math.round(seconds / 3600), "hour");
}

const card = (title, text, ...inside) => make("section", { className: "card" }, make("h2", { textContent: title }), ...(text ? [make("p", { textContent: text })] : []), ...inside);

/** One thing: a sign that says whether it is there, its name, a line about it, and what one can do. */
function row(isThere, name, about, ...does) {
	const mark = make("span", { className: isThere ? "mark there" : "mark" }, isThere ? sign("check") : "–");
	mark.ariaHidden = "true";
	return make("div", { className: "row" }, mark, make("span", { className: "what" }, make("b", { textContent: name }), make("small", { textContent: about })), ...does);
}

function toolRow(tool, again) {
	if (tool.here) return row(true, tool.name, say("Ready", "Siap"));
	if (!tool.can) return row(false, tool.name, `${usedFor(tool)}. ${say("Not on this computer.", "Belum ada di komputer ini.")}`);
	const get = button(say("Get it", "Ambil"), async () => {
		get.disabled = true;
		const why = await bringTools([tool], (share) => (get.textContent = `${Math.floor(share * 100)}%`));
		if (!why) return again();
		get.replaceWith(make("span", { className: "bad", textContent: why }));
	});
	return row(false, tool.name, aboutOf(tool), get);
}

/** A line under a card that says what came of the last press. */
function lineOf() {
	const line = make("p", { className: "line", hidden: true });
	line.setAttribute("role", "status");
	return {
		line,
		tell(text, isBad = false) {
			line.hidden = !text;
			line.textContent = text;
			line.classList.toggle("bad", isBad);
		},
	};
}

function loginCard({ browsers, cookies }, again) {
	const { line, tell } = lineOf();
	const list = make("select", { id: "login-browser", ariaLabel: say("Browser", "Browser") });
	if (cookies.from === "setting") list.append(make("option", { value: "setting", textContent: say(`${nameOf(cookies.browser)}, from the settings file`, `${nameOf(cookies.browser)}, dari file pengaturan`) }));
	list.append(make("option", { value: "", textContent: say("No browser", "Tanpa browser") }), ...browsers.map((one) => make("option", { value: one, textContent: nameOf(one) })));
	list.value = cookies.from === "setting" ? "setting" : cookies.browser;
	const test = button(say("Test", "Tes"), async () => {
		test.disabled = true;
		tell(say("Reading its cookies…", "Membaca cookie-nya…"));
		try {
			const { browser, count, shut } = await withTool(() => ask("setup", { test: "cookies" }));
			const name = nameOf(browser);
			if (count > shut) tell(say(`It works: ${name} has ${count} cookies.`, `Berhasil: ${name} punya ${count} cookie.`));
			else if (count) tell(say(`${name} keeps its cookies locked. Use Firefox instead.`, `${name} mengunci cookie-nya. Pakai Firefox saja.`), true);
			else tell(say(`${name} has no cookies. Log in there first.`, `${name} belum punya cookie. Login dulu di sana.`), true);
		} catch (error) {
			tell(error.message, true);
		}
		test.disabled = false;
	}, { disabled: !cookies.browser });
	list.addEventListener("change", async () => {
		if (list.value === "setting") return;
		list.disabled = true;
		try {
			await ask("setup", { cookies: list.value });
			again("login-browser");
		} catch (error) {
			list.disabled = false;
			tell(error.message, true);
		}
	});
	return card(
		say("Videos that need a login", "Video yang butuh login"),
		say("Some videos only open for who is logged in. Pick the browser where you are, and links use its login, also those your AI fetches.", "Ada video yang cuma terbuka kalau sudah login. Pilih browser tempat kamu login, nanti link memakai login itu, termasuk link yang diambil AI kamu."),
		make("div", { className: "row" }, list, test),
		line,
		make("p", { textContent: say("On Windows, Firefox works best: the others lock their cookies.", "Di Windows paling lancar pakai Firefox. Browser lain mengunci cookie-nya.") }),
	);
}

function wordsCard(state, again) {
	const { line, tell } = lineOf();
	const title = say("Words from sound", "Suara jadi teks");
	const tries = async (from, message, done) => {
		from.disabled = true;
		try {
			await ask("speak/words", message);
			done();
		} catch (error) {
			tell(error.message, true);
		}
		from.disabled = false;
	};
	if (state.by) {
		const test = button(say("Test", "Tes"), () => tries(test, { test: true }, () => tell(say("The key works.", "API key-nya jalan."))));
		const away = button(say("Remove", "Hapus"), () => tries(away, { key: "" }, () => again("words-key")));
		return card(
			title,
			say(`Captions come from ${state.name}: the sound of a recording goes there.`, `Caption dibuat ${state.name}: suara rekamannya dikirim ke sana.`),
			make("div", { className: "row" }, make("span", { className: "what", textContent: say(`Key ends in ${state.hint}`, `API key berakhiran ${state.hint}`) }), test, ...(state.from === "here" ? [away] : [])),
			line,
		);
	}
	const key = make("input", { type: "password", id: "words-key", autocomplete: "off", spellcheck: false, ariaLabel: say("Your key", "API key kamu"), placeholder: say("Your key", "API key kamu") });
	const save = make("button", { type: "submit", className: "plain", textContent: say("Save", "Simpan") });
	const form = make("form", { className: "row" }, key, save);
	form.addEventListener("submit", (event) => {
		event.preventDefault();
		const text = key.value.trim();
		if (!text) return key.focus();
		tries(save, { key: text }, () => again());
	});
	return card(
		title,
		say("This computer listens by itself. With a key of one of these it is quicker, and the sound of a recording goes there.", "Komputer ini mendengarkan sendiri. Dengan API key salah satu layanan ini lebih cepat, tapi suara rekamannya dikirim ke sana."),
		form,
		line,
		whereKeys(say),
	);
}

/** Where the editor before this one keeps its projects, for who has them in a place that is not found. */
function olderCard({ folders, others, gone }, again) {
	const { line, tell } = lineOf();
	const change = async (from, asked) => {
		from.disabled = true;
		const answer = await asked();
		if (answer && !answer.why) return again("older-folder");
		from.disabled = false;
		tell(answer?.why ?? "", true);
	};
	const away = (path) => button(say("Remove", "Hapus"), (from) => change(from, () => askOlder({ close: path })));
	const one = (path, about, chosen) => make("div", { className: "row" }, make("span", { className: "what" }, make("b", { textContent: path }), make("small", { textContent: about })), ...(chosen ? [away(chosen)] : []));
	return card(
		say("The older editor", "Editor lama"),
		folders.length ? "" : say("Where is it? Its projects then show under Projects. Nothing changes there.", "Ada di mana? Nanti proyeknya muncul di Proyek. Di sana tidak ada yang berubah."),
		...folders.map(({ path, projects, chosen }) => one(path, say(`Projects: ${projects}`, `Proyek: ${projects}`), chosen)),
		...gone.map((path) => one(path, say("Not there now", "Sekarang tidak ada"), path)),
		...others.map((path) => one(path, say("Fonts, scripts and rules", "Font, naskah, dan aturan"), path)),
		button(say("Choose folder", "Pilih folder"), (from) => change(from, chooseOlder), { id: "older-folder" }),
		line,
	);
}

/**
 * Fills `place`. `connect()` makes the button that lets an AI in, `own` is the button for a window of its own, or null, and
 * `alone` says that there is no server. Answers when it is there.
 */
export async function showSetup(place, { alone, connect, own }) {
	const mine = {};
	place.dataset.turn = String(Number(place.dataset.turn ?? 0) + 1);
	const turn = place.dataset.turn;
	const again = async (focus) => {
		await showSetup(place, { alone, connect, own });
		if (focus) document.getElementById(focus)?.focus();
	};
	if (!alone) Object.assign(mine, Object.fromEntries(await Promise.all([["tools", toolsNow()], ["setup", orNull("setup")], ["words", orNull("speak/words")], ["agent", orNull("agent/now")]].map(async ([name, asked]) => [name, await asked]))));
	// Asked again meanwhile: that answer is newer.
	if (place.dataset.turn !== turn) return;
	const { tools, setup, words, agent } = mine;
	const all = [];
	if (!alone) {
		const check = button(say("Check again", "Cek lagi"), () => {
			check.disabled = true;
			again("check-again");
		}, { id: "check-again" });
		const ai = agent?.ai;
		const list = card(
			say("On this computer", "Di komputer ini"), "",
			...(tools ?? []).map((one) => toolRow(one, () => again())),
			...(setup ? [row(!!setup.cookies.browser, say("Logins for videos", "Login buat video"), setup.cookies.browser ? nameOf(setup.cookies.browser) : say("No browser. Most videos need none.", "Tanpa browser. Kebanyakan video tidak butuh."))] : []),
			row(!!ai, say("An AI", "AI"), ai ? say(`${ai.name || "An AI app"}, last active ${ago(ai.at, agent.now)}`, `${ai.name || "Aplikasi AI"}, terakhir aktif ${ago(ai.at, agent.now)}`) : say("None connected. It edits your projects while you watch.", "Belum terhubung. AI mengedit proyekmu sambil kamu lihat."), connect("plain")),
			...(words ? [row(true, say("Words from sound", "Suara jadi teks"), words.by ? say(`${words.name} listens`, `${words.name} yang mendengarkan`) : say("This computer listens", "Komputer ini yang mendengarkan"))] : []),
		);
		list.firstChild.replaceWith(make("div", { className: "row" }, make("h2", { className: "what", textContent: list.firstChild.textContent }), check));
		all.push(list);
		if (setup) all.push(loginCard(setup, again));
		if (words) all.push(wordsCard(words, again));
	}
	if (own) all.push(card(say("Its own window", "Jendela sendiri"), say("The editor as a program of its own, without the bars of the browser.", "Editornya jadi program sendiri, tanpa bilah browser."), own));
	place.replaceChildren(...all);
	if (alone) return;
	// It looks into folders that may lie on a network that is away: everything else is there before.
	const older = await orNull("older");
	if (!older || place.dataset.turn !== turn) return;
	const box = olderCard(older, again);
	place.append(box);
	// It is looked for on this computer meanwhile.
	const last = older.seeking ? await orNull("older?waits=1") : null;
	if (last?.folders.length > older.folders.length && box.isConnected) box.replaceWith(olderCard(last, again));
}
