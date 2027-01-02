// What a person sees of an AI's work: edits that wait for their answer, and what was changed while they were away.
import { equal } from "../lib/checks.mjs";
import { SAMPLE } from "../lib/project.mjs";

const SECOND = 120000;

export const seconds = 240;

export default async function (page, check, { steps }) {
	if (!steps) {
		await check("the server of the steps runs", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	const { tab } = page;
	const first = `agents-${Date.now().toString(36)}`;
	let id = first;
	/** What is on the disk of the server comes a moment after the page has it. */
	const until = async (holds, what) => {
		for (const end = Date.now() + 8000; !holds(); await page.wait(50)) if (Date.now() > end) throw Error(`waited too long for ${what} (${await note()})`);
	};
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
		// Nothing the AI did belongs to this one: it is told to the AI, and stays in the list until that is done.
		await card.locator("li").getByText("Reject", { exact: true }).click();
		await heard("1 rejected edit left");
		await page.look("rejected");
		const why = await card.locator("li p").textContent();
		if (!why.includes("Still in the video until the AI takes it back")) throw Error(`the list says "${why}"`);
		await card.locator("li").getByText("Off the list", { exact: true }).click();
		await heard("");
		equal(await card.isVisible(), false, "the list");
		equal((await answers()).sort().join(), "kept,rejected", "the answers");
	});

	const words = () => tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.overlay[0].elements.find(({ id }) => id === "c7").params.content ?? "");
	/** An AI writes another text and asks about it. */
	const writes = (text, more) =>
		steps.edit(id, [
			{ do: "text", clip: "c7", text },
			{ do: "review.note", text: `The sticker says "${text}"`, clip: "c7", review: true, ...more },
		]);

	await check("a rejected edit goes out of the film at once, and one undo has it again", async () => {
		const before = await words();
		await writes("SO CLOSE");
		await heard("1 edit to check");
		equal(await words(), "SO CLOSE", "the words of the AI");
		await page.press("1 edit to check", "#head");
		await card.locator("li").getByText("Reject", { exact: true }).click();
		await heard("");
		equal(await words(), before, `the words after Reject (${await note()})`);
		equal(await note(), "Rejected and taken out of the video", "the page");
		await page.look("taken-out");
		await page.click(1000, 650);
		await page.key("Control+z");
		await heard("1 edit to check");
		equal(await words(), "SO CLOSE", "the words after one undo");
		await page.press("1 edit to check", "#head");
		await card.locator("li").getByText("Reject", { exact: true }).click();
		await heard("");
		// The AI writes the same clip again next, and may not while the server has not heard the answer.
		await page.settled();
	});

	await check("one that was changed since stays, and the list says why", async () => {
		// In the same frame as the notes that were answered.
		await writes("NOT YET");
		await heard("1 edit to check");
		const box = await page.clip("Sticker");
		await page.click(box.x + box.width / 2, box.y + box.height / 2);
		await page.press("Text", "#title");
		await tab.locator("#settings textarea").first().fill("Mine");
		await page.click(1000, 650);
		equal(await words(), "Mine", `the person's own words (${await note()})`);
		await page.press("1 edit to check", "#head");
		await card.locator("li").getByText("Reject", { exact: true }).click();
		await heard("1 rejected edit left");
		equal(await words(), "Mine", "the words after Reject");
		const why = await card.locator("li p").textContent();
		if (!why.includes("the same was changed after it")) throw Error(`the list says "${why}"`);
		await page.look("stays");
		await page.key("Escape");
	});

	await check("the list in both languages and sizes", async () => {
		await steps.edit(id, [
			{ do: "review.note", text: "The title says what happens before it happens. This one only asks a question: does it make you want to know?", clip: "c5", review: true },
			{ do: "review.note", text: "Shorter", clip: "c3", review: true },
		]);
		await heard("2 edits to check");
		await page.pictures("waiting", "#waiting", (say) => page.press(say("2 edits to check", "2 editan perlu dicek"), "#head"));
	});

	const RELEASE = "Let the AI change this again";
	const lines = () => tab.locator("#menu .label").allTextContents();
	const middle = async (name) => {
		const { x, y, width, height } = await page.clip(name);
		return [x + width / 2, y + height / 2];
	};
	/** The clip of the AI, as it is on the disk of the server. */
	const its = () => JSON.parse(steps.stored(id)).scenes[0].tracks.overlay[0].elements.find((one) => one.id === "c7");

	await check("a note is answered by the AI, and the person answers back", async () => {
		// Where no edit of an AI waits: M goes to the note that is there.
		await page.seek(5000);
		await page.key("m");
		const field = tab.locator('input[aria-label="Note text"]');
		await field.fill("Too slow here");
		await field.blur();
		const mine = () => tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].bookmarks.find(({ note }) => note === "Too slow here"));
		const { id: at } = await mine();
		await until(() => steps.stored(id).includes(at), "the note at the server");
		await steps.edit(id, [{ do: "review.answer", note: at, text: "I cut the pause before the hit, so it comes a second earlier now." }]);
		await page.until(() => /^AI: I cut the pause/.test(document.querySelector("#note")?.textContent), "what it answered", 8000);
		await page.look("answered");
		equal(await tab.locator("#details .reply").allTextContents().then(String), "AI: I cut the pause before the hit, so it comes a second earlier now.", "under the note");
		await tab.locator('#details input[aria-label="Your answer"]').fill("Better, thanks");
		await page.key("Enter");
		equal((await mine()).replies.map(({ author, text }) => `${author}: ${text}`)[1], "user: Better, thanks", "the person's answer");
		await page.look("answered-back");
		await page.press("Done", "#details");
		await page.key("Escape");
	});

	await check("what the person changed on a clip of the AI stays theirs until its menu lets the AI change it again", async () => {
		await leave();
		id = `agents-kept-${Date.now().toString(36)}`;
		const text = JSON.parse(JSON.stringify(SAMPLE));
		text.scenes[0].tracks.overlay[0].elements.find(({ id }) => id === "c7").agentId = "sticker";
		await steps.make(id, JSON.stringify(text));
		await open();
		await page.readZoom();
		await page.openMenu(...(await middle("Sticker")));
		equal((await lines()).includes(RELEASE), false, "a line for it before the person changed anything");
		await page.key("Escape");
		await page.click(...(await middle("Sticker")));
		await page.press("Text", "#title");
		await tab.locator("#settings textarea").first().fill("Mine");
		await page.click(1000, 650);
		await until(() => its().humanFields?.length, "the server to have the person's words");
		const writes = () => steps.edit(id, [{ do: "text", clip: "c7", text: "Its" }]).then(() => "", ({ message }) => message);
		const no = await writes();
		if (!no.includes("A person set")) throw Error(`the AI was told "${no}"`);
		equal(its().params.content, "Mine", "the words");
		await page.openMenu(...(await middle("Boss fight")));
		equal((await lines()).includes(RELEASE), false, "a line for it on a clip of the person");
		await page.key("Escape");
		await page.openMenu(...(await middle("Sticker")));
		await page.look("allow");
		equal(await tab.evaluate(() => [...document.querySelectorAll("#menu .label")].filter((one) => one.scrollWidth > one.clientWidth).map((one) => one.textContent).join()), "", "lines that are cut off");
		// By the keyboard: up from the first line goes to the last, and from there to it.
		const at = (await lines()).indexOf(RELEASE);
		const from = (await lines()).length;
		if (at < 0) throw Error(`the menu has ${await lines()}`);
		await tab.locator("#menu button").first().focus();
		for (let i = from; i > at; i--) await tab.keyboard.press("ArrowUp");
		equal(await tab.evaluate(() => document.activeElement.querySelector(".label")?.textContent), RELEASE, "the line in hand");
		await tab.keyboard.press("Enter");
		await until(() => !its().humanFields?.length, "the server to have what the person allowed");
		equal(await writes(), "", "what the AI is told");
		await page.until(() => JSON.parse(editor.projectText()).scenes[0].tracks.overlay[0].elements.some(({ params }) => params.content === "Its"), "the words of the AI");
		await page.openMenu(...(await middle("Sticker")));
		equal((await lines()).includes(RELEASE), false, "a line for it once it is allowed");
		await page.key("Escape");
	});

	await check("one undo takes back what was allowed, and the line is said in Indonesian too", async () => {
		await page.click(...(await middle("Sticker")));
		await page.press("Text", "#title");
		await tab.locator("#settings textarea").first().fill("Mine again");
		await page.click(1000, 650);
		await until(() => its().humanFields?.length, "the server to have the person's words");
		await page.openMenu(...(await middle("Sticker")));
		await page.press(RELEASE, "#menu");
		await until(() => !its().humanFields?.length, "the server to have what the person allowed");
		await page.key("Control+z");
		await until(() => its().humanFields?.length, "it to be the person's again");
		equal(its().params.content, "Mine again", "the words after the undo");
		try {
			// High enough for all tracks, also with cards.
			await tab.setViewportSize({ width: 1100, height: 900 });
			await page.setStyle("capcut", "id");
			// There a text is called what it says.
			await page.openMenu(...(await middle("Mine again")));
			equal((await lines()).includes("Izinkan AI mengubah ini lagi"), true, "the line in Indonesian");
			await page.look("allow-id");
			equal(await tab.evaluate(() => [...document.querySelectorAll("#menu .label")].filter((one) => one.scrollWidth > one.clientWidth).map((one) => one.textContent).join()), "", "lines that are cut off");
			await page.key("Escape");
		} finally {
			await tab.setViewportSize({ width: 1100, height: 720 });
			await page.setStyle("plain", "en");
		}
		id = first;
	});

	const list = tab.locator("#changes");
	const row = (clip) => list.locator(`li[data-clip="${clip}"]`);
	const counts = (text) => page.until((text) => (document.querySelector('#head [data-key="changes"]')?.textContent ?? "") === text, `the header to say "${text}"`, 8000, text);
	const clipNow = (id) => tab.evaluate((id) => JSON.parse(editor.projectText()).scenes[0].tracks.overlay.flatMap(({ elements }) => elements).find((one) => one.id === id) ?? null, id);

	await check("Ctrl+Z takes back what the AI did last, all of its call, then the person's own step, redo has both again, and so after a reload", async () => {
		await leave();
		id = `agents-undo-${Date.now().toString(36)}`;
		await steps.make(id, JSON.stringify(SAMPLE));
		await open();
		await page.readZoom();
		const boom = await page.clip("Boom");
		await page.click(boom.x + boom.width / 2, boom.y + boom.height / 2);
		await page.key("Delete");
		await page.settled();
		const does = await steps.program("Helper app");
		await does(id, [{ do: "text", clip: "c7", text: "ONE" }, { do: "text", clip: "c5", text: "TWO" }]);
		const stand = () => tab.evaluate(() => {
			const { overlay, audio } = JSON.parse(editor.projectText()).scenes[0].tracks;
			const all = [...overlay, ...audio].flatMap(({ elements }) => elements);
			return [...["c7", "c5"].map((id) => all.find((one) => one.id === id).params.content ?? "-"), all.some(({ id }) => id === "c9") ? "boom" : "-"].join(" ");
		});
		const becomes = async (want, what) => {
			for (const end = Date.now() + 8000; (await stand()) !== want; await page.wait(50)) if (Date.now() > end) throw Error(`${what}: "${await stand()}", expected "${want}" (${await note()})`);
		};
		const tip = (key, want) => page.until(([key, want]) => (document.querySelector(`[data-key="${key}"][data-tip]`)?.dataset.tip ?? "").split("\n").at(-1).includes(want), `the tip of ${key} to say "${want}"`, 8000, [key, want]);
		await becomes("ONE TWO -", "the words of the AI");
		await counts("2 AI changes");
		try {
			await page.setStyle("capcut", "en");
			await tip("undo", ", by Helper app");
			await page.look("undo-of-the-ai");
			await page.key("Control+z");
			await becomes("- - -", "after one undo");
			// What was taken back is nothing to go through any more.
			await counts("");
			await tip("undo", "Delete");
			await tip("redo", ", by Helper app");
			await page.key("Control+z");
			await becomes("- - boom", "after two");
			await page.key("Control+Shift+z");
			await becomes("- - -", "after one redo");
			await page.key("Control+Shift+z");
			await becomes("ONE TWO -", "after two");
			await until(() => steps.stored(id).includes("TWO") && !steps.stored(id).includes('"c9"'), "the server to have it");
		} finally {
			await page.setStyle("plain", "en");
		}
		await page.key("Control+z");
		await page.key("Control+z");
		await becomes("- - boom", "after two undos");

		// What can't be done again is passed over: the person's own step behind it is not lost.
		await does(id, [{ do: "text", clip: "c7", text: "THREE" }]);
		await becomes("THREE - boom", "the next words of the AI");
		const again = await page.clip("Boom");
		await page.click(again.x + again.width / 2, again.y + again.height / 2);
		await page.key("Delete");
		await becomes("THREE - -", "after the person's delete");
		await page.key("Control+z");
		await page.key("Control+z");
		await becomes("- - boom", "after two undos more");
		await does(id, [{ do: "text", clip: "c7", text: "FOUR" }]);
		await becomes("FOUR - boom", "other words of the AI");
		await page.key("Control+Shift+z");
		await page.until(() => /^Can't redo .+, by Helper app: it was changed since/.test(document.querySelector("#note")?.textContent ?? ""), "the page to say why", 8000);
		equal(await stand(), "FOUR - boom", "after a redo that can't be");
		await page.look("redo-passed-over");
		await page.key("Control+Shift+z");
		await becomes("FOUR - -", "after the next redo");

		await page.settled();
		await tab.reload();
		await page.until(() => window.editor?.stats.drawn > 0 && editor.report(), "the first frame", 20000);
		await page.prepare();
		await open();
		await page.key("Control+z");
		await becomes("FOUR - boom", "after a reload and one undo");
		await page.key("Control+z");
		await becomes("- - boom", "after a reload and two");

		// Letters that are being typed when the page loads again are not lost.
		await page.readZoom();
		await page.click(...(await middle("Title")));
		await page.press("Text", "#title");
		await tab.locator("#settings textarea").first().fill("Half a word");
		await tab.reload();
		await page.until(() => window.editor?.stats.drawn > 0 && editor.report(), "the first frame", 20000);
		await page.prepare();
		await open();
		await becomes("- Half a word boom", "what was typed");
		await page.readZoom();
		id = first;
	});

	await check("what an AI changes in the open project is counted in the header, and told clip by clip", async () => {
		await leave();
		id = `agents-clips-${Date.now().toString(36)}`;
		await steps.make(id, JSON.stringify(SAMPLE));
		await open();
		await page.readZoom();
		// What the person does is none of it.
		const boom = await page.clip("Boom");
		await page.click(boom.x + boom.width / 2, boom.y + boom.height / 2);
		await page.key("Delete");
		await page.settled();
		await steps.edit(id, [{ do: "text", clip: "c7", text: "LOOK" }, { do: "text.add", text: "BRAND NEW", id: "fresh", start: 20 }, { do: "delete", clip: "c8" }]);
		await counts("3 AI changes");
		await page.press("3 AI changes", "#head");
		await list.waitFor();
		equal((await list.locator("li").evaluateAll((all) => all.map((one) => one.dataset.clip))).sort().join(), "c7,c8,fresh", "the clips in the list");
		equal(await row("c7").locator("p").allTextContents().then(String), 'Text: – → "LOOK"', "what is different on the text");
		equal(await row("fresh").locator("p").textContent(), "New", "the new one");
		equal(await row("c8").locator("p").textContent(), "Deleted", "the one that went");
		await page.look("clip-by-clip");
	});

	await check("one clip goes back and the others stay, one is kept, and undo has the AI's again", async () => {
		await row("c7").getByText("Undo", { exact: true }).click();
		await counts("2 AI changes");
		equal((await clipNow("c7")).params.content, undefined, `the words of before (${await note()})`);
		if (!(await clipNow("fresh"))) throw Error("the new text went too");
		await row("fresh").getByText("Keep", { exact: true }).click();
		await counts("1 AI change");
		// By the keyboard: the keys stay in the list, and Enter on Undo brings the deleted one back.
		await row("c8").getByText("Undo", { exact: true }).focus();
		await tab.keyboard.press("Enter");
		await counts("");
		equal(await list.isVisible(), false, "the list, when nothing is left");
		await until(() => steps.stored(id).includes('"c8"'), "the clip at the server");
		await page.click(1000, 650);
		await page.key("Control+z");
		await page.key("Control+z");
		equal((await clipNow("c7")).params.content, "LOOK", "the words after two undos");
		// What is the AI's again is in the list again, but for the one that was kept.
		await counts("2 AI changes");
		await page.press("2 AI changes", "#head");
		equal((await list.locator("li").evaluateAll((all) => all.map((one) => one.dataset.clip))).sort().join(), "c7,c8", "the clips in the list");
		await page.press("Keep all", "#changes");
		await counts("");
	});

	await check("a clip that the person changed too asks before it goes back, a kept one stays kept, and the list outlives a reload", async () => {
		const title = async () => (await clipNow("c5")).params.content;
		const writes = async (text) => {
			await page.click(...(await middle("Title")));
			await page.press("Text", "#title");
			await tab.locator("#settings textarea").first().fill(text);
			await page.click(1000, 650);
			await until(() => steps.stored(id).includes(text), "the words at the server");
		};
		await steps.edit(id, [{ do: "text", clip: "c5", text: "FROM THE AI" }, { do: "text", clip: "fresh", text: "NEWER" }]);
		await counts("2 AI changes");
		await writes("Mine");
		await page.press("2 AI changes", "#head");
		await row("c5").getByText("Undo", { exact: true }).click();
		equal(await row("c5").locator("p").last().textContent(), "You changed it too. Your change goes as well.", "the question");
		equal(await title(), "Mine", "the words before the answer");
		await page.look("changed-too");
		await row("c5").getByText("Leave it", { exact: true }).click();
		await row("c5").getByText("Undo", { exact: true }).click();
		await row("c5").getByText("Undo both", { exact: true }).click();
		await counts("1 AI change");
		equal(await title(), undefined, `the words of before (${await note()})`);
		await page.click(1000, 650);

		// What is kept is not asked about again when the person goes on with it.
		await steps.edit(id, [{ do: "text", clip: "c5", text: "ONCE MORE" }]);
		await counts("2 AI changes");
		// The list is still open.
		await row("c5").getByText("Keep", { exact: true }).click();
		await counts("1 AI change");
		await page.key("Escape");
		await writes("Mine again");
		await page.wait(800);
		await counts("1 AI change");

		await tab.reload();
		await page.until(() => window.editor?.stats.drawn > 0 && editor.report(), "the first frame", 20000);
		await page.prepare();
		await open();
		await page.readZoom();
		await counts("1 AI change");
		await page.press("1 AI change", "#head");
		await row("fresh").getByText("Undo", { exact: true }).click();
		await counts("");
		equal((await clipNow("fresh")).params.content, "BRAND NEW", "the words of the other one");
		equal(await title(), "Mine again", "the words of the kept one");
	});

	await check("the list of changes in both languages and sizes", async () => {
		await steps.edit(id, [{ do: "text", clip: "c7", text: "A longer line of text that says what happens next" }, { do: "move", clip: "c7", start: 13.5 }]);
		await counts("1 AI change");
		await page.pictures("changes", "#changes", () => tab.locator('#head [data-key="changes"]').click());
		await page.press("1 AI change", "#head");
		await page.press("Keep all", "#changes");
		await counts("");
		id = first;
	});

	await check("what an AI did while the person was away is one line", async () => {
		await leave();
		equal(await away.isVisible(), false, "the line in a project that is edited alone");
		await steps.edit(id, [{ do: "text", clip: "c7", text: "WAIT FOR IT" }, { do: "delete", clip: "c8" }], "Later");
		await open();
		await away.waitFor();
		equal(await away.locator("p").textContent(), "The AI changed 2 places while you were away", "the line");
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
		await page.press("Clip by clip", "#away");
		await list.waitFor();
		equal(await list.locator("li").count() > 0, true, "clips in the list");
		await page.look("away-clips");
		await page.key("Escape");
		await comes();
		await page.press("Earlier versions", "#away");
		await tab.locator("#versions li button").first().waitFor();
		equal(await away.isVisible(), false, "the line");
		await page.key("Escape");
	});
}
