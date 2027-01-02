// The whole script with a new voice: read in one go in front of a microphone that is silent between the lines, and brought
// in as a file whose words are known. Pictures, a title and a caption follow, one undo brings all back, and a line can keep
// its former take.
import { equal } from "../lib/checks.mjs";
import { Hand } from "../lib/hand.mjs";
import { readable } from "../lib/ink.mjs";
import { project, scene, track } from "../lib/project.mjs";
import { speaker } from "../lib/reader.mjs";
import { GROQ_KEY } from "../../server/tests/fake-voices.mjs";
import { talk, tone, wav } from "../lib/sounds.mjs";

export const seconds = 200;

const S = 120_000;
const CODES = ["A01", "A02", "A03", "A04"];
const SAYS = ["Cats sleep.", "Why do they?", "Hunting is work.", "Good night."];
const SCRIPT = CODES.map((code, i) => `${code}. ${SAYS[i]}`).join("\n");
/** Four lines of two seconds, each with its picture, a title in the second, and a caption of the third. */
function film() {
	const line = (i) => ({ id: `l${i + 1}`, name: `Voice ${i + 1} · ${CODES[i]}`, type: "audio", sourceType: "upload", mediaId: `v${i + 1}`, startTime: i * 2 * S, duration: 2 * S, sourceDuration: 2 * S, trimStart: 0, trimEnd: 0, params: { "voice.takes": [{ media: `v${i + 1}`, length: 2, name: `Voice ${i + 1} · ${CODES[i]}` }] } });
	const box = (i) => ({ id: `p${i + 1}`, name: `Picture ${i + 1}`, type: "graphic", definitionId: "rectangle", startTime: i * 2 * S, duration: 2 * S, trimStart: 0, trimEnd: 0, params: {} });
	const text = (id, from, length, content, more = {}) => ({ id, name: content, type: "text", startTime: from * S, duration: length * S, trimStart: 0, trimEnd: 0, params: { content }, ...more });
	const caption = text("cap", 4.5, 1, "Hunting is", { captionOf: "l3", caption: { words: [{ text: "Hunting", start: 0, end: 0.5 }, { text: "is", start: 0.5, end: 1 }] } });
	return project("New voice", [scene("s", "Main scene", [track("t3", "Text", "text", [text("title", 2.5, 1, "Title")]), track("t4", "Captions", "text", [caption]), track("t5", "Pictures", "graphic", [0, 1, 2, 3].map(box))], track("t1", "Main", "video", []), [track("t2", "Voice", "audio", [0, 1, 2, 3].map(line))], { isMain: true })]);
}

export default async function (first, check, { steps }) {
	let id = "";
	const start = async (how = {}) => {
		id = `new-voice-${Date.now().toString(36)}`;
		await steps.make(id, JSON.stringify(film()));
		steps.fill(id, CODES.map((code, i) => ({ id: `v${i + 1}`, name: `Voice ${i + 1} · ${code}.wav`, kind: "audio", duration: 2, bytes: wav(2, tone(0.2), 8000) })));
		const page = await first.another({ project: null, prepare: speaker, ...how });
		equal(await page.tab.evaluate((id) => editor.openShared(id), id), true, "opened");
		await page.settle();
		return page;
	};
	const write = async (page, hand = null) => {
		const typed = page.tab.locator("#script textarea");
		await typed.waitFor({ timeout: 5000 });
		if (hand) await hand.press("#script textarea");
		await typed.fill(SCRIPT);
		await (hand ? hand.press("#script .go") : page.tab.locator("#script form .go").click());
		await page.tab.locator("#script .record").waitFor({ timeout: 5000 });
	};
	/** The film. How long it is stands beside it, and is written a moment later. */
	const whole = (page) => page.tab.evaluate(() => JSON.stringify(JSON.parse(editor.projectText()).scenes));
	const isAgain = (page, was) => page.until((was) => JSON.stringify(JSON.parse(editor.projectText()).scenes) === was, "the film as it was", 6000, was);
	const clips = async (page) => {
		const [{ tracks }] = JSON.parse(await whole(page));
		return new Map([...tracks.overlay, tracks.main, ...tracks.audio].flatMap(({ elements }) => elements).map((one) => [one.id, one]));
	};
	const at = (one) => `${(one.startTime / S).toFixed(2)}-${((one.startTime + one.duration) / S).toFixed(2)}`;
	/** Every picture still lies over its line, to a frame or two. */
	const follows = (all) => {
		for (let i = 1; i <= 4; i++) {
			const [line, picture] = [all.get(`l${i}`), all.get(`p${i}`)];
			for (const edge of [(one) => one.startTime, (one) => one.startTime + one.duration]) if (Math.abs(edge(line) - edge(picture)) > S / 15) throw Error(`line ${i} plays ${at(line)} s, and its picture ${at(picture)} s`);
		}
	};
	const panel = (page) => page.tab.locator("#script .new-voice");
	const button = (page, name) => page.tab.locator("#script").getByRole("button", { name, exact: true });
	const due = (page, code) => page.until((code) => document.querySelector("#script li[aria-current] small")?.textContent === code, `the line ${code}`, 6000, code);
	/** Somebody reads all lines, the second one twice, and the last two without a key. */
	const readAll = async (page, press) => {
		const speaks = (on) => page.tab.evaluate((on) => speaks(on), on);
		await speaks(false);
		await press("all");
		await page.until(() => document.querySelector("#script .record").textContent.match(/Next line|Baris berikutnya/), "the script to be recorded", 9000);
		const say = async (long) => {
			await page.wait(300);
			await speaks(true);
			await page.wait(long);
			await speaks(false);
		};
		await say(1000);
		await page.wait(300);
		await press("next");
		await due(page, "A02");
		await say(900);
		await press("again");
		await say(2600);
		// It goes on when somebody stops speaking.
		await due(page, "A03");
		await say(1500);
		await due(page, "A04");
		await say(1200);
		await page.wait(200);
	};
	const page = await start();
	const { tab } = page;
	await tab.setViewportSize({ width: 1440, height: 900 });
	await tab.evaluate((text) => editor.send({ kind: "settings", text }), JSON.stringify({ style: "bopcut", lang: "en", upper: 0, bin: 0, settings: 0, given: [], taken: [] }));
	await page.wait(300);
	let before = "";

	await check("all lines are read in one go, a misread one is said again, and the film follows", async () => {
		await page.press("Script", "#bar");
		await write(page);
		await page.key("Shift+R");
		await tab.locator("#voice-before select").last().selectOption("0");
		await tab.locator("#voice-before").getByRole("button", { name: "Record the whole script" }).waitFor({ timeout: 3000 });
		await page.look("voice-before");
		await tab.keyboard.press("Escape");
		await page.settled();
		before = await whole(page);
		await readAll(page, async (what) => {
			if (what === "all") await button(page, "Record all again").click();
			else if (what === "next") await tab.keyboard.press("Enter");
			else await tab.keyboard.press("Backspace");
			if (what === "again") await page.look("script-read-in-one");
		});
		equal(await tab.locator("#script .record").textContent(), "Done", "the button at the last line");
		await tab.keyboard.press("Enter");
		await panel(page).waitFor({ timeout: 9000 });
		await page.look("new-voice");
		equal(await panel(page).locator("h3").textContent(), "4 lines have the new voice", "what it says");
		const all = await clips(page);
		follows(all);
		equal(new Set([1, 2, 3, 4].map((i) => all.get(`l${i}`).mediaId)).size, 1, "files of the new voice");
		const second = all.get("l2").duration / S;
		if (second < 2.3 || second > 3.2) throw Error(`the line that was said again is ${second} s long, and 2.6 s were said`);
		const [cap, line] = [all.get("cap"), all.get("l3")];
		if (cap.startTime < line.startTime || cap.startTime + cap.duration > line.startTime + line.duration) throw Error(`the caption plays ${at(cap)} s, and its line ${at(line)} s`);
		await readable(button(page, "Done"), "Done");
	});

	await check("the joins are heard one after the other", async () => {
		await button(page, "Hear the joins").click();
		await page.until(() => editor.report().playing, "the first join to play", 4000);
		equal(await panel(page).locator("li.heard").count(), 2, "the lines that meet");
		await page.until(() => document.querySelector("#script .new-voice li:nth-child(3).heard"), "the second join", 8000);
		await button(page, "Stop").click();
		await page.until(() => !editor.report().playing, "it to stop", 3000);
	});

	await check("a line keeps its former take, and one undo still brings all back", async () => {
		const was = (await clips(page)).get("l2").mediaId;
		await button(page, "Old take A02").click();
		await page.until((was) => !editor.projectText().includes(`"id":"l2"`) || JSON.parse(editor.projectText()).scenes[0].tracks.audio[0].elements.find(({ id }) => id === "l2").mediaId !== was, "the former take", 6000, was);
		await page.until(() => document.querySelector('#script .new-voice [data-line="A02"]')?.ariaPressed === "true", "the button to say so", 4000);
		const all = await clips(page);
		equal(`${all.get("l2").mediaId} ${all.get("l2").duration / S}`, "v2 2", "the line, and how long it is");
		equal(all.get("l2").params["voice.takes"].length, 2, "its takes");
		follows(all);
		await page.look("former-take");
		await button(page, "Done").click();
		equal(await panel(page).isVisible(), false, "what it told");
		await page.key("Control+z");
		await isAgain(page, before);
	});

	await check("another voice comes as a file: first it is told what would change", async () => {
		// Its words are known, as when they were heard before: a line is left out, and something is said in between.
		const words = [["cats", 1, 1.4], ["sleep", 1.4, 2.5], ["oh", 3, 3.2], ["sorry", 3.2, 3.5], ["about", 3.5, 3.8], ["that", 3.8, 4], ["hunting", 5, 5.5], ["is", 5.5, 5.7], ["work", 5.7, 6.1], ["good", 7, 7.4], ["night", 7.4, 10]];
		const bytes = Buffer.from(wav(11, tone(0.2), 8000));
		await tab.evaluate(async ([bytes, words]) => {
			const file = new File([Uint8Array.from(atob(bytes), (one) => one.charCodeAt(0))], "other.wav", { type: "audio/wav" });
			const { bring, post } = await import("/web/projects.js");
			const { info } = await bring(file);
			await post("media.words", { media: info.id, words: words.map(([text, start, end]) => ({ text, start, end })) });
		}, [bytes.toString("base64"), words]);
		const chosen = tab.waitForEvent("filechooser");
		await button(page, "Voice from a file").click();
		await (await chosen).setFiles({ name: "other.wav", mimeType: "audio/wav", buffer: bytes });
		await panel(page).waitFor({ timeout: 9000 });
		await page.look("file-first");
		const told = await panel(page).innerText();
		for (const wanted of ["3 lines get the new voice", "Not read, so nothing changes there: A02", "oh sorry about that"]) if (!told.includes(wanted)) throw Error(`it does not say "${wanted}": ${told}`);
		equal(await whole(page), before, "the film before the person agreed");
		await button(page, "Use this voice").click();
		await page.until(() => document.querySelector("#script .new-voice h3").textContent === "3 lines have the new voice", "the new voice", 8000);
		const all = await clips(page);
		follows(all);
		equal(all.get("l2").mediaId, "v2", "the line that was not read");
		// The words of the caption are said at 5.0 and 5.5 s of the file, which begins with "cats" at 1 s.
		const line = all.get("l3");
		const { words: said } = all.get("cap").caption;
		const begins = (line.startTime - line.trimStart) / S;
		if (Math.abs(all.get("cap").startTime / S + said[1].start - (begins + 5.5)) > 0.02) throw Error(`"is" shows at ${all.get("cap").startTime / S + said[1].start} s, and is said at ${begins + 5.5} s`);
		await button(page, "Undo all").click();
		await isAgain(page, before);
		equal(await panel(page).isVisible(), false, "what it told");
	});

	/** A file that nobody heard, as the person chooses it. */
	const give = async () => {
		const chosen = tab.waitForEvent("filechooser");
		await button(page, "Voice from a file").click();
		await (await chosen).setFiles({ name: "strange.wav", mimeType: "audio/wav", buffer: Buffer.from(wav(6, talk(), 24000)) });
	};
	const key = (key) => tab.evaluate(async (key) => {
		await fetch(`${new URL("../speak", location.href).pathname}/words`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key }) });
	}, key);
	await check("a file whose words nobody knows is heard first, and who stops that changes nothing", async () => {
		await tab.route("**/models/speech", (route) => route.fulfill({ json: { ok: true, models: [{ id: "small", bytes: 249e6, here: 0, ready: false, offered: true, site: "models.example" }] } }));
		await give();
		const card = tab.locator("#speech");
		await card.locator("#speech-key").waitFor({ timeout: 9000 });
		await page.look("file-unheard");
		await card.locator(".close").click();
		await page.until(() => document.body.innerText.includes("Its words are not known"), "the person to be told", 5000);
		equal(await panel(page).isVisible(), false, "what would change");
		equal(await whole(page), before, "the film");
		// The made-up service hears "w1" first.
		await button(page, "Edit").click();
		await tab.locator("#script textarea").fill("A01. W1.\nA02. Something else.");
		await tab.locator("#script form .go").click();
		await key(GROQ_KEY);
		await give();
		await panel(page).waitFor({ timeout: 15000 });
		await page.look("file-heard");
		equal(await panel(page).locator("h3").textContent(), "1 line gets the new voice", "what it says");
		await button(page, "Cancel").click();
		equal(await whole(page), before, "the film");
		await key("");
		await tab.unroute("**/models/speech");
		page.errors = page.errors.filter((text) => !/404 .*\/voice\//.test(text));
	});

	await check("a recording that was cut off comes into the film later, and is told although the script is shut", async () => {
		await button(page, "Edit").click();
		await tab.locator("#script textarea").fill(SCRIPT);
		await tab.locator("#script form .go").click();
		await readAll(page, async (what) => {
			if (what === "all") await button(page, "Record all again").click();
			else await tab.keyboard.press(what === "next" ? "Enter" : "Backspace");
		});
		tab.on("dialog", (one) => one.accept().catch(() => {}));
		await tab.reload();
		await tab.waitForFunction(() => globalThis.editor?.openShared);
		equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
		await page.settle();
		if (await tab.locator("#script").isVisible()) await page.press("Script", "#bar");
		await tab.locator("#script").waitFor({ state: "hidden", timeout: 4000 });
		equal(await whole(page), before, "the film before it is kept");
		await tab.locator("#voice-during").getByRole("button", { name: "Try again" }).click();
		await panel(page).waitFor({ timeout: 9000 });
		equal(await panel(page).locator("h3").textContent(), "4 lines have the new voice", "what it says");
		if (!(await clips(page)).get("l1").name.endsWith("A01")) throw Error("the first line has another name");
		if (!(await tab.evaluate(() => editor.projectText().includes("A01–A04"))) && !(await tab.locator("#bin").innerText()).includes("A01–A04")) throw Error("the file is not called by all of its lines");
	});

	await check("what it told does not make each change of the film slow", async () => {
		const reads = await tab.evaluate(async () => {
			const { parse } = JSON;
			let count = 0;
			JSON.parse = (text, ...more) => {
				if (String(text).length > 3000) count++;
				return parse(text, ...more);
			};
			document.activeElement.blur();
			document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "m", code: "KeyM", bubbles: true }));
			await new Promise((done) => setTimeout(done, 1200));
			JSON.parse = parse;
			return count;
		});
		if (!(reads > 0 && reads <= 3)) throw Error(`the project was read ${reads} times for one change, with 4 lines on the card`);
	});
	await check("no errors in the page of the new voice", () => page.noErrors());
	await page.close();

	await check("the same on a phone, in Indonesian", async () => {
		const phone = await start({ hand: [390, 844], lang: "id-ID", sharpness: 2 });
		const hand = new Hand(phone);
		await phone.tab.evaluate(() => localStorage.setItem("bopcut-voice", JSON.stringify({ countIn: 0 })));
		await phone.tab.reload();
		await phone.tab.waitForFunction(() => globalThis.editor?.openShared);
		equal(await phone.tab.evaluate((id) => editor.openShared(id), id), true, "opened");
		await phone.settle();
		await hand.press('#bar [data-key="script"]');
		await phone.wait(400);
		await write(phone, hand);
		await phone.look("phone-script");
		const old = await whole(phone);
		const press = async (name) => {
			const box = await button(phone, name).boundingBox();
			if (!box || box.x < 0 || box.x + box.width > 390) throw Error(`"${name}" is not on the screen`);
			await hand.tap(box.x + box.width / 2, box.y + box.height / 2);
		};
		await readAll(phone, async (what) => press({ all: "Rekam ulang semua", next: "Baris berikutnya", again: "Ulangi baris ini" }[what]));
		await phone.look("phone-reads");
		await press("Selesai");
		await panel(phone).waitFor({ timeout: 9000 });
		await phone.look("phone-new-voice");
		for (const one of await panel(phone).locator("button").all()) {
			const { x, width } = await one.boundingBox();
			if (x < 0 || x + width > 390) throw Error(`"${await one.textContent()}" is not on the screen`);
		}
		follows(await clips(phone));
		await press("Batalkan semua");
		await isAgain(phone, old);
		phone.noErrors();
		await phone.close();
	});
}
