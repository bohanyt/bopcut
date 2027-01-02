// Programs of others that something needs, FFmpeg and yt-dlp, which the server fetches once the person agreed
// (app/tools.js). What the person was doing goes on by itself then.
import { inWords } from "./refusals.js";
import { toolIn } from "./tool-in.js";
import { say, sizeOf } from "./words.js";

const ADDRESS = new URL("../tools", import.meta.url).href;
/** How often it is asked how far one is, in milliseconds. */
const OFTEN = 400;

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};

/** The tools as the server knows them, or null where a page has none to ask for. `said` is what the person answered. */
export async function toolsNow(said) {
	try {
		const response = await fetch(ADDRESS, said ? { method: "POST", body: JSON.stringify(said) } : { cache: "no-store" });
		return response.ok ? ((await response.json()).tools ?? null) : null;
	} catch {
		return null;
	}
}

/** The same answer for each of them. */
export const sayOf = (tools, yes) => Object.fromEntries(tools.map(({ id }) => [id, yes]));

/** Their names as words: "FFmpeg and yt-dlp". */
export const namesOf = (tools) => tools.map(({ name }) => name).join(say(" and ", " dan "));

/** What one is for. */
export const usedFor = ({ id }) => (id === "yt-dlp" ? say("gets videos from links", "mengambil video dari link") : say("opens every kind of video and sound", "membuka semua jenis video dan suara"));

/** What one is for, whose it is and how large. */
export function aboutOf(tool) {
	const { id, from, bytes } = tool;
	const whose = say(`from ${from}, ${sizeOf(bytes)}`, `dari ${from}, ${sizeOf(bytes)}`);
	return `${usedFor(tool)} (${whose})${id === "yt-dlp" ? say("; newer ones come by themselves", "; versi baru datang sendiri") : ""}`;
}

/** Has them fetched. `tell` hears which part is here. Answers why one did not come, or "". */
export async function bringTools(tools, tell) {
	const all = tools.reduce((sum, { bytes }) => sum + bytes, 0);
	for (let now = await toolsNow(sayOf(tools, true)); ; now = await toolsNow()) {
		if (!now) return say("bopcut doesn't answer. Is it still running?", "bopcut tidak menjawab. Masih jalan?");
		const mine = now.filter(({ id }) => tools.some((one) => one.id === id));
		if (mine.every(({ part }) => part === undefined)) {
			const gone = mine.find(({ here }) => !here);
			return gone ? (inWords(gone.why) ?? say(`${gone.name} could not be fetched`, `${gone.name} gagal di-download`)) : "";
		}
		tell(mine.reduce((sum, { here, part = here ? 1 : 0, bytes }) => sum + part * bytes, 0) / all);
		await new Promise((done) => setTimeout(done, OFTEN));
	}
}

/** The style of what this file and the first page show. */
export function styleTools() {
	if (document.getElementById("tools-style")) return;
	document.head.append(make("link", { id: "tools-style", rel: "stylesheet", href: new URL("./tools.css", import.meta.url).href }));
}

let asking = null;

/** Asks the person for these tools and answers whether they are here then. One question at a time. */
function askFor(tools) {
	// One that was hidden while it comes is shown again.
	const shown = document.getElementById("tools");
	if (asking && shown && !shown.open) shown.showModal();
	asking ??= question(tools).finally(() => {
		asking = null;
	});
	return asking;
}

function question(tools) {
	styleTools();
	const title = make("h2", { id: "tools-title", textContent: say(`This needs ${namesOf(tools)}`, `Ini butuh ${namesOf(tools)}`) });
	const about = tools.map((tool) => make("p", {}, make("strong", { textContent: tool.name }), ` ${aboutOf(tool)}.`));
	const line = make("p", { className: "line" });
	line.setAttribute("role", "status");
	const bar = make("progress", { max: 1, value: 0, hidden: true });
	bar.ariaLabel = namesOf(tools);
	const later = make("button", { type: "button", className: "later" });
	const yes = make("button", { type: "button", className: "yes" });
	const dialog = make("dialog", { id: "tools" }, title, ...about, bar, line, make("footer", {}, later, yes));
	dialog.setAttribute("aria-labelledby", title.id);
	document.body.append(dialog);
	return new Promise((done) => {
		let comes = false;
		const over = (are) => {
			dialog.remove();
			done(are);
		};
		const bring = async () => {
			comes = true;
			yes.hidden = true;
			bar.hidden = false;
			later.textContent = say("Go on meanwhile", "Lanjut dulu");
			const tell = (part) => {
				bar.value = part;
				line.textContent = say(`Getting ${namesOf(tools)}, ${Math.floor(part * 100)}%`, `Mengambil ${namesOf(tools)}, ${Math.floor(part * 100)}%`);
			};
			tell(0);
			const why = await bringTools(tools, tell);
			if (!why) return over(true);
			comes = false;
			yes.hidden = false;
			bar.hidden = true;
			yes.textContent = say("Try again", "Coba lagi");
			later.textContent = say("Later", "Nanti");
			line.textContent = why;
			if (!dialog.open) dialog.showModal();
		};
		const leave = async () => {
			// What comes goes on coming, and what needs it goes on after that.
			if (comes) return dialog.close();
			await toolsNow(sayOf(tools, false));
			over(false);
		};
		yes.textContent = say("Get it", "Ambil");
		if (tools.length > 1) yes.textContent = say("Get both", "Ambil keduanya");
		later.textContent = say("Later", "Nanti");
		yes.addEventListener("click", bring);
		later.addEventListener("click", leave);
		dialog.addEventListener("cancel", (event) => {
			event.preventDefault();
			leave();
		});
		dialog.showModal();
		yes.focus();
		// Agreed to before, where the editor was installed: it only has to come.
		if (tools.every(({ asked }) => asked)) bring();
	});
}

/**
 * Does `work()`, and when it is refused because a tool is missing that the person can agree to, asks and does it again
 * once it is here. After "later" it fails with a line that says which tool it needs. Files that came together have one `group`, an
 * object of their own: one answer counts for all of them.
 */
export async function withTool(work, group = null) {
	for (let tries = 0; ; tries++) {
		try {
			return await work();
		} catch (error) {
			const id = toolIn(error?.english ?? error?.message);
			const tools = id && tries < 3 ? await toolsNow() : null;
			const tool = tools?.find((one) => one.id === id);
			if (!tool?.can) throw error;
			if (tool.here) continue;
			// A link is cut and put together by FFmpeg, so both are asked for at once.
			const wanted = tools.filter((one) => one.can && !one.here && (one.id === id || id === "yt-dlp"));
			const isLater = group?.isLater || !(await askFor(wanted));
			if (isLater && group) group.isLater = true;
			if (isLater) throw Object.assign(Error(say(`This needs ${tool.name}`, `Ini butuh ${tool.name}`)), { refused: true });
		}
	}
}
