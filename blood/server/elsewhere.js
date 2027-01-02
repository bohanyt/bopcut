// The files that a project plays from another disk, and bringing them into its own folder: an external disk may be
// unplugged, and what the editor before this one deletes there is gone here (older.js). Who asks for it gets a copy of
// each, one after the other, while everybody works on. Where they come from is only read.
//
// A file that is here counts as soon as it is here: the bin names the copy, and the others are played where they are. So
// nothing is lost when the copying is stopped, the disk is pulled or the computer goes off in the middle of it.

import { open, readdir, readFile, rm, stat, statfs, utimes } from "node:fs/promises";
import { basename, isAbsolute } from "node:path";
import { Refusal } from "./refusal.js";
import { SPARE, stampOf, unedited } from "./takeover.js";

const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
/** So many bytes are read at once. */
const PIECE = 4 << 20;
/** A file that is written meanwhile is copied again so often. */
const TRIES = 3;
/** Who watches hears of it at most once in so many milliseconds. */
const OFTEN = 300;
const slashes = (path) => path.replaceAll("\\", "/");
/** A size for a person: "340 MB", "3.2 GB". */
const sized = (bytes) => (bytes < 1e9 ? `${Math.ceil(bytes / 1e6)} MB` : `${(bytes / 1e9).toFixed(1)} GB`);

export class Elsewhere {
	#agents;
	#room;
	/** What of each bin lies outside of its project, as long as the bin is the same: `{ stamp, files }`. */
	#known = new Map();
	/** What is being copied or waits for it, by project. */
	#jobs = new Map();
	/** Why the last copying of a project did not bring all. */
	#whys = new Map();
	/** One project after the other: two at once take longer than one after the other on most disks. */
	#line = Promise.resolve();

	/** `room(folder)` answers the free bytes of its disk. */
	constructor(agents, { room = (folder) => statfs(folder).then(({ bavail, bsize }) => bavail * bsize) } = {}) {
		this.#agents = agents;
		this.#room = room;
	}

	#folderOf(project) {
		if (!ID.test(String(project))) throw new Refusal("gone", "There is no such project.");
		return `${this.#agents.rooms.root}/${project}`;
	}

	/** The files of a bin that lie outside of the project's folder, each place once: `[{ path, name, bytes }]`. */
	async #outsideOf(project) {
		const folder = this.#folderOf(project);
		const path = `${folder}/kept/media.json`;
		const about = await stat(path).catch(() => null);
		if (!about) return [];
		const stamp = stampOf(about);
		if (this.#known.get(project)?.stamp !== stamp) {
			const { files } = JSON.parse(await readFile(path, "utf8")) ?? {};
			const out = new Map();
			for (const { path, name, copied, bytes } of Array.isArray(files) ? files : []) if (!copied && typeof path === "string" && isAbsolute(path) && !slashes(path).startsWith(`${slashes(folder)}/`)) out.set(path, { path, name: String(name ?? basename(path)), bytes });
			this.#known.set(project, { stamp, files: [...out.values()] });
		}
		return this.#known.get(project).files;
	}

	/** Those of them that lie on another disk, or that the editor before this one may delete, and that are there now. */
	async #there(project) {
		const all = await this.#outsideOf(project);
		if (!all.length) return [];
		const { dev } = await stat(this.#folderOf(project));
		const out = [];
		for (const one of all) {
			const about = await stat(one.path).catch(() => null);
			if (about?.isFile() && (about.dev !== dev || this.#agents.files.isUsed(one.path))) out.push({ ...one, size: about.size });
		}
		return out;
	}

	/** Whether something is being copied or waits for it: the end of the editor would cut it off, and nobody begins it again. */
	get isBusy() {
		return this.#jobs.size > 0;
	}

	/** How far a copying is: `{ files, bytes, done, copied }`, `done` files and `copied` bytes of them. With `waits` another project comes first. */
	#farOf({ files, bytes, done, copied, began }) {
		return { files, bytes, done, copied, ...(!began && { waits: true }) };
	}

	/**
	 * What of a project lies on another disk and could come here: `{ files, bytes, came, copying, why }`. `came`: some of it
	 * lies in a folder of the editor before this one, which the person never opened here. `copying` is there while it is
	 * copied, and `why` says what went wrong the last time.
	 */
	async of(project) {
		const job = this.#jobs.get(project);
		const there = await this.#there(project);
		const why = this.#whys.get(project);
		return {
			files: there.length,
			bytes: there.reduce((sum, { size }) => sum + size, 0),
			...(there.some(({ path }) => this.#agents.files.isUsed(path)) && { came: true }),
			...(job && { copying: this.#farOf(job) }),
			...(why && !job && { why }),
		};
	}

	/** The same of all projects that have something of the editor before this one on another disk, or are being copied: by their ids. */
	async all() {
		const out = {};
		if (!this.#agents.files.hasUsed && !this.#jobs.size) return out;
		const ids = (await readdir(this.#agents.rooms.root).catch(() => [])).filter((name) => ID.test(name));
		await Promise.all(
			ids.map(async (id) => {
				const now = await this.of(id).catch(() => null);
				if (now?.came || now?.copying) out[id] = now;
			}),
		);
		return out;
	}

	/**
	 * Begins to copy the files of a project into its folder, and answers as `of` does. It is refused when they don't fit. One
	 * that is being copied goes on.
	 */
	async start(project) {
		if (!(await this.#agents.rooms.list()).includes(project)) throw new Refusal("gone", "There is no such project.");
		if (this.#jobs.has(project)) return this.of(project);
		const job = { files: 0, bytes: 0, done: 0, copied: 0, began: false, end: new AbortController(), hearers: new Set(), told: 0 };
		job.over = new Promise((done) => (job.finish = done));
		// Two presses at once are one.
		this.#jobs.set(project, job);
		this.#whys.delete(project);
		try {
			job.all = await this.#there(project);
			Object.assign(job, { files: job.all.length, bytes: job.all.reduce((sum, { size }) => sum + size, 0) });
			const waits = [...this.#jobs.values()].reduce((sum, { bytes, copied }) => sum + bytes - copied, 0);
			const free = Math.max(0, (await this.#room(this.#agents.rooms.root)) - SPARE);
			if (job.files && waits > free) throw new Refusal("full", `There is not enough room on the disk. These files take ${sized(job.bytes)}, and ${sized(free)} is free.`);
		} catch (error) {
			this.#leave(project, job);
			throw error;
		}
		if (!job.files) this.#leave(project, job);
		else this.#line = this.#line.then(() => this.#run(project, job));
		return this.of(project);
	}

	/** Stops it. What is here already stays, and half a file goes. */
	async stop(project) {
		const job = this.#jobs.get(project);
		if (!job) return;
		job.end.abort();
		// One that waits for another project has nothing to put away.
		if (!job.began) this.#leave(project, job);
		await job.over;
	}

	async close() {
		await Promise.all([...this.#jobs.keys()].map((project) => this.stop(project)));
	}

	/** Calls `hear(far)` as it goes on, until it is over: then the answer comes, as `of`. `signal` ends it before. */
	async follow(project, hear, signal) {
		const job = this.#jobs.get(project);
		if (job) {
			const left = new Promise((done) => signal?.addEventListener("abort", done, { once: true }));
			const one = () => hear(this.#farOf(job));
			job.hearers.add(one);
			one();
			await Promise.race([job.over, left]);
			job.hearers.delete(one);
		}
		return this.of(project);
	}

	#tell(job, isNow = false) {
		if (!isNow && Date.now() - job.told < OFTEN) return;
		job.told = Date.now();
		for (const hear of job.hearers) hear();
	}

	#leave(project, job) {
		if (this.#jobs.get(project) === job) this.#jobs.delete(project);
		job.finish();
	}

	async #run(project, job) {
		const { signal } = job.end;
		job.began = true;
		for (const one of job.all) {
			if (signal.aborted) break;
			const before = job.copied;
			try {
				await this.#bring(project, one, job);
				job.done += 1;
			} catch (error) {
				job.copied = before;
				job.bytes -= one.size;
				if (signal.aborted) break;
				const why = error?.name === "Refusal" ? error.message : error?.code === "ENOSPC" ? "The disk is full." : `This did not work: ${error?.code ?? error?.message ?? error}`;
				if (!this.#whys.has(project)) this.#whys.set(project, why);
				// Another file may be there, or not be written just now. A disk that is full stays full.
				if (error?.name !== "Refusal") break;
			}
			this.#tell(job, true);
		}
		this.#leave(project, job);
	}

	/** Copies one file, `{ path, name, bytes, size }` of `#there`, and has the bin name the copy. */
	async #bring(project, one, job) {
		const { files } = this.#agents;
		const gone = () => new Refusal("missing", `"${one.name}" can't be read now. Is its disk connected?`);
		const read = (work) => work.catch((error) => Promise.reject(error?.name === "AbortError" ? error : gone()));
		const from = await read(files.find(project, one.path));
		const began = job.copied;
		for (let n = 1; ; n += 1) {
			const before = await read(stat(from));
			const part = await files.place(project);
			try {
				await this.#copy(from, part, job, read);
				const isSame = stampOf(await read(stat(from))) === stampOf(before);
				if (isSame && (await stat(part)).size === before.size) {
					// By its time a newer one of the older editor is known from it (takeover.js).
					await utimes(part, before.atime, before.mtime).catch(() => {});
					return await this.#settle(project, one, { from, part, size: before.size });
				}
			} finally {
				// It has another name when all went well.
				await rm(part, { force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
			}
			job.copied = began;
			if (n === TRIES) throw new Refusal("again", `"${one.name}" is being written right now. Try again in a moment.`);
		}
	}

	async #copy(from, part, job, read) {
		const { signal } = job.end;
		const source = await read(open(from));
		try {
			const target = await open(part, "wx");
			try {
				const piece = Buffer.allocUnsafe(PIECE);
				for (;;) {
					signal.throwIfAborted();
					const { bytesRead } = await read(source.read(piece, 0, PIECE, null));
					if (!bytesRead) break;
					for (let at = 0; at < bytesRead; ) at += (await target.write(piece, at, bytesRead - at)).bytesWritten;
					job.copied += bytesRead;
					this.#tell(job);
				}
				// The bin names it next: it has to be there also when the computer goes off now.
				await target.sync();
			} finally {
				await target.close();
			}
		} finally {
			await source.close().catch(() => {});
		}
	}

	async #settle(project, one, { from, part, size }) {
		const { files, outside, rooms, small } = this.#agents;
		// It keeps its name, so that the project counts as edited by nobody (`isEdited`).
		const wanted = basename(one.path);
		const taken = new Set((await files.copies(project)).map((name) => name.toLowerCase()));
		let name = wanted;
		for (let n = 2; taken.has(name.toLowerCase()); n += 1) name = wanted.replace(/(\.[^.]*)?$/, (ending) => ` (${n})${ending}`);
		const to = await files.settle(project, part, name);
		// Its small copy is called after the place.
		await small?.moved(from, to);
		// Another file than the one that was brought in once.
		const isOther = one.bytes !== undefined && one.bytes !== size;
		const { unread: _, ...facts } = isOther ? await files.facts(to).catch(() => ({})) : {};
		let isTaken = false;
		await unedited(this.#folderOf(project), () => {
			const bin = outside.kept(project, "media");
			const list = (bin?.files ?? []).map((file) => {
				if (file.path !== one.path || file.copied) return file;
				isTaken = true;
				return { ...file, ...facts, bytes: size, path: to, copied: true };
			});
			if (isTaken) outside.setKept(project, "media", { ...bin, files: list });
			return isTaken && (isOther || one.bytes === undefined || name !== wanted);
		});
		// It was taken out of the project meanwhile, or found at another place.
		if (!isTaken) return files.drop(project, to);
		rooms.tell(project, { e: "files" });
	}
}
