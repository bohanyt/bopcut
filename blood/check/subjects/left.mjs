// Steps that waited for a server that was away, in a tab that is gone: what becomes of them in the next one (web/left.js).
import { equal } from "../lib/checks.mjs";
import { SAMPLE } from "../lib/project.mjs";

export const seconds = 90;

export default async function (page, check, { steps }) {
	if (!steps) {
		await check("the server of the steps runs", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	let made = 0;
	const project = async () => {
		const id = `left-${++made}-${Date.now().toString(36)}`;
		await steps.make(id, JSON.stringify(SAMPLE));
		return id;
	};
	const next = async () => {
		const tab = await page.tab.context().newPage();
		await tab.addInitScript(() => {
			window.plainPreview = true;
		});
		const one = new page.constructor(tab, page.eye, page.picture);
		await one.open(page.tab.url(), null);
		return one;
	};
	const countOf = async (one) => (await one.report()).clips;
	/** The tab ends without a word, so nothing it would do at its end counts. */
	const end = async (one) => {
		const wire = await one.tab.context().newCDPSession(one.tab);
		wire.send("Page.crash").catch(() => {});
		await page.wait(400);
		await one.tab.close();
	};
	/** Deletes a clip of the project in a new tab while the server is away, and that tab ends. Answers the clips before and after. */
	const leaves = async (id) => {
		const one = await next();
		await one.openShared(id);
		const before = await countOf(one);
		await steps.stop();
		const { x, y } = await one.clip("Opening");
		await one.click(x + 20, y + 30);
		await one.key("Delete");
		const after = await countOf(one);
		equal(after < before, true, "the clip is gone");
		await page.wait(1300);
		await end(one);
		return { before, after };
	};
	/** What is kept in the browser now. */
	const kept = (one) => one.tab.evaluate(() => Object.keys(localStorage).filter((name) => name.startsWith("editor.left.")).length);

	await check("the tab that took such steps over ends at once too: they are still there", async () => {
		const id = await project();
		const { after } = await leaves(id);
		const second = await next();
		await steps.start();
		// The project loads, and no step is taken: as on a disk that is still full.
		await second.tab.route("**/steps/**", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
		await second.tab.evaluate((id) => editor.openShared(id), id);
		await end(second);
		const third = await next();
		await third.openShared(id);
		await third.settled();
		equal(await countOf(third), after, "clips in the third tab");
		equal(await kept(third), 0, "steps that are still kept");
		await third.tab.close();
	});

	await check("a tab that had the project open before, and owes nothing itself, finds them too", async () => {
		const id = await project();
		const first = await next();
		await first.openShared(id);
		// It goes to another page, and keeps its history for when it comes back.
		const address = page.tab.url();
		await first.tab.goto(new URL("/web/words.js", address).href);
		const { after } = await leaves(id);
		await steps.start();
		await first.open(address, null);
		await first.openShared(id);
		await first.settled();
		equal(await countOf(first), after, "clips in the tab that came back");
		await first.tab.close();
	});

	await check("the process of the tab that ended takes its time to go: the next one waits for it, and has its steps", async () => {
		const id = await project();
		const { after } = await leaves(id);
		// As the system does while it writes down why a process fell: the name is not free yet.
		await page.tab.evaluate((id) => {
			const begins = `editor.left.${id}.`;
			const key = Object.keys(localStorage).find((name) => name.startsWith(begins));
			return new Promise((has) => navigator.locks.request(`editor.writer ${id} ${key.slice(begins.length)}`, () => (has(), new Promise((done) => (window.letGo = done)))));
		}, id);
		await steps.start();
		const second = await next();
		await page.tab.evaluate(() => void setTimeout(() => window.letGo(), 1000));
		await second.openShared(id);
		await second.settled();
		equal(await countOf(second), after, "clips in the next tab");
		await second.tab.close();
	});

	await check("one that can't be read does not hide the others", async () => {
		const id = await project();
		const { after } = await leaves(id);
		await steps.start();
		await page.tab.evaluate((id) => {
			// Before and after it, in whichever order the browser lists them.
			for (const name of ["0", "tab-0", "zzz"]) localStorage.setItem(`editor.left.${id}.${name}`, "{");
		}, id);
		const second = await next();
		await second.openShared(id);
		await second.settled();
		equal(await countOf(second), after, "clips");
		await page.tab.evaluate(() => localStorage.clear());
		await second.tab.close();
	});

	await check("a project that is deleted takes its own along: a new one of that name begins without them", async () => {
		const id = await project();
		const { before } = await leaves(id);
		await steps.start();
		const why = await page.tab.evaluate(async (id) => {
			const { projectLine } = await import(new URL("project-list.js", location.href).href);
			return new Promise((done) => {
				const line = projectLine({ id, name: id }, { gone: () => done(line.remove()), fails: done });
				document.body.append(line);
				line.querySelector(".delete, [data-sign=delete], .tools button:last-child").click();
				line.querySelector("button.bad").click();
				setTimeout(done, 5000, "nothing came of it");
			});
		}, id);
		equal(why, undefined, "why it is not deleted");
		await steps.make(id, JSON.stringify(SAMPLE));
		const second = await next();
		await second.openShared(id);
		await second.settled();
		equal(await countOf(second), before, "clips of the new project");
		await second.tab.close();
	});

	await check("a tab that is made twice while it shows another page: both open the project, and each is a writer of its own", async () => {
		const id = await project();
		const first = await next();
		await first.openShared(id);
		const { x, y } = await first.clip("Opening");
		await first.click(x + 20, y + 30);
		await first.key("Delete");
		await first.settled();
		const after = await countOf(first);
		const address = page.tab.url();
		await first.tab.goto(new URL("/web/words.js", address).href);
		// A window that a page opens gets a copy of all the tab remembers, as one that the person makes twice.
		const [popup] = await Promise.all([first.tab.waitForEvent("popup"), first.tab.evaluate(() => void window.open(location.href))]);
		await popup.addInitScript(() => {
			window.plainPreview = true;
		});
		const second = new page.constructor(popup, page.eye, page.picture);
		const both = [first, second];
		for (const one of both) {
			await one.open(address, null);
			await one.openShared(id);
		}
		const names = await Promise.all(both.map((one) => one.tab.evaluate(() => editor.host().writer)));
		equal(new Set(names).size, 2, `different names of ${names.join(" and ")}`);
		// The first of them goes on with the history, and what it takes back is taken back in both.
		await first.tab.bringToFront();
		await first.key("Control+z");
		await first.settled();
		await second.settled();
		equal(await countOf(first), after + 1, "clips in the first tab after undo");
		await second.tab.waitForFunction((clips) => editor.report().clips === clips, after + 1, { timeout: 4000 });
		await Promise.all(both.map((one) => one.tab.close()));
	});

	await check("a page that is loaded again before the project is there still has its history the time after", async () => {
		const id = await project();
		const first = await next();
		await first.openShared(id);
		const { x, y } = await first.clip("Opening");
		await first.click(x + 20, y + 30);
		await first.key("Delete");
		await first.settled();
		const after = await countOf(first);
		const writer = await first.tab.evaluate(() => editor.host().writer);
		const address = page.tab.url();
		const elsewhere = new URL("/web/words.js", address).href;
		await first.tab.goto(elsewhere);
		// The name of the page is not free yet, as when the one before it takes its time to go.
		await page.tab.evaluate((name) => new Promise((has) => navigator.locks.request(name, () => (has(), new Promise((done) => (window.letGo = done))))), `editor.writer ${id} ${writer}`);
		await first.open(address, null);
		await first.tab.evaluate((id) => void editor.openShared(id), id);
		await page.wait(700);
		await first.tab.goto(elsewhere);
		await page.tab.evaluate(() => window.letGo());
		await first.open(address, null);
		await first.openShared(id);
		await first.key("Control+z");
		await first.settled();
		equal(await countOf(first), after + 1, "clips after undo");
		await first.tab.close();
	});
}
