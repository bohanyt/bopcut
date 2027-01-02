// What falls down in a storm, and what has to be there afterwards: everything up to the last second before it, and the
// way back and forth through what was done.
import { statSync } from "node:fs";
import { join } from "node:path";
import { seeded } from "../random/seeded.mjs";
import { LATER } from "./projects.mjs";
import { Fault, later } from "./world.mjs";

/** What may be lost of a page that is gone at once, in milliseconds. */
const LAST = 1000;

/** What the page can undo and redo now, the next one first. */
const pastOf = (tab) => tab.evaluate(() => { const { done, undone } = editor.host().past(); const named = (list) => list.map(({ step, label }) => `${label} ${step}`); return { done: named(done), undone: named(undone) }; });

/** After the page was gone: what it had made a second before is in the project. `marks` are of the page that fell. */
async function hasAll(world, fell, last = LAST) {
	const mark = world.marks.findLast(({ at }) => at <= fell - last);
	if (!mark) return;
	const { head } = await world.load();
	const answered = head.answered.find(([name]) => name === mark.writer)?.[1] ?? 0;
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

/** The program of a tab ends without a word. */
async function ended(tab) {
	const wire = await tab.context().newCDPSession(tab);
	wire.send("Page.crash").catch(() => {});
	await Promise.race([new Promise((done) => tab.once("crash", done)), later(3000)]);
	await tab.close().catch(() => {});
}

export const FALLS = {
	/** The page is loaded again. */
	async reload(world) {
		const [tab] = world.tabs;
		await again(world, tab, () => tab.reload({ timeout: 20000 }));
	},
	/** The person goes to another page and comes back. */
	async away(world) {
		const [tab] = world.tabs;
		await again(world, tab, async () => {
			await tab.goto(`${world.at}/`);
			await tab.goBack({ timeout: 20000 });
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
		await ended(tab);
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
		if (how === "crash") await ended(tab);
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

const OFTEN = { reload: 4, away: 1, close: 2, crash: 2, browser: 1, both: 3, server: 3, end: 1, write: 5, sending: 2, full: 2, locked: 1, clock: 1, second: 2 };
const ALL = Object.entries(OFTEN).flatMap(([name, often]) => Array(often).fill(name));
export const anyFall = (random) => random.pick(ALL);

export const fall = (world, { fall: what, seed }, go) => FALLS[what](world, seeded(seed), go);
