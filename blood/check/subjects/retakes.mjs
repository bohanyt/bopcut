// A script read from beginning to end by Enter alone, with all that goes wrong meanwhile: keys that were meant for
// something else, another take chosen with the mouse, an undo, a count-in that is ended, a take that is longer than the one
// before, somebody else in the project.
// No take is lost and the keys go on after each of them. What was recorded is read back from the server.
import { equal } from "../lib/checks.mjs";
import { readable } from "../lib/ink.mjs";
import { project, scene, track } from "../lib/project.mjs";
import { allTheSame } from "../lib/same.mjs";
import { tone, wav } from "../lib/sounds.mjs";

export const seconds = 240;

const S = 120_000;
const SAYS = ["The first line.", "Keys are pressed by mistake.", "Said twice.", "Undone.", "Counted in.", "Chosen late.", "While another one plays.", "Two at once.", "Never read."];
const SCRIPT = SAYS.map((text, i) => `A0${i + 1}. ${text}`).join("\n\n");
const bed = { id: "c1", name: "Tone", type: "audio", sourceType: "upload", mediaId: "a1", startTime: 0, duration: 90 * S, sourceDuration: 90 * S, trimStart: 0, trimEnd: 0, params: {} };
const FILM = () => JSON.stringify(project("Retakes", [scene("s", "Main scene", [], track("t1", "Main", "video", []), [track("t2", "Tone", "audio", [bed])], { isMain: true })]));

/** Runs in the page before anything else: a microphone in which somebody speaks until `speaks(false)`. */
function speaker() {
	let level = 0.3;
	/** How long the microphone needs to open, in milliseconds. */
	window.opensAfter = 0;
	const all = [];
	window.speaks = (on) => {
		level = on ? 0.3 : 0;
		for (const one of all) one.gain.value = level;
	};
	const open = async () => {
		await new Promise((done) => setTimeout(done, window.opensAfter));
		const context = new AudioContext();
		await context.resume();
		const voice = new OscillatorNode(context, { frequency: 220 });
		const gain = new GainNode(context, { gain: level });
		all.push(gain);
		const out = context.createMediaStreamDestination();
		voice.connect(gain).connect(out);
		voice.start();
		return out.stream;
	};
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", { value: open });
}

export default async function (first, check, { steps }) {
	/** A project of its own, with its script saved and the cursor nowhere near the button. */
	const start = async (lang, text) => {
		const id = `retakes-${lang}-${Date.now().toString(36)}`;
		await steps.make(id, FILM());
		steps.fill(id, [{ id: "a1", name: "tone.wav", kind: "audio", duration: 90, bytes: wav(90, tone(0.05), 8000) }]);
		const page = await first.another({ project: null, prepare: speaker, lang });
		const { tab } = page;
		equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
		await page.settle();
		await tab.setViewportSize({ width: 1440, height: 900 });
		await tab.evaluate((text) => editor.send({ kind: "settings", text }), JSON.stringify({ style: "bopcut", lang: lang.slice(0, 2), upper: 0, bin: 0, settings: 0, given: [], taken: [] }));
		await page.wait(400);
		const record = tab.locator("#script .record");
		const all = {
			id, page, tab, record,
			spoken: () => tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.audio.flatMap((row) => row.elements.map((one) => ({ ...one, track: row.id }))).filter(({ params }) => params?.["voice.takes"]).sort((a, b) => a.startTime - b.startTime)),
			/** What the recorder does, by the window of the takes. */
			async is(phase) {
				await tab.locator(`#voice-during[data-phase="${phase}"]:not([hidden])`).waitFor({ timeout: 9000 }).catch(async () => {
					await page.look(`not-${phase}`);
					throw Error(`not "${phase}". The button says "${await record.textContent()}", and ${await tab.evaluate(() => document.activeElement?.outerHTML.slice(0, 80))} has the focus`);
				});
			},
			async idle() {
				await page.until(() => document.querySelector("#voice-during").hidden, "the take to be kept", 9000);
			},
			enter: () => tab.keyboard.press("Enter"),
			async due(code) {
				await page.until((code) => document.querySelector("#script li[aria-current] small")?.textContent === code, `the line ${code}`, 6000, code);
			},
			/** From the window that opens with Shift+R: how many seconds are counted in. */
			async countIn(seconds) {
				await page.key("Shift+R");
				await tab.locator("#voice-before").waitFor({ timeout: 5000 });
				await tab.locator("#voice-before select").last().selectOption(String(seconds));
				await tab.keyboard.press("Escape");
				await tab.locator("#voice-before").waitFor({ state: "hidden", timeout: 3000 });
			},
		};
		all.say = async (long = 1300) => {
			await all.enter();
			await all.is("recording");
			await page.wait(long);
			await all.enter();
			await all.is("review");
		};
		await page.press(lang.startsWith("id") ? "Naskah" : "Script", "#bar");
		const typed = tab.locator("#script textarea");
		if (!(await typed.isVisible())) await tab.locator("#script .edit").first().click();
		await typed.fill(text);
		await tab.locator("#script .go").click();
		await record.waitFor({ timeout: 5000 });
		return all;
	};

	const reader = await start("en-US", SCRIPT);
	const { page, tab, record, spoken, is, idle, enter, due, say, countIn } = reader;
	const button = (where, name) => tab.locator(where).getByRole("button", { name, exact: true });
	/** Waits for so many clips with a voice. */
	const lie = async (count) => {
		for (let i = 0; i < 50 && (await spoken()).length !== count; i++) await page.wait(100);
		const all = await spoken();
		equal(all.length, count, "clips with a voice");
		return all;
	};
	const keep = async (next) => {
		await enter();
		await idle();
		await due(next);
	};

	const pick = (code) => tab.locator("#script li button").filter({ hasText: code }).click();

	await check("in a fresh page one press on the button begins, counted in, and Enter does the rest", async () => {
		await due("A01");
		await record.click();
		await is("count");
		await is("recording");
		await page.wait(1300);
		await enter();
		await is("review");
		await keep("A02");
		await lie(1);
		await countIn(0);
	});

	await check("Backspace, Delete and an undo that come at the wrong moment take no line away", async () => {
		await enter();
		await is("recording");
		for (const key of ["Delete", "Control+z", "Control+x"]) await tab.keyboard.press(key);
		await page.wait(300);
		await is("recording");
		await lie(1);
		// Misread, twice at once.
		for (const key of ["Backspace", "Backspace"]) await tab.keyboard.press(key);
		await page.wait(2700);
		await is("recording");
		await enter();
		await is("review");
		for (const key of ["Backspace", "Delete"]) await tab.keyboard.press(key);
		await page.wait(300);
		await lie(2);
		await keep("A03");
		// Nothing is being made, and the line that was kept last is selected.
		for (const key of ["Backspace", "Delete"]) await tab.keyboard.press(key);
		await page.wait(300);
		await lie(2);
	});

	await check("after Retake while the last one plays, and another take chosen with the mouse, Enter keeps that one", async () => {
		await say(3100);
		const one = (await lie(3))[2];
		await button("#voice-during", "Listen").click();
		await page.until(() => editor.report().playing, "the take to play", 4000);
		await page.wait(400);
		await button("#voice-during", "Retake").click();
		await is("recording");
		await page.wait(1900);
		await enter();
		await is("review");
		await button("#voice-during", "Take 2").waitFor({ timeout: 5000 });
		await button("#voice-during", "Take 1").click();
		await page.until((media) => editor.projectText().includes(`"mediaId":"${media}"`), "the first take to play", 5000, one.mediaId);
		await readable(button("#voice-during", "Take 1"), "Take 1 under the pointer");
		await page.look("chosen");
		await keep("A04");
		const now = (await lie(3))[2];
		equal(`${now.mediaId} ${now.startTime} ${now.track}`, `${one.mediaId} ${one.startTime} ${one.track}`, "the take that plays, and its place");
		equal(now.params["voice.takes"].length, 2, "the takes of the line");
	});

	await check("a take that was undone before it is kept is back on the timeline, and that is told", async () => {
		await say(2300);
		const { mediaId } = (await lie(4))[3];
		await tab.keyboard.press("Control+z");
		await lie(3);
		await keep("A05");
		equal((await lie(4))[3].mediaId, mediaId, "the take that is back");
		equal(await tab.evaluate(() => document.querySelector("#note")?.textContent.includes("It is back")), true, "a note about it");
	});

	await check("Escape ends the count-in, and one of a single second is a second long", async () => {
		await countIn(3);
		await enter();
		await is("count");
		for (const key of ["Backspace", "Delete"]) await tab.keyboard.press(key);
		await tab.keyboard.press("Escape");
		await idle();
		// Nothing begins after all.
		await page.wait(3200);
		equal(await tab.locator("#voice-during").isVisible(), false, "the window of the takes");
		await lie(4);
		await countIn(1);
		const began = Date.now();
		await enter();
		await is("count");
		await page.look("count-in");
		await is("recording");
		const took = Date.now() - began;
		if (took < 950 || took > 3500) throw Error(`it began after ${took} ms`);
		await page.wait(700);
		await enter();
		await is("review");
		await keep("A06");
		await lie(5);
	});

	await check("Escape while the microphone opens ends it too", async () => {
		await tab.evaluate(() => (opensAfter = 1500));
		await enter();
		await page.wait(300);
		await tab.keyboard.press("Escape");
		await page.wait(2500);
		await tab.evaluate(() => (opensAfter = 0));
		equal(await tab.locator("#voice-during").isVisible(), false, "the window of the takes");
		equal(await record.textContent(), "Record", "the button");
		await lie(5);
	});

	await check("another line chosen in the count-in is the one that is recorded, and no other one is replaced", async () => {
		const before = await spoken();
		await countIn(3);
		await pick("A02");
		await enter();
		await is("count");
		for (let i = 0; i < 4; i++) await tab.keyboard.press("ArrowDown");
		await due("A06");
		await is("recording");
		await page.wait(1700);
		await enter();
		await is("review");
		await keep("A07");
		const after = await lie(6);
		equal(after.slice(0, 5).map(({ mediaId }) => mediaId).join(), before.map(({ mediaId }) => mediaId).join(), "the lines before");
		equal(after[5].name.split(" · ")[1], "A06", "the line that was recorded");
		await countIn(0);
	});

	await check("a line begun while another one is listened to lies behind the last one", async () => {
		await pick("A03");
		await button("#script", "Listen").click();
		await page.until(() => editor.report().playing, "the line to play", 4000);
		await pick("A07");
		await say(2100);
		await keep("A08");
		const all = await lie(7);
		equal(all[6].name.split(" · ")[1], "A07", "the last one");
	});

	await check("a line said three times and longer each time moves the lines after it, and one undo takes one take back", async () => {
		await pick("A02");
		await say(4000);
		const second = await lie(7);
		await button("#script", "Retake").click();
		await is("recording");
		await page.wait(7000);
		await enter();
		await is("review");
		await button("#voice-during", "Take 3").waitFor({ timeout: 5000 });
		const third = await lie(7);
		for (const all of [second, third]) for (let i = 1; i < 7; i++) if (all[i].startTime < all[i - 1].startTime + all[i - 1].duration) throw Error(`${all[i].name} begins before ${all[i - 1].name} ends`);
		await page.look("longer");
		await tab.keyboard.press("Control+z");
		await button("#voice-during", "Take 3").waitFor({ state: "detached", timeout: 5000 });
		const told = (all) => all.map(({ mediaId, startTime }) => `${mediaId} ${startTime}`).join("\n");
		equal(told(await lie(7)), told(second), "the lines after the undo");
		await keep("A03");
		equal(told(await lie(7)), told(second), "the lines that are kept");
		await pick("A08");
	});

	await check("somebody else puts a clip in the place of a take meanwhile, and both are there", async () => {
		const before = await spoken();
		const last = before.at(-1);
		await enter();
		await is("recording");
		await page.wait(500);
		await steps.edit(reader.id, [{ do: "place", media: "a1", start: (last.startTime + last.duration) / S + 0.1, duration: 0.5, track: last.track, id: "theirs" }]);
		await page.until(() => editor.projectText().includes('"theirs"'), "the other clip", 8000);
		await page.wait(300);
		await enter();
		await is("review");
		await keep("A09");
		await lie(8);
		equal(await tab.evaluate(() => editor.projectText().includes('"theirs"')), true, "the other clip is there still");
	});

	await check("the server has each line, one after another on one track", async () => {
		await page.settled();
		await allTheSame(page, steps, reader.id);
		const all = await spoken();
		equal(all.map(({ name }) => name.split(" · ")[1]).join(" "), "A01 A02 A03 A04 A05 A06 A07 A08", "the lines");
		// The last had to make room for the clip of somebody else.
		equal(new Set(all.slice(0, 7).map((one) => one.track)).size, 1, "how many tracks they are on");
		// They end between two frames, as anybody does who stops to speak.
		if (all.every(({ duration }) => duration % (S / 30) === 0)) throw Error("every take is a whole number of frames long: this proves nothing");
		for (let i = 1; i < 7; i++) {
			const gap = (all[i].startTime - all[i - 1].startTime - all[i - 1].duration) / S;
			if (gap < 0 || gap > 0.1) throw Error(`${gap.toFixed(3)} s before ${all[i].name}`);
		}
		await page.look("read");
	});

	await check("the takes as files say which line each of them is, and which line has none", async () => {
		await page.key("Shift+R");
		const coming = tab.waitForEvent("download", { timeout: 15000 });
		await button("#voice-before", "Save all takes as files").click();
		const parts = [];
		for await (const part of await (await coming).createReadStream()) parts.push(part);
		// It is the last file of a zip that packs nothing: see web/voice/files.js.
		const bytes = Buffer.concat(parts);
		const from = bytes.indexOf("takes.json") + "takes.json".length;
		const { takes, missing } = JSON.parse(bytes.subarray(from, bytes.indexOf("PK\x01\x02", from)).toString());
		equal(takes.map(({ lines, text, file }) => `${file} ${lines} ${text}`).join("\n"), SAYS.slice(0, 8).map((text, i) => `A0${i + 1}.wav A0${i + 1} ${text}`).join("\n"), "the takes");
		equal(missing.join(), "A09", "the lines without one");
		await tab.keyboard.press("Escape");
	});
	await check("no errors in the page of the reader", () => page.noErrors());
	await page.close();

	await check("in Indonesian: the silence at the end goes with the pauses, and the names are in that language", async () => {
		const { page, tab, spoken, is, idle, enter, due, id, countIn } = await start("id-ID", "A01. Baris satu.\n\nA02. Baris dua.\n\nA03. Baris tiga.");
		await countIn(0);
		for (const line of [1, 2]) {
			await tab.evaluate(() => speaks(true));
			await enter();
			await is("recording");
			await page.wait(1000);
			await tab.evaluate(() => speaks(false));
			await page.wait(1300);
			await enter();
			await is("review");
			const close = tab.locator("#voice-during input[type=checkbox]");
			if (!(await close.isChecked())) await close.click();
			if (line === 1) {
				const over = await tab.locator("#voice-during .buttons").evaluate((row) => [row.scrollWidth - row.clientWidth, ...[...row.children].map((one) => one.scrollHeight - one.clientHeight)]);
				if (over.some((one) => one > 0)) throw Error(`the words of the buttons need ${over.join(", ")} points more`);
				await page.look("silent-end");
			}
			await enter();
			await idle();
			await due(`A0${line + 1}`);
		}
		await page.settled();
		const all = await spoken();
		equal(all.map(({ name }) => name).join(", "), "Rekaman 1 · A01, Rekaman 2 · A02", "the clips");
		const gap = (all[1].startTime - all[0].startTime - all[0].duration) / S;
		if (gap < 0 || gap > 0.05) throw Error(`${gap.toFixed(3)} s between the lines`);
		const silent = await tab.evaluate(async ([id, clips]) => {
			const ends = [];
			for (const { mediaId, trimStart, duration } of clips) {
				const bytes = await (await fetch(`/media/${id}/${mediaId}`)).arrayBuffer();
				const rate = new DataView(bytes).getUint32(24, true);
				const until = Math.round(((trimStart + duration) / 120_000) * rate);
				const samples = new Int16Array(bytes, 44).subarray(0, until);
				ends.push((until - 1 - samples.findLastIndex((one) => Math.abs(one) > 300)) / rate);
			}
			return ends;
		}, [id, all]);
		// A breath of 0.15 seconds stays beside each word, up to the next frame, and no piece of silence after it.
		if (silent.some((one) => one > 0.15 + 1 / 30 + 0.01)) throw Error(`silent at their ends: ${silent.map((one) => one.toFixed(2)).join(" and ")} s`);
		const texts = (await page.texts()).join("\n");
		if (!texts.includes("Trek utama")) throw Error(`no "Trek utama" among ${JSON.stringify(texts.slice(0, 600))}`);
		await page.look("indonesian");
		page.noErrors();
		await page.close();
		return `silent for ${silent.map((one) => one.toFixed(2)).join(" and ")} s at the end`;
	});
}
