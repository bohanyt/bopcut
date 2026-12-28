// What a person sees of an AI's work: edits that wait for their answer, and what was changed while they were away.
import { equal } from "../lib/checks.mjs";
import { SAMPLE } from "../lib/project.mjs";

const SECOND = 120000;

export const seconds = 150;

export default async function (page, check, { steps }) {
	if (!steps) {
		await check("the server of the steps runs", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	const { tab } = page;
	const id = `agents-${Date.now().toString(36)}`;
	const note = () => tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
	const waits = () => tab.evaluate(() => document.querySelector('#head [data-key="waiting"]')?.textContent ?? "");
	const answers = () => tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].bookmarks.map((one) => one.review));
	const heard = (text) => page.until((text) => (document.querySelector('#head [data-key="waiting"]')?.textContent ?? "") === text, `the header to say "${text}"`, 8000, text);
	const open = async () => {
		equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
		await page.settle();
	};
	const card = tab.locator("#waiting");
	const away = tab.locator("#away");
	/** The person looks at another project meanwhile. */
	const leave = () => tab.evaluate((text) => editor.openProject(text), JSON.stringify(SAMPLE));

	await check("the header counts the edits that wait, and lists them", async () => {
		await steps.make(id, JSON.stringify(SAMPLE));
		await open();
		await page.readZoom();
		equal(await waits(), "", "the header before");
		await steps.edit(id, [
			{ do: "review.note", text: "The boom comes half a second earlier now, right on the hit. Is that better?", clip: "c9", review: true },
			{ do: "review.note", text: "Cut the pause", clip: "c4", review: true },
		]);
		await heard("2 edits to check");
		await page.press("2 edits to check", "#head");
		await card.waitFor();
		equal(await card.locator("li").count(), 2, "edits in the list");
		await page.look("waiting");
	});

	await check("a press on one plays its part, and no more", async () => {
		await card.locator("li", { hasText: "The boom" }).locator(".part").click();
		await page.until(() => editor.report().playing, "it to play");
		await page.until(() => !editor.report().playing, "it to stop", 8000);
		const { playhead } = await page.report();
		if (playhead < 8.3 * SECOND || playhead >= 8.5 * SECOND) throw Error(`the playhead is at ${playhead / SECOND} s`);
	});

	await check("each is kept or rejected there", async () => {
		await card.locator("li", { hasText: "The boom" }).getByText("Keep", { exact: true }).click();
		await heard("1 edit to check");
		equal(await card.locator("li").count(), 1, `edits in the list (${await note()})`);
		await card.locator("li").getByText("Reject", { exact: true }).click();
		await heard("");
		equal(await card.isVisible(), false, "the list");
		equal((await answers()).sort().join(), "kept,rejected", "the answers");
	});

	await check("the list in both languages and sizes", async () => {
		await steps.edit(id, [
			{ do: "review.note", text: "The title says what happens before it happens. This one only asks a question: does it make you want to know?", clip: "c5", review: true },
			{ do: "review.note", text: "Shorter", clip: "c3", review: true },
		]);
		await heard("2 edits to check");
		await page.pictures("waiting", "#waiting", (say) => page.press(say("2 edits to check", "2 editan perlu dicek"), "#head"));
	});

	await check("what an AI did while the person was away is one line", async () => {
		await leave();
		equal(await away.isVisible(), false, "the line in a project that is edited alone");
		await steps.edit(id, [{ do: "text", clip: "c7", text: "WAIT FOR IT" }, { do: "delete", clip: "c8" }], "Later");
		await open();
		await away.waitFor();
		equal(await away.locator("p").textContent(), "The AI made 2 changes while you were away", "the line");
		await page.look("away");
	});

	await check("its changes play, one after another", async () => {
		await page.press("Play the changes", "#away");
		await page.until(() => editor.report().playing, "it to play");
		// A song is gone from the start of the film, and a text is another one at 12 seconds.
		await page.until(() => editor.report().playhead >= 12 * 120000, "the second part", 6000);
		await page.until(() => !editor.report().playing, "it to stop", 8000);
		const { playhead } = await page.report();
		if (playhead < 13.3 * SECOND || playhead >= 13.5 * SECOND) throw Error(`the playhead is at ${playhead / SECOND} s (${await note()})`);
	});

	await check("it goes with the first edit, and says nothing when nothing was changed", async () => {
		const boom = await page.clip("Boom");
		await page.click(boom.x + boom.width / 2, boom.y + boom.height / 2);
		await page.key("Delete");
		await away.waitFor({ state: "hidden" });
		await leave();
		await open();
		await page.wait(1000);
		equal(await away.isVisible(), false, `the line (${await away.locator("p").textContent()})`);
	});

	await check("the line in both languages and sizes, and the earlier versions behind it", async () => {
		const comes = async () => {
			await leave();
			// As if it was a day ago.
			await tab.evaluate((id) => localStorage.setItem("editor.last-open", JSON.stringify({ [id]: new Date(Date.now() - 86400000).toISOString() })), id);
			await open();
			await away.waitFor();
			await tab.locator("#away .buttons button").first().focus();
		};
		await page.pictures("away", "#away", comes);
		await comes();
		await page.press("Earlier versions", "#away");
		await tab.locator("#versions li button").first().waitFor();
		equal(await away.isVisible(), false, "the line");
		await page.key("Escape");
	});
}
