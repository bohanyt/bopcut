// A video or a link that a person puts on a page of projects: it gets a new project, and the editor opens with it
// (arrived.js). Nothing of the editor itself is loaded for it, so that the first page can use it too.
import { asKnown, isForServer, openOrRemake, remaking } from "./open-file.js";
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

/**
 * Opens the editor with these files on the timeline, or with the window for this link. The first project file is the
 * project they go into, and each other one gets its own. Files that are added to `files` meanwhile come too. `tell`
 * hears what happens in a line, and `why` is what was left out already. Answers false when nothing could be used; the line says why then.
 */
export async function arrive({ files = [], link, why }, tell) {
	const go = (id, more = []) => {
		location.assign(new URL(`web/?${new URLSearchParams([["shared", id], ...more])}`, AT));
		return true;
	};
	const cannot = (file, error) => `${say(`Can't open ${file.name}`, `${file.name} tidak bisa dibuka`)}: ${error.message}`;
	try {
		if (link) return go(await newProject(), [["link", link]]);
		files.sort((one, other) => isWhole(other) - isWhole(one));
		let project = null;
		const there = [];
		const missed = why ? [why] : [];
		let hasWhole = false;
		let hasFonts = false;
		for (const given of files) {
			let file = given;
			try {
				file = await asKnown(given);
				let far = (part) => tell(`${file.name}: ${Math.floor(part * 100)}%`);
				if (isWhole(file)) {
					far(0);
					const { id, fonts } = await sendFile(new URL("projects/file", AT), file, { far });
					if (!project) [project, hasFonts] = [id, !!fonts];
					hasWhole = true;
					continue;
				}
				const facts = await factsOf(file);
				project ??= await newProject();
				if (facts.remake) far = (part) => tell(part < 1 ? `${file.name}: ${Math.floor(part * 100)}%` : remaking(file));
				far(0);
				const { media } = await withTool(() => sendFile(new URL(`media/${encodeURIComponent(project)}?${new URLSearchParams(facts)}`, AT), file, { far }));
				there.push(["place", media]);
			} catch (error) {
				missed.push(cannot(file, error));
				tell(missed.at(-1));
			}
		}
		if (!there.length && !hasWhole) return false;
		if (missed.length) sessionStorage.setItem(MISSED, missed.join(". "));
		else tell("");
		return go(project, [...there, ...(hasFonts ? [["fonts", "1"]] : [])]);
	} catch (error) {
		tell(error.message);
		return false;
	}
}
