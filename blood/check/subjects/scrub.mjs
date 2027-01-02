// The playhead goes as fast as a hand moves it, however long a picture takes: of a held key only the newest place is
// drawn, and the picture that stays is whole. Nothing here goes by how fast this computer is: the pictures are made slow.
import { equal } from "../lib/checks.mjs";
import { makeShort, PARTS, recorder, Scrubber } from "../lib/scrub.mjs";

export const seconds = 240;

/** So many milliseconds more each picture takes here. A held key comes every 33. */
const SLOW = 120;
const HELD = 30;

export default async function (first, check, { steps }) {
	if (!steps) {
		await check("the server of the steps runs", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	const id = `scrub-${Date.now().toString(36)}`;
	await makeShort(steps, id);
	const page = await first.another({ film: true, project: null, prepare: recorder });
	const { tab } = page;
	equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
	await page.settle();
	const hand = new Scrubber(page);
	await hand.start();
	const slow = (ms) => tab.evaluate((ms) => (scrub.slowBy = ms), ms);

	for (const [part, start] of Object.entries(PARTS)) {
		await check(`${part}: a held key does not fall behind, and the picture that stays is the one of its place`, async () => {
			const at = start + 0.6;
			const end = at + HELD / 30;
			await hand.go(end + 1);
			const wanted = await hand.sumAt(end);
			await hand.go(at);
			await slow(SLOW);
			// What one picture takes on this computer from being asked for until it is drawn, with what is added here.
			const alone = [];
			for (const nth of [1, 2]) alone.push((await hand.far(at + nth / 30)).last);
			const one = Math.min(...alone);
			await hand.go(at);
			await tab.evaluate(() => (scrub.reads = true));
			const seen = await hand.hold(HELD);
			await slow(0);
			equal(seen.moved, HELD, "pictures of the film it went on");
			equal(await hand.sum(), wanted, "the picture that stays");
			const said = `${seen.during} pictures for ${seen.count} presses, one takes ${one.toFixed(0)} ms, the last place was drawn after ${seen.last.toFixed(0)} ms and the number of the time came at most ${Math.max(...seen.lags).toFixed(0)} ms after its key`;
			if (seen.during > HELD / 2) throw Error(`each press has its picture: ${said}`);
			// Drawn one after another, the pictures of all presses would take as many times as long as one does.
			if (seen.last > one * 4) throw Error(`it falls behind: ${said}`);
			if (Math.max(...seen.lags) > one * 3) throw Error(`the time waits for the pictures: ${said}`);
			return said;
		});
	}
	await check("a playhead that is pulled, and a press far away, end at a whole picture of their place", async () => {
		await hand.go(PARTS.space + 2);
		await slow(SLOW);
		const pulled = await hand.pull(PARTS.space + 0.5, PARTS.space + 3);
		if (pulled.moved === 0) throw Error("the playhead did not move");
		const { playhead } = await page.report();
		const before = await tab.evaluate(() => scrub.drawn.length);
		await slow(0);
		await hand.go(1);
		const wanted = await hand.sumAt(playhead / 120000);
		await hand.go(1);
		await tab.evaluate(() => (scrub.reads = true));
		await hand.far(playhead / 120000);
		equal(await hand.sum(), wanted, "the picture after a press far away");
		return `${before} pictures for 30 moves`;
	});
	await check("a picture that fails is drawn once the playhead stands still", async () => {
		// So near that its video is decoded already: nothing that arrives has it drawn again.
		const near = 1.1;
		const wanted = await hand.sumAt(near);
		await hand.go(1);
		await tab.evaluate(() => Object.assign(scrub, { reads: true, fails: 1 }));
		await hand.far(near);
		equal(await hand.sum(), wanted, "the picture that stays");
		const others = page.errors.filter((text) => !text.includes("fails on purpose"));
		equal(page.errors.length - others.length, 1, "pictures that failed");
		page.errors = others;
	});
	await check("in an open 3D scene a text that was not in the picture before has its handles", async () => {
		await tab.evaluate(() => editor.send({ kind: "openCut", scene: "s2" }));
		await page.until(() => editor.where().scene === "s2", "the scene to open");
		await hand.go(1);
		await hand.go(3);
		await tab.evaluate(() => editor.send({ kind: "pickIn", clips: ["late"], more: false }));
		const arrows = () => document.querySelectorAll('#scene-hands [data-grab^="arrow:"]').length;
		await page.until(arrows, "the arrows of the text").catch(async (error) => {
			throw Error(`${error.message}: ${JSON.stringify(await tab.evaluate(() => ({ where: editor.where(), picture: editor.picture(), hidden: document.querySelector("#scene-hands")?.hidden, grabs: [...document.querySelectorAll("#scene-hands [data-grab]")].map(({ dataset }) => dataset.grab) })))}`);
		});
		// The next picture has the same text, which is not painted for it again.
		await hand.go(3.2);
		await page.wait(300);
		if (!(await tab.evaluate(arrows))) throw Error("the arrows are gone with the next picture");
	});
	await check("no errors in the page", () => page.noErrors());
	await page.close();
}
