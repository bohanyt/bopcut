// An evening in front of the microphone. Nothing that was said is lost: the page is closed or loaded again in the middle of
// a word, while it is busy with a long film, and the recording goes on into the store of the browser until its last moment.
// And what one does a hundred times goes by the keys: a line said again, another take, a word that is corrected.
import { equal } from "../lib/checks.mjs";
import { reader } from "../lib/reader.mjs";

export const seconds = 180;

/**
 * What the browser has of the takes, in its store and in what the page wrote when it went, and when that was, in
 * milliseconds of the clock. `long` is how long the last take is from where its film began.
 */
const stored = () =>
	new Promise((done, fail) => {
		const asked = indexedDB.open("bopcut-voice");
		asked.onerror = () => fail(asked.error);
		asked.onsuccess = async () => {
			const all = (name) => new Promise((got) => (asked.result.transaction(name).objectStore(name).getAll().onsuccess = ({ target }) => got(target.result)));
			const [takes, pieces] = [await all("takes"), await all("pieces")];
			asked.result.close();
			const hurried = Object.keys(localStorage).filter((name) => name.startsWith("bopcut-voice:end:")).map((name) => JSON.parse(localStorage.getItem(name)));
			const ends = [...pieces.map(({ ms, samples }) => [ms, samples.length]), ...hurried.flatMap(({ pieces }) => pieces.map(({ ms, samples }) => [ms, atob(samples).length / 2]))];
			const until = Math.max(0, ...ends.map(([ms, count]) => ms + (count / takes[0].rate) * 1000));
			done({ takes: takes.length, pieces: pieces.length + hurried.length, until, long: until - (takes[0]?.play ?? hurried[0]?.take.play), left: Number(localStorage.getItem("left")) });
		};
	});

/** Once a take is in the project the browser has nothing of it any more, whichever thread stored it. */
async function isForgotten(page) {
	let left;
	for (let i = 0; i < 50; i++) {
		left = await page.evaluate(stored);
		if (!left.takes && !left.pieces) return;
		await page.waitForTimeout(100);
	}
	throw Error(`${left.takes} takes and ${left.pieces} pieces are still in the browser`);
}

export default async function (first, check, { steps }) {
	for (const how of ["closed", "loaded again"]) {
		await check(`the page is ${how} while somebody speaks and it is busy: the last word is stored, and comes back with one press`, async () => {
			const { page, tab, id, countIn, enter, is, pick } = await reader(first, steps, "spoken", "en-US", "A01. One line.\n\nA02. Another one.");
			const address = tab.url();
			// Another project, with a script of its own of which nothing was said.
			const next = how === "closed" ? null : await reader(first, steps, "next", "en-US", "A01. Of another film.\n\nA02. Its second line.");
			await next?.page.close();
			await countIn(0);
			await pick("A02");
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
			const { takes, until, long, left } = await other.evaluate(stored);
			equal(takes, 1, "takes in the store");
			// The sound comes every fiftieth of a second, and has to get there.
			if (!(left > 0) || left - until > 50) throw Error(`the last ${Math.round(left - until)} ms are gone`);
			await other.goto(address);
			await other.waitForFunction(() => window.editor?.stats.drawn > 0 && editor.report(), null, { timeout: 20000 });
			await other.evaluate((id) => editor.openShared(id), id);
			await other.locator('#voice-during[data-phase="recovery"]').waitFor({ timeout: 9000 });
			equal(await other.locator("#voice-during .first").textContent(), "Keep it", "the button");
			await other.locator("#voice-during .first").click();
			await other.locator('#voice-during[data-phase="review"]').waitFor({ timeout: 9000 });
			equal(await other.evaluate(() => editor.projectText().split('"voice.takes"').length - 1), 1, "clips with a voice");
			// And no moment of it is there twice.
			const lies = await other.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.audio.flatMap(({ elements }) => elements).find(({ params }) => params?.["voice.takes"]).duration / 120);
			if (!(Math.abs(lies - long) < 120)) throw Error(`${Math.round(long)} ms were said, and ${Math.round(lies)} ms are in the film`);
			await isForgotten(other);
			if (next) {
				await other.evaluate((id) => editor.openShared(id), next.id);
				await other.waitForFunction(() => document.querySelector("#script li button")?.textContent.includes("another film"), null, { timeout: 9000 });
				await other.waitForTimeout(300);
				equal(await other.locator("#script li[aria-current] small").textContent(), "A01", "the line at which the next script opens");
			}
			await tab.context().close();
			return `its last ${Math.max(0, Math.round(left - until))} ms are gone`;
		});
	}
	const LINES = 40;
	const words = (n) => `This is what line ${n} says, and it says a little more than that.`;
	const script = Array.from({ length: LINES }, (_, i) => `A${String(i + 1).padStart(2, "0")}. ${words(i + 1)}`).join("\n\n");
	const { page, tab, id, countIn, enter, is, idle, due, say, keep, pick, lie } = await reader(first, steps, "keys", "en-US", script);
	const takes = async () => (await lie(1))[0].params["voice.takes"];

	await check("a line is said again with R, and a digit takes another one of its takes", async () => {
		await countIn(0);
		await say(700);
		await tab.keyboard.press("r");
		await is("recording");
		// Nothing of that happens while somebody speaks.
		for (const key of ["r", "1"]) await tab.keyboard.press(key);
		await page.wait(700);
		await is("recording");
		await enter();
		await is("review");
		const all = await takes();
		equal(all.length, 2, "the takes of the line");
		const plays = (media) => page.until((media) => editor.projectText().includes(`"mediaId":"${media}"`), "the take to play", 5000, media);
		await plays(all[1].media);
		// A take that is not there.
		await tab.keyboard.press("3");
		await tab.keyboard.press("1");
		await plays(all[0].media);
		await page.look("first-take");
		await tab.keyboard.press("2");
		await plays(all[1].media);
		equal(await tab.evaluate(() => document.activeElement.className), "record keeps", "what has the focus");
		// A window that lost the focus keeps its Escape, and nothing is recorded behind it.
		await tab.evaluate(() => {
			const over = document.body.appendChild(Object.assign(document.createElement("dialog"), { id: "over" }));
			over.showModal();
			document.activeElement.blur();
		});
		for (const key of ["r", "Escape"]) await tab.keyboard.press(key);
		await page.wait(200);
		await is("review");
		equal(await tab.evaluate(() => document.querySelector("#over").open), false, "the window after Escape");
		await tab.evaluate(() => {
			document.querySelector("#over").remove();
			document.querySelector("#script .record").focus();
		});
		await tab.keyboard.press("Escape");
		await idle();
		await due("A01");
		equal((await takes()).length, 2, "the takes after Escape");
		await isForgotten(tab);
	});

	await check("a word of a line far down is corrected where it stands, by the keys alone", async () => {
		await pick("A33");
		await tab.keyboard.press("F2");
		const field = tab.locator("#script textarea");
		const at = await field.evaluate((field) => ({ before: field.value.slice(0, field.selectionStart).split("\n").at(-1), top: field.scrollTop, high: field.clientHeight, all: field.scrollHeight, has: document.activeElement === field }));
		equal(`${at.before} ${at.has}`, `A33. ${words(33)} true`, "where one types");
		// It is in view: about so far down as the line is in the text.
		const part = (at.top + at.high / 2) / at.all;
		if (Math.abs(part - 33 / LINES) > 0.08) throw Error(`the field shows ${Math.round(part * 100)}% of the way down`);
		await page.look("corrects");
		await tab.keyboard.press("Escape");
		await due("A33");
		await tab.locator("#script li[aria-current] button").dblclick();
		await tab.keyboard.press("Backspace");
		await tab.keyboard.type(", and this.");
		// What is typed is not gone with one key.
		await tab.keyboard.press("Escape");
		equal(await field.isVisible(), true, "the field after Escape");
		await tab.keyboard.press("Control+Enter");
		await page.until((line) => document.querySelector("#script li[aria-current] button").textContent === line && !document.querySelector("#script ol").hidden, "the line with its new words", 5000, `A33${words(33).slice(0, -1)}, and this.`);
	});

	await check("a script from Windows is corrected at the line that is read too", async () => {
		// There the end of a line is two letters.
		const isIn = await tab.evaluate(async (text) => {
			const [{ serverRoot }, { scriptText }] = await Promise.all(["./projects.js", "./script.js"].map((name) => import(new URL(name, location.href))));
			const etag = (await fetch(serverRoot("script"))).headers.get("etag");
			const answer = await fetch(serverRoot("script"), { method: "PUT", headers: { "content-type": "application/json", "if-match": etag }, body: JSON.stringify({ text }) });
			for (let i = 0; answer.ok && i < 50 && scriptText() !== text; i++) await new Promise((done) => setTimeout(done, 100));
			return scriptText() === text;
		}, script.replaceAll("\n", "\r\n"));
		equal(isIn, true, "the script from Windows is open");
		await pick("A20");
		await tab.keyboard.press("F2");
		const before = await tab.locator("#script textarea").evaluate((field) => field.value.slice(0, field.selectionStart).split("\n").at(-1));
		equal(before, `A20. ${words(20)}`, "where one types");
		await tab.keyboard.press("Escape");
		await due("A20");
	});

	await check("opened again the script stands behind the last line that was said", async () => {
		await pick("A07");
		await say(700);
		await keep("A08");
		await page.settled();
		await tab.reload();
		await tab.waitForFunction(() => window.editor?.stats.drawn > 0 && editor.report(), null, { timeout: 20000 });
		await tab.evaluate((id) => editor.openShared(id), id);
		await due("A08");
	});
	await check("no errors in the page of the keys", () => page.noErrors());
	await page.close();
}
