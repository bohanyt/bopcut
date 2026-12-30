// A person and an agent in one project at once: the person has another scene open than the one the agent edits, holds
// a slider, or types. Nothing gets lost, and nobody is moved. together-film.mjs has what needs the film itself.
import { equal } from "../lib/checks.mjs";
import { FILM } from "../lib/page.mjs";
import { clip, compound, SAMPLE, scene, TEXT, track, video } from "../lib/project.mjs";
import { allTheSame } from "../lib/same.mjs";

const S = 120_000;

/** `SAMPLE` with a compound clip at its end, and a second cut. */
const words = (id, name, start, length) => clip(id, name, TEXT, start, length, { params: { content: name } });
function trip() {
	const made = JSON.parse(JSON.stringify(SAMPLE));
	made.scenes[0].tracks.main.elements.push(clip("card", "Intro card", compound("inner"), 16000, 6000));
	made.scenes.push(
		scene("inner", "Intro card", [track("it", "", "text", [words("i1", "Hello", 1000, 3000), words("i2", "Bye", 6000, 2000)])], track("im", "", "video", [clip("i3", "Inside", video("m2"), 0, 10000)]), [], { kind: "compound" }),
		scene("short", "Short", [track("st", "", "text", [words("s1", "Fast", 500, 1500), words("s2", "Faster", 2500, 1500)])], track("sm", "", "video", [clip("s3", "Best part", video("m3"), 0, 6000)]), []),
	);
	return JSON.stringify(made);
}

export default async function (page, check, { steps }) {
	if (!steps) {
		await check("the server of the steps runs", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	const { tab } = page;
	const id = `together-${Date.now().toString(36)}`;
	const place = () => tab.evaluate(() => JSON.stringify(editor.where()));
	const note = () => tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
	const all = () => tab.evaluate(() => JSON.parse(editor.projectText()));
	/** A clip of the project as the page has it, of whatever scene. */
	const one = async (clip) => (await all()).scenes.flatMap(({ tracks: { overlay, main, audio } }) => [...overlay, main, ...audio].flatMap(({ elements }) => elements)).find((it) => it.id === clip);
	/** Waits until the page has what the agent did, as this text somewhere in the project. */
	const arrived = (text) => page.until((text) => editor.projectText().includes(text), `"${text}" in the page`, 8000, text);
	const middle = async (name) => {
		const { x, y, width, height } = await page.clip(name);
		return [x + width / 2, y + height / 2];
	};
	const pick = async (name) => page.click(...(await middle(name)));
	const cut = async (which) => {
		await page.press("Scenes", "#tabs");
		await page.wait(200);
		await tab.locator(`#bin [data-key="open:${which}"]`).click();
		await page.wait(300);
	};

	/** Where the person was in the main scene before the compound clip was opened. */
	let left = null;
	await check("inside a compound clip the person stays where they are while the agent edits the main scene", async () => {
		await steps.make(id, trip());
		await page.openShared(id);
		await page.go(17);
		await page.press("Zoom in");
		left = JSON.parse(await place());
		await tab.mouse.dblclick(...(await middle("Intro card")));
		await page.settle();
		equal((await page.report()).path, 2, "scenes on the way");
		await page.go(2);
		await page.press("Zoom in");
		await pick("Hello");
		const before = await place();
		await steps.edit(id, [
			{ do: "place", text: "MAIN ONE", start: 9, duration: 1, track: "new", id: "m-one" },
			{ do: "trim", clip: "c1", end: 2 },
			{ do: "text", clip: "c7", text: "MAIN TWO" },
			{ do: "delete", clip: "c9" },
		]);
		await arrived("MAIN TWO");
		equal(await place(), before, "where the person is");
		equal((await page.report()).path, 2, "scenes on the way after");
		return allTheSame(page, steps, id);
	});

	await check("a clip that is held in there goes on while the agent edits both scenes", async () => {
		const [x, y] = await middle("Hello");
		const start = (await one("i1")).startTime;
		await tab.mouse.move(x, y);
		await tab.mouse.down();
		await tab.mouse.move(x + 40, y, { steps: 4 });
		await steps.edit(id, [{ do: "move", clip: "m-one", start: 10 }]);
		await steps.edit(id, [{ do: "text", clip: "i2", scene: "inner", text: "SEE YOU" }]);
		await arrived("SEE YOU");
		await tab.mouse.move(x + 80, y, { steps: 4 });
		await tab.mouse.up();
		await page.wait();
		const after = (await one("i1")).startTime;
		if (!(after > start + 0.3 * S)) throw Error(`the clip went from ${start / S} to ${after / S} s (${await note()})`);
		equal((await one("m-one")).startTime, 10 * S, "the clip the agent moved");
		return allTheSame(page, steps, id);
	});

	await check("back in the main scene the person is where they left it, with what the agent did", async () => {
		await page.press("Back to Main scene");
		const now = JSON.parse(await place());
		equal(`${now.scene} ${now.playhead} ${now.zoom} ${now.scroll}`, `${left.scene} ${left.playhead} ${left.zoom} ${left.scroll}`, "where the person is");
		equal(now.picked.join(), "card", "what is selected");
		equal((await one("c7")).params.content, "MAIN TWO", "the agent's words");
	});

	await check("in the main scene nothing moves while the agent edits inside the compound clip and in the other cut", async () => {
		const before = await place();
		await steps.edit(id, [
			{ do: "place", scene: "inner", text: "INSIDE", start: 0, duration: 1, track: "new", id: "in-1" },
			{ do: "trim", scene: "short", clip: "s3", end: 5 },
			{ do: "delete", scene: "short", clip: "s2" },
			{ do: "text", scene: "short", clip: "s1", text: "QUICK" },
		]);
		await arrived("QUICK");
		equal(await place(), before, "where the person is");
		return allTheSame(page, steps, id);
	});

	await check("in the other cut the person stays there when the agent opens and edits the main one", async () => {
		await cut("short");
		await page.go(1);
		const before = await place();
		equal(JSON.parse(before).scene, "short", "the cut the person sees");
		await steps.edit(id, [{ do: "scenes.open", scene: "s" }, { do: "text", clip: "c5", text: "MAIN THREE" }]);
		await arrived("MAIN THREE");
		equal(await place(), before, "where the person is");
		// The person edits the cut they see, though the project has the other one open.
		await pick("QUICK");
		await page.key("Delete");
		equal(await one("s1"), undefined, `the clip the person deleted (${await note()})`);
		await page.key("Control+z");
		equal((await one("s1"))?.params.content, "QUICK", "it after one undo");
		equal((await one("c5")).params.content, "MAIN THREE", "the agent's words after it");
		equal(JSON.parse(await place()).scene, "short", "the cut the person sees after that");
		return allTheSame(page, steps, id);
	});

	await check("the agent deletes the cut the person is in: they see the main one and can go on", async () => {
		await steps.edit(id, [{ do: "scenes.delete", scene: "short" }]);
		await page.until(() => editor.where().scene === "s", "the main scene");
		await page.settle();
		const { playhead, length } = await page.report();
		if (playhead > length) throw Error(`the playhead is at ${playhead / S} of ${length / S} s`);
		await page.look("cut-gone");
		await pick("Opening");
		await page.key("Delete");
		equal(await one("c1"), undefined, `the clip the person deleted (${await note()})`);
		await page.key("Control+z");
		equal(!!(await one("c1")), true, "it after one undo");
		return allTheSame(page, steps, id);
	});

	await check("the agent takes the compound clip apart the person is in: they are back where they left the main scene", async () => {
		await page.go(16);
		await page.press("Zoom out");
		const before = JSON.parse(await place());
		await tab.mouse.dblclick(...(await middle("Intro card")));
		await page.settle();
		equal((await page.report()).path, 2, "scenes on the way");
		await page.go(9);
		await page.press("Zoom in");
		await page.press("Zoom in");
		await steps.edit(id, [{ do: "uncompound", clip: "card" }]);
		await page.until(() => editor.report().path === 1, "the main scene");
		const now = JSON.parse(await place());
		equal(`${now.scene} ${now.playhead} ${now.zoom} ${now.scroll}`, `${before.scene} ${before.playhead} ${before.zoom} ${before.scroll}`, "where the person is");
		return allTheSame(page, steps, id);
	});

	// The person's hand is on a clip in the panel --------------------------------------------------------

	const other = `${id}-panel`;
	const scale = () => tab.locator('#settings [data-key="scale"] input[type="range"]');
	const typed = () => tab.locator('#settings [data-key="scale"] input[role="spinbutton"]');

	await check("a slider that is held stays in the hand while the agent changes that clip and another one", async () => {
		await steps.make(other, JSON.stringify({ ...SAMPLE, metadata: { id: other, name: "Panel" } }));
		await page.openShared(other);
		await page.go(4);
		await page.click(page.x(4000), FILM);
		await scale().scrollIntoViewIfNeeded();
		const { x, y, width, height } = await scale().boundingBox();
		await tab.mouse.move(x + width / 2, y + height / 2);
		await tab.mouse.down();
		await tab.mouse.move(x + width * 0.6, y + height / 2, { steps: 4 });
		await page.wait();
		const at = await typed().inputValue();
		// The same setting, another one of the same clip, and then another clip.
		await steps.edit(other, [{ do: "transform", clip: "c2", scale: 0.5 }]);
		await steps.edit(other, [{ do: "transform", clip: "c2", x: 200 }]);
		await steps.edit(other, [{ do: "transform", clip: "c3", scale: 0.7 }, { do: "text", clip: "c7", text: "ANOTHER" }]);
		await arrived("ANOTHER");
		equal(await typed().inputValue(), at, "the number while it is held");
		const held = (await one("c2")).params;
		equal(held["transform.positionX"], 200, "the agent's place while it is held");
		if (held["transform.scaleX"] === 0.5) throw Error("the film shows the agent's size while the person holds the slider");
		await tab.mouse.move(x + width * 0.7, y + height / 2, { steps: 4 });
		await tab.mouse.up();
		await page.wait();
		const mine = (await one("c2")).params;
		if (!(mine["transform.scaleX"] > held["transform.scaleX"])) throw Error(`the size went from ${held["transform.scaleX"]} to ${mine["transform.scaleX"]} (${await note()})`);
		equal(mine["transform.positionX"], 200, "the agent's place");
		equal((await one("c3")).params["transform.scaleX"], 0.7, "the other clip");
		await allTheSame(page, steps, other);
		await page.key("Control+z");
		const back = (await one("c2")).params;
		equal(`${back["transform.scaleX"]} at ${back["transform.positionX"]}`, "0.5 at 200", "the clip after one undo");
		await page.key("Control+Shift+z");
		equal((await one("c2")).params["transform.scaleX"], mine["transform.scaleX"], "the size after redo");
		return allTheSame(page, steps, other);
	});

	await check("a number that is typed is not lost when the agent changes the same clip meanwhile", async () => {
		await typed().scrollIntoViewIfNeeded();
		await typed().click();
		const before = (await one("c2")).params["transform.scaleX"];
		await tab.keyboard.type("15");
		// Another speed brings another line into the panel.
		await steps.edit(other, [{ do: "speed", clip: "c2", rate: 1.25 }]);
		await arrived('"rate":1.25');
		await page.wait(400);
		await tab.keyboard.type("0");
		await page.look("typed-number");
		equal(await typed().inputValue(), "150", "the number in the field");
		await page.key("Enter");
		const after = (await one("c2")).params["transform.scaleX"];
		if (after === before) throw Error(`the size is still ${before} (${await note()})`);
		equal(Number((await typed().inputValue()).replace(",", ".")), 150, "the number after Enter");
		await page.wait(300);
		equal(await tab.locator('#settings [data-key="pitch"]').count(), 1, "the line that the other speed brings");
		return allTheSame(page, steps, other);
	});

	await check("a button of the panel that is pressed right after typing gets the press, though the agent's change waits for it", async () => {
		await typed().scrollIntoViewIfNeeded();
		await typed().click();
		await tab.keyboard.type("12");
		// As fast as before: the line goes out of the panel again.
		await steps.edit(other, [{ do: "speed", clip: "c2", rate: 1 }]);
		await page.until(() => !editor.projectText().includes('"rate":1.25'), "the old speed in the page", 8000);
		await page.wait(300);
		equal(await tab.locator('#settings [data-key="pitch"]').count(), 1, "the line while the person types");
		const at = await tab.evaluate(() => {
			window.presses = 0;
			const [left, top, right, bottom] = Object.values((({ left, top, right, bottom }) => ({ left, top, right, bottom }))(document.querySelector("#settings").getBoundingClientRect()));
			for (const button of document.querySelectorAll("#settings button:not([disabled])")) {
				const box = button.getBoundingClientRect();
				const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
				if (box.width < 8 || x < left || x > right || y < top || y > bottom || !button.contains(document.elementFromPoint(x, y))) continue;
				// Only the press counts here, not what it does.
				button.addEventListener("click", (event) => { window.presses += 1; event.stopImmediatePropagation(); }, { capture: true, once: true });
				return [x, y];
			}
			return null;
		});
		if (!at) throw Error("no button of the panel is in view");
		await tab.mouse.move(...at);
		await tab.mouse.down();
		await page.wait(200);
		await tab.mouse.up();
		await page.wait(300);
		equal(await tab.evaluate(() => window.presses), 1, "presses that arrived");
		equal(await tab.locator('#settings [data-key="pitch"]').count(), 0, "the line after the press");
		// The way of a finger: it is up first, then the field is left, and the click comes last.
		await typed().click();
		await tab.keyboard.type("12");
		await steps.edit(other, [{ do: "speed", clip: "c2", rate: 1.25 }]);
		await page.until(() => editor.projectText().includes('"rate":1.25'), "the new speed in the page", 8000);
		await page.wait(300);
		equal(await tab.locator('#settings [data-key="pitch"]').count(), 0, "no line while the person types");
		const lives = await tab.evaluate(async () => {
			const button = document.querySelector("#settings button:not([disabled])");
			const pointer = (kind) => button.dispatchEvent(new PointerEvent(kind, { bubbles: true, pointerType: "touch", buttons: kind === "pointerdown" ? 1 : 0 }));
			pointer("pointerdown");
			pointer("pointerup");
			document.activeElement.blur();
			await new Promise((done) => setTimeout(done, 60));
			return button.isConnected;
		});
		equal(lives, true, "the button is still there when the click of the finger comes");
		await page.wait(600);
		equal(await tab.locator('#settings [data-key="pitch"]').count(), 1, "the line afterwards");
		return allTheSame(page, steps, other);
	});

	const area = tab.locator("#settings textarea").first();
	await check("a text that is typed stays whole while the agent writes the same clip and another one", async () => {
		await pick("Sticker");
		await page.press("Text", "#title");
		await area.click();
		await page.key("Control+a");
		await tab.keyboard.type("What I ");
		await steps.edit(other, [{ do: "text", clip: "c7", text: "ITS WORDS" }, { do: "transform", clip: "c7", y: -300 }]);
		await tab.keyboard.type("really ");
		await steps.edit(other, [{ do: "text", clip: "c6", text: "THE OTHER" }, { do: "place", text: "NEW", start: 1, duration: 2, track: "new", id: "new-1" }]);
		await arrived("THE OTHER");
		await page.wait(300);
		await tab.keyboard.type("said");
		await page.wait();
		equal(await area.inputValue(), "What I really said", "the field");
		equal((await one("c7")).params.content, "What I really said", "the film while it is typed");
		await page.click(1000, 650);
		const mine = await one("c7");
		equal(mine.params.content, "What I really said", `the words (${await note()})`);
		equal(mine.params["transform.positionY"], -300, "where the agent put them");
		equal((await one("c6")).params.content, "THE OTHER", "the other clip");
		await allTheSame(page, steps, other);
		await page.key("Control+z");
		equal((await one("c7")).params.content, "ITS WORDS", "the words after one undo");
		equal(!!(await one("new-1")), true, "the agent's new clip after it");
		return allTheSame(page, steps, other);
	});

	await check("the agent deletes the clip whose text is typed: the field goes, and the rest stays", async () => {
		await pick("Sticker");
		await area.click();
		await tab.keyboard.type("!");
		await steps.edit(other, [{ do: "delete", clip: "c7" }, { do: "text", clip: "c5", text: "LEFT" }]);
		await arrived("LEFT");
		await tab.keyboard.type("?");
		await page.click(1000, 650);
		await page.wait(300);
		await page.look("typed-clip-gone");
		equal(await one("c7"), undefined, "the clip");
		equal((await page.report()).selected, 0, "selected clips");
		equal(await area.count(), 0, "fields of its text");
		return allTheSame(page, steps, other);
	});
}
