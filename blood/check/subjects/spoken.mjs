// Nothing that was said is lost: the page is closed or loaded again in the middle of a word, while it is busy with a long
// film, and the recording goes on into the store of the browser until its last moment.
import { equal } from "../lib/checks.mjs";
import { reader } from "../lib/reader.mjs";

export const seconds = 120;

/** What the store of the browser has of the takes, and when the page before ended, in milliseconds of the clock. */
const stored = () =>
	new Promise((done, fail) => {
		const asked = indexedDB.open("bopcut-voice");
		asked.onerror = () => fail(asked.error);
		asked.onsuccess = async () => {
			const all = (name) => new Promise((got) => (asked.result.transaction(name).objectStore(name).getAll().onsuccess = ({ target }) => got(target.result)));
			const [takes, pieces] = [await all("takes"), await all("pieces")];
			asked.result.close();
			const last = pieces.toSorted((a, b) => a.frame - b.frame).at(-1);
			done({ takes: takes.length, until: last ? last.ms + (last.samples.length / takes[0].rate) * 1000 : 0, left: Number(localStorage.getItem("left")) });
		};
	});

export default async function (first, check, { steps }) {
	for (const how of ["closed", "loaded again"]) {
		await check(`the page is ${how} while somebody speaks and it is busy: the last word is stored, and comes back with one press`, async () => {
			const { page, tab, id, countIn, enter, is } = await reader(first, steps, "spoken", "en-US", "A01. One line.\n\nA02. Another one.");
			const address = tab.url();
			await countIn(0);
			await enter();
			await is("recording");
			// As in a long film: the page has no time for what comes in.
			await tab.evaluate(() => setInterval(() => {
				const until = performance.now() + 400;
				while (performance.now() < until);
			}, 430));
			await page.wait(1500);
			const other = how === "closed" ? await tab.context().newPage() : tab;
			if (how === "closed") await tab.close();
			else tab.on("dialog", (dialog) => dialog.accept());
			// A page that reads the store and nothing else.
			await other.goto(new URL("../check/voice/page.html?project=none", address).href);
			const { takes, until, left } = await other.evaluate(stored);
			equal(takes, 1, "takes in the store");
			// The sound comes every fiftieth of a second, and has to get there.
			if (!(left > 0) || left - until > 50) throw Error(`the last ${Math.round(left - until)} ms are gone`);
			await other.goto(address);
			await other.waitForFunction(() => window.editor?.stats.drawn > 0 && editor.report(), null, { timeout: 20000 });
			await other.evaluate((id) => editor.openShared(id), id);
			await other.locator('#voice-during[data-phase="recovery"]').waitFor({ timeout: 9000 });
			await other.locator("#voice-during .first").click();
			await other.locator('#voice-during[data-phase="review"]').waitFor({ timeout: 9000 });
			equal(await other.evaluate(() => editor.projectText().split('"voice.takes"').length - 1), 1, "clips with a voice");
			await tab.context().close();
			return `its last ${Math.max(0, Math.round(left - until))} ms are gone`;
		});
	}
}
