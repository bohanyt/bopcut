// Clips that were copied in one project and are pasted in another (web/carry.js): the files they play come along. What
// travels is the text that the editor made of them, `copied_text` of editor/copies.blood.

import { removedIn } from "../web/removed-lists.js";
import { copyOne } from "./same.js";
import { Refusal } from "./refusal.js";
import { familyOf, namedIn, renamed } from "./templates.js";

const TAKES = "voice.takes";

/** The same clips with other names for their files; those of the other takes of a voice too. */
function withNames(value, name) {
	if (Array.isArray(value)) return value.map((one) => withNames(one, name));
	if (!value || typeof value !== "object") return value;
	return Object.fromEntries(
		Object.entries(value).map(([key, one]) => {
			if (key === TAKES && Array.isArray(one)) return [key, one.map((take) => (typeof take?.media === "string" ? { ...take, media: name(take.media, true) } : take))];
			return [key, one && typeof one === "object" ? withNames(one, name) : renamed(one, (id) => name(id), key)];
		}),
	);
}

const isGone = (name) => new Refusal("call", `The file "${name}" is not where it was. Find it in the project it was copied from, then paste again.`);

/**
 * Brings one file of the project `from` into `project`, and answers its id there. What is there already is taken as it is,
 * and one in a folder of the person stays where it lies: a recording of hours is not written once more for each paste.
 */
async function bring(agents, project, from, file) {
	const { files, outside } = agents;
	const path = await files.find(from, file.path).catch(() => null);
	if (!path) throw isGone(file.name);
	const { duration, width, height } = file;
	const known = { duration, width, height };
	const role = file.for ?? "";
	let media = await agents.sameAs(project, path, file.name, role);
	if (!media) {
		let result;
		if (!file.copied) {
			const { unread } = await files.facts(path);
			const add = () => agents.tool("do", { project, ops: [{ ...(unread && known), ...(role && { for: role }), do: "media.add", path, name: file.name }] }, "page");
			const answer = await files.lend(project, path, add);
			result = answer.results?.[0] ?? answer;
		} else {
			const part = await files.place(project);
			await copyOne(files.root, path, part);
			result = await agents.received(project, part, file.name, known, role);
		}
		if (!result.ok) throw new Refusal("call", result.why);
		media = result.got.media;
	}
	const words = outside.words(from, file.id);
	if (words && !outside.words(project, media)) await agents.tool("do", { project, ops: [{ do: "media.words", media, words, ...(file.heard && { heard: file.heard }) }] }, "page");
	return media;
}

/**
 * The copied clips `text` of the project `from`, as they can be pasted in `project`: `{ text, brought }` with how many files
 * came. A clip whose file is gone is refused; another take of a voice that is gone is left out.
 */
export async function carry(agents, project, { from, text }) {
	if (typeof from !== "string" || typeof text !== "string") throw new Refusal("call", '"from" is the project the clips are of, and "text" the clips.');
	if (from === project) return { text, brought: 0 };
	let clips = null;
	try {
		clips = JSON.parse(text);
	} catch {
		throw new Refusal("call", '"text" is not what the editor makes of copied clips.');
	}
	const played = new Map();
	withNames(clips, (id, isTake = false) => {
		played.set(id, (played.get(id) ?? true) && isTake);
		return id;
	});
	// A project that is gone, or a name that is none, has no files.
	const kept = (await agents.rooms.list()).includes(from) ? agents.outside.kept(from, "media") : null;
	// One that was thrown away there since is there all the same.
	const bin = [...(kept?.files ?? []), ...removedIn(kept).map(({ item }) => item)];
	const names = new Map();
	for (const [id, isTake] of played) {
		const file = bin.find((one) => one.id === id);
		if (!file) {
			// A picture of the library or a character is no file of a project. But a file here that only has the same id is another one.
			if (!isTake && ((agents.outside.kept(project, "media")?.files ?? []).some((one) => one.id === id) || agents.outside.away(project).includes(id))) throw isGone(id);
			continue;
		}
		try {
			names.set(id, await bring(agents, project, from, file));
		} catch (error) {
			if (error?.name !== "Refusal" || !isTake) throw error;
		}
	}
	// Letters look for their family, not for an id.
	const { families } = namedIn(clips);
	const here = new Set((agents.outside.kept(project, "media")?.files ?? []).map(familyOf));
	for (const font of bin) if (families.has(familyOf(font)) && !here.has(familyOf(font))) await bring(agents, project, from, font).catch((error) => console.log(`A font did not come along: ${error.message}`));
	const lost = (id) => played.get(id) && !names.has(id);
	return { text: JSON.stringify(withNames(clips, (id) => (lost(id) ? "" : (names.get(id) ?? id))), (key, value) => (key === TAKES && Array.isArray(value) ? value.filter((take) => take.media !== "") : value)), brought: names.size };
}
