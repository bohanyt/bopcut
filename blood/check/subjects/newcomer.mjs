// Somebody who never edited a video, with a recording from their phone: a boring part out, a line of text on it, a song
// under it, and a file to upload. Also the wrong things they try: files of no use, typing without a press on the field, a
// song that is longer than the film, the bin while another tab is open. The files come as from a folder of the computer,
// and the screen is that of a small laptop. Each check tells how many presses it took.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { start } from "../../app/app.js";
import { Tools } from "../../app/tools.js";
import { equal } from "../lib/checks.mjs";
import { lastingBrowser } from "../lib/lasting.mjs";

const program = fileURLToPath(new URL("../../", import.meta.url));
/** What is left of 1366 by 768 points when the window opens for the first time. */
const LAPTOP = { width: 1264, height: 688 };
const S = 120_000;
/** The phone's video: three parts of so many seconds, and the one in the middle is boring. */
const PART = 4;

export const seconds = 660;

/** What the bright recording shows, from top to bottom: skin, leaves, sky and a white wall. */
const COLOURS = [[200, 120, 90], [60, 140, 60], [70, 110, 190], [235, 235, 235]];

/** The files of this person. */
function makeFiles(folder) {
	const ffmpeg = (...args) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args]);
	const made = (source) => ["-f", "lavfi", "-i", source];
	const packed = ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest"];
	const parts = ["0x994433", "0x777777", "0x335599"].flatMap((color) => made(`color=${color}:s=1080x1920:r=30:d=${PART}`));
	ffmpeg(...parts, ...made(`sine=220:d=${3 * PART}`), "-filter_complex", "[0][1][2]concat=n=3", ...packed, `${folder}/VID_20270101_120000.mp4`);
	// A phone writes what it sees lying, and that it is turned.
	ffmpeg(...made("testsrc2=s=1280x720:r=30:d=3"), ...made("sine=300:d=3"), ...packed, `${folder}/lying.mp4`);
	ffmpeg("-display_rotation", "90", "-i", `${folder}/lying.mp4`, "-c", "copy", `${folder}/turned.mp4`);
	ffmpeg(...made("testsrc2=s=720x1280:r=30:d=2"), ...made("sine=300:d=2"), "-c:v", "libx265", "-x265-params", "log-level=none", "-tag:v", "hvc1", "-pix_fmt", "yuv420p", "-c:a", "aac", `${folder}/IMG_0001.MOV`);
	const phone = ["-c:v", "libx265", "-preset", "ultrafast", "-tag:v", "hvc1"];
	ffmpeg(...made("testsrc=s=720x1280:r=30:d=2"), ...phone, "-x265-params", "log-level=none", "-pix_fmt", "yuv420p", `${folder}/IMG_0002.MOV`);
	ffmpeg("-stream_loop", "89", "-i", `${folder}/IMG_0002.MOV`, "-c", "copy", `${folder}/IMG_0004.MOV`);
	// As a phone writes bright light: HLG in ten bits. Four colours stand above each other.
	const light = "zscale=tin=iec61966-2-1:pin=bt709:min=gbr:rin=pc:p=bt709:t=linear:m=gbr:npl=203,format=gbrpf32le,zscale=tin=linear:t=arib-std-b67:p=bt2020:m=bt2020nc:r=tv:npl=203,format=yuv420p10le";
	const colours = COLOURS.flatMap((rgb) => made(`color=0x${Buffer.from(rgb).toString("hex")}:s=720x320:r=30:d=2,format=gbrp`));
	const named = ["-color_primaries", "bt2020", "-color_trc", "arib-std-b67", "-colorspace", "bt2020nc", "-color_range", "tv"];
	ffmpeg(...colours, "-filter_complex", `vstack=${COLOURS.length},${light}`, ...phone, "-x265-params", "log-level=none:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc", ...named, `${folder}/IMG_0003.MOV`);
	// Lines of one pixel: only the whole file has them.
	ffmpeg(...made("color=black:s=3840x2160:r=60000/1001:d=0.5,format=gray,geq=lum='255*mod(X,2)'"), "-c:v", "libx264", "-preset", "ultrafast", "-crf", "12", "-pix_fmt", "yuv420p", `${folder}/large.mp4`);
	ffmpeg(...made("sine=660:d=90"), "-c:a", "libmp3lame", `${folder}/song.mp3`);
	fs.writeFileSync(`${folder}/letter.docx`, "PK no film");
	fs.writeFileSync(`${folder}/broken.mp4`, Buffer.alloc(20000, 7));
}

export default async function (_, check) {
	if (!process.env.CORE_WASM) {
		await check("the editor starts", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	const data = fs.mkdtempSync(path.join(os.tmpdir(), "newcomer-")).replaceAll("\\", "/");
	const files = `${data}/Downloads`;
	fs.mkdirSync(files);
	makeFiles(files);
	// A clean computer has no FFmpeg. What is fetched after a yes is the one of this machine.
	const env = Object.fromEntries(["ffmpeg", "ffprobe", "yt-dlp"].map((name) => [`BLOOD_${name.replace("-", "").toUpperCase()}`, `${data}/tools/${name}`]));
	const before = Object.fromEntries(Object.keys(env).map((name) => [name, process.env[name]]));
	Object.assign(process.env, env);
	const get = {
		async ffmpeg(folder) {
			for (const name of ["ffmpeg", "ffprobe"]) fs.writeFileSync(`${folder}/${name}`, `#!/bin/sh\nexec ${name} "$@"\n`, { mode: 0o755 });
		},
		async "yt-dlp"() {
			throw Error("nobody asks for links here");
		},
	};
	const tools = new Tools({ data, get, say() {} });
	const editor = await start({ data, tools, port: 0, program, modules: { core: process.env.CORE_WASM, editor: path.join(program, "web/editor.wasm") }, packages: path.join(program, "web/node_modules") });
	const browser = await lastingBrowser("newcomer");
	const page = await browser.blank();
	const { tab } = page;
	await tab.emulateMedia({ colorScheme: "light" });
	await tab.setViewportSize(LAPTOP);

	/** Presses of a button of the mouse or a key since the last look; typed words count once. */
	let presses = 0;
	const counted = () => {
		const text = `${presses} ${presses === 1 ? "press" : "presses"}`;
		presses = 0;
		return text;
	};
	const click = async ([x, y]) => {
		presses++;
		await page.click(x, y);
	};
	const twice = async ([x, y]) => {
		presses += 2;
		await tab.mouse.dblclick(x, y);
		await page.wait();
	};
	const key = async (name) => {
		presses++;
		await page.key(name);
	};
	const type = async (text) => {
		presses++;
		// As fast as a quick hand.
		await tab.keyboard.type(text, { delay: 30 });
		await page.wait();
	};
	const middle = async (selector) => {
		const { x, y, width, height } = await tab.locator(selector).first().boundingBox();
		return [x + width / 2, y + height / 2];
	};
	/** Holds files over this point, and lets go of them there unless only `held` is asked for. */
	const drop = async (names, [x, y], held = null) => {
		const wire = await tab.context().newCDPSession(tab);
		const given = { items: [], files: names.map((name) => `${files}/${name}`), dragOperationsMask: 1 };
		const send = (type) => wire.send("Input.dispatchDragEvent", { type, x, y, data: given });
		for (const type of ["dragEnter", "dragOver", "dragOver"]) {
			await send(type);
			await page.wait(100);
		}
		const seen = held && (await held());
		await send(held ? "dragCancel" : "drop");
		await wire.detach();
		return seen;
	};
	const inEditor = (clips) => page.until((clips) => window.editor?.seat?.()?.online && editor.report()?.clips === clips, `the editor with ${clips} clips`, 30000, clips);
	const note = () => tab.evaluate(() => document.querySelector("#note:not([hidden])")?.textContent ?? "");
	/** The open scene: its frame, and every clip as [name, start, length], the tracks from top to bottom. */
	const film = () =>
		tab.evaluate((S) => {
			const { scenes, settings } = JSON.parse(editor.projectText());
			const { canvasSize, tracks } = scenes.find(({ id }) => id === editor.where().scene);
			const { width, height } = canvasSize ?? settings.canvasSize;
			const clipsOf = ({ elements }) => elements.map(({ name, startTime, duration, params }) => [params.content ?? name, Math.round((startTime / S) * 10) / 10, Math.round((duration / S) * 10) / 10]).sort((a, b) => a[1] - b[1]);
			return { frame: `${width} x ${height}`, texts: tracks.overlay.flatMap(clipsOf), main: clipsOf(tracks.main), sounds: tracks.audio.flatMap(clipsOf) };
		}, S);
	const clip = async (name, n = 0) => {
		const box = await tab.evaluate(([name, n]) => {
			const found = [...document.querySelectorAll("#access button")].filter(({ ariaLabel }) => ariaLabel.startsWith(name))[n];
			return found?.getBoundingClientRect().toJSON();
		}, [name, n]);
		if (!box) throw Error(`no clip "${name}"`);
		return box;
	};
	/** The line between the times: a press there puts the playhead at this share of the main track. */
	const ruler = async (share) => {
		const names = (await film()).main.length;
		const [first, last] = [await clip("VID"), await clip("VID", names - 1)];
		const bar = await tab.locator("#bar").boundingBox();
		return [first.x + (last.x + last.width - first.x) * share, bar.y + bar.height + 12];
	};
	const ground = async () => {
		const { y, height } = await tab.locator("#bar").boundingBox();
		return y + height + 200;
	};

	try {
		await check("files of no use are named, and the next one is taken all the same", async () => {
			await tab.goto(`${editor.at}/`);
			await tab.locator("#none").waitFor();
			for (const name of ["letter.docx", "broken.mp4"]) {
				await drop([name], [600, 400]);
				await page.until((name) => document.querySelector("#line").textContent.includes(name), `a line about ${name}`, 8000, name);
			}
			await page.look("home");
			equal(await tab.locator("#tools").count(), 0, "questions");
		});

		await check("videos of an iPhone ask for FFmpeg once, are seen waiting, also one dropped meanwhile, and are all there after a yes", async () => {
			await drop(["IMG_0001.MOV", "IMG_0002.MOV"], [600, 400]);
			await tab.locator("#tools .yes").waitFor({ timeout: 15000 });
			await drop(["IMG_0003.MOV"], [600, 400]);
			await page.until(() => document.querySelectorAll("#arriving li").length === 3, "a line for each", 10000);
			equal((await tab.locator("#arriving li").allTextContents()).every((text) => /waiting/.test(text)), true, "they wait");
			equal(await tab.locator("#tools").count(), 1, "questions");
			await page.look("needs");
			await click(await middle("#tools .yes"));
			await tab.waitForURL(/shared=/, { timeout: 90000 });
			await inEditor(3);
			const { frame, main } = await film();
			equal(frame, "720 x 1280", "the frame");
			equal(JSON.stringify(main), '[["IMG_0001.mp4",0,2],["IMG_0002.mp4",2,2],["IMG_0003.mp4",4,2]]', "the film");
			return counted();
		});

		await check("the bright recording of a phone has its colours in the picture", async () => {
			const at = await page.stillAt(5, "bright", { width: 180, height: 320 });
			const seen = [];
			for (const [i, wanted] of COLOURS.entries()) {
				const got = await at(90, 40 + i * 80);
				seen.push(got.join(" "));
				if (wanted.some((v, k) => Math.abs(v - got[k]) > 26)) throw Error(`${wanted} became ${got}`);
			}
			return seen.join(" | ");
		});

		const copies = (name) => fs.readdirSync(data, { recursive: true }).filter((file) => path.basename(`${file}`).startsWith(name));
		await check("the same recording dropped again is not converted again, and is the same file", async () => {
			await page.key("End");
			await drop(["IMG_0001.MOV"], await middle("#preview"));
			await inEditor(4);
			const used = await tab.evaluate(() => new Set(JSON.parse(editor.projectText()).scenes[0].tracks.main.elements.map(({ mediaId }) => mediaId)).size);
			equal(used, 3, "the files of the four clips");
			equal(copies("IMG_0001").filter((name) => name.endsWith(".mp4")).length, 1, "converted ones");
		});

		await check("a long one says how far it is, and can be stopped", async () => {
			await drop(["IMG_0004.MOV"], await middle("#preview"));
			await page.until(() => /converting [1-9]\d?%/.test(document.querySelector(".coming")?.textContent), "how far it is", 60000);
			await page.look("converting");
			await click(await middle(".coming button"));
			await page.until(() => !document.querySelector(".coming"), "the line to go", 5000);
			await page.wait(1500);
			equal((await page.report()).clips, 4, "clips");
			equal(copies("IMG_0004").length, 1, "only the one of the person");
			equal(await note(), "", "what is said");
		});

		await check("a large video gives a frame of 1080 at 60 a second, and is whole in an export of 4K", async () => {
			await tab.goto(`${editor.at}/`);
			await tab.locator("li a").first().waitFor();
			await drop(["large.mp4"], [900, 600]);
			await tab.waitForURL(/shared=/, { timeout: 20000 });
			await inEditor(1);
			equal((await film()).frame, "1920 x 1080", "the frame");
			equal(await tab.evaluate(() => JSON.stringify(JSON.parse(editor.projectText()).settings.fps)), '{"numerator":60,"denominator":1}', "the rate");
			await tab.evaluate(() => (window.showSaveFilePicker = undefined));
			await tab.locator('#head [data-key="export"]').click();
			await page.until(() => /^About/.test(document.querySelector("#export footer .line")?.textContent), "the plan", 20000);
			await tab.locator('#export select[aria-label="Size"]').selectOption("2160");
			await page.until(() => /4K/.test(document.querySelector("#export")?.textContent), "the plan for 4K", 10000);
			const download = tab.waitForEvent("download", { timeout: 120000 });
			await tab.locator("#export .go").click();
			const made = await (await download).path();
			const raw = execFileSync("ffmpeg", ["-v", "error", "-i", made, "-frames:v", "1", "-vf", "crop=256:16:1000:1000,format=gray", "-f", "rawvideo", "pipe:1"]);
			equal(execFileSync("ffprobe", ["-v", "error", "-of", "csv=p=0", "-select_streams", "v", "-show_entries", "stream=width,height", made], { encoding: "utf8" }).trim(), "3840,2160", "the size of the file");
			let sharp = 0;
			for (let i = 1; i < 256; i++) sharp += Math.abs(raw[i] - raw[i - 1]) / 255;
			if (!(sharp > 90)) throw Error(`the lines are gone: ${sharp.toFixed(1)}`);
			await page.key("Escape");
			return `lines ${sharp.toFixed(0)}`;
		});

		await check("the phone's video is a film that stands, from a drop anywhere on the first page", async () => {
			await tab.goto(`${editor.at}/`);
			await tab.locator("li a").first().waitFor();
			await drop(["VID_20270101_120000.mp4"], [900, 600]);
			await tab.waitForURL(/shared=/, { timeout: 20000 });
			await inEditor(1);
			const { frame, main } = await film();
			equal(frame, "1080 x 1920", "the frame");
			equal(JSON.stringify(main), '[["VID_20270101_120000.mp4",0,12]]', "the film");
			await page.wait(800);
			await page.look("dropped");
			return counted();
		});

		await check("the boring part goes with the scissors and Delete, and the rest closes up", async () => {
			const scissors = '#bar [data-key="split"]';
			await click(await ruler(1 / 3));
			await click(await middle(scissors));
			await click(await ruler(2 / 3));
			await click(await middle(scissors));
			const { x, y, width, height } = await clip("VID", 1);
			await click([x + width / 2, y + height / 2]);
			await key("Delete");
			const { main } = await film();
			equal(main.length, 2, "parts");
			const [[, , first], [, second, last]] = main;
			if (Math.abs(first - PART) > 0.2 || second !== first || Math.abs(last - PART) > 0.2) throw Error(`the parts are ${JSON.stringify(main)}`);
			await page.look("cut");
			return counted();
		});

		await check("undo pressed too often takes all back, and redo brings all again", async () => {
			const was = JSON.stringify(await film());
			for (let i = 0; i < 12; i++) await page.key("Control+z");
			equal((await film()).main.length, 0, "clips");
			for (let i = 0; i < 12; i++) await page.key("Control+y");
			equal(JSON.stringify(await film()), was, "the film");
		});

		await check("what is typed right after a text was added are its words, and cuts nothing", async () => {
			const { main } = await film();
			await key("Home");
			// The second sign of the column is a T.
			await click(await middle("#tabs button:nth-of-type(2)"));
			// On a busy computer the text is not there yet when the first letters are typed.
			const slow = async (route) => {
				if (route.request().postData()?.includes('"text.press"')) await page.wait(700);
				await route.continue();
			};
			await tab.route("**/given/*", slow);
			await click(await middle("#bin .sample"));
			await page.wait(200);
			// On the way to large letters, and back.
			for (let i = 0; i < 2; i++) await page.key("CapsLock");
			await type("Some of us saw it");
			await page.until(() => document.querySelector("#settings textarea")?.value.length >= 17, "the words in their field", 8000);
			await key("Escape");
			await tab.unroute("**/given/*", slow);
			const now = await film();
			equal(now.texts[0]?.[0], "Some of us saw it", `the words (${await note()})`);
			equal(now.texts.length, 1, "texts");
			equal(JSON.stringify(now.main), JSON.stringify(main), "the film under it");
			await page.look("words");
			return counted();
		});

		await check("after that Space plays again, and two presses on the text open its words", async () => {
			await page.key("Space");
			await page.until(() => editor.report().playhead > 0, "the playhead to go", 10000);
			await page.key("Space");
			await key("Home");
			await page.wait(400);
			const at = await middle("#handles polygon.box");
			presses += 2;
			await tab.mouse.dblclick(...at);
			await page.wait(300);
			await type("Look at this");
			const bar = await ground();
			await click([700, bar]);
			equal((await film()).texts[0][0], "Look at this", "the words after a press beside them");
			return counted();
		});

		await check("a song shows where it will go, and one brought in at the end of the film lies under all of it", async () => {
			const at = [500, await ground()];
			const held = await drop(["song.mp3"], at, async () => {
				await page.look("held");
				return page.report();
			});
			equal(held.clips, (await page.report()).clips, "clips while it is held");
			await page.key("End");
			await drop(["song.mp3"], await middle("#preview"));
			await page.until(() => /song\.mp3/.test(editor.projectText()), "the song", 15000);
			await page.wait(300);
			equal(JSON.stringify((await film()).sounds), '[["song.mp3",0,90]]', "the song");
		});

		await check("the volume of the song is there without scrolling, and softer with one pull", async () => {
			const slider = tab.locator('#settings input[type="range"][aria-label="Volume"]').first();
			const { x, y, width, height } = await slider.boundingBox();
			const room = await tab.locator("#settings").boundingBox();
			await page.look("volume");
			if (y + height > room.y + room.height) throw Error(`it is ${Math.round(y + height - room.y - room.height)} points below the panel`);
			presses++;
			await page.drag([x + width * 0.9, y + height / 2], [x + width * 0.5, y + height / 2]);
			const volume = await tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.audio[0].elements[0].params.volume);
			if (!(volume < -3)) throw Error(`its volume is ${volume} (${await note()})`);
			return `${volume} dB, ${counted()}`;
		});

		await check("a file dropped on the bin while the texts are open is seen there, and not in the film", async () => {
			const { clips } = await page.report();
			await drop(["turned.mp4"], [180, 250]);
			await tab.locator('#bin .tile[aria-label^="turned"]').waitFor({ timeout: 10000 });
			equal((await page.report()).clips, clips, "clips");
			await page.look("bin");
		});

		await check("the export is upright, ends with the picture and not with the song, and the page says where the file is", async () => {
			// The window for a place can't be pressed here: without it the file goes to the downloads.
			await tab.evaluate(() => (window.showSaveFilePicker = undefined));
			await click(await middle('#head [data-key="export"]'));
			await page.until(() => /^About/.test(document.querySelector("#export footer .line")?.textContent), "the plan", 20000);
			await page.look("export");
			equal(await tab.locator("#export .looks button").count(), 0, "things to worry about");
			const download = tab.waitForEvent("download", { timeout: 200000 });
			await click(await middle("#export .go"));
			const said = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-of", "json", "-show_entries", "stream=codec_name,width,height:format=duration", await (await download).path()]));
			const [picture, sound] = said.streams;
			// Chrome on Linux has no coder for AAC.
			equal(`${picture.codec_name} ${picture.width} x ${picture.height}, ${/^(aac|opus)$/.test(sound?.codec_name)}`, "h264 1080 x 1920, true", "what is in the file");
			if (Math.abs(said.format.duration - 2 * PART) > 0.3) throw Error(`it is ${said.format.duration} s long`);
			await page.until(() => /^Done: .+\.mp4, .+, in your downloads/.test(document.querySelector("#export footer .line").textContent), "where it is", 10000);
			await page.look("exported");
			await page.key("Escape");
			return counted();
		});

		await check("a song that goes on is cut with the picture until somebody says no, and that is kept", async () => {
			const isOn = () => tab.locator("#export .switch", { hasText: "End with the picture" }).getAttribute("aria-checked");
			const open = async () => {
				await tab.locator('#head [data-key="export"]').click();
				await page.until(() => /^About/.test(document.querySelector("#export footer .line")?.textContent), "the plan", 20000);
				return isOn();
			};
			await tab.evaluate(() => editor.seat().settled());
			await tab.reload();
			await inEditor(4);
			equal(await open(), "true", "whether it ends with the picture");
			await page.press("End with the picture", "#export");
			await page.until(() => document.querySelector("#export .looks")?.textContent.includes("at the end"), "a word about the end", 10000);
			await page.key("Escape");
			await tab.reload();
			await inEditor(4);
			equal(await open(), "false", "the same after a reload");
			await page.press("End with the picture", "#export");
			await page.key("Escape");
		});

		await check("a file dropped beside the timeline and the picture goes after the end", async () => {
			const { x, y, width, height } = await tab.locator("#settings").boundingBox();
			await page.key("Home");
			await drop(["lying.mp4"], [x + width / 2, y + height - 20]);
			await inEditor(5);
			await page.wait(300);
			const { main } = await film();
			equal(main.length, 3, "clips on the main track");
			equal(main[2][0] === "lying.mp4" && main[2][1] >= 2 * PART - 0.3, true, `it is behind the others: ${JSON.stringify(main)}`);
			await page.key("Control+z");
			await inEditor(4);
		});

		await check("without saving it is there again", async () => {
			const was = JSON.stringify(await film());
			await tab.evaluate(() => editor.seat().settled());
			await tab.goto(`${editor.at}/`);
			await tab.locator("li a").first().waitFor();
			await click(await middle("li a"));
			await inEditor(4);
			equal(JSON.stringify(await film()), was, "the film");
			return counted();
		});

		await check("a frame that was chosen for a project without a mode is there for the next one", async () => {
			await tab.goto(`${editor.at}/`);
			const leads = async () => {
				await tab.locator("#new").click();
				const href = await tab.locator('[data-mode=""]').evaluate((link) => link.href);
				await page.key("Escape");
				return new URL(href).searchParams.get("shape");
			};
			equal(await leads(), null, "the frame before one was chosen");
			await tab.evaluate(() => localStorage.setItem("editor.new-frames", '{"":"tall"}'));
			equal(await leads(), "tall", "the frame after that");
			await tab.locator("li a").first().click();
			await inEditor(4);
		});

		await check("the song that goes on after the film does not make the film small when it is opened again", async () => {
			const [first, last] = [await clip("VID"), await clip("VID", 1)];
			if (last.x + last.width - first.x < 400) throw Error(`the film is ${Math.round(last.x + last.width - first.x)} points wide`);
		});

		await check("two presses on a text of the timeline open its words, and so does Enter", async () => {
			/** The words as soon as they are these: on a slow machine the last letters come a moment later. */
			const words = async (wanted) => {
				for (let i = 0; i < 50 && (await film()).texts[0][0] !== wanted; i++) await page.wait(100);
				return (await film()).texts[0][0];
			};
			const { x, y, width, height } = await clip("Look");
			await twice([x + width / 2, y + height / 2]);
			await page.wait(300);
			await type("See you");
			equal(await words("See you"), "See you", "the words after two presses");
			await key("Escape");
			await key("Enter");
			await page.wait(300);
			await type("So long");
			equal(await words("So long"), "So long", "the words after Enter");
			await key("Escape");
			return counted();
		});

		await check("who presses a button twice gets what one press gives: the film plays, and one text comes", async () => {
			await twice(await middle('button[aria-label="Play"]'));
			equal((await page.report()).playing, true, "playing after two presses");
			await page.wait(600);
			await twice(await middle('button[aria-label="Pause"]'));
			equal((await page.report()).playing, false, "playing after two more");
			const { length } = (await film()).texts;
			await click(await middle('#tabs button[aria-label="Text"]'));
			await twice(await middle("#bin .sample"));
			equal((await film()).texts.length, length + 1, "texts after two presses");
			// A third one, as nothing seemed to happen. What is typed then are the words all the same.
			const [x, y] = await middle("#bin .sample");
			await tab.mouse.move(x, y);
			await tab.mouse.down({ clickCount: 3 });
			await tab.mouse.up({ clickCount: 3 });
			await page.wait(300);
			await type("Quick");
			await key("Escape");
			equal((await film()).texts.map(([words]) => words).filter((words) => words !== "So long").join(), "Quick", "the words after the third press");
			// A button that takes one step more with each press still does.
			await page.wait(600);
			const was = JSON.stringify(await film());
			await twice(await middle('#bar [data-key="undo"]'));
			equal((await film()).texts.length, length, "texts after two steps back");
			await page.wait(600);
			await twice(await middle('#bar [data-key="redo"]'));
			equal(JSON.stringify(await film()), was, "the film after undo and redo");
			await page.wait(600);
			await twice(await middle('#bar [data-key="undo"]'));
		});

		await check("the export opens with two presses, Enter starts it, and two presses on its button do not stop it", async () => {
			await page.wait(600);
			await twice(await middle('#head [data-key="export"]'));
			await page.until(() => /^About/.test(document.querySelector("#export[open] footer .line")?.textContent), "the plan", 20000);
			equal(await tab.evaluate(() => document.activeElement.matches("#export .go")), true, "the button that exports has the keys");
			await twice(await middle("#export .go"));
			equal(await tab.evaluate(() => document.querySelector("#export .go").textContent), "Stop", "its button while it writes");
			await page.wait(600);
			await click(await middle("#export .go"));
			await page.until(() => document.querySelector("#export .go").textContent === "Export", "the end of it", 10000);
			await key("Escape");
		});

		await check("Enter pressed twice starts one export and does not stop it, and two presses ask once where it goes", async () => {
			await page.wait(600);
			await click(await middle('#head [data-key="export"]'));
			await page.until(() => document.activeElement.matches("#export[open] .go"), "the button that exports has the keys", 20000);
			// The window of the system, where nobody chooses a file.
			await tab.evaluate(() => {
				window.asked = 0;
				window.picker = window.showSaveFilePicker;
				window.showSaveFilePicker = async () => {
					window.asked++;
					await new Promise((done) => setTimeout(done, 700));
					throw new DOMException("closed", "AbortError");
				};
			});
			await twice(await middle("#export .go"));
			await page.wait(900);
			equal(await tab.evaluate(() => window.asked), 1, "windows after two presses");
			await tab.keyboard.press("Enter");
			await tab.keyboard.press("Enter");
			await page.wait(900);
			equal(await tab.evaluate(() => window.asked), 2, "windows after Enter twice");
			await tab.evaluate(() => void (window.showSaveFilePicker = window.picker));
			await tab.keyboard.press("Enter");
			await page.until(() => document.querySelector("#export .go").textContent === "Stop", "the writing", 10000);
			await tab.keyboard.press("Enter");
			await page.wait(200);
			equal(await tab.evaluate(() => document.querySelector("#export footer .line").textContent === "Stopped"), false, "stopped by the second Enter");
			await page.wait(600);
			await tab.keyboard.press("Enter");
			await page.until(() => document.querySelector("#export footer .line").textContent === "Stopped", "the end of it", 10000);
			await key("Escape");
		});

		await check("the music has a button for a song of one's own, and two presses open one window", async () => {
			const sounds = async () => (await film()).sounds.length;
			const before = await sounds();
			let windows = 0;
			const count = () => windows++;
			tab.on("filechooser", count);
			await click(await middle('#tabs button[aria-label="Sounds"]'));
			await click(await middle('#bin-places [data-part="music"]'));
			const chooser = tab.waitForEvent("filechooser");
			await twice(await middle('#bin [data-key="bring sound"]'));
			await (await chooser).setFiles(`${files}/song.mp3`);
			await page.until((n) => JSON.parse(editor.projectText()).scenes[0].tracks.audio.flatMap(({ elements }) => elements).length === n, "the song", 15000, before + 1);
			tab.off("filechooser", count);
			equal(windows, 1, "windows for files");
			await page.look("own song");
			await page.key("Control+z");
			equal(await sounds(), before, "songs after undo");
		});

		await check("a folder is what lies in it, as one step and seen from its start, and one without a film says so", async () => {
			fs.mkdirSync(`${files}/Holiday/more`, { recursive: true });
			fs.mkdirSync(`${files}/Papers`);
			fs.copyFileSync(`${files}/VID_20270101_120000.mp4`, `${files}/Holiday/a.mp4`);
			fs.copyFileSync(`${files}/turned.mp4`, `${files}/Holiday/more/b.mp4`);
			for (const folder of ["Holiday", "Papers"]) fs.copyFileSync(`${files}/letter.docx`, `${files}/${folder}/letter.docx`);
			await tab.evaluate(() => editor.seat().settled());
			const back = tab.url();
			await tab.goto(`${editor.at}/`);
			await tab.locator("li a").first().waitFor();
			await drop(["Papers"], [600, 400]);
			await page.until(() => document.querySelector("#line").textContent === "No video, picture or sound in Papers", "a line about the folder");
			await page.wait(200);
			await drop(["Holiday"], [600, 400]);
			await tab.waitForURL(/shared=/, { timeout: 20000 });
			await inEditor(2);
			await page.wait(500);
			equal(JSON.stringify((await film()).main), '[["a.mp4",0,12],["b.mp4",12,3]]', "the film");
			equal((await page.report()).scroll, 0, "what is scrolled away");
			await page.look("folder");
			await page.key("Control+z");
			equal((await page.report()).clips, 0, "clips after one step back");
			await tab.goto(back);
			await inEditor(4);
		});

		await check("a file that was brought in shows its plus while the film is empty, and two presses on it add it once", async () => {
			const back = tab.url();
			await tab.goto(`${editor.at}/web/?lang=en`);
			await inEditor(0);
			const chooser = tab.waitForEvent("filechooser");
			await click(await middle('#bin [data-key="import"]'));
			await (await chooser).setFiles(`${files}/turned.mp4`);
			const plus = tab.locator("#bin .tile .add");
			await plus.waitFor();
			await tab.mouse.move(700, 600);
			await page.wait(300);
			const seen = () => plus.evaluate((one) => getComputedStyle(one).opacity);
			equal(await seen(), "1", "how well it is seen");
			await page.look("plus");
			await twice(await middle("#bin .tile .add"));
			await inEditor(1);
			await tab.mouse.move(700, 600);
			await page.wait(600);
			equal((await page.report()).clips, 1, "clips");
			equal(await seen(), "0", "how well it is seen once there is a film");
			await tab.evaluate(() => editor.seat().settled());
			await tab.goto(back);
			await inEditor(4);
		});

		await check("in Indonesian and in a low window nothing hangs out", async () => {
			await tab.evaluate(() => localStorage.setItem("editor.settings", JSON.stringify({ ...JSON.parse(localStorage.getItem("editor.settings")), lang: "id" })));
			await tab.setViewportSize({ width: 1093, height: 560 });
			await tab.reload();
			await inEditor(4);
			await page.wait(800);
			await page.look("low");
			const [play, sharp] = [await tab.locator('#player [data-key="play"]').boundingBox(), await tab.locator('#player [data-key="sharp"]').boundingBox()];
			equal(play.x + play.width <= sharp.x, true, "play stands free of the quality beside it");
			await tab.locator('#head [data-key="export"]').click();
			await page.until(() => /^Sekitar/.test(document.querySelector("#export footer .line")?.textContent), "the plan", 20000);
			await page.look("low-export");
			const { y, height } = await tab.locator("#export .go").boundingBox();
			equal(y + height <= 560, true, "the button of the export is in the window");
		});
		await check("no errors in the tab", () => {
			// Each video that needs FFmpeg is refused once, and what was being read when the page is left is cut off: the reader says so in one of two ways.
			page.errors = page.errors.filter((error) => !/status of 4\d\d.*\/media\/|Retrying failed fetch|Attempting to resume/.test(error));
			page.noErrors();
		});
	} finally {
		await browser.end();
		await editor.stop();
		for (const [name, value] of Object.entries(before)) {
			if (value === undefined) delete process.env[name];
			else process.env[name] = value;
		}
		fs.rmSync(data, { recursive: true, force: true });
	}
}
