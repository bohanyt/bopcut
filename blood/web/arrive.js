// A video or a link that a person puts on a page of projects: it gets a new project, and the editor opens with it
// (arrived.js). Nothing of the editor itself is loaded for it, so that the first page can use it too.
import { asKnown, isForServer, openOrRemake } from "./open-file.js";
import { sendFile } from "./send-file.js";
import { withTool } from "./tools.js";
import { say } from "./words.js";

/** What did not come in, for the editor to say when it is open. */
export const MISSED = "arrive.missed";

const AT = new URL("../", import.meta.url);

/** The id of a new project: the server leads there. */
async function newProject() {
	const response = await fetch(new URL(`web/?lang=${document.documentElement.lang}`, AT));
	const id = new URL(response.url).searchParams.get("shared");
	if (!response.ok || !id) throw Error(say("The editor does not answer", "Editornya tidak menjawab"));
	return id;
}

/** What the browser knows of a file. The server reads some kinds that a browser does not. */
async function factsOf(file) {
	if (isForServer(file)) return { name: file.name };
	const { url, what, seconds, width, height, remake } = await openOrRemake(file);
	if (remake) return { name: file.name, remake: 1 };
	URL.revokeObjectURL(url);
	return { name: file.name, ...(what !== "image" && seconds && { duration: seconds }), ...(width && { width, height }) };
}

const isWhole = ({ name }) => /\.bopcut$/i.test(name);

/** What is heard of a file where there is no line for each. */
const silent = () => ({ far() {}, gone() {} });

/**
 * Opens the editor with these files on the timeline, or with the window for this link. The first project file is the
 * project they go into, and each other one gets its own. `given.add` takes more files meanwhile, until the editor opens. `tell`
 * hears what happens in a line, and `row(name, stopped)` gives a file that takes long a line of its own, as `coming` does in the
 * editor. `given.why` is what was left out already. Answers false when nothing could be used; the line says why then.
 */
export async function arrive(given, tell, row = silent) {
	const { files = [], link, why } = given;
	const go = (id, more = []) => {
		location.assign(new URL(`web/?${new URLSearchParams([["shared", id], ...more])}`, AT));
		return true;
	};
	const cannot = (file, error) => `${say(`Can't open ${file.name}`, `${file.name} tidak bisa dibuka`)}: ${error.message}`;
	let project = null;
	let made = null;
	let hasFonts = false;
	let hasWhole = false;
	const missed = why ? [why] : [];
	/** One question for a tool, and one answer, for all of them. */
	const group = {};
	const projectNow = async () => (project ??= await (made ??= newProject()));
	const sends = async (given) => {
		let file = given;
		let line = null;
		try {
			file = await asKnown(given);
			const far = (part) => tell(`${file.name}: ${Math.floor(part * 100)}%`);
			if (isWhole(file)) {
				far(0);
				const { id, fonts } = await sendFile(new URL("projects/file", AT), file, { far });
				if (!project) [project, hasFonts] = [id, !!fonts];
				hasWhole = true;
				return null;
			}
			const { remake: isOther, ...facts } = await factsOf(file);
			const address = new URL(`media/${encodeURIComponent(await projectNow())}`, AT);
			if (!isOther) {
				far(0);
				return (await withTool(() => sendFile(new URL(`?${new URLSearchParams(facts)}`, address), file, { far }), group)).media;
			}
			let isStopped = false;
			line = row(file.name, () => (isStopped = true));
			line.far(say("waiting", "menunggu"));
			const { remake } = await import("./remake.js");
			return (await withTool(() => remake(address, file, { far: line.far, isStopped: () => isStopped }), group)).media;
		} catch (error) {
			if (!error.isStop) tell(missed[missed.push(cannot(file, error)) - 1]);
			return null;
		} finally {
			line?.gone();
		}
	};
	try {
		if (link) return go(await newProject(), [["link", link]]);
		// The project that the others go into comes first.
		for (const file of files.filter(isWhole)) await sends(file);
		const all = files.filter((file) => !isWhole(file)).map(sends);
		given.add = (more) => void all.push(...more.map(sends));
		// Those that come meanwhile are waited for too.
		for (let n = 0; n < all.length; ) await Promise.all(all.slice(0, (n = all.length)));
		given.add = null;
		const there = (await Promise.all(all)).filter(Boolean).map((media) => ["place", media]);
		if (!there.length && !hasWhole) return false;
		if (missed.length) sessionStorage.setItem(MISSED, missed.join(". "));
		else tell("");
		return go(project, [...there, ...(hasFonts ? [["fonts", "1"]] : [])]);
	} catch (error) {
		tell(error.message);
		return false;
	}
}
