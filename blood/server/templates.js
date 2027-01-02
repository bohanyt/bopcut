// The files that a person's own template plays. They are kept beside the templates, once each and by what is in them:
//
//   .library/templates/<id>.json           "files": {"logo":{"sha","ending","name","kind","width",…}} under the ids its clips have
//   .library/templates/files/<sha><ending>  the file itself
//
// A template that is kept takes the files of its project along. In another project they come into the files there when
// the template is placed, and one that is there already is taken as it is: the ids in the template are changed to those.
// As one file, to give to somebody: template-file.js.

import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import { extname } from "node:path";
import { kindOf } from "./files.js";
import { line } from "./names.js";
import { read } from "./outside.js";
import { Refusal } from "./refusal.js";
import { alike, copyOne } from "./same.js";

/** So many files a template can have, and so many bytes they are together. */
export const MOST = 40;
const LARGEST = 200 << 20;
/** What is known of a file that the server may not be able to read again. */
const FACTS = ["name", "kind", "duration", "width", "height", "fps", "audio", "family", "weight", "italic", "credit"];

const factsOf = (one) => Object.fromEntries(FACTS.filter((key) => one[key] !== undefined).map((key) => [key, one[key]]));
export const isFile = (one) => /^[0-9a-f]{64}$/.test(one?.sha) && /^(\.[a-z0-9]{1,6})?$/.test(one.ending) && typeof one.name === "string";

/** The same JSON with other names for the files in it: `name(id, key)` answers the new one. */
export function renamed(value, name, key = "") {
	if (Array.isArray(value)) return value.map((one) => renamed(one, name));
	if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, renamed(one, name, key)]));
	if (typeof value !== "string" || !value) return value;
	if (key === "mediaId" || key.endsWith(".media")) return name(value, key);
	// "mask-1 0 4.5;mask-2 4.5 9": the masks of a clip and the seconds they are for.
	if (key.endsWith(".masks")) return value.split(";").map((part) => part.replace(/^[^ ]+/, (id) => name(id, key))).join(";");
	return value;
}

/** Which files a template names: the ids of what its clips play and of the masks on them, and the families of its letters. */
export function namedIn(template) {
	const [played, ids, families] = [new Set(), new Set(), new Set()];
	renamed(template, (id, key) => {
		ids.add(id);
		if (key === "mediaId") played.add(id);
		return id;
	});
	JSON.stringify(template, (key, value) => {
		if (key === "fontFamily" && typeof value === "string") families.add(value.trim().toLowerCase());
		return value;
	});
	return { played, ids, families };
}

export const familyOf = (file) => (file.kind === "font" && typeof file.family === "string" ? file.family.trim().toLowerCase() : null);

async function shaOf(path) {
	const sum = createHash("sha256");
	for await (const piece of createReadStream(path)) sum.update(piece);
	return sum.digest("hex");
}

export class Templates {
	constructor({ root, outside, files }) {
		this.root = root.replace(/[\\/]+$/, "");
		this.outside = outside;
		this.files = files;
	}

	/** Where the files are that the person's own play. */
	get folder() {
		return `${this.root}/.library/templates/files`;
	}

	/** One after the other: what is taken away is never what another one is just keeping. */
	#queue = Promise.resolve();
	#next(work) {
		const done = this.#queue.then(work);
		this.#queue = done.catch(() => {});
		return done;
	}

	/** When what was begun is done. */
	idle() {
		return this.#queue;
	}

	/**
	 * Keeps the template `file` with the files of the project it plays, or with null takes it away. Answers nothing when
	 * that is done at once, and otherwise a promise: what can't be kept is refused by it, and nothing is kept then.
	 */
	keep(project, id, file) {
		if (!file) {
			this.outside.setTemplate(id, null);
			return this.#next(() => this.#clean());
		}
		const { files: _, ...plain } = file;
		const { played, ids, families } = namedIn(plain);
		const bin = this.outside.kept(project, "media")?.files ?? [];
		const wanted = bin.filter((one) => ids.has(one.id) || families.has(familyOf(one)));
		const lost = [...played].find((id) => !wanted.some((one) => one.id === id));
		if (lost !== undefined) throw new Refusal("call", `A clip of this template plays "${lost}", which is not among the files of the project. Leave that clip out, or bring the file in: media.list shows them.`);
		if (!wanted.length) {
			// It may have had some before.
			const had = Object.keys(this.outside.template(id)?.files ?? {}).length;
			this.outside.setTemplate(id, plain, { replaces: true });
			return had ? this.#next(() => this.#clean()) : undefined;
		}
		if (wanted.length > MOST) throw new Refusal("call", `This template plays ${wanted.length} files, and ${MOST} is the most. Save fewer clips.`);
		return this.#next(() => this.#withFiles(project, id, plain, wanted));
	}

	async #withFiles(project, id, plain, wanted) {
		const [found, files] = [[], {}];
		let bytes = 0;
		for (const one of wanted) {
			const path = await this.files.find(project, one.path).catch(() => null);
			if (!path) throw new Refusal("call", `The file "${one.id}" of this template is not where it was. media.found looks for it; or leave its clip out.`);
			const { size } = await stat(path);
			bytes += size;
			found.push({ one, path });
		}
		if (bytes > LARGEST) throw new Refusal("call", `The files of this template are ${Math.ceil(bytes / 1048576)} MB together, and ${LARGEST / 1048576} is the most. Leave out the clips that play long videos.`);
		await mkdir(this.folder, { recursive: true });
		for (const { one, path } of found) {
			const ending = /^\.[a-z0-9]{1,6}$/.exec(extname(path).toLowerCase())?.[0] ?? "";
			const sha = await shaOf(path);
			const to = `${this.folder}/${sha}${ending}`;
			if (!existsSync(to)) await copyOne(this.root, path, to);
			files[one.id] = { sha, ending, ...factsOf(one) };
		}
		// Last, so that a template that is listed has its files.
		try {
			this.outside.setTemplate(id, { ...plain, files }, { replaces: true });
		} finally {
			await this.#clean();
		}
	}

	/** Takes away the files that no template names any more. */
	async #clean() {
		const names = await readdir(this.folder).catch(() => []);
		if (!names.length) return;
		const named = new Set();
		// One that was thrown away can come back, with its files.
		const all = await Promise.all([`${this.root}/.library/templates`, this.outside.removedTemplates].map(async (folder) => (await readdir(folder).catch(() => [])).map((file) => `${folder}/${file}`)));
		for (const file of all.flat()) {
			if (!file.endsWith(".json")) continue;
			const template = read(file);
			// Nobody knows what a damaged one had.
			if (!template) return;
			for (const one of Object.values(template.files ?? {})) if (isFile(one)) named.add(`${one.sha}${one.ending}`);
		}
		for (const name of names) if (!named.has(name)) await rm(`${this.folder}/${name}`, { force: true }).catch(() => {});
	}

	/** Does `work` when nothing else keeps or takes away, and then takes away the files that nothing names. */
	alone(work) {
		return this.#next(async () => {
			try {
				return await work();
			} finally {
				await this.#clean();
			}
		});
	}

	/**
	 * A file as its pack's template names it, with what it says of itself. What the template says of it counts only where
	 * nothing here can read it, and who made it, as the template says, is left out: nobody here knows whether that is so.
	 */
	async seen(path, one) {
		const { bytes: _, unread, kind = kindOf(path), ...known } = await this.files.facts(path);
		const { duration, width, height, fps, audio } = one;
		const said = Object.entries(unread ? { duration, width, height, fps, audio } : {}).filter(([, value]) => Number.isFinite(value) && value >= 0);
		return { sha: one.sha, ending: one.ending, name: line(one.name, 100) || `file${one.ending}`, ...Object.fromEntries(said), ...known, kind };
	}

	/**
	 * Brings the files of a template into a project: `template` as it is kept, with its files in `folder`, and of which `pack`.
	 * `add({ path, name, ...facts })` puts one into the project's files and answers its id there. Answers a map of the ids
	 * the template has to those of this project.
	 */
	async bring(project, { template, folder, pack }, add) {
		const names = new Map();
		const { files, ...plain } = template ?? {};
		if (!files || typeof files !== "object") return names;
		const { ids } = namedIn(plain);
		for (const [was, said] of Object.entries(files).slice(0, MOST)) {
			if (!isFile(said)) continue;
			const path = `${folder}/${said.sha}${said.ending}`;
			const about = await stat(path).catch(() => null);
			const one = pack !== undefined && about?.isFile() ? await this.seen(path, said) : said;
			const bin = this.outside.kept(project, "media")?.files ?? [];
			// Letters look for their family, not for an id.
			if (!ids.has(was) && bin.some((file) => familyOf(file) && familyOf(file) === familyOf(one))) continue;
			if (!about?.isFile()) throw new Refusal("call", `"${one.name}", which this template plays, is gone from ${folder === this.folder ? "the person's library" : "its pack"}. Save the template again where the file is.`);
			let there = null;
			for (const file of bin) {
				if (there || file.kind !== one.kind || (file.bytes !== undefined && file.bytes !== about.size)) continue;
				const own = await this.files.find(project, file.path).catch(() => null);
				if (own && (await stat(own)).size === about.size && (await alike(own, path))) there = file.id;
			}
			// Its own id, when nothing has that here.
			names.set(was, there ?? (await add({ path, ...(!bin.some((file) => file.id === was) && !this.outside.away(project).includes(was) && { id: was }), ...factsOf(one) })));
		}
		return names;
	}
}
