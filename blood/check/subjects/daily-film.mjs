// What a person does daily with the picture: transitions, the sound of typing, a clip held by hand, a text kept as a
// template for another project, a cover, a part that is exported. Like `film` it needs a graphics card, or Chrome's
// software one.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { ownBrowser } from "../../server/films.js";
import { openHidden } from "../../server/hidden.js";
import { equal } from "../lib/checks.mjs";
import { FILM } from "../lib/page.mjs";
import { project, scene, track } from "../lib/project.mjs";
import { tone, wav } from "../lib/sounds.mjs";
import { dice } from "../space/made-up.mjs";

export const seconds = 420;

const S = 120_000;
const part = (id, name, from) => ({ id, name, type: "video", mediaId: "v1", startTime: from * S, duration: 2 * S, sourceDuration: 6 * S, trimStart: from * S, trimEnd: (4 - from) * S, params: {} });
const HELLO = { id: "x1", name: "Hello", type: "text", startTime: 1 * S, duration: 3 * S, trimStart: 0, trimEnd: 0, params: { content: "Hello there", fontSize: 20, fontWeight: "bold", color: "#ffffff" } };
const TONE = { id: "a1", name: "Tone", type: "audio", sourceType: "upload", mediaId: "s1", startTime: 0, duration: 6 * S, sourceDuration: 6 * S, trimStart: 0, trimEnd: 0, params: {} };
const day = (name, texts) =>
	project(name, [scene("s", "Main scene", [track("t2", "Texts", "text", texts)], track("m", "Video", "video", [part("c1", "Red", 0), part("c2", "Green", 2), part("c3", "Blue", 4)]), [track("t3", "Sound", "audio", [TONE])], { isMain: true })]);

const filesOfDay = () => [
	{ id: "v1", name: "colors.mp4", kind: "video", duration: 6, width: 320, height: 180, audio: 0, bytes: fs.readFileSync(process.env.FILM) },
	{ id: "s1", name: "tone.wav", kind: "audio", duration: 6, bytes: wav(6, tone(0.2)) },
];

export default async function (first, check, { steps }) {
	if (!steps) {
		await check("the server of the steps runs", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	const id = `day-${Date.now().toString(36)}`;
	for (const [one, name, texts] of [[id, "Day", [HELLO]], [`${id}-2`, "Another day", []], [`${id}-3`, "Untitled", []]]) {
		await steps.make(one, JSON.stringify(day(name, texts)));
		steps.fill(one, filesOfDay());
	}
	const page = await first.another({ film: true, project: null });
	const { tab } = page;
	const note = () => tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
	const read = () => tab.evaluate(() => JSON.parse(editor.projectText()));
	const all = async () => {
		const { tracks } = (await read()).scenes[0];
		return [...tracks.overlay, tracks.main, ...tracks.audio].flatMap((row) => row.elements);
	};
	const cuts = async () => (await all()).filter((one) => one.transitionOf);
	const settles = async (passes, what, tries = 100) => {
		for (let i = 0; i < tries; i++) {
			if (await passes()) return;
			await page.wait(100);
		}
		await page.look("stuck");
		throw Error(`${what}. The page says "${await note()}"`);
	};
	const pick = async (name) => {
		const { x, y, width, height } = await page.clip(name);
		await page.click(x + width / 2, y + height / 2);
	};
	const open = async (which, style = "plain", lang = "en") => {
		equal(await tab.evaluate((id) => editor.openShared(id), which), true, "opened");
		await page.setStyle(style, lang);
		await page.settle();
		await page.readZoom();
	};
	await open(id);
	// Files go to the downloads, where they can be read.
	await tab.evaluate(() => { window.showSaveFilePicker = undefined; });

	await check("a transition plays under the pointer before it is chosen", async () => {
		await page.press("Effects", "#tabs");
		const wipe = tab.locator('#bin .tile[data-key="cut:wipe"]');
		await wipe.scrollIntoViewIfNeeded();
		const picture = () => wipe.locator("canvas").evaluate((canvas) => canvas.toDataURL());
		await settles(async () => !(await wipe.locator("svg.kind").count()), "no picture on the tile", 200);
		const rests = await picture();
		await page.wait(400);
		equal(await picture(), rests, "the tile while nobody points at it");
		await wipe.hover();
		const seen = new Set();
		await settles(async () => seen.add(await picture()).size > 4, "the tile does not play", 300);
		await page.look("transition-at-the-pointer");
		await tab.mouse.move(5, 5);
		await settles(async () => (await picture()) === rests, "the tile does not go back to its picture", 30);
		equal((await cuts()).length, 0, "transitions in the film");
	});
	await check("it goes on the cut at the playhead, from there on all cuts, and Delete takes it away", async () => {
		await page.seek(2100);
		await tab.locator('#bin .tile[data-key="cut:wipe"]').dblclick();
		await settles(async () => (await cuts()).length > 0, "no transition");
		const one = (await cuts()).length;
		await page.look("transition");
		const every = tab.locator('#settings [data-key="cutAll"]');
		await every.waitFor({ timeout: 5000 });
		await every.click();
		await settles(async () => (await cuts()).length === one * 2, "not on both cuts");
		await page.look("transition-on-all-cuts");
		await page.key("Control+z");
		await settles(async () => (await cuts()).length === one, "still on both cuts");
		await pick("Blue");
		await page.click(page.x(2000), FILM);
		await page.key("Delete");
		await settles(async () => (await cuts()).length === 0, "Delete left the transition");
		equal((await all()).filter(({ mediaId }) => mediaId === "v1").length, 3, "clips of the film");
	});
	await check("a text types itself, and the sound of it is made where its animation is chosen", async () => {
		await pick("Hello");
		await page.press("Animation", "#title");
		await tab.locator('#settings select[aria-label="In"]').selectOption("typewriter");
		const typing = tab.locator('#settings [data-key="typing"]');
		await typing.waitFor({ timeout: 5000 });
		await typing.scrollIntoViewIfNeeded();
		await page.look("typing-sound");
		const before = (await all()).length;
		await typing.click();
		await settles(async () => (await all()).length > before, "no sound of typing");
		await page.look("typing-sound-made");
	});
	await check("a clip is held by hand, and made as large as it takes for no edge to show", async () => {
		await pick("Green");
		await page.press("Animation", "#title");
		const held = tab.locator('#settings select[aria-label="Handheld camera"]');
		await held.scrollIntoViewIfNeeded();
		await held.selectOption("run");
		const fill = tab.locator('#settings [data-key="heldFill"]');
		await fill.waitFor({ timeout: 5000 });
		await page.go(3.2);
		await page.look("held");
		await fill.click();
		await settles(async () => !(await fill.count()), "it is still offered");
		await page.look("held-without-edges");
		const [scale] = (await all()).filter(({ id }) => id === "c2").map(({ params }) => params["transform.scaleX"]);
		if (!(scale > 1.01 && scale < 2)) throw Error(`the clip is ${scale} times as large`);
		return `${scale.toFixed(3)} times as large`;
	});
	await check("a text is kept as a template, and put into another project", async () => {
		const hello = await page.clip("Hello");
		await page.click(hello.x + hello.width / 2, hello.y + hello.height / 2);
		await page.chooseInMenu(hello.x + hello.width / 2, "Save as template…", hello.y + hello.height / 2);
		const name = tab.locator("#template-name");
		await name.waitFor({ timeout: 5000 });
		await settles(() => name.evaluate((field) => field === document.activeElement), "the field for its name is not ready to type in", 30);
		// What changes each time is ticked, and can be called something else.
		equal(await tab.locator("#template .choice :checked").count(), 1, "ticked");
		await tab.locator('#template .choice[data-field="title"] [type="text"]').fill("Greeting");
		await name.fill("");
		await name.focus();
		await tab.keyboard.type("My hello");
		await page.look("template-name");
		await tab.keyboard.press("Enter");
		await tab.locator("#template").waitFor({ state: "detached", timeout: 8000 });
		await open(`${id}-2`);
		await page.seek(4200);
		await page.press("Text", "#tabs");
		const mine = tab.locator('#bin [data-key^="template:own:"]').first();
		await mine.waitFor({ timeout: 8000 });
		await page.look("template-elsewhere");
		await mine.click();
		await settles(async () => JSON.stringify(await read()).includes("Hello there"), "the text is not there");
		await page.look("template-placed");
		// Two files with templates of that name: each is asked about, also when the browser counted them.
		const key = (await mine.getAttribute("data-key")).split(":").at(-1);
		const text = await tab.evaluate(async (id) => (await fetch(new URL(`../templates/${id}`, location.href))).text(), key);
		const chooser = tab.waitForEvent("filechooser");
		const fold = tab.locator("#bin button", { hasText: "Templates and more" });
		await fold.scrollIntoViewIfNeeded();
		if (!(await tab.locator('#bin [data-key="addTemplate"]').isVisible())) await fold.click();
		const add = tab.locator('#bin [data-key="addTemplate"]');
		await add.scrollIntoViewIfNeeded();
		await add.click();
		await (await chooser).setFiles(["Hi you", "Hi all"].map((words, i) => ({ name: `My hello.bopcut-template${i ? " (1)" : ""}.json`, mimeType: "application/json", buffer: Buffer.from(text.replaceAll("Hello there", words)) })));
		const asks = tab.locator("#template");
		const press = (name) => asks.getByRole("button", { name, exact: true }).click();
		await asks.getByText("You have a template My hello").waitFor({ timeout: 8000 });
		await press("Save as new");
		await settles(async () => /Added under Text, Templates: My hello 2/.test(await note()), "the first one is not added");
		await asks.getByText("You have a template My hello").waitFor({ timeout: 8000 });
		await page.look("template-second");
		await press("Cancel");
		await settles(async () => (await tab.locator('#bin [data-key^="template:own:"]').count()) === 2, "not two templates");
		equal(await tab.evaluate(async () => {
			const { isTemplateFile } = await import(new URL("templates.js", location.href).href);
			return ["a.bopcut-template.json", "a.bopcut-template (1).json", "a.bopcut-template.copy.txt", "project.json"].map((name) => isTemplateFile({ name })).join();
		}), "true,true,false,false", "names of templates");
		await open(id);
	});
	await check("60 frames a second and what the project is for are pressed in the tab of the scenes, and one undo each takes them back", async () => {
		await page.press("Scenes", "#tabs");
		const pressed = async (key) => {
			const button = tab.locator(`#bin [data-key="${key}"]`);
			await button.scrollIntoViewIfNeeded();
			await button.click();
		};
		const rate = async () => {
			const { numerator, denominator } = (await read()).settings.fps;
			return numerator / denominator;
		};
		const was = await rate();
		await pressed("rate:60");
		await settles(async () => (await rate()) === 60, "still the old rate");
		await pressed("for:creating");
		await settles(async () => JSON.stringify((await read()).packageData ?? {}).includes("creating"), "it does not say what it is for");
		await page.look("scenes-tab");
		await page.key("Control+z");
		await page.key("Control+z");
		await settles(async () => (await rate()) === was && !JSON.stringify((await read()).packageData ?? {}).includes("creating"), "undo left something");
	});
	await check("a cover is made of the picture at the playhead, and is open then", async () => {
		await page.go(1.5);
		await page.press("Scenes", "#tabs");
		const cover = tab.locator('#bin [data-key="cover:same"]');
		await cover.scrollIntoViewIfNeeded();
		const before = (await read()).scenes.length;
		await cover.click();
		await settles(async () => (await read()).scenes.length === before + 1, "no cover");
		await settles(async () => /cover is ready/i.test(await note()), "nobody says that it is ready");
		await page.wait(800);
		await page.look("cover");
		const made = (await read()).scenes.find(({ id }) => /^cover/.test(id));
		equal(await tab.evaluate(() => editor.where().scene), made.id, "the scene that is open");
		// Its words are white and yellow, over a red picture. Those of the film are white alone.
		const box = await tab.evaluate(() => {
			const { left, top, width, height } = document.getElementById("preview").getBoundingClientRect();
			return { left, top, width, height };
		});
		let yellow = 0;
		for (let i = 0; i < 20 && !yellow; i++) {
			await page.wait(300);
			const at = await page.look("cover");
			for (let x = 0.02; x < 1; x += 0.01) for (let y = 0.02; y < 1; y += 0.02) if ((await at(box.left + x * box.width, box.top + y * box.height))[2] < 90 && (await at(box.left + x * box.width, box.top + y * box.height))[1] > 180) yellow++;
		}
		if (!yellow) throw Error("no words in the picture of the cover");
		// A cover is saved as a picture, and nothing about its words is wrong.
		await page.press("Export", "#head");
		await settles(async () => (await tab.locator('#export select[aria-label="Format"]').inputValue()) === "png", "it is not a picture that is offered");
		await page.wait(500);
		await page.look("cover-export");
		equal(await tab.locator("#export .looks").textContent(), "", "what is worth a look");
		const download = tab.waitForEvent("download", { timeout: 20000 });
		await tab.locator("#export .go").click();
		const name = (await download).suggestedFilename();
		if (!/\.png$/.test(name)) throw Error(`the file is ${name}`);
		await page.wait(300);
		return name;
	});
	await check("what lies between In and Out is exported, and only its sound", async () => {
		// The project has its cover open, and the window goes back to the film: that is what is exported.
		await tab.evaluate(() => editor.send({ kind: "openCut", scene: "s" }));
		await page.wait(300);
		for (const [at, key] of [[1000, "i"], [3000, "o"]]) {
			await page.seek(at);
			await page.key(key);
		}
		await page.press("Export", "#head");
		const line = () => tab.textContent("#export footer .line");
		const planned = () => settles(async () => /^About/.test(await line()) && (await tab.locator("#export .go").isEnabled()), "no plan", 300);
		await planned();
		await tab.locator('#export select[aria-label="Part"]').selectOption("marks");
		await tab.locator('#export select[aria-label="Format"]').selectOption("wav");
		await page.wait(300);
		await planned();
		// Nothing stands empty under the title.
		equal(await tab.evaluate(() => [...document.querySelectorAll("#export .ready")].filter((one) => one.getClientRects().length).length), 0, "the room for a finished file");
		await page.look("export-part");
		const download = tab.waitForEvent("download", { timeout: 60000 });
		await tab.locator("#export .go").click();
		const file = await download.catch(async () => {
			throw Error(`no file. The window says "${await line()}"`);
		});
		const { format, streams } = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-of", "json", "-show_entries", "stream=codec_type:format=duration", await file.path()]));
		equal(streams.map((one) => one.codec_type).join(), "audio", "what is in the file");
		if (Math.abs(format.duration - 2) > 0.05) throw Error(`it is ${format.duration} s long`);
		await page.key("Escape");
	});
	if (await tab.locator("#export").evaluate((dialog) => dialog.open)) await page.key("Escape");
	const film = `${id}-4`;
	const exported = async (fields, of = film) => {
		for (;;) {
			const answer = await steps.edit(of, [{ do: "export.video", ...fields }]).catch((error) => error.message);
			if (typeof answer !== "string") return answer.results[0];
			if (!/still being made/.test(answer)) throw Error(answer);
		}
	};
	await check("plain pictures and those of a shader have the same colors in one film, and it says which they are", async () => {
		// Without a graphics card the first two seconds are drawn plainly, and the next two can't be.
		const both = day("Both", []);
		const [, green] = both.scenes[0].tracks.main.elements;
		green.effects = [{ id: "g", type: "pixelate", enabled: true, params: { size: 4 } }];
		const name = `${id}-5`;
		await steps.make(name, JSON.stringify(both));
		steps.fill(name, filesOfDay());
		const { file } = (await exported({ from: 1.5, to: 2.5 }, name)).got;
		const { color_range: range } = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-of", "json", "-select_streams", "v:0", "-show_entries", "stream=color_range", file])).streams[0];
		equal(range, "tv", "the range the film says it has");
		const at = (second) => [...execFileSync("ffmpeg", ["-v", "error", "-ss", String(second), "-i", file, "-frames:v", "1", "-vf", "crop=2:2:iw/2:ih/2", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"])].slice(0, 3);
		const [plain, shaded] = [at(0.2), at(0.8)];
		if (!(plain[0] > 244 && plain[1] < 12 && plain[2] < 12)) throw Error(`the red of the plain part is ${plain}`);
		if (!(shaded[1] > 244 && shaded[0] < 12 && shaded[2] < 12)) throw Error(`the green of the other part is ${shaded}`);
	});
	await check("an agent exports without a person: a browser nobody sees makes the file, and it is looked through", async () => {
		await steps.make(film, JSON.stringify(day("Made alone", [HELLO])));
		steps.fill(film, filesOfDay());
		const facts = (path) => JSON.parse(execFileSync("ffprobe", ["-v", "error", "-of", "json", "-show_entries", "stream=codec_type,nb_read_frames", "-count_frames", path]).toString()).streams;
		const made = await exported({ from: 1, to: 3 });
		const streams = facts(made.got.file);
		equal(streams.map((one) => one.codec_type).sort().join(), "audio,video", "what is in the file");
		equal(streams.find((one) => one.codec_type === "video").nb_read_frames, "60", "pictures in the file");
		equal(made.got.problems, 0, `problems found in it (${made.text})`);
		fs.writeFileSync("check/pictures/made-alone.png", Buffer.from(made.image.data, "base64"));
		// Where there is no such browser, the page that is open makes it.
		await open(film);
		steps.filmedBy([]);
		equal(facts((await exported({ as: "wav" })).got.file).map((one) => one.codec_type).join(), "audio", "what is in the sound");
		await open(id);
	});
	await check("a film waits for graphics that start slowly", async () => {
		const slow = await first.another({ film: true, project: null });
		// From the next page on the preview gets no card until it is let. The window itself draws with its own.
		await slow.tab.addInitScript(() => {
			const { requestAdapter } = GPU.prototype;
			const comes = new Promise((done) => (window.cardComes = done));
			GPU.prototype.requestAdapter = async function (...how) {
				if (how[0]?.powerPreference) await comes;
				return requestAdapter.apply(this, how);
			};
		});
		const address = new URL(slow.tab.url());
		address.search = new URLSearchParams({ shared: film });
		await slow.tab.goto(address.href);
		await slow.until(() => window.editor?.seat?.()?.online, "the project", 30000);
		const takes = slow.tab.waitForRequest((request) => request.method() === "POST" && request.url().includes("/films/"), { timeout: 30000 });
		const made = exported({ from: 1, to: 2, pace: "gentle" });
		await Promise.race([takes, made]);
		await slow.wait(3000);
		await slow.tab.evaluate(() => window.cardComes());
		equal((await made).got.problems, 0, "problems found in it");
		await slow.close();
	});
	await check("the page of a film goes when nobody waits for it, and when the server stays away", async () => {
		const address = new URL(tab.url());
		address.search = new URLSearchParams({ shared: film, film: "nobody" });
		const browser = await openHidden([...ownBrowser(), "--no-sandbox", ...(process.env.CHROME_ARGS ?? "").split(" ").filter(Boolean)], address.href);
		try {
			const late = page.wait(40000).then(() => "late");
			equal((await Promise.race([browser.over.then(() => "over"), late])), "over", "the browser of a film that nobody waits for");
		} finally {
			await browser.end();
		}
		const alone = await first.another({ film: true, project: null });
		let closed = false;
		alone.tab.on("close", () => (closed = true));
		let heard = 0;
		await alone.tab.route("**/films/*", (route) => {
			if (route.request().method() !== "GET") return void ((heard += 1), route.abort());
			const text = JSON.stringify(day("Made alone", [HELLO]));
			return route.fulfill({ json: { ok: true, project: film, scene: "s", plan: { as: "mp4", file: "a.mp4", from: 0, to: 6, fps: [30, 1], width: 640, height: 360, bitrate: 1e6, pace: "gentle", sound: {} }, text } });
		});
		address.searchParams.set("film", "away");
		await alone.tab.goto(address.href);
		await settles(async () => closed || alone.tab.url() === "about:blank", "the page stays", 900);
		equal(heard > 0, true, "it told how far it is");
		if (!closed) await alone.close();
	});

	await check("in Indonesian a project without a name says so, and a 3D model shows itself in the bin", async () => {
		await open(`${id}-3`, "capcut", "id");
		await page.press("Export", "#head");
		equal(await tab.locator("#head input").inputValue(), "Tanpa judul", "the name above");
		await settles(async () => /^Tanpa judul/.test(await tab.locator('#export input[aria-label="Nama"]').inputValue()), "another name", 200);
		await page.look("export-indonesian");
		await page.key("Escape");
		await page.press("Media", "#tabs");
		const chooser = tab.waitForEvent("filechooser");
		await tab.locator('#bin [data-key="import"]').click();
		await (await chooser).setFiles({ name: "dice.glb", mimeType: "model/gltf-binary", buffer: Buffer.from(dice()) });
		const tile = tab.locator('#bin .tile[aria-label^="dice.glb"]');
		await tile.waitFor({ timeout: 10000 });
		// Its picture is made when the tile is seen.
		await tile.scrollIntoViewIfNeeded();
		await settles(async () => !(await tile.locator("svg.kind").count()), "only a cube", 200);
		await page.look("model-in-the-bin");
		const colours = await tile.locator("canvas").evaluate((canvas) => new Set(new Uint32Array(canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data.buffer)).size);
		if (colours < 10) throw Error(`${colours} colours in its picture`);
	});
	await check("no errors in the page", () => page.noErrors());
	await page.close();
}
