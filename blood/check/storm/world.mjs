// What a storm goes on in: the editor's server in a process of its own on a small disk, Chrome with the person's
// profile, the page, a second tab, and a copy in this process that follows the log of the steps and judges each one.
import { execFileSync, fork } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeProject, Store } from "../../server/store.js";
import { Host } from "../../web/host/host.js";
import { httpLink } from "../../web/host/link.js";
import { toText } from "../../web/host/message.js";
import { compile } from "../../web/host/module.js";
import { Seat } from "../../web/host/seat.js";
import { chromeArgs, playwright } from "../lib/browser.mjs";
import { trapOnAMove } from "../lib/trap.mjs";
import { Judge } from "./judge.mjs";
import { FILES } from "./projects.mjs";

export const later = (ms) => new Promise((done) => setTimeout(done, ms));
/** Something the editor must never do. `kind` stays the same when the steps that lead there get fewer. */
export class Fault extends Error {
	constructor(kind, why) {
		super(why);
		this.kind = kind;
	}
}
/** What a step broke: the first place where two texts differ. */
export function apart(one, other) {
	const walk = (a, b, at) => {
		if (a === b) return "";
		if (typeof a !== "object" || typeof b !== "object" || !a || !b) return `${at}: ${JSON.stringify(a)?.slice(0, 120)} and ${JSON.stringify(b)?.slice(0, 120)}`;
		for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
			const found = walk(a[key], b[key], `${at}.${a[key]?.id ?? b[key]?.id ?? key}`);
			if (found) return found;
		}
		return "";
	};
	return walk(JSON.parse(one), JSON.parse(other), "") || "only the order or the spelling of the fields";
}

export class World {
	server = null;
	chrome = null;
	tabs = [];
	/** The tabs whose program ended: one that another tab opened shares it with that one. */
	fallen = new Set();
	shadow = null;
	id = "";
	/** What the page said that it should not have. */
	errors = [];
	/** Whether the storm itself broke something just now: then a failed request is no fault. */
	isRough = false;
	clock = 0;
	/** The files that were in a list once, and those a server left that ended just when it took them out. */
	listed = new Set();
	leftOver = new Set();
	/** Whether the page is one of a phone, with a finger in place of the mouse. */
	isPhone = false;
	/** How often the power failed. */
	cuts = 0;
	moves = 0;
	/** How many steps a writer had made when the project began to count anew. */
	counted = new Map();

	/** `modules` has core.wasm, reel.wasm and editor.wasm, `packages` mediabunny and three, `files` what makeFiles made. */
	constructor({ modules, packages, files, port = 4970, megabytes = 700, pictures, say = () => {} }) {
		Object.assign(this, { modules, packages, files, port, megabytes, pictures, say });
		this.home = mkdtempSync(join(tmpdir(), "storm-"));
		this.disk = join(this.home, "disk");
		mkdirSync(this.disk);
		this.data = join(this.disk, "editor");
	}

	// The disk ---------------------------------------------------------------------------------------

	/** A disk of its own where this computer lets us mount one: then it can be filled, and be read-only for a while. */
	mount() {
		try {
			const image = (this.image = join(this.home, "disk.img"));
			execFileSync("truncate", ["-s", `${this.megabytes}M`, image]);
			execFileSync("mkfs.ext4", ["-q", "-F", "-m", "0", image], { stdio: "ignore" });
			execFileSync("mount", ["-o", "loop", image, this.disk], { stdio: "ignore" });
			this.isMounted = true;
		} catch {
			this.isMounted = false;
		}
		return this.isMounted;
	}

	/** What the storm itself moved is on the disk: who does that waits for it, and a power cut before is not the editor's. */
	waitForDisk() {
		if (this.isMounted) execFileSync("sync", ["-f", this.disk]);
	}

	/** The person moves the folder with everything to another place, or works with a copy of it from here on. The server is not there then. */
	move(isCopy) {
		const from = this.data;
		this.data = join(this.disk, `editor ${(this.moves += 1)}`);
		if (isCopy) cpSync(from, this.data, { recursive: true, preserveTimestamps: true });
		else renameSync(from, this.data);
		this.waitForDisk();
		// The one before is thrown away the next time.
		if (this.older) rmSync(this.older, { recursive: true, force: true });
		this.older = isCopy ? from : null;
	}

	/** Fills the disk to the last block, or makes room again. */
	fill(isFull) {
		const ballast = join(this.disk, "ballast");
		rmSync(ballast, { force: true });
		if (!isFull) return;
		const { bavail, bsize } = statfsSync(this.disk);
		try {
			execFileSync("fallocate", ["-l", String(bavail * bsize - 65536), ballast], { stdio: "ignore" });
		} catch {
			// What is left is written below.
		}
		for (const block of ["64k", "4k"])
			try {
				execFileSync("dd", ["if=/dev/zero", `of=${ballast}`, `bs=${block}`, "oflag=append", "conv=notrunc"], { stdio: "ignore" });
			} catch {
				// It is full now.
			}
	}

	/** Lets nobody write, or everybody again. False when a file was just being written: then nothing changed. */
	async readOnly(is) {
		for (let tries = 0; tries < 40; tries += 1) {
			try {
				execFileSync("mount", ["-o", `remount,${is ? "ro" : "rw"}`, this.disk], { stdio: "ignore" });
				return true;
			} catch {
				await later(25);
			}
		}
		if (!is) throw Error("the disk can't be written to any more");
		return false;
	}

	/**
	 * The power fails: whatever the disk was not asked to keep is gone, as after a real one (ext4 can do that). A disk that
	 * is no own one only loses the server.
	 */
	async cutPower() {
		this.isRough = true;
		if (this.isMounted)
			try {
				// EXT4_IOC_SHUTDOWN, without writing down what the journal has in memory.
				execFileSync("perl", ["-e", 'open(F, "<", $ARGV[0]) or exit 1; my $how = pack("L", 2); ioctl(F, 0x8004587d, $how) or exit 1;', this.disk], { stdio: "ignore" });
			} catch {
				await this.killServer();
				return;
			}
		await this.killServer();
		if (!this.isMounted) return;
		execFileSync("umount", ["-l", this.disk]);
		// The browser may hold on to the one that is dead, and would get it back: a copy of it is the disk from here on.
		const dead = this.image;
		this.image = join(this.home, `disk-${(this.cuts += 1)}.img`);
		execFileSync("cp", ["--sparse=always", dead, this.image]);
		rmSync(dead);
		execFileSync("mount", ["-o", "loop", this.image, this.disk], { stdio: "ignore" });
	}

	// The server -------------------------------------------------------------------------------------

	get at() {
		return `http://127.0.0.1:${this.port}`;
	}

	/** With `killAfter` it dies when it has written so many bytes, maybe while it starts, and is started once more. */
	async startServer({ killAfter } = {}) {
		for (let tries = 0; ; tries += 1) {
			const child = fork(fileURLToPath(new URL("./server.mjs", import.meta.url)), [this.data, String(this.port), this.modules], { env: { ...process.env, PACKAGES: this.packages, STORM_CLOCK: String(this.clock), ...(killAfter !== undefined && !tries && { STORM_KILL: String(killAfter) }) }, stdio: ["ignore", "pipe", "pipe", "ipc"] });
			let said = "";
			for (const out of [child.stdout, child.stderr]) out.on("data", (text) => (said = (said + text).slice(-3000)));
			child.said = () => said;
			child.gone = new Promise((done) => child.once("exit", (code, signal) => ((child.isGone = true), done({ code, signal }))));
			const up = await Promise.race([new Promise((done) => child.once("message", () => done(true))), child.gone.then(() => false), later(30000).then(() => false)]);
			if (up) return void (this.server = child);
			if (child.isGone && /EADDRINUSE|runs already|is taken/.test(said)) await later(300);
			child.kill("SIGKILL");
			if (tries === 3) throw new Fault("the server does not start", said.slice(-600));
		}
	}

	tellServer(message) {
		if (this.server && !this.server.isGone && this.server.connected) this.server.send(message, () => {});
	}

	/** Whether no server answers now: it is gone, or stands still. */
	get isAway() {
		return !this.server || this.server.isGone || !!this.server.isFrozen;
	}

	freeze(is) {
		if (!this.server || this.server.isGone) return;
		this.server.isFrozen = is;
		process.kill(this.server.pid, is ? "SIGSTOP" : "SIGCONT");
	}

	async killServer() {
		this.isRough = true;
		this.server.kill("SIGKILL");
		await this.server.gone;
	}

	async stopServer() {
		this.isRough = true;
		this.tellServer({ stop: true });
		if (!(await Promise.race([this.server.gone, later(15000)]))) throw new Fault("the server does not end", this.server.said().slice(-600));
	}

	// The browser ------------------------------------------------------------------------------------

	async startBrowser() {
		const { chromium } = await playwright();
		mkdirSync(this.pictures, { recursive: true });
		this.profile = join(this.home, "profile");
		// A page that is left waits as it is for the way back, as in everybody's Chrome: the driver switches that off.
		for (let tries = 0; ; tries += 1)
			try {
				this.chrome = await chromium.launchPersistentContext(this.profile, { channel: "chrome", headless: true, ignoreDefaultArgs: ["--disable-back-forward-cache"], args: [...chromeArgs(this.pictures), "--disable-session-crashed-bubble"], ...(this.isPhone ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 800 } }), colorScheme: "dark", locale: "en-US", permissions: ["clipboard-read", "clipboard-write", "microphone"] });
				break;
			} catch (error) {
				// What the killed one left in its folder takes a moment to go.
				if (tries === 4) throw error;
				await later(300);
			}
		await this.chrome.addInitScript(trapOnAMove);
		await this.chrome.addInitScript(
			([style, off]) => {
				// The looks don't matter here: the picture is drawn without a graphics card's help.
				Object.defineProperty(navigator, "gpu", { value: undefined });
				window.plainPreview = true;
				window.showSaveFilePicker = undefined;
				if (origin !== "null" && !localStorage.getItem("editor.settings")) localStorage.setItem("editor.settings", JSON.stringify({ style, lang: "en", upper: 0, bin: 0, settings: 0, given: [], taken: [] }));
				const Real = Date;
				window.stormClock = Number(sessionStorage.getItem("storm.clock") ?? off);
				window.Date = class Date extends Real {
					constructor(...given) {
						super(...(given.length ? given : [Real.now() + window.stormClock]));
					}
					static now() {
						return Real.now() + window.stormClock;
					}
				};
			},
			[this.style ?? "plain", 0],
		);
	}

	/** Ends every process of this browser at once, as when the computer runs out of memory. */
	async killBrowser() {
		const own = `--user-data-dir=${this.profile}`;
		for (const pid of readdirSync("/proc").filter((name) => /^\d+$/.test(name))) {
			let line = "";
			try {
				line = readFileSync(`/proc/${pid}/cmdline`, "utf8");
			} catch {
				continue;
			}
			if (line.split("\0").includes(own)) process.kill(Number(pid), "SIGKILL");
		}
		await Promise.race([this.chrome.close().catch(() => {}), later(3000)]);
		for (const name of ["SingletonLock", "SingletonCookie", "SingletonSocket"]) rmSync(join(this.profile, name), { force: true });
		this.tabs = [];
	}

	/** Opens the project in a tab: in this one, or in a new one. */
	async openTab(n = 0) {
		const tab = await this.chrome.newPage();
		this.tabs[n] = tab;
		this.watch(tab);
		await this.goTo(tab);
		return tab;
	}

	/** Hears what a tab says that it should not. */
	watch(tab) {
		tab.on("crash", () => void this.fallen.add(tab));
		tab.on("dialog", (dialog) => dialog.accept().catch(() => {}));
		tab.on("filechooser", () => {});
		tab.on("pageerror", (error) => this.errors.push(`${error.stack ?? error}`.slice(0, 600)));
		tab.on("console", (line) => {
			if (line.type() === "error" && !/Failed to load resource|Retrying failed fetch|WebSocket|ERR_|net::/.test(line.text())) this.errors.push(line.text().slice(0, 600));
		});
	}

	/** Takes a clip with the mouse and does not let go, or types and does not finish. */
	async holdSomething(tab, random) {
		await tab.bringToFront();
		const box = await tab.evaluate(() => {
			const surface = document.getElementById("surface").getBoundingClientRect();
			return [...document.querySelectorAll("#access button")].map((one) => ({ ...one.getBoundingClientRect().toJSON(), name: one.ariaLabel })).filter(({ name, x, y, width }) => / to \d+:/.test(name) && width > 10 && x + 5 < surface.right && x > surface.left && y > surface.top && y + 20 < surface.bottom);
		});
		if (!box.length) return;
		const { x, y, width, height } = random.pick(box);
		await tab.mouse.move(x + width / 2, y + height / 2);
		if (random.below(3) === 0) {
			await tab.mouse.dblclick(x + width / 2, y + height / 2);
			const field = tab.locator("#details textarea, #details input[type=text]").first();
			if (!(await field.isVisible().catch(() => false))) return;
			await field.click({ timeout: 1000 }).catch(() => {});
			await tab.keyboard.type("half a wo");
			return;
		}
		await tab.mouse.down();
		await tab.mouse.move(x + width / 2 + 90 * (random() - 0.5), y + height / 2, { steps: 4 });
	}

	get address() {
		return `${this.at}/web/?shared=${this.id}`;
	}

	async goTo(tab) {
		await tab.goto(this.address, { timeout: 20000 });
		await this.isOpen(tab);
	}

	/** Whether a tab shows the project now. */
	async isHere(tab) {
		return tab.url().includes(`shared=${this.id}`) && (await tab.evaluate(() => !!window.editor?.seat?.()).catch(() => false));
	}

	/** Goes back to the project when a control led to another page, as the list of the projects. While no server is there it stays where it is. */
	async comeBack(tab) {
		if (!tab || tab.isClosed() || (await this.isHere(tab)) || this.isAway) return;
		// It may be on its way to another page, or load itself again in another language.
		await tab.waitForLoadState("load", { timeout: 20000 }).catch(() => {});
		if (!tab.url().includes(`shared=${this.id}`)) await tab.goto(this.address, { timeout: 20000 });
		await this.isOpen(tab);
	}

	/** Waits until the project is in the page. */
	async isOpen(tab) {
		await tab.waitForFunction(() => window.editor?.seat?.()?.online && window.editor.report(), null, { timeout: 30000 }).catch(async () => {
			const says = await Promise.race([later(3000).then(() => "nothing: it does not answer"), tab.evaluate(() => {
				const seat = window.editor?.seat?.();
				return `${document.querySelector("#opening, #error:not([hidden]), #note")?.textContent ?? ""} (${document.visibilityState}, ${seat ? `a seat that is ${seat.online ? "" : "not "}online, ${seat.joins} joins, ${seat.loads} loads, stopped: ${JSON.stringify(seat.stopped)}, trouble: ${seat.trouble}` : "no seat"}, report: ${!!window.editor?.report?.()})`;
			}).catch((error) => String(error))]);
			throw new Fault("the project does not open", `the page ${tab.url()} says "${says}"; the server said ${this.server?.said().slice(-400)}`);
		});
		// What it tells the person of a step that is not in the project any more.
		await tab.evaluate(() => {
			const seat = editor.seat();
			if (seat.storm) return;
			seat.storm = [];
			const { onTell } = seat;
			seat.onTell = (told) => {
				if (["refused", "setAside", "dropped"].includes(told.kind)) seat.storm.push(`${told.kind}: "${told.label}" ${told.why}`);
				onTell(told);
			};
		});
		await tab.bringToFront();
	}

	// The project ------------------------------------------------------------------------------------

	/** Makes the project `id` with this text and the files, and opens it here and in the page. */
	async begin(id, text) {
		this.id = id;
		this.isRough = false;
		this.errors = [];
		for (const [n, tab] of this.tabs.entries()) if (n && tab && !tab.isClosed()) await tab.close();
		this.tabs.length = Math.min(this.tabs.length, 1);
		await makeProject(`${this.data}/projects/${id}`, new TextEncoder().encode(text));
		for (const name of FILES) await this.bring(name);
		await this.follow();
		if (this.tabs[0] && !this.tabs[0].isClosed()) await this.goTo(this.tabs[0]);
		else await this.openTab(0);
	}

	/** Sends a file of the folder into the project, as the page does. */
	async bring(name) {
		const answer = await fetch(`${this.at}/media/${this.id}?name=${encodeURIComponent(name)}`, { method: "PUT", body: readFileSync(join(this.files, name)) });
		return answer.json();
	}

	/** Follows the steps of the log from here on, in a copy of this process. */
	async follow() {
		this.shadow?.leave();
		this.core ??= await compile(readFileSync(join(this.modules, "core.wasm")));
		const host = new Host(this.core);
		const judge = new Judge((one, other) => (plain(one) === plain(other) ? "" : apart(plain(one), plain(other))));
		let body = null;
		const receive = host.receive.bind(host);
		host.receive = (number, step) => {
			const got = receive(number, step);
			if (got.ok) judge.took(number, JSON.parse(toText(body ?? step)), textOf(host));
			return got;
		};
		const reload = host.reload.bind(host);
		host.reload = (...given) => {
			const got = reload(...given);
			if (got.ok) judge.start(textOf(host));
			return got;
		};
		this.judge = judge;
		this.shadow = new Seat({ host, link: httpLink(`${this.at}/steps`, this.id), writer: "storm-shadow", retry: [50, 100, 200], onStep: (step) => (body = step.body) });
		await this.shadow.join();
		judge.start(textOf(host));
	}

	/** Where the page of this tab stands. */
	stand(tab = this.tabs[0]) {
		return tab.evaluate(() => {
			const host = editor.host();
			const { seen, next, undo = "", redo = "", open } = host.state();
			return { seen, next, undo, redo, open, writer: host.writer, waits: host.pending.size, text: new TextDecoder().decode(host.save().text), note: document.querySelector("#note:not([hidden])")?.textContent ?? "" };
		});
	}

	/** Waits until nothing is on its way: every step is answered, and every copy has it. */
	async settle(patience = 25000) {
		for (const tab of this.tabs) {
			if (!tab || tab.isClosed()) continue;
			await this.comeBack(tab);
			const how = await tab
				.evaluate(async (patience) => {
					// What is being typed is done now.
					document.activeElement?.blur();
					// And what is being recorded ends: the take is on the timeline then, whether somebody keeps it or not.
					const { recordingNow, recordKey } = await import("/web/recording.js");
					const isOn = () => ["count", "starting", "recording", "saving"].includes(recordingNow());
					for (let i = 0; i < 60 && isOn(); i += 1) {
						// Pressed like a person does: once, and again when a second later it is still the same.
						if (i % 10 === 0 && recordingNow() === "recording") recordKey();
						await new Promise((done) => setTimeout(done, 100));
					}
					if (isOn()) return `the recorder does not end: ${recordingNow()}, the page says "${document.querySelector("#note")?.textContent}"`;
					const seat = editor.seat();
					if (!seat) return "there is no seat";
					const late = new Promise((done) => setTimeout(done, patience, "late"));
					const how = await Promise.race([seat.settled().then(() => "", (error) => `it stopped: ${error.message}`), late]);
					return how === "late" ? `online: ${seat.online}, trouble: ${seat.trouble}, steps that wait: ${seat.host.pending.size}, open: ${seat.host.state().open}` : how;
				}, patience)
				.catch((error) => `the page does not answer: ${error.message.split("\n")[0]}`);
			if (how) throw new Fault("the page does not settle", how);
		}
		const head = await this.load().then(({ head }) => head);
		await this.follows(head);
		for (const tab of this.tabs) if (tab && !tab.isClosed()) await tab.waitForFunction(({ line, last }) => editor.seat().line === line && editor.seat().host.seen >= last, head, { timeout: 10000 }).catch(() => { throw new Fault("the page does not hear a step", `of ${head.last}`); });
	}

	/** Waits until the copy has all up to a step. A project that was put together again counts anew on a line of its own: a copy that has not heard of that has a higher number, and an old text. */
	async follows({ line, last }) {
		const began = Date.now();
		const { shadow } = this;
		while (shadow.line !== line || shadow.host.seen < last) {
			if (Date.now() - began > 12000) throw new Fault("the copy does not follow", `it has ${shadow.host.seen} of ${last}, ${shadow.line === line ? "" : "of another line, "}${shadow.online ? "" : "not "}online, stopped: ${shadow.stopped}`);
			await later(25);
		}
		const took = Date.now() - began;
		if (took > 1500) console.log(`      the copy had step ${last} after ${took} ms`);
	}

	/** The text the server has. */
	load = () => httpLink(`${this.at}/steps`, this.id).load().then(({ head, text }) => ({ head, text: toText(text) }));

	/** The project as the files on the disk give it, without asking the server: the text and the steps after it. */
	async onDisk() {
		const folder = `${this.data}/projects/${this.id}`;
		for (let tries = 0; ; tries += 1) {
			const copy = mkdtempSync(join(this.home, "copy-"));
			try {
				for (const name of readdirSync(folder)) if (/^(project|steps|owner)\./.test(name)) cpSync(join(folder, name), join(copy, name));
				const store = new Store(copy);
				const opened = await store.open();
				await store.close();
				if (opened.damaged) throw Error("project.json can't be read");
				const host = new Host(this.core);
				const at = host.open(opened.text, { as: "log", last: opened.last, answered: opened.answered });
				if (!at.ok) throw Error(at.why);
				for (const record of opened.records) {
					const done = record.k === "pass" ? host.pass(record.writer, record.seq) : host.propose(record.body);
					if (!done.ok) throw Error(done.why);
				}
				const text = textOf(host);
				host.dispose();
				return { text, notes: opened.notes };
			} catch (error) {
				// The server may have saved while the files were copied.
				if (tries === 8) throw new Fault("the disk has no project", String(error.message));
				await later(150);
			} finally {
				rmSync(copy, { recursive: true, force: true });
			}
		}
	}

	/** Page, second tab, server, disk and the copy have the same project to the letter, and no file is lost or left over. */
	async agree() {
		let all;
		for (let tries = 0; ; tries += 1) {
			await this.settle();
			const { head, text } = await this.load();
			await this.follows(head);
			all = { server: text, copy: textOf(this.shadow.host) };
			let waits = 0;
			for (const [n, tab] of this.tabs.entries()) {
				if (!tab || tab.isClosed()) continue;
				const stand = await this.stand(tab);
				all[n ? "second tab" : "page"] = stand.text;
				waits += stand.waits;
			}
			all.disk = (await this.onDisk()).text;
			// A file that was dropped may have come onto the timeline in the middle of this: then they are of different moments.
			if (!waits && (await this.load()).head.last === head.last) break;
			if (tries === 20) throw new Fault("the project does not come to rest", `it is at step ${head.last} and goes on`);
		}
		for (const [name, text] of Object.entries(all)) if (text !== all.server && plain(text) !== plain(all.server)) throw new Fault(`${name} and server differ`, apart(plain(all.server), plain(text)));
		if (this.judge.fault) throw new Fault(...this.judge.fault);
		if (this.isAlone) {
			const [told] = await this.tabs[0].evaluate(() => editor.seat().storm ?? []);
			if (told) throw new Fault("a step of the only writer is not taken", told);
		}
		await this.filesAgree();
		const bad = this.errors.find((line) => line);
		if (bad && !this.isRough) throw new Fault("an error in the page", bad);
		return all.server;
	}

	async filesAgree() {
		// One that was just dropped may still be on its way.
		for (let i = 0; i < 80 && readdirSync(`${this.data}/projects/${this.id}/media`).some((name) => name.includes(`-${this.server.pid}-`)); i += 1) await later(100);
		const { files = [] } = await (await fetch(`${this.at}/media/${this.id}`)).json();
		const missing = files.filter((file) => file.missing);
		if (missing.length) throw new Fault("a file is missing", missing.map(({ id }) => id).join(", "));
		const folder = `${this.data}/projects/${this.id}`;
		const { files: kept, removed = [] } = JSON.parse(readFileSync(`${folder}/kept/media.json`, "utf8"));
		// Also those that were taken out and can come back.
		const known = new Set([...kept, ...removed.map(({ item }) => item)].map(({ path }) => path.split("/").at(-1)));
		for (const name of known) this.listed.add(`${this.id}/${name}`);
		const there = existsSync(`${folder}/media`) ? readdirSync(`${folder}/media`) : [];
		// Whoever brought it is told that it is there: then all of it is.
		for (const { path, name } of kept) {
			const source = join(this.files, name ?? "");
			const at = path.startsWith(`${folder}/media/`) && name && existsSync(source) ? path : null;
			if (at && !readFileSync(at).equals(readFileSync(source))) throw new Fault("a file is spoilt", `${at} is not ${name} any more`);
		}
		// A server that ended just when it took one out leaves it: that costs room, and the person can clear it.
		if (this.isRough) for (const name of there) if (!known.has(name) && this.listed.has(`${this.id}/${name}`)) this.leftOver.add(`${this.id}/${name}`);
		const loose = there.filter((name) => !known.has(name) && !this.leftOver.has(`${this.id}/${name}`));
		if (loose.length) throw new Fault("a file is left over", loose.join(", "));
		// In every folder of the project, and in the library.
		const drafts = () => [folder, `${this.data}/projects/.library`].filter((at) => existsSync(at)).flatMap((at) => readdirSync(at, { recursive: true })).filter((name) => /\.new$|\.part$/.test(name));
		let halves = drafts();
		// Or it saves right now.
		for (let i = 0; i < 30 && halves.length; i += 1) await later(100).then(() => (halves = drafts()));
		if (halves.length) throw new Fault("half a file is left over", halves.join(", "));
	}

	async end() {
		this.shadow?.leave();
		await this.chrome?.close().catch(() => {});
		this.server?.kill("SIGKILL");
		await this.server?.gone;
		if (this.isMounted) execFileSync("umount", ["-l", this.disk]);
		rmSync(this.home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
	}
}

/**
 * A project without the length that is only stored, and without switches that say what they are anyway: a clip that was
 * hidden when it was stored and is shown again says so from there on, and one that was never hidden does not. The same goes
 * for lists that are empty.
 */
export const plain = (text) => {
	const project = JSON.parse(text);
	delete project.metadata?.duration;
	const USUAL = { hidden: false, locked: false, muted: false, isSourceAudioEnabled: true };
	// And in one order of the fields.
	const inOrder = (value) => (value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value);
	const saysNothing = (key, value) => (key in USUAL && value === USUAL[key]) || value === "" || (value && typeof value === "object" && !Object.keys(value).length && !/^\d+$/.test(key));
	return JSON.stringify(project, (key, value) => (key && saysNothing(key, value) ? undefined : inOrder(value)));
};

export const textOf = (host) => {
	const save = host.save();
	if (!save.ok) throw new Fault("the copy does not save", save.why);
	return toText(save.text);
};
