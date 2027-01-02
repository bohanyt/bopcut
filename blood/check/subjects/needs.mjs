// Presses that need more than the project: clips that are heard first, words the server keeps, files that go to it,
// a voice that is recorded, sounds that are searched for.
import { equal } from "../lib/checks.mjs";
import { MENUS } from "../lib/page.mjs";
import { project, scene, track } from "../lib/project.mjs";
import { GOOGLE_KEY, GROQ_KEY } from "../../server/tests/fake-voices.mjs";
import { knocks, talk, tone, wav } from "../lib/sounds.mjs";

export const seconds = 180;

const S = 120_000;
const sound = (id, name, mediaId, seconds, at = 0) => ({
	id, name, type: "audio", sourceType: "upload", mediaId, startTime: at * S, duration: seconds * S, sourceDuration: seconds * S, trimStart: 0, trimEnd: 0, params: {},
});
const SONG = project("Song", [
	scene(
		"s",
		"Main scene",
		[],
		track("t1", "Video", "video", []),
		[track("t2", "Tone", "audio", [sound("c1", "Tone", "a1", 4), sound("c5", "Speech", "a6", 6, 5), sound("c6", "Hissing", "a7", 6, 20)]), track("t3", "Knocks", "audio", [sound("c2", "Knocks", "a2", 12)]), track("t4", "Camera", "audio", [sound("c3", "Camera", "a3", 6, 13)]), track("t5", "Microphone", "audio", [sound("c4", "Microphone", "a4", 5, 13)])],
		{ isMain: true },
	),
]);

export default async function (first, check, { steps }) {
	if (!steps) {
		await check("the server of the steps runs", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	const id = `song-${Date.now().toString(36)}`;
	await steps.make(id, JSON.stringify(SONG));
	steps.fill(id, [
		{ id: "a1", name: "tone.wav", kind: "audio", duration: 4, bytes: wav(4, tone(0.1)) },
		{ id: "a2", name: "knocks.wav", kind: "audio", duration: 12, bytes: wav(12, knocks) },
		{ id: "a3", name: "camera.wav", kind: "audio", duration: 6, bytes: wav(6, talk()) },
		// It was started this much later than the camera.
		{ id: "a4", name: "microphone.wav", kind: "audio", duration: 5, bytes: wav(5, talk(0.75)) },
		{ id: "a6", name: "speech.wav", kind: "audio", duration: 6, bytes: wav(6, talk(2)), words: [{ text: "so", start: 0.5, end: 0.8 }] },
		{ id: "a7", name: "hissing.wav", kind: "audio", duration: 6, bytes: wav(6, (t) => (t % 1 < 0.5 ? 0.3 * Math.sin(1885 * t) : 0) + 0.02 * (Math.random() - 0.5)) },
		// Somebody shouts after 20 seconds.
		{ id: "a5", name: "long.wav", kind: "audio", duration: 40, bytes: wav(40, (t) => tone(t > 20 && t < 23 ? 0.6 : 0.02)(t)) },
	]);
	const page = await first.another({ project: null });
	const { tab } = page;
	equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
	await page.settle();
	await page.readZoom();
	const read = () => tab.evaluate(() => JSON.parse(editor.projectText()));
	const clip = async (id) => (await read()).scenes[0].tracks.audio.flatMap((row) => row.elements).find((one) => one.id === id);
	const note = () => tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
	const select = async (name) => {
		const box = await page.clip(name);
		await page.click(box.x + box.width / 2, box.y + box.height / 2);
	};
	/** Waits until a clip passes, and says what stands in the news when it never does. */
	const becomes = async (id, passes, what) => {
		for (let i = 0; i < 100; i++) {
			const one = await clip(id);
			if (passes(one)) return one;
			await page.wait(100);
		}
		throw Error(`${what}: ${JSON.stringify((await clip(id)).params)}. The page says "${await note()}"`);
	};

	await check("a clip is heard, and made as loud as a voice", async () => {
		await select("Tone");
		await page.look("sound");
		await page.press("As loud as a voice", "#settings");
		const { params } = await becomes("c1", (one) => (one.params.volume ?? 0) !== 0, "the volume stays");
		if (!(params.volume > 2 && params.volume < 9)) throw Error(`the volume is ${params.volume} dB`);
		await page.key("Control+z");
		equal((await clip("c1")).params.volume ?? 0, 0, "the volume after undo");
		return `${params.volume} dB`;
	});

	await check("a voice is cleaned, and the preview still draws and sounds", async () => {
		await page.press("Clean voice", "#settings");
		const { params } = await becomes("c1", (one) => one.params.audioChain, "nothing was cleaned");
		await page.look("clean");
		return params.audioChain;
	});

	await check("the noise of a recording is listened to and goes, as much as is chosen", async () => {
		await select("Hissing");
		await page.press("Reduce noise", "#settings");
		const { params } = await becomes("c6", (one) => one.params.noiseOn === true, "the noise stays");
		equal([params.noiseAmount, params.noiseFloor.split(" ").length, params.audioChain].join(), "12,66,noise", "what the clip has now");
		await tab.locator('#settings [data-key="denoise"]').waitFor({ state: "detached" });
		await tab.locator("#settings").getByText(/^noise reduction$/i).first().scrollIntoViewIfNeeded({ timeout: 5000 });
		await page.look("denoise");
		await page.key("Control+z");
		equal((await clip("c6")).params.noiseFloor, undefined, "the noise after undo");
		// From the menu of the clip too, and nothing to take away says so.
		const box = await page.clip("Tone");
		await page.openMenu(box.x + box.width / 2, box.y + box.height / 2);
		await page.press("Reduce noise", MENUS);
		for (let i = 0; i < 50 && !(await note()).startsWith("No steady noise"); i++) await page.wait(100);
		equal(await note(), "No steady noise is heard under it, so nothing changes.", "a clean tone");
	});

	await check("the beats of a song are found", async () => {
		await select("Knocks");
		await page.press("Find the beats", "#settings");
		let beats = null;
		for (let i = 0; i < 150 && !beats; i++) {
			await page.wait(100);
			beats = /"sound\.beats":(\{.*?\})/.exec(JSON.stringify(await read()))?.[1];
		}
		if (!beats) throw Error(`no beats. The page says "${await note()}"`);
		const { at } = JSON.parse(beats);
		if (at.length < 20 || at.length > 26) throw Error(`${at.length} beats in 12 s: ${at.slice(0, 5)}`);
		return `${at.length} beats`;
	});

	await check("two recordings of one moment are lined up", async () => {
		await select("Camera");
		await tab.keyboard.down("Control");
		await select("Microphone");
		await tab.keyboard.up("Control");
		await tab.locator('#settings [data-key="lineUp"]').click();
		const { startTime } = await becomes("c4", (one) => one.startTime !== 13 * S, "it stays where it was");
		const apart = (startTime - (await clip("c3")).startTime) / S;
		if (Math.abs(apart - 0.75) > 0.05) throw Error(`the second one is ${apart} s after the first, not 0.75`);
		return `${apart.toFixed(3)} s apart`;
	});

	await check("a sound is searched for, heard and shown", async () => {
		let asks = 0;
		await tab.route("**/given/**", async (route) => {
			const message = route.request().postDataJSON();
			if (message.do !== "sound.find") return route.continue();
			// What a server says that is still looking.
			if (!asks++) return route.fulfill({ status: 202, json: { ok: true, fetching: { part: 0.5 } } });
			const { do: _, ...fields } = message;
			const results = [
				{ source: "myinstants", ref: "b1", name: "Vine boom", seconds: 4, preview: `/media/${id}/a1` },
				{ source: "openverse", ref: "b2", name: "Boom box", seconds: 12, by: "Ana", licence: "by", licenceUrl: "https://creativecommons.org/licenses/by/4.0/" },
			];
			return route.fulfill({ json: { ok: true, fields: { ...fields, found: { results, errors: [] } } } });
		});
		await page.press("Sounds", "#tabs");
		const field = tab.locator('#bin [data-key="find:effect"] input');
		await field.fill("boom");
		await field.press("Enter");
		const tile = tab.locator('#bin .tile[data-key="found:myinstants:b1"]');
		await tile.waitFor({ timeout: 8000 }).catch(async () => {
			throw Error(`nothing was found. The page says "${await note()}"`);
		});
		await page.look("found");
		const drawing = () => tile.locator("svg.kind").innerHTML();
		const still = await drawing();
		await tile.locator(".face").click();
		await page.wait(200);
		if ((await drawing()) === still) throw Error(`it does not play. The page says "${await note()}"`);
		await tile.locator(".face").click();
		await page.wait(200);
		equal(await drawing(), still, "the tile after a second press");
		// One that can't be heard first is only taken hold of: a press fetches nothing, its plus does.
		const wants = [];
		const hear = (request) => request.method() === "POST" && wants.push(request.url());
		tab.on("request", hear);
		await tab.locator('#bin .tile[data-key="found:openverse:b2"] .face').click({ position: { x: 8, y: 8 } });
		await page.wait(500);
		tab.off("request", hear);
		equal(wants.join(), "", "what a press on a sound without a preview asked for");
		await tab.locator('#bin [data-key="found:close"]').click();
		await page.wait(200);
		equal(await tile.count(), 0, "what was found, after the search was closed");
		await tab.unroute("**/given/**");
	});

	await check("a voice is recorded over the film", async () => {
		await page.press("Media", "#tabs");
		await page.seek(2000);
		await page.key("Shift+R");
		const part = (key) => tab.locator(`#bin [data-key="record:${key}"]`);
		await part("start").waitFor({ timeout: 8000 }).catch(async () => {
			throw Error(`no microphone. The page says "${await note()}"`);
		});
		await part("countIn").locator("select").selectOption("none");
		await page.look("voice");
		const before = (await read()).scenes[0].tracks.audio.flatMap((row) => row.elements).length;
		await part("start").click();
		await page.until(() => editor.report().playhead > 4 * 120_000, "the film to play", 10000);
		await page.look("recording");
		await part("stop").click();
		await part("keep").waitFor({ timeout: 8000 }).catch(async () => {
			await page.look("no-take");
			const says = await tab.evaluate(() => [...document.querySelectorAll('#bin [data-key^="record:"]')].map((one) => `${one.dataset.key} "${one.innerText}"`).join(", "));
			throw Error(`the take is not there to keep. The recorder shows ${says || "nothing"}. The page says "${await note()}"`);
		});
		await page.look("take");
		await part("keep").click();
		let all = [];
		for (let i = 0; i < 80 && all.length <= before; i++) {
			await page.wait(100);
			all = (await read()).scenes[0].tracks.audio.flatMap((row) => row.elements);
		}
		equal(all.length, before + 1, `clips with sound (${await note()})`);
		const take = all.find((one) => !["c1", "c2", "c3", "c4", "c5", "c6"].includes(one.id));
		const [at, long] = [take.startTime / S, take.duration / S];
		if (Math.abs(at - 2) > 0.1 || long < 1.5 || long > 4) throw Error(`the take is at ${at} s and ${long} s long`);
		equal((await page.report()).playing, false, "playing after the take");
		return `${long.toFixed(2)} s at ${at} s`;
	});

	await check("captions are made from the words the server has", async () => {
		const words = [["Nobody", 0.2], ["saw", 0.8], ["that.", 1.2]].map(([text, start]) => ({ text, start, end: start + 0.4 }));
		// As the captions card keeps what it heard.
		const kept = await tab.evaluate(
			async ([id, words]) => {
				const { post } = await import("./projects.js");
				await post("media.words", { media: "a1", words, heard: [[0, 4]] });
				const { files } = await (await fetch(`/media/${id}`)).json();
				return JSON.stringify(files.find((file) => file.id === "a1").heard);
			},
			[id, words],
		);
		equal(kept, "[[0,4]]", "the seconds that were heard, as the server keeps them");
		await select("Tone");
		await page.press("Text", "#tabs");
		await page.press("Add captions", "#bin");
		for (let i = 0; i < 50 && !JSON.stringify(await read()).includes("Nobody"); i++) await page.wait(100);
		if (!JSON.stringify(await read()).includes("Nobody")) throw Error(`no caption. The page says "${await note()}"`);
		await page.look("captions");
	});

	const byMenu = async (name, item) => {
		const { x, y, width, height } = await page.clip(name);
		await page.click(x + width / 2, y + height / 2);
		await page.openMenu(x + width / 2, y + height / 2);
		await page.press(item, MENUS);
	};
	const audio = async () => (await read()).scenes[0].tracks.audio;
	const says = async (passes, what) => {
		for (let i = 0; i < 100; i++) {
			if (passes(await note())) return;
			await page.wait(100);
		}
		throw Error(`${what}. The page says "${await note()}"`);
	};

	await check("a voice goes apart from the music under it, which can be stopped, and undo brings the clip back", async () => {
		const before = (await audio()).length;
		// Nobody has listened to this one yet.
		await byMenu("Knocks", "Separate voice");
		await says((text) => text.startsWith("Make captions of this recording first"), "nothing about its captions");
		await byMenu("Speech", "Separate voice");
		await tab.locator("#separate-small").click();
		await page.look("separate");
		await tab.locator("#separate footer button, #separate .inside button").first().click();
		await says((text) => text === "Stopped.", "it was not stopped");
		equal((await audio()).length, before, "tracks after it was stopped");
		await byMenu("Speech", "Separate voice");
		const one = await becomes("c5", ({ params }) => params.muted === true, "the clip is heard");
		await page.wait(200);
		const rows = await audio();
		const at = rows.findIndex((row) => row.elements.some(({ id }) => id === "c5"));
		const made = rows.slice(at + 1, at + 3).map((row) => row.elements[0]);
		equal(rows.length, before + 2, "tracks");
		equal(made.map(({ name, startTime, duration }) => [name, startTime, duration].join()).join(" "), ["voice", "background"].map((what) => [`Speech · ${what}`, one.startTime, one.duration].join()).join(" "), "the two under it");
		await page.look("separated");
		await page.key("Control+z");
		equal((await audio()).length, before, "tracks after undo");
		equal((await clip("c5")).params.muted ?? false, false, "muted after undo");
	});

	await check("words are spoken at the playhead once there is a key, and a text is read aloud where it begins", async () => {
		const spoken = async (count, what) => {
			for (let i = 0; i < 100; i++) {
				const all = (await audio()).filter(({ name }) => name.startsWith("Narration")).flatMap((row) => row.elements);
				if (all.length === count) return all;
				await page.wait(100);
			}
			throw Error(`${what}. The page says "${await note()}"`);
		};
		await page.press("Sounds", "#tabs");
		await page.press("Voice from text", "#bin");
		await tab.locator("#speak-key").waitFor({ timeout: 10000 });
		await page.look("speak-key");
		await tab.locator("#speak-key").fill(GOOGLE_KEY);
		await tab.locator("#speak .keyed .go").click();
		await tab.locator("#speak-words").waitFor({ timeout: 10000 });
		equal((await tab.locator("#speak").textContent()).includes(GOOGLE_KEY), false, "the key is seen again");
		await tab.locator("#speak-words").fill("Nobody saw that");
		await tab.locator("#speak-voice").selectOption("Sulafat");
		await page.look("speak");
		const { playhead } = await page.report();
		await tab.locator("#speak .form .go").click();
		const [one] = await spoken(1, "nothing was spoken");
		equal([Math.abs(one.startTime - playhead) < S / 30, one.duration].join(), [true, 1.2 * S].join(), `the voice at ${one.startTime}, the playhead at ${playhead}`);
		await tab.locator("#speak header button").click();
		await steps.edit(id, [{ do: "text.add", text: "Who wins this?", start: 4, duration: 3, id: "title" }], "A text");
		const texts = async () => (await read()).scenes[0].tracks.overlay.flatMap((row) => row.elements);
		for (let i = 0; i < 50 && !(await texts()).some(({ id }) => id === "title"); i++) await page.wait(100);
		await page.settle();
		const { name } = (await texts()).find(({ id }) => id === "title");
		await byMenu(name, "Read aloud");
		const all = await spoken(2, "the text was not read");
		equal(all.some(({ startTime, duration }) => startTime === 4 * S && duration === 1.2 * S), true, "a voice where the text begins");
		equal((await texts()).find(({ id }) => id === "title").caption.words.map(({ text, start }) => `${text} ${start}`).join(), "Who 0,wins 0.4,this? 0.8", "the times of its words");
		await page.look("spoken");
		await page.key("Control+z");
		await spoken(1, "undo leaves the voice");
		equal((await texts()).find(({ id }) => id === "title").caption?.words?.length ?? 0, 0, "the times after undo");
		// One after the other, as it happened: the text of the agent came after the first voice.
		await page.key("Control+z");
		equal((await texts()).some(({ id }) => id === "title"), false, "the text of the agent after undo");
		await spoken(1, "the first voice went with the text");
		await page.key("Control+z");
		await spoken(0, "undo leaves the first voice");
	});

	await check("a moment is found in a long recording, and plays by itself", async () => {
		await page.press("Media", "#tabs");
		await tab.locator('#bin [data-key="moments find:a5"]').click();
		const found = tab.locator('#bin .plays:has([data-key^="moments m:"]), #bin .plays[data-key^="moments m:"]').first();
		await found.waitFor({ timeout: 20000 }).catch(async () => {
			throw Error(`no moment. The page says "${await note()}"`);
		});
		await found.scrollIntoViewIfNeeded();
		await page.look("moment");
		const heard = () => tab.evaluate(() => {
			const player = document.querySelector("#watched");
			return player && !player.paused ? player.currentTime : null;
		});
		await found.locator(".signed").click();
		await page.until(() => document.querySelector("#watched")?.currentTime > 0 && !document.querySelector("#watched").paused, "the moment to play", 5000);
		const at = await heard();
		if (at < 5 || at > 23) throw Error(`it plays second ${at} of the file`);
		await page.key("Escape");
		equal(await heard(), null, "what plays after Escape");
		return `second ${at.toFixed(1)}`;
	});

	await check("a quick tool over the settings fades a sound", async () => {
		await select("Knocks");
		equal(await tab.locator('#title [data-key="moments"]').count(), 0, "tabs of the quick tools");
		await tab.locator('#settings [data-key="moments"]').click();
		await page.look("quick-tools");
		await tab.locator('#settings [data-key="moments tool:fade"]').click();
		const { params } = await becomes("c2", (one) => /fade/i.test(JSON.stringify(one)), "no fade");
		return JSON.stringify(params);
	});

	await check("captions ask for a model or a key, and a key that works writes them down", async () => {
		// The models are not fetched here: the page only hears what there would be.
		const MODELS = "**/models/speech";
		await tab.route(MODELS, (route) => route.fulfill({ json: { ok: true, models: [{ id: "small", bytes: 249e6, here: 0, ready: false, offered: true, site: "models.example" }] } }));
		const texts = async () => (await read()).scenes[0].tracks.overlay.flatMap((row) => row.elements);
		const before = (await texts()).length;
		await select("Camera");
		await page.press("Text", "#tabs");
		await tab.locator('#bin button[data-key="caption"]').click();
		const card = tab.locator("#speech");
		const field = card.locator("#speech-key");
		await field.waitFor({ timeout: 10000 }).catch(async () => {
			throw Error(`no field for a key. The page says "${await note()}"`);
		});
		await page.look("speech-key");
		const { width, height } = tab.viewportSize();
		await tab.setViewportSize({ width: 390, height: 780 });
		await page.wait(300);
		await page.look("speech-key-phone");
		await tab.setViewportSize({ width, height });
		await field.fill("gsk_made-up-other");
		await field.press("Enter");
		const wrong = card.getByRole("alert").filter({ hasText: "does not take this key" });
		await wrong.waitFor({ timeout: 10000 });
		await field.fill(GROQ_KEY);
		await field.press("Enter");
		for (let i = 0; i < 100 && (await texts()).length === before; i++) await page.wait(100);
		const made = (await texts()).slice(before).map(({ params }) => params.content).join(" ");
		if (!/\bw\d/i.test(made)) throw Error(`captions "${made}". The card says "${(await card.innerText().catch(() => "")).replace(/\s+/g, " ")}", the page "${await note()}"`);
		equal((await tab.content()).includes(GROQ_KEY), false, "the key is seen again");
		await page.look("speech-by-key");
		// The browser writes some answers down as errors of its own: that of the wrong key, and that the server of this
		// page cuts no sound out of files, so that the page does it.
		page.errors = page.errors.filter((text) => !/\/speak\/words|404 .*\/voice\//.test(text));
		await card.locator(".close").click();
		await page.key("Control+z");
		equal((await texts()).length, before, "captions after undo");
		await tab.unroute(MODELS);
		// The server is that of other subjects too, and with a key it hears every take.
		await tab.evaluate(async () => {
			for (const where of ["", "/words"]) await fetch(`${new URL("../speak", location.href).pathname}${where}`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"key":""}' });
		});
		return made;
	});

	await check("a file that is brought in goes to the server, and to everybody", async () => {
		const other = await first.another({ project: null });
		await other.tab.evaluate((id) => editor.openShared(id), id);
		const there = () => tab.evaluate(async (id) => (await (await fetch(`/media/${id}`)).json()).files, id);
		const before = await there();
		await page.press("Media", "#tabs");
		const chooser = tab.waitForEvent("filechooser");
		await page.press("Import", "#bin");
		await (await chooser).setFiles({ name: "third.wav", mimeType: "audio/wav", buffer: wav(1, tone(0.2)) });
		for (const one of [page, other])
			await one.until(
				() => [...document.querySelectorAll("#bin .tile")].some((tile) => tile.ariaLabel.startsWith("third.wav")),
				`the file in the ${one === page ? "first" : "other"} tab`,
				10000,
			);
		const files = await there();
		const kept = files.find((file) => file.name.startsWith("third"));
		equal(files.length, before.length + 1, "files at the server");
		equal(kept.missing ?? false, false, "missing");
		await other.close();
	});

	await check("no errors in the tab", () => page.noErrors());
	await page.close();
}
