// What falls down in a storm, and what has to be there afterwards: everything up to the last second before it, and the
// way back and forth through what was done.
import { closeSync, existsSync, openSync, readdirSync, readFileSync, renameSync, statSync, truncateSync, writeSync } from "node:fs";
import { join } from "node:path";
import { seeded } from "../random/seeded.mjs";
import { toEditor } from "./hands.mjs";
import { LATER } from "./projects.mjs";
import { apart, Fault, later, plain } from "./world.mjs";

/** What may be lost of a page that is gone at once, in milliseconds. */
const LAST = 1000;

/** What the page can undo and redo now, the next one first. */
const pastOf = (tab) => tab.evaluate(() => { const { done, undone } = editor.host().past(); const named = (list) => list.map(({ step, label }) => `${label} ${step}`); return { done: named(done), undone: named(undone) }; });

/** After the page was gone: what it had made a second before is in the project. `marks` are of the page that fell. */
async function hasAll(world, fell, last = LAST) {
	const mark = world.marks.findLast(({ at }) => at <= fell - last);
	if (!mark) return;
	const { head } = await world.load();
	const answered = Math.max(head.answered.find(([name]) => name === mark.writer)?.[1] ?? 0, world.counted.get(mark.writer) ?? 0);
	if (answered < mark.next - 1) throw new Fault("steps are lost", `the page had made ${mark.next - 1} steps ${last} ms before it fell, the project has ${answered}`);
}

/** The page comes again in the same tab: what could be undone before can be undone now. */
async function again(world, tab, go) {
	const before = await pastOf(tab);
	await go();
	await world.isOpen(tab);
	await tab.evaluate(() => editor.seat().settled());
	await hasAll(world, Date.now(), 0);
	const after = await pastOf(tab);
	// What was being typed or dragged may have become one more step, and what the server refused is none.
	const has = new Set(after.done);
	const lost = before.done.slice(0, 25).filter((step) => !has.has(step));
	if (lost.length && world.isAlone) throw new Fault("the history is lost", `"${lost[0]}" can't be undone any more, after it came again it has ${after.done.length} of ${before.done.length}`);
	if (before.undone.length && !after.undone.length && world.isAlone && after.done.length === before.done.length) throw new Fault("the history is lost", `"${before.undone[0]}" can't be done again any more`);
}

/**
 * While the disk can't be written to: something else falls too. What it answers is done once the disk works again.
 */
async function another(world, random) {
	const what = random.pick(["", "", "reload", "server"]);
	if (what === "reload") {
		const [tab] = world.tabs;
		await tab.reload({ timeout: 20000 });
		return async () => {
			// It asks again by itself, or a person does.
			const isThere = await tab.waitForFunction(() => window.editor?.seat?.()?.online, null, { timeout: 12000 }).then(() => true, () => false);
			if (!isThere) await tab.reload({ timeout: 20000 });
			await world.isOpen(tab);
			await tab.evaluate(() => editor.seat().settled());
			await hasAll(world, Date.now(), 0);
		};
	}
	if (what === "server") {
		await world.killServer();
		await world.startServer();
	}
	return () => {};
}

/** The program of a tab ends without a word, and a tab that shares it is gone too. */
async function ended(world, tab) {
	const wire = await tab.context().newCDPSession(tab);
	wire.send("Page.crash").catch(() => {});
	await Promise.race([new Promise((done) => tab.once("crash", done)), later(3000)]);
	await tab.close().catch(() => {});
	const [, other] = world.tabs;
	if (!world.fallen.has(other)) return;
	await other.close().catch(() => {});
	world.tabs.length = 1;
}

/** Spoils a file as a bad disk or a power cut does: nothing is left of it, or half, or there are only zeros. */
function spoil(path, random) {
	const { size } = statSync(path);
	const how = random.below(3);
	if (how < 2) return truncateSync(path, how * (size >> 1));
	const file = openSync(path, "r+");
	writeSync(file, Buffer.alloc(size), 0, size, 0);
	closeSync(file);
}

export const FALLS = {
	/** The power of the computer with the projects fails: what the disk was not told to keep is gone. */
	async power(world, random, go) {
		world.isRough = true;
		const isSending = random.below(3) === 0;
		const sent = isSending && world.bring(random.pick(LATER)).catch(() => {});
		for (let n = random.below(4); n > 0; n -= 1) await go();
		await later(random.pick([0, 0, 20, 100, 400]));
		const fell = Date.now();
		await world.cutPower();
		await sent;
		await world.startServer();
		if (random.below(2)) return FALLS.reload(world);
		// The computer of the page is the same one: it is gone too. What it keeps itself is not looked at here.
		await world.tabs[0].close();
		await world.openTab(0);
		await hasAll(world, fell);
	},
	/** The server stands still, as on a computer that has no memory left, and goes on later. The page may end meanwhile. */
	async frozen(world, random, go) {
		world.isRough = true;
		world.freeze(true);
		for (let n = 1 + random.below(4); n > 0; n -= 1) await go();
		await later(random.pick([0, 1000, 3000]));
		const isLeft = random.below(3) === 0;
		const fell = Date.now();
		if (isLeft) await world.tabs[0].close({ runBeforeUnload: false });
		world.freeze(false);
		if (!isLeft) return;
		await world.openTab(0);
		await world.tabs[0].evaluate(() => editor.seat().settled());
		await hasAll(world, fell, 2000);
	},
	/** The server does what it is asked, and no answer arrives: every connection ends before. */
	async deaf(world, random, go) {
		world.isRough = true;
		world.tellServer({ deaf: random.pick([300, 1500, 4000]) });
		for (let n = 1 + random.below(6); n > 0; n -= 1) await go();
		if (random.below(3) === 0) await FALLS.reload(world);
		world.tellServer({ deaf: 0 });
	},
	/** The tab is made twice, with all it remembers, and both open the project at once. */
	async twin(world, random) {
		const [tab, other] = world.tabs;
		if (other && !other.isClosed()) await other.close();
		world.hadOthers = true;
		// One of them is sent on while it still loads.
		world.isRough = true;
		if (random.below(2)) await tab.goto(`${world.at}/`);
		const [twin] = await Promise.all([tab.waitForEvent("popup"), tab.evaluate((address) => void window.open(address), random.below(2) ? world.address : `${world.at}/`)]);
		world.watch(twin);
		await twin.waitForLoadState("load", { timeout: 20000 });
		world.tabs[1] = twin;
		await Promise.all([world.goTo(tab), world.goTo(twin)]);
		const names = await Promise.all([tab, twin].map((one) => one.evaluate(() => editor.host().writer)));
		if (names[0] === names[1]) throw new Fault("two tabs have one name", names[0]);
		await hasAll(world, Date.now(), 0);
	},
	/** A file of the project can't be read when the server comes again: the text, or the list of the files. */
	async spoilt(world, random) {
		world.hadOthers = true;
		const before = await world.agree();
		await world.killServer();
		const folder = `${world.data}/projects/${world.id}`;
		const pairs = [["project.json", "project.before.json"], ["kept/media.json", "kept/media.json.copy"]];
		const [name, kept] = random.pick(pairs);
		// Without its copy there is nothing to go back to.
		const isThere = existsSync(`${folder}/${kept}`) && (name !== "project.json" || existsSync(`${folder}/steps.before.log`));
		if (isThere) spoil(`${folder}/${name}`, random);
		await world.startServer();
		await world.tabs[0].reload({ timeout: 20000 });
		await world.isOpen(world.tabs[0]);
		const after = await world.agree();
		// A project that was put together again counts the steps of everybody from the beginning.
		const { writer, next } = await world.stand();
		world.counted.set(writer, next - 1);
		if (isThere && plain(before) !== plain(after)) throw new Fault(`a spoilt ${name} took something along`, apart(plain(before), plain(after)));
	},
	/** The folder with all projects lies somewhere else when the server comes again: it was moved, or copied. */
	async moved(world, random) {
		if (random.below(2)) await world.stopServer();
		else await world.killServer();
		world.move(random.below(2) === 0);
		await world.startServer();
		if (random.below(2)) await FALLS.reload(world);
	},
	/** A file of the project is moved somewhere else for a while. */
	async gone(world, random, go) {
		const folder = `${world.data}/projects/${world.id}/media`;
		const names = readdirSync(folder).filter((name) => !name.startsWith("."));
		if (!names.length) return;
		const name = random.pick(names);
		world.isRough = true;
		renameSync(join(folder, name), join(world.data, "elsewhere"));
		for (let n = 1 + random.below(3); n > 0; n -= 1) await go();
		if (random.below(2)) await FALLS.reload(world);
		for (let n = random.below(3); n > 0; n -= 1) await go();
		// Who took it out of the project meanwhile does not want it again.
		const isListed = JSON.parse(readFileSync(`${world.data}/projects/${world.id}/kept/media.json`, "utf8")).files.some(({ path }) => path.endsWith(`/${name}`));
		if (isListed && !existsSync(join(folder, name))) renameSync(join(world.data, "elsewhere"), join(folder, name));
		world.waitForDisk();
	},
	/** The module of the page fails, as after a mistake in its code: the page begins a new one by itself. */
	async trap(world, random, go) {
		const [tab] = world.tabs;
		world.isRough = true;
		await tab.bringToFront();
		// Nothing lies over the timeline then.
		await toEditor(tab);
		if (random.below(3) === 0) await world.killServer();
		const before = await pastOf(tab);
		const { next } = await world.stand(tab);
		const traps = await tab.evaluate(() => editor.host().traps);
		const box = await tab.evaluate(() => document.getElementById("surface").getBoundingClientRect().toJSON());
		// A move that changes nothing in the picture writes no frame, and then nothing fails.
		for (let n = 0; n < 60 && (await tab.evaluate((traps) => editor.host().traps === traps && (window.trapNext = true), traps)); n += 1) await tab.mouse.move(box.x + 200 + (n % 40) * 7, box.y + 40 + n * 4);
		await tab.waitForFunction((traps) => editor.host().traps > traps && !editor.host().ready && editor.report(), traps, { timeout: 15000 }).catch(async () => { throw new Fault("the page does not go on after its module failed", await tab.evaluate((traps) => `${editor.host().traps - traps} traps, a new module ${editor.host().ready ? "starts" : "is there"}, broken: ${editor.host().broken}`, traps)); });
		const after = await pastOf(tab);
		const has = new Set(after.done);
		const lost = before.done.find((step) => !has.has(step));
		if (lost && world.isAlone) throw new Fault("the history is lost", `"${lost}" can't be undone any more after the module failed`);
		if ((await world.stand(tab)).next < next) throw new Fault("steps are lost", `the page had made ${next - 1} steps before its module failed, and fewer after`);
		if (!world.server.isGone) return;
		for (let n = random.below(3); n > 0; n -= 1) await go();
		await world.startServer();
	},
	/** The person keeps a version of the project, goes on, and brings that one back. */
	async version(world, random, go) {
		const kept = await world.agree();
		const ask = (kind) => world.tabs[0].evaluate(async ([id, kind]) => (await (await fetch(`/versions/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind, label: "" }) })).json()).version, [world.id, kind]);
		const version = await ask("saved");
		for (let n = 1 + random.below(6); n > 0; n -= 1) await go();
		if (random.below(3) === 0) await FALLS[random.pick(["reload", "power", "server"])](world, random, go);
		await world.agree();
		await ask("restore");
		const why = await world.tabs[0].evaluate(async ([project, version]) => {
			const answer = editor.seat().message("review.restore", { person: true }, await (await fetch(`/versions/${project}/${version}`)).text());
			return answer.ok ? "" : answer.why;
		}, [world.id, version.id ?? version]);
		const now = (await world.stand()).text;
		// What is the same already is no step.
		if (why && plain(now) !== plain(kept)) throw new Fault("an earlier version does not come back", why);
		if (world.isAlone && plain(now) !== plain(kept)) throw new Fault("an earlier version comes back as another one", apart(plain(kept), plain(now)));
	},
	/** Something falls while the mouse holds a clip, or while a word is being typed. */
	async middle(world, random, go) {
		const [tab] = world.tabs;
		await world.holdSomething(tab, random);
		await FALLS[random.pick(["reload", "close", "crash", "server", "power", "write", "trap", "away"])](world, random, go);
		if (world.tabs[0] === tab && !tab.isClosed()) await tab.mouse.up();
	},
	/** The page is loaded again. */
	async reload(world) {
		const [tab] = world.tabs;
		await again(world, tab, () => tab.reload({ timeout: 20000 }));
	},
	/** The person goes to another page and comes back: to the very page that waited there, or to a new one. */
	async away(world, random) {
		const [tab] = world.tabs;
		await again(world, tab, async () => {
			await tab.goto(`${world.at}/`);
			await later(random.pick([0, 300]));
			if (random.below(2)) await tab.goBack({ timeout: 20000, waitUntil: "commit" });
			else await tab.goto(world.address, { timeout: 20000 });
		});
	},
	/** The page is loaded again and again, before the one before it was there: by somebody who is in a hurry. */
	async hurry(world, random) {
		const [tab] = world.tabs;
		// A page that is left while it loads gets the rest of it refused.
		world.isRough = true;
		await again(world, tab, async () => {
			for (let n = 1 + random.below(4); n > 0; n -= 1) {
				await tab.evaluate(() => setTimeout(() => location.reload())).catch(() => {});
				await later(random.below(random.pick([60, 400, 900])));
			}
			// The last one of those may only begin now.
			const isCut = (error) => /interrupted|ERR_ABORTED/.test(error.message) || Promise.reject(error);
			for (let tries = 0; tries < 5 && (await tab.goto(world.address, { timeout: 20000 }).then(() => false, isCut)); tries += 1) await later(200);
		});
	},
	/** The tab is closed, and the project opened in another one. */
	async close(world) {
		const fell = Date.now();
		await world.tabs[0].close({ runBeforeUnload: false });
		await world.openTab(0);
		await hasAll(world, fell);
	},
	/** The program of the tab ends in the middle of what it does. */
	async crash(world) {
		const [tab] = world.tabs;
		const fell = Date.now();
		await ended(world, tab);
		await world.openTab(0);
		await hasAll(world, fell);
	},
	async browser(world) {
		const fell = Date.now();
		await world.killBrowser();
		await world.startBrowser();
		await world.openTab(0);
		await hasAll(world, fell);
	},
	/** The server is gone at once, stays away for a while and comes back. The person goes on, and may load the page again. */
	async server(world, random, go) {
		await world.killServer();
		for (let n = random.below(6); n > 0; n -= 1) await go();
		await later(random.pick([0, 300, 2500]));
		await world.startServer();
		if (random.below(3) === 0) await FALLS.reload(world);
	},
	/** The server is away or the disk full, and then the page ends too: what waited is there when the project is opened again. */
	async both(world, random, go) {
		const isFull = world.isMounted && random.below(2) === 0;
		world.isRough = true;
		if (isFull) world.fill(true);
		else await world.killServer();
		for (let n = 1 + random.below(5); n > 0; n -= 1) await go();
		await later(random.pick([0, 400, 2600]));
		const fell = Date.now();
		const how = random.pick(["close", "crash", "browser"]);
		const [tab] = world.tabs;
		if (how === "close") await tab.close({ runBeforeUnload: false });
		if (how === "crash") await ended(world, tab);
		if (how === "browser") await world.killBrowser();
		if (isFull) world.fill(false);
		else await world.startServer();
		if (how === "browser") await world.startBrowser();
		await world.openTab(0);
		await world.tabs[0].evaluate(() => editor.seat().settled());
		// Chrome itself writes what a page keeps to the disk five seconds later.
		await hasAll(world, fell, how === "browser" ? 8000 : 2000);
	},
	async end(world, random) {
		await world.stopServer();
		await later(random.pick([0, 500]));
		await world.startServer();
	},
	/** The server dies in the middle of one of its next writes, while the person goes on. */
	async write(world, random, go) {
		world.isRough = true;
		world.tellServer({ killAfter: random.below(random.pick([40, 400, 4000, 40000, 400000])) });
		for (let n = 0; n < 12 && !world.server.isGone; n += 1) await go();
		await Promise.race([world.server.gone, later(2000)]);
		if (!world.server.isGone) await world.killServer();
		await later(random.pick([0, 300]));
		// The next one may die too, while it puts things right.
		if (random.below(3)) return world.startServer();
		await world.startServer({ killAfter: random.below(random.pick([5, 300, 3000])) });
		await Promise.race([world.server.gone, later(1500)]);
		if (!world.server.isGone) await world.killServer();
		await world.startServer();
	},
	/** The server dies while a file is sent to it, or while it gets its name and its place in the list. */
	async sending(world, random) {
		world.isRough = true;
		const name = random.pick(LATER);
		const { size } = statSync(join(world.files, name));
		// The list and its copy are some hundred bytes more.
		world.tellServer({ killAfter: random.below(3) ? size + random.below(2500) : random.below(size) });
		await Promise.race([world.bring(name).catch(() => {}), world.server.gone, later(3000)]);
		if (!world.server.isGone) await world.killServer();
		await world.startServer();
		// A page that opens the project finds nothing of it, or all.
		await FALLS.reload(world);
	},
	/** The disk is full for a while. */
	async full(world, random, go) {
		world.isRough = true;
		if (world.isMounted) world.fill(true);
		else world.tellServer({ failFor: 3000 });
		for (let n = 1 + random.below(6); n > 0; n -= 1) await go();
		const then = await another(world, random);
		if (world.isMounted) world.fill(false);
		await then();
	},
	/** Nobody may write on the disk for a while. */
	async locked(world, random, go) {
		world.isRough = true;
		if (!world.isMounted || !(await world.readOnly(true))) return;
		let then;
		try {
			for (let n = 1 + random.below(6); n > 0; n -= 1) await go();
			then = await another(world, random);
		} finally {
			await world.readOnly(false);
		}
		await then();
	},
	/** The clock of the computer jumps, for the server and the page alike. */
	async clock(world, random) {
		world.clock = random.pick([0, -3600e3, 3600e3, -86400e3 * 400, 86400e3 * 400, -1, 90e3]);
		world.tellServer({ clock: world.clock });
		for (const tab of world.tabs) if (tab && !tab.isClosed()) await tab.evaluate((off) => { window.stormClock = off; sessionStorage.setItem("storm.clock", off); }, world.clock);
	},
	/** Another tab opens the project, or the one there closes. */
	async second(world) {
		const [, tab] = world.tabs;
		if (tab && !tab.isClosed()) await tab.close();
		else {
			world.hadOthers = true;
			await world.openTab(1);
		}
	},
};

const OFTEN = { reload: 4, away: 2, hurry: 2, close: 2, crash: 2, browser: 1, both: 3, server: 3, end: 1, write: 5, sending: 2, full: 2, locked: 1, clock: 1, second: 2, power: 4, frozen: 2, deaf: 2, twin: 2, spoilt: 2, gone: 2, trap: 2, middle: 3, version: 2, moved: 2 };
/** FALLS=power,twin lets only those fall. */
const only = process.env.FALLS?.split(",");
const ALL = Object.entries(OFTEN).filter(([name]) => !only || only.includes(name)).flatMap(([name, often]) => Array(often).fill(name));
export const anyFall = (random) => random.pick(ALL);

export const fall = (world, { fall: what, seed }, go) => FALLS[what](world, seeded(seed), go);
