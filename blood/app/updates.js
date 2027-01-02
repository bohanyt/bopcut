// Newer versions of the editor: it looks for one, fetches it quietly and puts it beside the present one. Nothing is
// changed by that: the person presses a button for it (updates-http.js), and the starter starts the other version.
//
// Where it looks and whose word counts is packed with the program, in `blood/updates.json` (pack.mjs --updates --key):
//   { "url": "https://…/newest.json", "key": "the public key, Ed25519, as SPKI in base64" }
// Without that file there is no updating. What lies there (release.mjs makes it):
//   newest.json       { "v": 1, "id", "system", "starter", "format", "news": { "en": […], "id": […] },
//                       "archives": [{ "bytes", "sha256", "files": [["blood/core.wasm", bytes, "sha256"], …] }] }
//   newest.json.sig   the signature over its exact bytes, in base64
//   SHA256.br         an archive by its own sum: the files one after the other in the order of its list, packed with
//                     Brotli. It has no names and no links in it, so nothing in it says where something goes
//
// The order: signature, number, room on the disk, the archives by their sums, unpacking into `versions/.new-ID`, every
// file against the signed list, and only then the name. Whatever goes wrong leaves nothing but a line in the log. An
// archive whose files the present version has already is not fetched: they get a second name.
//
// The request says nothing about the person or the computer. `updates.json` in the data folder says { "on": false }
// when the person switched the looking off.

import { createHash, createPublicKey, verify } from "node:crypto";
import { createReadStream, existsSync, lstatSync, readFileSync, unlinkSync } from "node:fs";
import { constants, copyFile, link, mkdir, open, readFile, statfs, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createBrotliDecompress } from "node:zlib";
import { alone } from "../server/alone.js";
import { disk, renameSoon } from "../server/disk.js";
import { changedTo, isId, isWanted, mayGo, numberOf, waiting } from "./choose.js";
import { putWindow } from "./own-window.js";
import { fault, isList, madeIn, NODE, Shelf, syncFolder } from "./shelf.js";

/** After a start, and from then on, in milliseconds. */
const FIRST = 3 * 60 * 1000;
/** Then the starter has seen a version that is new come up, and what is old may go. */
const TIDY = 15 * 1000;
const EVERY = 6 * 60 * 60 * 1000;
/** So many editors with data of their own may run one version. */
const PLACES = ["runs-1", "runs-2", "runs-3", "runs-4"];
/** So much stays free on the disk, in bytes. */
const SPARE = 500e6;
/** A list is much smaller. */
const LARGEST_LIST = 4 << 20;
/** A place that sends nothing for so long is not waited for any more, in milliseconds. */
const QUIET = 30 * 1000;

/** An error for the log, with what a person reads of it: short, and with its line in web/refusals.js. */
const fail = (why, said) => Object.assign(Error(why), { said });
const AWAY = "The place with the newer versions does not answer now. Try again later.";
const WRONG = "What came is no whole version of this editor. It was thrown away, and nothing changed.";
/** What a person reads when something went wrong here. */
export function saidOf(error) {
	if (error.code === "ENOSPC") return "The disk is full.";
	if (["EACCES", "EPERM", "EROFS"].includes(error.code)) return "The folder of the editor can't be written to.";
	return error.said ?? (/^(?:E[A-Z]+|UNKNOWN)$/.test(error.code) ? `This did not work: ${error.code}` : WRONG);
}
export const SYSTEM = `${process.platform}-${process.arch}`;

async function sumOf(path) {
	const hash = createHash("sha256");
	for await (const part of createReadStream(path)) hash.update(part);
	return hash.digest("hex");
}

/** Lines for a person, in both languages, or none. */
const newsOf = (news) => Object.fromEntries(["en", "id"].map((lang) => [lang, (Array.isArray(news?.[lang]) ? news[lang] : []).filter((line) => typeof line === "string").slice(0, 3).map((line) => line.slice(0, 200))]));

/**
 * What the signed list says, or an error that says why it doesn't count. Nothing of it is looked at before the
 * signature is right.
 */
export function readNewest(bytes, signature, { key, system = SYSTEM, starter = 1 }) {
	const known = createPublicKey({ key: Buffer.from(key, "base64"), format: "der", type: "spki" });
	if (known.asymmetricKeyType !== "ed25519" || !verify(null, bytes, known, Buffer.from(signature, "base64"))) throw Error("the signature is not ours");
	const said = JSON.parse(Buffer.from(bytes).toString("utf8"));
	if (said.v !== 1) throw Error(`the list has format ${said.v}, and 1 is read`);
	if (said.system !== system) throw Error(`it is for ${said.system}, and this is ${system}`);
	if (!isId(said.id)) throw Error("it has no name that a version may have");
	if (!Number.isSafeInteger(said.format) || said.format < 1) throw Error("it does not say its format of projects");
	if (!Number.isSafeInteger(said.starter) || said.starter > starter) throw fail("it needs a newer setup", "There is a newer version, but it does not come by itself. Get its installer and open it.");
	const archives = Array.isArray(said.archives) ? said.archives : [];
	const all = archives.flatMap((one) => (Array.isArray(one?.files) ? one.files : [null]));
	const files = Object.fromEntries(all.filter(Array.isArray).map(([path, size, sum]) => [path, [size, sum]]));
	if (!isList(files) || Object.keys(files).length !== all.length) throw Error("its list names a file that no version may have, or one twice");
	if (!archives.every(({ bytes: size, sha256 }) => Number.isSafeInteger(size) && size > 0 && /^[0-9a-f]{64}$/.test(sha256))) throw Error("it does not say how large its archives are");
	if (!files[NODE] || !files["blood/app/app.js"]) throw Error("it is no whole version");
	return { id: said.id, format: said.format, news: newsOf(said.news), archives: archives.map(({ bytes: size, sha256, files: some }) => ({ bytes: size, sha256, files: some })), files };
}

export class Updates {
	#timer = null;
	#looking = null;
	/** The signature of the last list that there was nothing more to do for, with the version it names. */
	#done = null;
	#ends = new AbortController();
	#tidying = null;
	/** The version that is being fetched: `{ id, bytes, of }`, or null. */
	comes = null;
	/** The version the person pressed for, while it waits for what is under way: it stays. */
	taking = null;
	/** What this editor does last in `versions`: one thing after the other. */
	#work = Promise.resolve();
	/** The names of the system that say that this version runs. */
	#runs = null;

	/**
	 * `id` is the version that runs, `source` what `updates.json` of the program says or null, `data` the folder of the
	 * person's data. `spare`: how much stays free on the disk. `quiet`: how long the place with the
	 * newer versions may send nothing.
	 */
	constructor({ shelf, id, source, data, say = console.log, system = SYSTEM, spare = SPARE, quiet = QUIET }) {
		Object.assign(this, { shelf, id, source, data, say, system, spare, quiet });
	}

	/** Those of the version this file is in, or null when it is in none: started from its sources. */
	static of({ data, say }) {
		const folder = fileURLToPath(new URL("../../", import.meta.url));
		const id = madeIn(folder)?.id;
		if (!id) return null;
		const at = fileURLToPath(new URL("../updates.json", import.meta.url));
		return new Updates({ shelf: new Shelf(dirname(dirname(folder.replace(/[\\/]+$/, "")))), id, source: existsSync(at) ? JSON.parse(readFileSync(at, "utf8")) : null, data, say });
	}

	get #file() {
		return join(this.data, "updates.json");
	}

	/** Whether it may look. Nothing said, or a file that can't be read: it may. */
	async isOn() {
		try {
			return JSON.parse(await readFile(this.#file, "utf8")).on !== false;
		} catch {
			return true;
		}
	}

	async turn(on) {
		await writeFile(`${this.#file}.part`, `${JSON.stringify({ on })}\n`);
		await renameSoon(`${this.#file}.part`, this.#file);
	}

	/** The version that waits to be taken, or null. */
	waits() {
		const current = this.shelf.current();
		return this.source && current ? waiting(current, this.shelf.whole()) : null;
	}

	/** The same with what is new in it, `{ id, news }`, for the page. */
	offer() {
		const id = this.waits();
		return id && { id, news: madeIn(this.shelf.at(id))?.news ?? {} };
	}

	/** The version to go back to, `{ id, newer }`, or null. `newer`: the person went back from it, and may go on with it. */
	back() {
		const { before } = this.shelf.current() ?? {};
		return this.source && before && before !== this.id && this.shelf.whole().includes(before) ? { id: before, newer: numberOf(before) > numberOf(this.id) } : null;
	}

	/** What starts the editor: `[program, starter]`. */
	get starter() {
		return [join(this.shelf.home, "app", NODE), join(this.shelf.home, "app", "start.js")];
	}

	/** Writes down that another version starts from now on. */
	change(id) {
		this.shelf.say(changedTo(this.shelf.current(), id));
	}

	/** Called when a version came that waits to be taken. */
	here = () => {};

	/** Looks a while after the start, and from time to time after that. */
	start({ first = FIRST, every = EVERY, tidy = TIDY } = {}) {
		this.#runs = this.#hold();
		const next = (wait) => {
			this.#timer = setTimeout(async () => {
				await this.look();
				if (!this.#ends.signal.aborted) next(every);
			}, wait);
			this.#timer.unref();
		};
		this.#tidying = setTimeout(() => this.tidy().catch((error) => this.say(`Old versions could not be looked at: ${error.message}.`)), tidy);
		this.#tidying.unref();
		if (this.source) next(first);
	}

	async close() {
		clearTimeout(this.#timer);
		clearTimeout(this.#tidying);
		this.#ends.abort(Error("the editor ends"));
		await this.#looking;
		await this.#work;
		await (await this.#runs)?.letGo();
	}

	/** Tells other editors of the same program, with other data, that this version runs. */
	async #hold() {
		for (const place of PLACES) {
			const guard = await alone(this.shelf.at(this.id), place);
			if (guard) return guard;
		}
		return null;
	}

	/** Whether an editor runs a version. */
	async #isRunning(id) {
		for (const place of PLACES) {
			const guard = await alone(this.shelf.at(id), place);
			if (!guard) return true;
			await guard.letGo();
		}
		return false;
	}

	/**
	 * Looks now. Resolves when what there is lies there, or with why not, for a person: the log has it more closely. One
	 * look at a time.
	 * `asked`: the person wants it, also when looking is switched off.
	 */
	look({ asked = false } = {}) {
		this.#looking ??= this.#isIt(asked)
			.then((why) => why ?? null)
			.catch((error) => {
				this.say(`No update: ${error.code === "ENOSPC" ? "the disk is full" : (error.cause?.code ?? error.message)}.`);
				return saidOf(error);
			})
			.finally(() => (this.#looking = null));
		return this.#looking;
	}

	async #isIt(asked) {
		if (!this.source || !(asked || (await this.isOn()))) return;
		const list = new URL(this.source.url);
		const signature = (await this.#get(new URL(`${list.pathname}.sig`, list), 1000)).toString("latin1").trim();
		if (signature === this.#done?.signature && !this.#lacks(this.#done.id)) return this.#leftOut(this.#done.id);
		const newest = readNewest(await this.#get(list, LARGEST_LIST), signature, { key: this.source.key, system: this.system, starter: this.#starter() });
		const current = this.shelf.current();
		if (!current) throw Error("there is no word on which version runs");
		// For a person the one that runs is the newest then.
		if (numberOf(newest.id) < numberOf(current.now)) return void this.say(`No update: ${newest.id} is older than ${current.now}.`);
		if (this.#lacks(newest.id)) {
			await this.#alone(async () => {
				await this.#bring(newest, list);
				// An editor that is open for weeks would gather every version that came meanwhile.
				await this.#sweep().catch((error) => this.say(`Old versions could not be looked at: ${error.message}.`));
			});
			this.here();
		}
		this.#done = { signature, id: newest.id };
		return this.#leftOut(newest.id);
	}

	/** Why the newest version is not offered, for a person, when it is another one than that which runs or waits. */
	#leftOut(id) {
		const current = this.shelf.current();
		// Another editor of this program, with other data, has changed already.
		if (current && numberOf(current.now) > numberOf(this.id)) return "A newer version is on this computer already. It starts the next time you open the editor.";
		if (!current || numberOf(id) <= numberOf(current.now) || isWanted(id, current)) return null;
		if (numberOf(id) <= (current.left ?? 0)) return "There is nothing newer than the version you went back from.";
		return "The newest version did not start on this computer. The next one is offered again.";
	}

	/** Whether a version is wanted and not here, also when it was and somebody took its folder away. */
	#lacks(id) {
		const current = this.shelf.current();
		return !!current && isWanted(id, current) && !this.shelf.whole().includes(id);
	}

	/** Which starter this program has: a version may need a newer one, which only a setup brings. */
	#starter() {
		try {
			return JSON.parse(readFileSync(join(this.shelf.home, "app", "package.json"), "utf8")).starter ?? 1;
		} catch {
			return 1;
		}
	}

	/** One editor at a time works in `versions`: another person's data may have one of the same program. */
	#alone(work) {
		const done = this.#work.then(async () => {
			const guard = await alone(this.shelf.folder);
			if (!guard) throw fail("another editor is at it", "Another editor on this computer is fetching it. Try again in a while.");
			try {
				return await work();
			} finally {
				await guard.letGo();
			}
		});
		this.#work = done.catch(() => {});
		return done;
	}

	/** What lies at an address, part by part, as long as something comes. `limit`: how long all of it may take. */
	async *#ask(url, limit) {
		const silence = new AbortController();
		const wait = () => setTimeout(() => silence.abort(Error(`${url.host} sends nothing`)), this.quiet);
		let timer = wait();
		try {
			const answer = await fetch(url, { cache: "no-store", signal: AbortSignal.any([this.#ends.signal, silence.signal, AbortSignal.timeout(limit)]) });
			if (!answer.ok) throw Error(`${url.host} answered ${answer.status}`);
			for await (const part of answer.body) {
				clearTimeout(timer);
				yield part;
				timer = wait();
			}
		} catch (error) {
			throw fail(error.cause?.code ?? error.message, AWAY);
		} finally {
			clearTimeout(timer);
		}
	}

	/** A small file as bytes. */
	async #get(url, largest) {
		const parts = [];
		let size = 0;
		for await (const part of this.#ask(url, 10 * this.quiet)) {
			if ((size += part.length) > largest) throw Error(`${url.host} sent too much`);
			parts.push(part);
		}
		return Buffer.concat(parts);
	}

	/** Where the present version has a file. */
	#mine(path) {
		return path === NODE ? this.shelf.nodeOf(this.id) : this.shelf.at(this.id, path);
	}

	/** Whether the present version has every file of an archive, as the list says it. */
	async #has({ files }) {
		for (const [path, size] of files) if (lstatSync(this.#mine(path), { throwIfNoEntry: false })?.size !== size) return false;
		for (const [path, , sum] of files) if ((await sumOf(this.#mine(path))) !== sum) return false;
		return true;
	}

	/** Puts the version beside the present one. */
	async #bring({ id, format, news, archives, files }, list) {
		const { shelf } = this;
		const draft = `.new-${id}`;
		this.#clean();
		const missing = [];
		const here = [];
		for (const archive of archives) ((await this.#has(archive)) ? here : missing).push(archive);
		const needed = missing.reduce((sum, { bytes, files: some }) => sum + bytes + some.reduce((all, [, size]) => all + size, 0), 0);
		const { bavail, bsize } = await statfs(shelf.folder);
		if (bavail * bsize < needed + this.spare) {
			const room = Math.ceil((needed + this.spare) / 1e6);
			throw fail(`the disk has too little room: ${room} MB are needed`, `The newer version needs ${room} MB of free room on the disk.`);
		}
		this.comes = { id, bytes: 0, of: missing.reduce((sum, { bytes }) => sum + bytes, 0) };
		this.say(`Fetching version ${id}, ${(this.comes.of / 1e6).toFixed(1)} MB.`);
		try {
			for (const archive of missing) await this.#fetch(archive, list);
			fault("fetched");
			await mkdir(shelf.at(draft));
			// First, so that a next start knows what may be deleted here.
			await disk.write(shelf.at(draft, "made.json"), Buffer.from(`${JSON.stringify({ v: 1, id, format, news, files })}\n`));
			const folders = new Set(Object.keys(files).map((path) => dirname(path)));
			for (const folder of folders) await mkdir(shelf.at(draft, folder), { recursive: true });
			for (const archive of missing) await this.#unpack(archive, draft);
			fault("unpacked");
			for (const { files: some } of here) for (const [path] of some) await this.#name(this.#mine(path), shelf.at(draft, path));
			await this.#check(draft, files);
			for (const folder of folders) for (let one = folder; one !== "."; one = dirname(one)) syncFolder(shelf.at(draft, one));
			syncFolder(shelf.at(draft));
			this.#ends.signal.throwIfAborted();
			fault("checked");
			await renameSoon(shelf.at(draft), shelf.at(id));
			syncFolder(shelf.folder);
			fault("named");
			this.say(`Version ${id} is here.`);
		} finally {
			this.comes = null;
			this.#clean();
		}
	}

	/** Takes away what a fetching left. Only who is alone in the folder may. */
	#clean() {
		const { shelf } = this;
		shelf.clear(shelf.leftovers(), this.say);
		for (const name of shelf.fetched())
			try {
				unlinkSync(shelf.at(name));
			} catch (error) {
				// A virus scanner may read in it just now. What came is there all the same, and the next time takes this away.
				this.say(`What was fetched stays for now: ${error.code}.`);
			}
	}

	#archive({ sha256 }) {
		return this.shelf.at(`.get-${sha256}`);
	}

	async #fetch(archive, list) {
		const file = await open(this.#archive(archive), "wx");
		try {
			const hash = createHash("sha256");
			let size = 0;
			for await (const part of this.#ask(new URL(`${archive.sha256}.br`, list), EVERY)) {
				if ((size += part.length) > archive.bytes) throw Error("an archive is larger than the list says");
				hash.update(part);
				await file.writeFile(part);
				this.comes.bytes += part.length;
				fault("fetch-half");
			}
			if (size !== archive.bytes || hash.digest("hex") !== archive.sha256) throw Error("an archive is not the one of the list");
			await file.sync();
		} finally {
			await file.close();
		}
	}

	/** Cuts an archive into its files. Each is new, and has to be the one of the list. */
	async #unpack(archive, draft) {
		const { files } = archive;
		let next = 0;
		let now = null;
		const turn = async () => {
			// The next file that has something in it, after those that are empty.
			for (; !now && next < files.length; next += 1) {
				const [path, size, sum] = files[next];
				now = { path, left: size, sum, hash: createHash("sha256"), file: await open(this.shelf.at(draft, path), "wx", path === NODE ? 0o755 : 0o644) };
				if (!size) await over();
			}
		};
		const over = async () => {
			await now.file.sync();
			await now.file.close();
			if (now.hash.digest("hex") !== now.sum) throw Error(`${now.path} is not the one of the list`);
			now = null;
		};
		// No `pipeline`: what goes wrong in here would come out of it as "aborted".
		const packed = createReadStream(this.#archive(archive));
		const parts = createBrotliDecompress();
		packed.on("error", (error) => parts.destroy(error)).pipe(parts);
		try {
			for await (let part of parts) {
				while (part.length) {
					await turn();
					if (!now) throw Error("there is more in an archive than the list says");
					const some = part.subarray(0, now.left);
					now.hash.update(some);
					await now.file.writeFile(some);
					fault("unpack-half");
					now.left -= some.length;
					part = part.subarray(some.length);
					if (!now.left) await over();
				}
			}
			await turn();
			if (now) throw Error("there is less in an archive than the list says");
		} catch (error) {
			if (now) await now.file.close().catch(() => {});
			throw error;
		} finally {
			packed.destroy();
			if (!packed.closed) await new Promise((done) => packed.once("close", done));
		}
	}

	/** A second name for a file that is there, or a copy where the disk has no such names. */
	async #name(from, to) {
		try {
			await link(from, to);
		} catch (error) {
			if (error.code === "EEXIST") throw error;
			await copyFile(from, to, constants.COPYFILE_EXCL);
			const file = await open(to, "r+");
			await file.sync().finally(() => file.close());
		}
	}

	/** Every file as it lies on the disk against the list: none is missing, none is more, none is a link. */
	async #check(draft, files) {
		const stranger = this.shelf.stranger(draft);
		if (stranger) throw Error(`${stranger} is not in the list`);
		for (const [path, [size, sum]] of Object.entries(files)) {
			const at = this.shelf.at(draft, path);
			const about = lstatSync(at, { throwIfNoEntry: false });
			if (!about?.isFile() || about.size !== size || (await sumOf(at)) !== sum) throw Error(`${path} is not the one of the list`);
		}
	}

	/**
	 * Deletes what an update that was cut off left, and the versions nobody needs any more. The window of the version that
	 * runs takes the place of another one.
	 */
	async tidy() {
		await this.#alone(async () => {
			this.#clean();
			const current = this.shelf.current();
			if (current?.now === this.id && current.good)
				try {
					if (putWindow(this.shelf, this.id)) this.say("The window of this version is in its place, and opens the next time.");
				} catch (error) {
					this.say(`The window of this version could not be put in its place: ${error.message}.`);
				}
			await this.#sweep();
		});
	}

	/** Deletes the versions nobody needs any more. Only who is alone in the folder may. */
	async #sweep() {
		const old = mayGo(this.shelf.current(), this.shelf.whole(), { offers: !!this.source, running: [this.id, this.taking] });
		for (const id of old) if (!(await this.#isRunning(id))) this.shelf.clear([id], this.say);
	}
}
