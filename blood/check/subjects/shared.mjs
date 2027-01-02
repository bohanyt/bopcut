// A project of the server (blood/server), open in several tabs and edited by an agent besides:
// every change is a step that goes to the server and comes to everybody else.
import { createHash } from "node:crypto";
import fs from "node:fs";
import { ANTON, antonAs } from "../lib/anton.mjs";
import { equal } from "../lib/checks.mjs";
import { FILM, RULER, SOUND, TITLES } from "../lib/page.mjs";
import { SAMPLE } from "../lib/project.mjs";
import { trapOnAMove } from "../lib/trap.mjs";

/** Two seconds of silence as a WAV file. */
function silence() {
	const samples = 16000;
	const wav = Buffer.alloc(44 + samples, 128);
	wav.write("RIFF", 0);
	wav.writeUInt32LE(36 + samples, 4);
	wav.write("WAVEfmt ", 8);
	wav.writeUInt32LE(16, 16);
	wav.writeUInt16LE(1, 20);
	wav.writeUInt16LE(1, 22);
	wav.writeUInt32LE(8000, 24);
	wav.writeUInt32LE(8000, 28);
	wav.writeUInt16LE(1, 32);
	wav.writeUInt16LE(8, 34);
	wav.write("data", 36);
	wav.writeUInt32LE(samples, 40);
	return wav;
}

/** A picture of one colour as a BMP file. */
function plainPicture([red, green, blue]) {
	const [w, h] = [32, 18];
	const bmp = Buffer.alloc(54 + w * h * 4);
	bmp.write("BM", 0);
	bmp.writeUInt32LE(bmp.length, 2);
	bmp.writeUInt32LE(54, 10);
	bmp.writeUInt32LE(40, 14);
	bmp.writeInt32LE(w, 18);
	bmp.writeInt32LE(h, 22);
	bmp.writeUInt16LE(1, 26);
	bmp.writeUInt16LE(32, 28);
	for (let i = 54; i < bmp.length; i += 4) bmp.set([blue, green, red, 255], i);
	return bmp;
}

/** Three tabs, and a server that stops and starts. */
export const seconds = 180;

export default async function (page, check, { steps }) {
	if (!steps) {
		await check("the server of the steps runs", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	const id = `trip-${Date.now().toString(36)}`;
	let other = null;
	let third = null;
	let agent = null;

	/** What a screen reader hears of a clip in a tab, without its name. */
	const span = async (tab, name) =>
		(await tab.clip(name)).says.slice(name.length + 2);
	/** Waits until a tab shows a clip that says this. */
	const shows = (tab, says) =>
		tab.until(
			(says) =>
				[...document.querySelectorAll("#access button")].some(
					(button) => button.ariaLabel.startsWith(says),
				),
			`a clip that says "${says}" in the ${tab === page ? "first" : tab === other ? "second" : "third"} tab`,
			10000,
			says,
		);
	const clips = async (tab, count) => {
		await tab.until(
			(count) => editor.report().clips === count,
			`${count} clips`,
			10000,
			count,
		).catch(async (error) => {
			const { has, says } = await tab.tab.evaluate(() => ({ has: editor.report().clips, says: [...document.querySelectorAll("#note, #versions .line")].map((one) => one.textContent).join(" / ") }));
			throw Error(`${error.message}: the ${[page, other, third].indexOf(tab) + 1}. tab has ${has} and says "${says}"`);
		});
	};
	/** The project as a tab's module holds it: the bytes every writer has to end with. */
	// As the server stores it: with the length of the project worked out.
	const textOf = (tab) =>
		tab.tab.evaluate(() => new TextDecoder().decode(editor.host().save({ length: true }).text));
	const seenBy = (tab) => tab.tab.evaluate(() => editor.host().seen);
	const last = async () => {
		const response = await fetch(`${steps.address()}/${id}`, { signal: AbortSignal.timeout(10000) });
		return JSON.parse((await response.text()).split("\n", 1)[0]).last;
	};
	/** What a promise gives, or a failure that says what was waited for. */
	const within = (promise, wait, what) => {
		let timer;
		const late = new Promise((_, fail) => (timer = setTimeout(() => fail(Error(`waited too long for ${what}`)), wait)));
		return Promise.race([promise, late]).finally(() => clearTimeout(timer));
	};
	/** Waits until the server has every step, and every writer every step of the server. */
	const everybodyHasAll = async (tabs) => {
		const until = Date.now() + 20000;
		for (;;) {
			const all = [...tabs.map((tab) => tab.settled()), agent.settled()];
			const names = [...tabs.map((_, i) => `tab ${i + 1}`), "the agent"];
			await Promise.all(all.map((one, i) => within(one, until - Date.now() + 5000, `${names[i]} to have every answer of the server`)));
			const at = await last();
			const seen = await Promise.all(tabs.map(seenBy));
			if ([...seen, agent.host.seen].every((number) => number === at)) return at;
			if (Date.now() > until)
				throw Error(`the server has ${at} steps, the writers ${[...seen, agent.host.seen]}`);
			await page.wait(100);
		}
	};
	/** Fails unless everybody holds the same project as the server stores. */
	const allTheSame = async (tabs) => {
		const at = await everybodyHasAll(tabs);
		const texts = await Promise.all(tabs.map(textOf));
		const saved = await fetch(`${steps.address()}/${id}/save`, { method: "POST", signal: AbortSignal.timeout(10000) });
		equal(saved.ok, true, "the server stored it");
		// The server writes the length in when it stores; a writer's own text keeps the one it was opened with, or none.
		const less = (text) => text.replace(/("metadata":\{[^{}]*?),"duration":[-+.\deE]+/, "$1");
		const stored = less(steps.stored(id));
		texts.forEach((text, i) => {
			if (less(text) !== stored) throw Error(`tab ${i + 1} has another project than the server`);
		});
		if (less(agent.text()) !== stored) throw Error("the agent has another project than the server");
		return `${at} steps, ${stored.length} bytes in ${tabs.length} tabs, the agent and the file`;
	};

	await check("two tabs and an agent open one project of the server", async () => {
		await steps.make(id, JSON.stringify(SAMPLE));
		await page.openShared(id);
		other = await page.another({ project: null });
		await other.openShared(id);
		agent = await steps.agent(id, "agent");
		equal((await page.report()).clips, 10, "clips in the first tab");
		equal((await other.report()).clips, 10, "clips in the second tab");
		const names = await Promise.all(
			[page, other].map((tab) => tab.tab.evaluate(() => editor.host().writer)),
		);
		if (names[0] === names[1]) throw Error(`both tabs are the writer ${names[0]}`);
		return `writers ${names.join(", ")} and agent`;
	});
	if (!agent) return;

	await check("the files of the server's project are in the bin, and their bytes come from there", async () => {
		const own = `${id}-files`;
		await steps.make(own, JSON.stringify(SAMPLE));
		steps.fill(own, [
			{ id: "f1", name: "hush.wav", kind: "audio", duration: 2, bytes: silence() },
			{ id: "f2", name: "red.bmp", kind: "image", bytes: plainPicture([200, 30, 20]) },
			{ id: "f3", name: "lost.mp4", kind: "video", duration: 4 },
		]);
		const tab = await page.another({ project: null });
		equal(await tab.tab.evaluate((id) => editor.openShared(id), own), true, "opened");
		await tab.settle();
		// Without the folders that another subject has opened, which every project shows.
		const says = await tab.tab.locator("#bin .tile[data-key]").evaluateAll((all) => all.filter((one) => !/^(at|into):/.test(one.dataset.key)).map((one) => `${one.ariaLabel}${one.ariaDisabled ? " off" : ""}`));
		equal(says.join("; "), "lost.mp4, Missing; Opening, Missing; Stream start, Missing; Boss fight, Missing; Reaction, Missing; Music, Missing; Boom, Missing; Voice, Missing; hush.wav, 0:02; red.bmp", "the bin: what is missing first, also what only the clips know");
		await tab.look("server-files");
		const red = await tab.tab.evaluate(() => {
			const picture = document.querySelector('#bin [data-key="f2"] canvas');
			return [...picture.getContext("2d").getImageData(64, 36, 1, 1).data.slice(0, 3)];
		});
		if (Math.abs(red[0] - 200) > 6 || red[1] > 40) throw Error(`the picture's colour is ${red}`);
		await tab.tab.locator('#bin [data-key="f1"] .face').hover();
		await tab.tab.locator('#bin [data-key="f1"] .add').click();
		await tab.wait(250);
		equal((await tab.report()).clips, 11, "clips after the plus");
		tab.noErrors();
		await tab.close();
	});

	await check("a curve that one window kept stays when another window keeps its own", async () => {
		const told = (tab, key, text) => tab.tab.evaluate(async ([key, text]) => (await import("./wants.js")).panelDid({ place: "settings", feature: "animation", does: "typed", key, text, held: false }), [key, text]);
		const kept = () => page.tab.evaluate(async () => ((await (await import("./projects.js")).givenBy("animation.kinds")).fields.library?.curves ?? []).join("; "));
		const becomes = async (wanted, when) => {
			for (let i = 0; i < 60 && (await kept()) !== wanted; i++) await page.wait(50);
			equal(await kept(), wanted, `the curves ${when}`);
		};
		const was = await kept();
		const [one, two] = ["0.31 0 0.21 1.4", "0.11 0.2 0.91 1"];
		const all = (...more) => [was, ...more].filter(Boolean).join("; ");
		await told(other, "keepCurve", one);
		await becomes(all(one), "after the first window");
		// This one was never left, so nothing told it of the other's.
		await told(page, "keepCurve", two);
		await becomes(all(one, two), "after the second window");
		await told(other, "dropCurve", one);
		await becomes(all(two), "after the first took its own away");
		await told(page, "dropCurve", two);
		await becomes(was, "at the end");
	});

	await check("a large video: small copies are offered once, turned off again from the menu, and drawn from their own address", async () => {
		const own = `${id}-large`;
		await steps.make(own, JSON.stringify(SAMPLE));
		steps.fill(own, [{ id: "f1", name: "wide.mp4", kind: "video", duration: 4, width: 3840, height: 2160, bytes: silence() }]);
		const tab = await page.another({ project: null });
		// The server as media/PROJECT answers, without FFmpeg.
		const told = [];
		let copies = { on: false, chosen: false, files: 0, bytes: 0, left: 0 };
		await tab.tab.route(/\/media\/[^/]+$/, async (route) => {
			const sent = route.request().method() === "POST" ? route.request().postDataJSON() : null;
			if (sent?.do !== "small") return route.fallback();
			const { do: _, ...fields } = sent;
			if (Object.keys(fields).length) told.push(fields);
			if (fields.on !== undefined) copies = fields.on ? { on: true, chosen: true, files: 1, bytes: 3.1e8, left: 0 } : { ...copies, on: false, chosen: true };
			if (fields.clear) copies = { ...copies, files: 0, bytes: 0 };
			const waits = copies.files ? 0 : 1;
			return route.fulfill({ json: { ok: true, ...copies, here: { files: waits, seconds: waits * 240, bytes: waits * 3.1e8 } } });
		});
		equal(await tab.tab.evaluate((id) => editor.openShared(id), own), true, "opened");
		const card = tab.tab.locator("#small");
		await card.waitFor();
		equal(await card.locator("p").textContent(), "Make small copies of 1 large video for smooth playing? About 4 minutes, 310 MB.", "the offer");
		await tab.look("small-offer");
		await tab.press("Make them", "#small");
		await card.waitFor({ state: "hidden" });
		await tab.press("Preview", "#bar");
		await tab.press("Small copies", "#menu");
		await card.waitFor();
		equal(await card.locator("p").textContent(), "Small copies: 1, 310 MB.", "what there is");
		await tab.look("small-on");
		await tab.press("Delete them", "#small");
		await tab.until(() => /^Make small/.test(document.querySelector("#small p").textContent), "the offer again", 5000);
		await tab.press("Close", "#small");
		equal(JSON.stringify(told), '[{"on":true},{"on":false,"clear":true}]', "what the server was told");
		await tab.close();
	});

	await check("what one tab does shows in the other", async () => {
		await page.click(490, SOUND);
		await page.key("Delete");
		equal((await page.report()).clips, 9, "clips where it was deleted");
		await clips(other, 9);
		// A name is one step, sent when the field is left.
		await other.click(250, TITLES);
		await other.tab.locator('input[aria-label="Clip name"]').focus();
		await other.tab.keyboard.press("End");
		await other.tab.keyboard.type(" card");
		await other.tab.keyboard.press("Enter");
		await shows(other, "Title card, ");
		await shows(page, "Title card, ");
		// Undo takes back the tab's own step, not the last one of the project.
		await page.key("Control+z");
		await clips(other, 10);
		await shows(other, "Title card, ");
		await page.key("Control+Shift+z");
		await clips(other, 9);
		await page.look("first-tab");
		await other.look("second-tab");
	});

	await check("what an agent does shows in both tabs", async () => {
		const placed = agent.message("agent.place", {
			text: "HOOK",
			duration: 2,
			start: 14,
			id: "hook",
		});
		equal(placed.ok, true, `place: ${placed.why}`);
		await clips(page, 10);
		await clips(other, 10);
		const refused = agent.message("agent.split", { clip: "hook", at: 99 });
		equal(refused.kind, "refused", "a split outside the clip");
		return refused.why;
	});

	await check("all three edit at the same time and end with the same project", async () => {
		await Promise.all([
			(async () => {
				// Two seconds on: its start meets the end of the music.
				await page.drag([416, TITLES], [496, TITLES]);
				equal(await span(page, "Meme"), "0:07.0 to 0:09.2", "right after the drag");
				await page.click(300, SOUND);
				await page.key("Control+z");
				equal(await span(page, "Meme"), "0:05.0 to 0:07.2", "after undo");
				await page.key("Control+Shift+z");
				equal(await span(page, "Meme"), "0:07.0 to 0:09.2", "after redo");
			})(),
			(async () => {
				await other.click(700, FILM);
				await other.seek(13000);
				await other.key("s");
				await other.drag([812 - 2, FILM], [792 - 2, FILM]);
			})(),
			(async () => {
				for (const [name, fields] of [
					["text", { clip: "hook", text: "WAIT FOR IT" }],
					["trim", { clip: "hook", end: 15.5 }],
					["move", { clip: "hook", start: 14.5 }],
				]) {
					const done = agent.message(`agent.${name}`, fields);
					equal(done.ok, true, `${name}: ${done.why}`);
					await page.wait(40);
				}
			})(),
		]);
		const result = await allTheSame([page, other]);
		equal((await page.report()).clips, (await other.report()).clips, "clips");
		equal(await span(page, "Meme"), await span(other, "Meme"), "the moved clip");
		equal(await span(page, "Meme"), "0:07.0 to 0:09.2", "the moved clip");
		await page.look("first-tab-after");
		return result;
	});

	await check("nine tabs with the project at once all have it, and none keeps the others from the server", async () => {
		// A browser has six connections to an address, for all tabs together.
		const context = page.tab.context();
		const address = new URL(`?shared=${encodeURIComponent(id)}`, page.tab.url()).href;
		const tabs = await Promise.all(Array.from({ length: 9 }, () => context.newPage()));
		try {
			const { clips } = await page.report();
			await Promise.all(tabs.map((tab) => tab.goto(address)));
			await Promise.all(tabs.map((tab) => tab.waitForFunction((clips) => window.editor?.seat?.() && editor.report().clips === clips && !document.querySelector("#opening"), clips, { timeout: 30000 })));
			equal(await tabs[8].evaluate(async () => (await fetch("../projects", { signal: AbortSignal.timeout(5000) })).ok), true, "the server answers the last one");
		} finally {
			await Promise.all(tabs.map((tab) => tab.close()));
		}
		await page.tab.bringToFront();
	});

	await check("a project that does not open is no empty one: it says why, and leads back to the others", async () => {
		const tab = await page.tab.context().newPage();
		try {
			await tab.goto(new URL("?shared=not-there", page.tab.url()).href);
			await tab.locator("#opening .buttons").waitFor({ timeout: 15000 });
			equal(/open the project/.test(await tab.locator("#opening .line").textContent()), true, "the words");
			equal((await tab.locator("#opening p").textContent()).length > 5, true, "why");
			await tab.keyboard.press("Escape");
			equal(await tab.locator("#opening").isVisible(), true, "still there after Escape");
			equal(await tab.locator("#opening button").count(), 2, "ways on");
			// Nothing reaches the empty editor under it.
			await tab.evaluate(() => {
				const dataTransfer = new DataTransfer();
				dataTransfer.items.add(new File(["1\n00:00:01,000 --> 00:00:02,000\nHello\n"], "words.srt"));
				document.querySelector("#opening").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
			});
			await tab.keyboard.press("t");
			await tab.waitForTimeout(500);
			equal(await tab.evaluate(() => editor.report().clips), 0, "clips below");
		} finally {
			await tab.close();
		}
		await page.tab.bringToFront();
	});

	await check("a trap in the middle of a drag: the tab starts again, and the others get the step", async () => {
		third = await page.another({ project: null, prepare: trapOnAMove });
		await third.openShared(id);
		const { tab } = third;
		// S in the second tab cut it at 13 s.
		const before = await span(third, "Sticker");
		equal(before, "0:12.0 to 0:13.0", "before the drag");
		await tab.mouse.move(680, TITLES);
		await tab.mouse.down();
		await tab.mouse.move(660, TITLES);
		await tab.mouse.move(640, TITLES);
		await third.wait(300);
		equal(await span(third, "Sticker"), "0:11.0 to 0:12.0", "while it is held");
		// Nobody else has heard of a step that is still open.
		equal(await span(page, "Sticker"), before, "in the first tab meanwhile");
		await tab.evaluate(() => {
			window.trapNext = true;
		});
		await tab.mouse.move(620, TITLES);
		await third.until(
			() => editor.texts().some((run) => run.text.includes("The editor started again.")),
			"the line that says so",
		);
		await third.look("third-tab-started-again");
		await tab.mouse.up();
		equal(await tab.evaluate(() => editor.host().traps), 1, "traps");
		equal(await span(third, "Sticker"), "0:11.0 to 0:12.0", "after it started again");
		await shows(page, "Sticker, 0:11.0 to 0:12.0");
		await shows(other, "Sticker, 0:11.0 to 0:12.0");
		// Its history came along: the step can be taken back, everywhere.
		await third.key("Control+z");
		await shows(page, `Sticker, ${before}`);
		await third.key("Control+Shift+z");
		await shows(other, "Sticker, 0:11.0 to 0:12.0");
		return allTheSame([page, other, third]);
	});
	if (!third) return;

	/** How many errors each tab had before the server stopped. */
	let errorsBefore = [];
	await check("the server stops: the tabs say so, and what is done meanwhile stays", async () => {
		errorsBefore = [page, other, third].map((tab) => tab.errors.length);
		await steps.stop();
		const told = (tab) =>
			tab.until(
				() => document.getElementById("link")?.textContent.includes("connection"),
				"the line about the connection",
				15000,
			);
		await Promise.all([told(page), told(other)]);
		await page.click(300, SOUND);
		await page.key("Delete");
		await other.click(250, TITLES);
		await other.key("Delete");
		const here = (await page.report()).clips;
		equal((await other.report()).clips, here, "clips in both, each without another clip");
		equal(await page.offers("Undo"), true, "Undo can be pressed");
		await page.look("first-tab-offline");
		return await page.tab.textContent("#link");
	});

	await check("the server starts: everybody finds back, and ends with the same project", async () => {
		const before = (await page.report()).clips;
		await steps.start();
		const began = Date.now();
		const back = async (tab) => {
			await tab.until(() => !document.getElementById("link"), "the line to go", 20000);
			return Date.now() - began;
		};
		let said = [];
		const times = await Promise.all([back(page).then(async (time) => ((said = (await page.texts()).filter((text) => text.includes("Connected again."))), time)), back(other), back(third)]);
		const result = await allTheSame([page, other, third]);
		await clips(page, before - 1);
		await clips(third, before - 1);
		equal(said.length, 1, "lines that say it is connected again");
		// The browser writes down every request and socket that found no server. Anything else is an error.
		[page, other, third].forEach((tab, i) => {
			const since = tab.errors.splice(errorsBefore[i]);
			tab.errors.push(...since.filter((text) => !/^(Failed to load resource|WebSocket connection to)/.test(text)));
		});
		await page.look("first-tab-back");
		return `${result}, back after ${times.join(", ")} ms`;
	});

	await check("a step that is taken back after the connection was lost is said, in words for a person", async () => {
		const wire = await page.tab.context().newCDPSession(page.tab);
		const cut = (offline) => wire.send("Network.emulateNetworkConditions", { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
		await wire.send("Network.enable");
		const { clips: before } = await page.report();
		const since = [page, other, third].map((tab) => tab.errors.length);
		await steps.stop();
		for (const tab of [page, other]) await tab.until(() => document.getElementById("link"), "the line about the connection", 15000);
		const was = await page.tab.evaluate(() => editor.projectText());
		const mine = await page.clip("Reaction");
		await page.chooseInMenu(mine.x + 20, "Hide", FILM);
		if (was === (await page.tab.evaluate(() => editor.projectText()))) throw Error("nothing was changed without the server");
		// Meanwhile somebody else deletes that clip, and is heard first.
		await other.click((await other.clip("Reaction")).x + 20, FILM);
		await other.key("Delete");
		await cut(true);
		await steps.start();
		await clips(third, before - 1);
		await cut(false);
		await page.until(() => !document.getElementById("link"), "the line to go", 30000);
		await page.wait(600);
		const note = await page.tab.evaluate(() => document.querySelector("#note:not([hidden])")?.textContent ?? "");
		// As above: what found no server is no error, and anything else is.
		[page, other, third].forEach((tab, i) => tab.errors.push(...tab.errors.splice(since[i]).filter((text) => !/^(Failed to load resource|WebSocket connection to)/.test(text))));
		await clips(page, before - 1);
		await other.key("Control+z");
		await clips(page, before);
		// Who deleted it is only known when that step is heard before the server's answer to this one, and either can be first.
		if (!['"Hide" was taken back. It is not there any more.', '"Reaction" was deleted in another window'].includes(note)) throw Error(`the page says "${note}"`);
		await wire.detach();
		return note;
	});

	await check("a version can be kept before the list of them has come, and its button stays where it is", async () => {
		const { tab } = page;
		let go;
		const held = new Promise((next) => (go = next));
		const list = (url) => /\/versions\//.test(url.pathname);
		const many = Array.from({ length: 6 }, (_, i) => ({ id: `v${i}`, at: new Date(Date.UTC(2027, 0, 2, 9, i)).toISOString(), kind: "saved" }));
		const answer = async (route) => {
			if (route.request().method() !== "GET") return route.continue();
			await held;
			await route.fulfill({ json: { ok: true, versions: many } });
		};
		await tab.route(list, answer);
		await page.press("Project", "#head");
		await page.press("Earlier versions", "#menu");
		const top = () => tab.locator("#versions .go").boundingBox();
		const before = await top();
		await page.press("Save this one", "#versions");
		go();
		await tab.locator("#versions li button").first().waitFor({ timeout: 5000 });
		equal(await tab.locator("#versions li button").count(), many.length, "versions in the list");
		equal((await top()).y, before.y, "how low its button is");
		await tab.unroute(list, answer);
		await page.key("Escape");
	});

	await check("an earlier version is kept, and comes back in one step for everybody", async () => {
		const { tab } = page;
		const open = async () => {
			await page.press("Project", "#head");
			await page.press("Earlier versions", "#menu");
		};
		const rows = tab.locator("#versions li button");
		const { clips: before } = await page.report();
		await open();
		await page.press("Save this one", "#versions");
		await rows.first().waitFor();
		await page.look("versions");
		await page.key("Escape");
		equal(await tab.locator("#versions").isVisible(), false, "the window after Escape");
		await page.click((await page.clip("Reaction")).x + 20, FILM);
		await page.key("Delete");
		await clips(page, before - 1);
		await clips(other, before - 1);
		await open();
		await rows.first().click();
		await clips(page, before);
		await clips(other, before);
		equal(await tab.locator("#versions").isVisible(), false, "the window");
		await page.key("Control+z");
		await clips(page, before - 1);
		await page.key("Control+Shift+z");
		await clips(page, before);
		return allTheSame([page, other, third]);
	});

	await check("a font file comes into the bin, and goes on the selected text", async () => {
		const { tab } = page;
		const faces = () => tab.evaluate(() => [...document.fonts].filter(({ family }) => /anton/i.test(family)).length);
		const before = await faces();
		await page.press("Media", "#tabs");
		const chooser = tab.waitForEvent("filechooser");
		await page.press("Import", "#bin");
		await (await chooser).setFiles({ name: "poster.woff2", mimeType: "font/woff2", buffer: fs.readFileSync(new URL("../../web/fonts/anton-400-latin.woff2", import.meta.url)) });
		const tile = tab.locator('#bin .tile[aria-label^="poster.woff2"]');
		await tile.waitFor({ timeout: 10000 }).catch(async () => {
			throw Error(`no tile. The page says "${await tab.textContent("#note")}"`);
		});
		equal(await tile.locator(".letters").textContent(), "Aa", "its letters on the tile");
		equal(await faces(), before + 1, "fonts of that family in the page");
		await tile.scrollIntoViewIfNeeded();
		await page.look("font");
		const text = await page.clip("Meme");
		await page.click(text.x + 10, text.y + text.height / 2);
		await tile.dblclick();
		await page.until(() => editor.projectText().includes('"fontFamily":"Anton"'), "the font on the text", 5000).catch(async (error) => {
			throw Error(`${error.message}. The page says "${await tab.textContent("#note")}"`);
		});
		await page.key("Control+z");
	});

	// A family that CSS takes only in quotes, as "20th Century" and "Brush (Pro)" are. It has as many letters as Anton.
	await check("a pack that is put there while the page is open has its style and its font, and the font is drawn", async () => {
		const { tab } = page;
		const picture = plainPicture([10, 200, 30]);
		const sha = createHash("sha256").update(picture).digest("hex");
		// The text package can't place it: it has no scenes.
		const logo = { about: { name: "Logo" }, project: { scenes: "none", mediaId: "logo" }, files: { logo: { sha, ending: ".bmp", name: "Kit logo.bmp", kind: "image" } } };
		for (const [path, bytes] of [["pack.json", '{"name":"Poster kit"}'], ["fonts/brand.woff2", antonAs("3 (B)")], ["fonts/anton.woff2", fs.readFileSync(ANTON)], ["presets/loud.json", '{"name":"Loud","style":{"fontFamily":"3 (B)","color":"#ff8800"}}'], ["templates/logo.bopcut-template.json", JSON.stringify(logo)], [`templates/files/${sha}.bmp`, picture]]) {
			fs.mkdirSync(`${steps.root}/packs/poster/${path.replace(/[^/]*$/, "")}`, { recursive: true });
			fs.writeFileSync(`${steps.root}/packs/poster/${path}`, bytes);
		}
		await tab.evaluate(() => window.dispatchEvent(new Event("focus")));
		const text = await page.clip("Meme");
		await page.click(text.x + 10, FILM);
		await page.click(text.x + 10, text.y + text.height / 2);
		await page.click(text.x + text.width / 2, RULER);
		const style = tab.locator('#settings .sample[data-key="style:poster: Loud"]');
		await style.click({ timeout: 10000 });
		// The preview and an export draw with the fonts of the page (check/fonts/run.mjs): here the page draws a line itself.
		const lines = {};
		const drawnIn = async (family) => {
			await page.until((family) => editor.projectText().includes(`"fontFamily":"${family}"`), `the font ${family} on the text`, 5000, family);
			await page.until((family) => [...document.fonts].some((face) => face.family.replaceAll('"', "") === family && face.status === "loaded"), `the letters of ${family}`, 10000, family);
			lines[family] = await tab.evaluate((family) => {
				const canvas = Object.assign(document.createElement("canvas"), { width: 400, height: 60 });
				const ink = canvas.getContext("2d");
				ink.font = `40px "${family}", monospace`;
				ink.fillText("Rain on Monday", 5, 45);
				return canvas.toDataURL();
			}, family);
		};
		await drawnIn("3 (B)");
		const choice = tab.locator("#settings select").filter({ has: tab.locator('option[value="3 (B)"]') });
		equal(await choice.locator('option[value="3 (B)"]').textContent(), "3 (B) (Poster kit)", "what the list says");
		equal(await choice.locator('option[value="Anton"]').textContent(), "Anton", "what it says of a font that is here without the pack");
		await choice.selectOption("Anton");
		await drawnIn("Anton");
		await choice.selectOption("Newsreader");
		await drawnIn("Newsreader");
		equal(`${lines["3 (B)"] === lines.Anton} ${lines["3 (B)"] === lines.Newsreader}`, "true false", "drawn with the letters of its file, which are Anton's, and not with those of another font");
		await page.click(text.x + 10, text.y + text.height / 2);
		for (let i = 0; i < 3; i++) await page.key("Control+z");
		// A template that can't be placed: the page says why, and the file that came for it is gone again.
		const names = async () => (await (await fetch(`${steps.address().replace(/[^/]*$/, "media")}/${id}`)).json()).files.map(({ name }) => name).join();
		const files = await names();
		const said = (words, what) => page.until((words) => (document.querySelector("#note")?.textContent ?? "").includes(words), what, 10000, words);
		const template = tab.locator('#bin button[data-key="template:poster:logo"]');
		await page.press("Text", "#tabs");
		const more = tab.locator('#bin button[data-key="more"]');
		if ((await more.getAttribute("aria-expanded")) !== "true") await more.click();
		await template.click({ timeout: 10000 });
		await said('"poster:logo"', "why the template is not placed");
		for (const end = Date.now() + 10000; (await names()) !== files; await page.wait(100)) if (Date.now() > end) throw Error(`the files are ${await names()}, and were ${files}`);
		fs.rmSync(`${steps.root}/packs/poster/templates/files`, { recursive: true });
		await template.click();
		await said("templates/files", "what the server says of a file that is not there");
		// The browser writes down each answer that refuses.
		page.errors = page.errors.filter((one) => !/status of 422/.test(one));
		// It goes as it came.
		fs.rmSync(`${steps.root}/packs`, { recursive: true });
		// A look at the packs counts for a quarter of a second: nobody is back from another window sooner.
		await page.wait(400);
		await tab.evaluate(() => window.dispatchEvent(new Event("focus")));
		await page.until(() => ![...document.fonts].some((face) => face.family.includes("3 (B)")), "the font to go", 10000);
		await style.waitFor({ state: "detached", timeout: 10000 });
	});

	await check("a rule for the AI is written, is still there in another tab, and goes", async () => {
		const open = async (one) => {
			await one.tab.bringToFront();
			await one.press("Settings", "#head");
			await one.press("Rules for the AI", "#menu");
			await one.tab.locator('#rules [data-key="new"]').first().waitFor();
		};
		const rules = (one) => one.tab.locator('#rules [data-key^="rule:"] input').evaluateAll((all) => all.map(({ value }) => value).join("; "));
		const becomes = (one, text) =>
			one.until((text) => [...document.querySelectorAll('#rules [data-key^="rule:"] input')].map(({ value }) => value).join("; ") === text, `the rules "${text}"`, 8000, text).catch(async (error) => {
				throw Error(`${error.message}: "${await rules(one)}", and it says "${await one.tab.textContent("#rules .line")}"`);
			});
		await open(page);
		await page.tab.locator('#rules [data-key="new"] input').fill("Captions above the logo");
		await page.tab.keyboard.press("Enter");
		await becomes(page, "Captions above the logo");
		await page.look("rules");
		equal(await page.tab.locator("#rules header .sign path").isVisible(), true, "the cross that closes it");
		await page.key("Escape");
		equal(await page.tab.locator("#rules").isVisible(), false, "the window after Escape");
		await open(other);
		await becomes(other, "Captions above the logo");
		await other.press("Delete", "#rules");
		await becomes(other, "");
		await other.key("Escape");
		await page.tab.bringToFront();
	});

	await check("the page of projects has those of the server: one is saved as a file, deleted, and opened from its file", async () => {
		const { tab } = page;
		const text = JSON.parse(steps.stored(id));
		text.metadata.name = "Old trip";
		await steps.make(`${id}-old`, JSON.stringify(text));
		await page.press("Project", "#head");
		await page.press("Projects", "#menu");
		const old = tab.locator("#projects li", { hasText: "Old trip" });
		await old.waitFor();
		equal(await tab.locator("#projects li:has([aria-current]) button").count(), 1, "buttons of the open project, which can't be deleted");
		await old.hover();
		await page.look("projects");
		const download = tab.waitForEvent("download");
		await old.locator(".signed").first().click();
		const file = await (await download).path();
		await old.locator(".signed").last().click();
		await page.look("project-delete");
		await old.locator(".bad").click();
		await old.waitFor({ state: "detached" });
		equal(fs.existsSync(`${steps.root}/${id}-old`), false, "its folder");
		await page.key("Escape");
		// In the third tab, which another project may take.
		const buffer = fs.readFileSync(file);
		await third.tab.bringToFront();
		await third.press("Media", "#tabs");
		const chooser = third.tab.waitForEvent("filechooser");
		await third.press("Import", "#bin");
		await (await chooser).setFiles({ name: "Old trip.bopcut", mimeType: "application/octet-stream", buffer });
		await third.tab.waitForURL(/shared=/);
		await third.until(() => window.editor?.report() && JSON.parse(editor.projectText() || "{}").metadata?.name === "Old trip", "the project from the file", 15000);
		await tab.bringToFront();
	});

	await check("what takes space: the largest first, a file nothing uses goes, and one that is there twice is merged", async () => {
		const { tab } = page;
		const large = Buffer.alloc(5e6, 7);
		for (const name of ["Long talk", "Short clip"]) {
			const text = JSON.parse(steps.stored(id));
			text.metadata.name = name;
			const at = `${id}-${name.slice(0, 5).trim().toLowerCase()}`;
			await steps.make(at, JSON.stringify(text));
			fs.mkdirSync(`${steps.root}/${at}/media`, { recursive: true });
			fs.writeFileSync(`${steps.root}/${at}/media/take.mp4`, large);
			// Only what its list does not name is a file nothing uses, and without a list nothing is.
			steps.fill(at, []);
			if (name === "Long talk") fs.writeFileSync(`${steps.root}/${at}/media/other.mp4`, Buffer.alloc(2e6, 9));
		}
		// What came a moment ago is left alone.
		const old = new Date(Date.now() - 3600e3);
		fs.utimesSync(`${steps.root}/${id}-long/media/other.mp4`, old, old);
		// An exported video, and what a deletion could not remove.
		fs.mkdirSync(`${steps.root}/${id}-short/exports`, { recursive: true });
		fs.writeFileSync(`${steps.root}/${id}-short/exports/Short clip.mp4`, Buffer.alloc(3e6, 3));
		const left = `${steps.root}/.deleted-00000000-0000-4000-8000-000000000001`;
		fs.mkdirSync(left);
		fs.writeFileSync(`${left}/take.mp4`, Buffer.alloc(4e6, 5));
		const open = async (say) => {
			await page.press(say("Settings", "Pengaturan"), "#head");
			await page.press(say("Storage", "Penyimpanan"), "#menu");
			await line(say("stored more than once", "tersimpan dobel")).waitFor();
		};
		const line = (text) => tab.locator("#storage li", { hasText: text });
		await page.pictures("storage", "#storage", open);
		await open((english) => english);
		const rows = () => tab.evaluate(() => [...document.querySelectorAll("#storage ul:first-child li")].map((one) => `${one.querySelector(".label").textContent} ${one.querySelector(".side").textContent}`));
		const [first, second] = await rows();
		if (!/^Short clip 8(\.\d)? MB$/.test(first) || !/^Long talk 7(\.\d)? MB$/.test(second)) throw Error((await rows()).join("; "));
		equal((await line("Short clip").locator(".facts span").first().textContent()), "exported videos 3 MB", "the part of the exported videos");
		equal(await line("stored more than once").locator(".side").textContent(), "5 MB", "what merging frees");
		const says = (text) => page.until((text) => document.querySelector("#storage footer .line").textContent === text, text, 10000, text);
		const total = () => tab.textContent("#storage footer .total");
		await line("not removed yet").locator("button").click();
		await says("4 MB freed");
		equal(fs.existsSync(left), false, "what was left of the deleted project");
		await line("stored more than once").waitFor();
		const before = Number(/^([\d.]+) MB in all$/.exec(await total())?.[1]);
		await line("stored more than once").locator("button").click();
		await says("5 MB freed");
		// What two projects share is told beside each of them, and counted once.
		const after = Number(/^([\d.]+) MB in all$/.exec(await total())?.[1]);
		if (!(Math.abs(before - after - 5) < 0.2 && after >= 7)) throw Error(`${before} MB in all, and ${after} MB after they were merged`);
		if (!(await rows()).some((row) => /^Long talk 2(\.\d)? MB \+ 5 MB shared$/.test(row))) throw Error((await rows()).join("; "));
		equal((await rows()).filter((row) => /^Short clip .*\+ 5 MB shared$/.test(row)).length, 1, "lines of the other one");
		await page.key("Escape");
		await page.pictures("storage-shared", "#storage", async (say) => {
			await page.press(say("Settings", "Pengaturan"), "#head");
			await page.press(say("Storage", "Penyimpanan"), "#menu");
			await line(say("5 MB shared", "5 MB bersama")).first().waitFor();
		});
		await page.press("Settings", "#head");
		await page.press("Storage", "#menu");
		await line("5 MB shared").first().waitFor();
		await line("no project uses").locator("button").click();
		await says("2 MB freed");
		equal(fs.existsSync(`${steps.root}/${id}-long/media/other.mp4`), false, "the file nothing uses");
		await line("Short clip").locator(".signed").click();
		await page.look("storage-delete");
		await line("Short clip").locator(".bad").click();
		await tab.locator("#storage li.project", { hasText: "Short clip" }).waitFor({ state: "detached" });
		// It lies aside, and is in the same window.
		await tab.locator("#storage .removed li", { hasText: "Short clip" }).waitFor();
		await page.key("Escape");
		equal(await tab.locator("#storage").isVisible(), false, "the window after Escape");
		return (await rows()).join("; ");
	});

	agent.leave();
	await check("no errors in the other tabs", async () => {
		// The logo of the template that could not be placed came and went: a tab that asked for its picture in between is refused.
		for (const one of [other, third]) one.errors = one.errors.filter((text) => !/ 404 .*\/media\/[^/]+\/logo\b/.test(text));
		await other.noErrors();
		// The third one wrote down its trap.
		equal(third.errors.filter((text) => !text.includes("trap")).length, 0, third.errors.join("; ").slice(0, 200));
	});
	await other.close();
	await third.close();
}
