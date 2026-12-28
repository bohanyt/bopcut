// Opens projects, and offers the text of the open one as a file.
import { learn, onFrame, projectText, report, send } from "./bridge.js";
import { media } from "./media.js";

/** Characters that no name of a file can have. */
const NOT_IN_NAMES = /[\\/:*?"<>|\p{Cc}]+/gu;

/**
 * Opens the text of a project file. The interface checks it and says what is wrong with it. `files` are
 * the project's media, as `media.add` takes them.
 */
export function openProject(text, files = []) {
	learn(text);
	const before = report()?.opened;
	const understood = send({ kind: "project", text });
	// The one before stays when this one is damaged.
	if (report()?.opened === before) return understood;
	media.clear();
	addFiles(files);
	return understood;
}

/** Tells the interface about files of the open project. */
export function addFiles(files) {
	const list = files.map((file) => media.add(file));
	learn(list.map((info) => info.name).join(""));
	if (list.length) send({ kind: "media", list });
}

/**
 * Opens the project in a folder of the same server: `project.json`, and `media.json` with a list of
 * `{ id, name, what, seconds, file }`, where `file` is in that folder.
 */
export async function openFolder(address) {
	const folder = new URL(address.replace(/\/?$/, "/"), location.href);
	if (folder.origin !== location.origin)
		throw Error("The project is on another server");
	const load = async (name) => {
		const response = await fetch(new URL(name, folder));
		if (!response.ok) throw Error(`There is no ${name} in ${folder.pathname}`);
		return response;
	};
	const [text, files] = await Promise.all([
		load("project.json").then((response) => response.text()),
		load("media.json").then((response) => response.json()),
	]);
	const list = files.map(({ file, ...rest }) => ({
		...rest,
		url: new URL(file, folder).href,
	}));
	return openProject(text, list);
}

let saves = 0;

/** Saves when the interface says so. Until there is a server, the browser downloads the file. */
export function offerSaves() {
	onFrame(({ state }) => {
		if (state.saves === saves) return;
		saves = state.saves;
		// The listener is called in the middle of a frame.
		setTimeout(save);
	});
}

function save() {
	const text = projectText();
	if (!text) return;
	const title = JSON.parse(text).metadata?.name ?? "";
	const plain = title.replace(NOT_IN_NAMES, " ").replace(/\s+/g, " ").trim();
	const name = `${plain || "project"}.json`;
	const url = URL.createObjectURL(
		new Blob([text], { type: "application/json" }),
	);
	const link = document.createElement("a");
	link.href = url;
	link.download = name;
	link.click();
	setTimeout(() => URL.revokeObjectURL(url), 10_000);
	learn(name);
	send({ kind: "note", text: `Saved ${name}` });
}
