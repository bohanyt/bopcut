// A video or a link that a person puts on a page of projects: it gets a new project, and the editor opens with it
// (arrived.js). Nothing of the editor itself is loaded for it, so that the first page can use it too.
import { isForServer, openFile } from "./open-file.js";
import { sendFile } from "./send-file.js";
import { withTool } from "./tools.js";
import { say } from "./words.js";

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
	const { url, what, seconds, width, height } = await openFile(file);
	URL.revokeObjectURL(url);
	return { name: file.name, ...(what !== "image" && seconds && { duration: seconds }), ...(width && { width, height }) };
}

/**
 * Opens the editor with these files on the timeline, or with the window for this link. `tell` hears what happens in a
 * line. Answers false when nothing could be used; the line says why then.
 */
export async function arrive({ files = [], link }, tell) {
	const go = (id, more = []) => {
		location.assign(new URL(`web/?${new URLSearchParams([["shared", id], ...more])}`, AT));
		return true;
	};
	const cannot = (file, error) => tell(`${say(`Can't open ${file.name}`, `${file.name} tidak bisa dibuka`)}: ${error.message}`);
	try {
		if (link) return go(await newProject(), [["link", link]]);
		const whole = files.find(({ name }) => /\.bopcut$/i.test(name));
		if (whole) return go((await sendFile(new URL("projects/file", AT), whole)).id);
		let project = null;
		const there = [];
		let isWrong = false;
		for (const file of files) {
			try {
				const facts = await factsOf(file);
				project ??= await newProject();
				const far = (part) => tell(`${file.name}: ${Math.floor(part * 100)}%`);
				far(0);
				const { media } = await withTool(() => sendFile(new URL(`media/${encodeURIComponent(project)}?${new URLSearchParams(facts)}`, AT), file, { far }));
				there.push(["place", media]);
			} catch (error) {
				isWrong = true;
				cannot(file, error);
			}
		}
		if (!there.length) return false;
		if (!isWrong) tell("");
		return go(project, there);
	} catch (error) {
		tell(error.message);
		return false;
	}
}
