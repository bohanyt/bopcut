// A film that an AI laid out and a person corrects, both at it again and again: what the person did stays, each side is
// told what the other one did, and all of it can be taken back. together.mjs has the AI's edits while the person is at work.
import { equal } from "../lib/checks.mjs";
import { FILES, project, scene, track } from "../lib/project.mjs";
import { allTheSame as same } from "../lib/same.mjs";

const S = 120_000;
export const seconds = 120;

/** What an AI sends to lay the film out. `suffix` tells the ids of one time from those of the next. */
const film = (suffix = "") => [
	...[1, 2, 3, 4].map((n) => ({ do: "place", media: `m${n}`, kind: "video", length: FILES[n - 1].seconds, duration: 3, insert: true, id: `v${n}${suffix}`, name: `Shot ${n}` })),
	...["HOOK", "MIDDLE", "END"].map((text, i) => ({ do: "text.add", text, start: [0, 4, 9][i], duration: 2, id: `t${i + 1}${suffix}` })),
	{ do: "place", media: "s1", kind: "audio", length: 11, duration: 11, start: 0, id: `song${suffix}`, name: "Song", volume: -20 },
];

export default async function (page, check, { steps }) {
	if (!steps) {
		await check("the server of the steps runs", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	const { tab } = page;
	const allTheSame = (...of) => same(...of, { made: true });
	let id = "";
	let count = 0;
	let ai = null;
	const note = () => tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
	const clips = () => tab.evaluate(() => JSON.parse(editor.projectText()).scenes.flatMap(({ tracks: { overlay, main, audio } }) => [...overlay, main, ...audio].flatMap(({ elements }) => elements)));
	const one = async (clip) => (await clips()).find((it) => it.id === clip);
	/** Each clip as `id "words" start-end`, in the order of their ids. */
	const film_ = async () => (await clips()).map((c) => `${c.id} "${c.params.content ?? c.name}" ${c.startTime / S}-${(c.startTime + c.duration) / S}`).sort().join(", ");
	const middle = async (name) => {
		const { x, y, width, height } = await page.clip(name);
		return [x + width / 2, y + height / 2];
	};
	const counts = (text) => page.until((text) => (document.querySelector('#head [data-key="changes"]')?.textContent ?? "") === text, `the header to say "${text}"`, 8000, text);
	const list = tab.locator("#changes");
	/** What the AI is told, also when that is no. */
	const does = (ops, who = ai) => who(id, ops).catch(({ message }) => message);
	const has = (text, what) => {
		if (!text.includes(what)) throw Error(`the AI was told "${text}", without "${what}"`);
	};
	/** A new project with the film of the AI in it, open in the page. */
	const begin = async () => {
		id = `both-${++count}-${Date.now().toString(36)}`;
		await steps.make(id, JSON.stringify(project("Short", [scene("s", "Main scene", [], track("m", "Main track", "video", []), [], { isMain: true })])));
		ai = await steps.program("Helper app");
		await ai(id, film());
		await page.openShared(id);
		await page.settled();
	};
	const write = async (name, words) => {
		await page.click(...(await middle(name)));
		await page.press("Text", "#title");
		await tab.locator("#settings textarea").first().fill(words);
		await page.click(1000, 650);
		await page.settled();
	};
	const remove = async (name) => {
		await page.click(...(await middle(name)));
		await page.key("Delete");
		await page.settled();
	};

	await check("the AI deletes the clip in the person's hand: the page says who did, and one undo brings it back", async () => {
		await begin();
		const [x, y] = await middle("MIDDLE");
		await tab.mouse.move(x, y);
		await tab.mouse.down();
		await tab.mouse.move(x + 60, y, { steps: 4 });
		await ai(id, [{ do: "delete", clip: "t2" }]);
		await page.until(() => /deleted/.test(document.querySelector("#note")?.textContent ?? ""), "the page to say it", 8000);
		equal(await note(), 'Helper app deleted "MIDDLE". Undo brings it back', "the page");
		await page.look("deleted-in-hand");
		await tab.mouse.move(x + 90, y, { steps: 2 });
		await tab.mouse.up();
		equal(await note(), 'Helper app deleted "MIDDLE". Undo brings it back', "the page after the hand went on and let go");
		equal(await one("t2"), undefined, "the clip");
		await allTheSame(page, steps, id);
		await page.key("Control+z");
		equal((await one("t2"))?.startTime, 4 * S, "where the clip is after one undo");
		// The list has it where it was too, and not where it was held.
		await page.key("Control+Shift+z");
		await page.until(() => !editor.projectText().includes("MIDDLE"), "the clip to go again");
		await counts("1 AI change");
		await page.key("Control+z");
		await counts("");
		// Done again it is to be answered again.
		await page.key("Control+Shift+z");
		await counts("1 AI change");
		await page.press("1 AI change", "#head");
		await page.press("Keep all", "#changes");
		await counts("");
		await tab.mouse.move(...(await middle("END")));
		await tab.mouse.down();
		const [ex, ey] = await middle("END");
		await tab.mouse.move(ex + 50, ey, { steps: 4 });
		await ai(id, [{ do: "delete", clip: "t3" }]);
		await page.until(() => /"END"/.test(document.querySelector("#note")?.textContent ?? ""), "the page to say it", 8000);
		await tab.mouse.up();
		await counts("1 AI change");
		await page.press("1 AI change", "#head");
		await list.locator('li[data-clip="t3"]').getByText("Undo", { exact: true }).click();
		equal((await one("t3"))?.startTime, 9 * S, "where the other one is after Undo in the list");
		equal(await list.isVisible(), false, "the list, when nothing is left");
		return allTheSame(page, steps, id);
	});

	await check("the AI cuts the clip whose end the person holds: the end is let go, and the clip is as the AI left it", async () => {
		const { x, y, width, height } = await page.clip("Shot 3");
		await tab.mouse.move(x + width - 2, y + height / 2);
		await tab.mouse.down();
		await tab.mouse.move(x + width - 30, y + height / 2, { steps: 4 });
		await ai(id, [{ do: "split", clip: "v3", at: 7 }]);
		await page.until(() => /was changed while you trimmed/.test(document.querySelector("#note")?.textContent ?? ""), "the page to say it", 8000);
		await tab.mouse.move(x + width - 40, y + height / 2, { steps: 2 });
		await tab.mouse.up();
		await page.settled();
		equal((await one("v3")).duration, 1 * S, "how long the clip is");
		return allTheSame(page, steps, id);
	});

	/** The film as the person left it. */
	let theirs = "";
	await check("the AI lays the film out anew: what the person corrected stays, and the AI hears what that was", async () => {
		await begin();
		await write("HOOK", "MY HOOK");
		const [x, y] = await middle("END");
		await page.drag([x, y], [x + 40, y]);
		const { x: left, y: top, width, height } = await page.clip("Shot 3");
		await page.drag([left + width - 2, top + height / 2], [left + width - 30, top + height / 2]);
		await remove("MIDDLE");
		theirs = await film_();
		const told = await does([{ do: "delete", clip: "t1" }]);
		has(told, 'A person set params.content on the clip "t1"');
		has(told, "Since your last call the person changed this");
		for (const what of ['t1 (text "MY HOOK"): content "HOOK" -> "MY HOOK"', '- t2 (text "MIDDLE")', "t3: 1 s later", 'v3 (video "Shot 3"): length 3 -> ']) has(told, what);
		if (/\bv1\b|\bsong\b/.test(told)) throw Error(`the AI is told of its own clips: "${told}"`);
		has(await does([{ do: "cut", from: 0, to: 3 }]), 'A person set params.content on the clip "t1"');
		has(await does([{ do: "delete", clip: "v3" }]), 'A person set duration on the clip "v3"');
		equal(await film_(), theirs, "the film after what was refused");
		// It is told once.
		const again = await does([{ do: "agent.read" }]);
		if (again.includes("Since your last call")) throw Error(`told twice: "${again}"`);
		for (const clip of ["v1", "v2", "song"]) has(await does([{ do: "delete", clip }]), "ok deleted");
		await does(film("-new"));
		await page.until(() => editor.projectText().includes("song-new"), "the new film");
		const now = await one("t1");
		equal(`${now.params.content} ${(await one("t3")).startTime / S}`, "MY HOOK 10", "the corrected clips");
		return allTheSame(page, steps, id);
	});

	await check("all that the AI did goes back with one press, and one undo has it again", async () => {
		await counts("11 AI changes");
		await page.press("11 AI changes", "#head");
		await list.waitFor();
		await page.look("undo-all");
		const laid = await film_();
		await page.press("Undo all", "#changes");
		await counts("");
		equal(await film_(), theirs, `the film after Undo all (${await note()})`);
		await allTheSame(page, steps, id);
		await page.click(1000, 650);
		await page.key("Control+z");
		equal(await film_(), laid, "the film after one undo");
		return allTheSame(page, steps, id);
	});

	await check("the film as the person corrected it is an earlier version", async () => {
		const versions = await does([{ do: "review.versions" }]);
		has(versions, "versions=2");
		const compared = await does([{ do: "review.compare", version: "v2" }]);
		if (compared.includes("MY HOOK")) throw Error(`the version is without the person's words: "${compared}"`);
		has(await does([{ do: "review.restore", version: "v2" }]), 'Send it with "over":true when they asked for it');
	});

	await check("a text that the person wrote and the AI then takes away is in the list, and comes back as they wrote it", async () => {
		await begin();
		// From an empty list on: also what the AI made before the person came to it is open still.
		await ai(id, [{ do: "text.add", text: "ITS", start: 2, duration: 1.5, id: "x" }]);
		await counts("1 AI change");
		await write("ITS", "MINE");
		await does([{ do: "delete", clip: "x", over: true }, { do: "text", clip: "t3", text: "OTHER" }]);
		await counts("2 AI changes");
		await page.press("2 AI changes", "#head");
		const row = list.locator('li[data-clip="x"]');
		equal(await row.locator(".label").textContent(), "MINE", "the one that went");
		equal(await row.locator("p").textContent(), "Deleted", "what is said of it");
		await page.press("Undo all", "#changes");
		await counts("");
		equal(`${(await one("x"))?.params.content} ${(await one("t3")).params.content}`, "MINE END", "the words after Undo all");
		await allTheSame(page, steps, id);
		// What undo has again is in the list again.
		await page.click(1000, 650);
		await page.key("Control+z");
		await counts("2 AI changes");
		await page.key("Control+Shift+z");
		await counts("");
		equal((await one("x"))?.params.content, "MINE", "the words after redo");
		return allTheSame(page, steps, id);
	});

	await check("what the person took back or turned down is told to the AI too", async () => {
		await begin();
		await does([{ do: "speed", clip: "v2", rate: 2, ripple: true }, { do: "review.note", text: "The middle is faster", clip: "v2", review: true }]);
		await page.until(() => (document.querySelector('#head [data-key="waiting"]')?.textContent ?? "") === "1 edit to check", "the edit to check");
		await page.press("1 edit to check", "#head");
		await tab.locator("#waiting li").getByText("Reject", { exact: true }).click();
		await page.until(() => /taken out of the video/.test(document.querySelector("#note")?.textContent ?? ""), "the edit to go", 8000);
		await page.settled();
		const told = await does([{ do: "agent.read" }]);
		has(told, "note n1: rejected");
		has(told, "v2");
	});

	await check("what the AI did with the page closed can go back at once, and what the person did since asks first", async () => {
		await begin();
		await write("HOOK", "MINE");
		theirs = await film_();
		await tab.evaluate(() => editor.openProject(editor.projectText()));
		await page.wait(300);
		await does([{ do: "text", clip: "t2", text: "AWAY" }, { do: "text", clip: "no-such", text: "x" }, { do: "delete", clip: "t3" }]);
		await page.openShared(id);
		await tab.locator("#away").waitFor();
		equal(await tab.locator("#away p").textContent(), "The AI changed 1 place while you were away", "the line");
		await page.press("Clip by clip", "#away");
		equal(await list.locator("li").count(), 1, "clips in the list");
		await page.press("Undo all", "#changes");
		await counts("");
		equal(await film_(), theirs, "the film");
		return allTheSame(page, steps, id);
	});

	await check("what the AI writes to the person is said once, also when it came while the page was closed", async () => {
		await begin();
		await does([{ do: "note", text: "Is the hook strong enough?", start: 1 }]);
		await page.until(() => document.querySelector("#note")?.textContent === "AI: Is the hook strong enough?", "the question", 8000);
		await page.look("it-asks");
		await tab.evaluate(() => editor.openProject(editor.projectText()));
		await page.wait(300);
		await does([{ do: "text", clip: "t2", text: "AWAY" }, { do: "note", text: "The end needs a picture", start: 9 }]);
		await page.openShared(id);
		await tab.locator("#away").waitFor();
		equal(await tab.locator("#away p").textContent(), 'The AI changed 1 place while you were away. It wrote: "The end needs a picture"', "the line");
		// What they had seen before they left is nothing new.
		await counts("1 AI change");
		await page.look("it-wrote");
	});

	await check("two programs are told of each other, and the person's undo takes back one call at a time", async () => {
		await begin();
		const other = await steps.program("Second app");
		await does([{ do: "text", clip: "t2", text: "SECOND" }], other);
		const told = await does([{ do: "text", clip: "t3", text: "FIRST" }]);
		has(told, "Since your last call another program changed this");
		await page.until(() => editor.projectText().includes("FIRST"), "both");
		await page.click(1000, 650);
		await page.key("Control+z");
		equal(`${(await one("t2")).params.content} ${(await one("t3")).params.content}`, "SECOND END", "the words after one undo");
		await page.key("Control+z");
		equal((await one("t2")).params.content, "MIDDLE", "the words after two");
		return allTheSame(page, steps, id);
	});
}
