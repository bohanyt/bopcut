import { equal, sameColor } from "../lib/checks.mjs";
import { FILM, FILM_W, RULER, SIDE } from "../lib/page.mjs";
import { SAMPLE } from "../lib/project.mjs";

const GREEN = [0, 160, 0];
const BLUE = [0, 0, 192];

const NAME = "a recording with quite a long name.webm";

/**
 * Records a video of 2.2 seconds, green for the first 0.7 seconds and then blue. The clock starts when the
 * recorder does: on a busy machine that can be half a second after it was asked to.
 */
async function record(name) {
	const canvas = document.createElement("canvas");
	canvas.width = 320;
	canvas.height = 180;
	const ink = canvas.getContext("2d");
	let started = Infinity;
	const paint = () => {
		ink.fillStyle = performance.now() - started < 700 ? "#00a000" : "#0000c0";
		ink.fillRect(0, 0, 320, 180);
	};
	paint();
	const options = { mimeType: "video/webm;codecs=vp8" };
	const recorder = new MediaRecorder(canvas.captureStream(30), options);
	const parts = [];
	recorder.ondataavailable = (event) => parts.push(event.data);
	const stopped = new Promise((done) => {
		recorder.onstop = done;
	});
	const running = new Promise((done) => {
		recorder.onstart = () => {
			started = performance.now();
			done();
		};
	});
	recorder.start();
	const timer = setInterval(paint, 30);
	await running;
	await new Promise((done) => setTimeout(done, 2200));
	recorder.stop();
	clearInterval(timer);
	await stopped;
	if (!parts.some((part) => part.size))
		throw Error("the browser recorded nothing");
	window.recording = new File(parts, name, { type: "video/webm" });
}

export default async function (page, check) {
	const { tab } = page;
	const says = async (start) =>
		(await page.texts()).some((text) => text.startsWith(start));

	await check("a video can be dropped on the timeline", async () => {
		await tab.evaluate(record, NAME);
		// Behind the last clip of the main track, at 19.5 seconds.
		await page.drop(952, FILM, {});
		if (!(await says("Opening a rec")) && !(await says("Added a rec")))
			throw Error("nothing says that the file is being opened");
		await page.until(() => editor.report().clips === 11, "the new clip");
		await page.settle();
		const clip = await page.clip(NAME);
		if (Math.abs(clip.x - 952) > 2) throw Error(`the clip is at ${clip.x}`);
		const seconds = clip.width / 40;
		if (seconds < 1.5 || seconds > 3.5) throw Error(`${seconds} s long`);
		if (!(await says("Added a rec")))
			throw Error("nothing says that the file is in");
		return `${seconds.toFixed(1)} s`;
	});
	await check("a file that was looked at is not read any further", async () => {
		const left = await tab.evaluate(async () => {
			const { openFile } = await import("./open-file.js");
			const [make, made] = [document.createElement, []];
			document.createElement = function (...given) {
				const one = make.apply(this, given);
				if (given[0] === "video") made.push(one);
				return one;
			};
			try {
				const { url, what } = await openFile(window.recording);
				URL.revokeObjectURL(url);
				return [what, made.length, made.filter((one) => one.hasAttribute("src")).length].join(" ");
			} finally {
				document.createElement = make;
			}
		});
		equal(left, "video 1 0", "what it is, the videos made for it, and those that still read");
	});
	await check("its film strip shows what is in it", async () => {
		// A picture that isn't there yet shows the one beside it for a moment.
		for (const until = Date.now() + 8000; ; await page.wait(250)) {
			const pixel = await page.look("film");
			try {
				sameColor(await pixel(960, FILM), GREEN, "first picture", 40);
				sameColor(await pixel(960 + FILM_W, FILM), BLUE, "second picture", 40);
				return;
			} catch (wrong) {
				if (Date.now() > until) throw wrong;
			}
		}
	});
	await check("a frame that comes late is waited for, and one that stays for seconds is not", async () => {
		const [late, slides] = await tab.evaluate(async () => {
			const { showFrame } = await import("./frames.js");
			/** A video whose frame for a time is there so many milliseconds after the seek. */
			const film = (after, frameOf) => {
				const target = new EventTarget();
				let [time, asked] = [0, []];
				Object.defineProperty(target, "currentTime", {
					get: () => time,
					set(to) {
						time = to;
						setTimeout(() => target.dispatchEvent(new Event("seeked")), 5);
						setTimeout(() => {
							target.shows = frameOf(to);
							for (const tell of asked.splice(0)) tell(0, { mediaTime: target.shows });
						}, after);
					},
				});
				target.requestVideoFrameCallback = (tell) => asked.push(tell);
				return target;
			};
			const one = film(700, (time) => time);
			await showFrame(one, 0.5);
			await showFrame(one, 1.6);
			const two = film(20, (time) => Math.floor(time / 5) * 5);
			const from = performance.now();
			await showFrame(two, 3);
			await showFrame(two, 8);
			return [one.shows, performance.now() - from];
		});
		equal(late, 1.6, "the frame that shows then");
		if (slides > 1500) throw Error(`two pictures of slides took ${Math.round(slides)} ms`);
	});
	await check("it plays in the preview", async () => {
		const { x } = await page.clip(NAME);
		await page.click(x + 12, RULER);
		await page.until(() => editor.picture()?.seconds > 0.2, "the picture");
		await page.wait(250);
		const pixel = await page.look("video");
		sameColor(await pixel(550, 100), GREEN, "preview", 40);
		const { seconds: from } = await tab.evaluate(() => editor.picture());
		await tab.keyboard.press("Space");
		await page.wait(700);
		const [to, wanted] = await tab.evaluate(() => [
			editor.picture(),
			editor.plays().find((play) => play.picture)?.at,
		]);
		await page.key("Space");
		if (!to?.moving || to.seconds - from < 0.3)
			throw Error(`the video went from ${from} to ${to?.seconds} s`);
		if (Math.abs(to.seconds - wanted) > 0.35)
			throw Error(`video at ${to.seconds} s, timeline at ${wanted} s`);
	});
	await check("a file that can’t be opened says so", async () => {
		const { clips } = await page.report();
		await page.drop(500, FILM, {
			name: "notes.txt",
			type: "text/plain",
			text: "hello",
		});
		await page.wait(250);
		if (!(await says("Can't open notes")))
			throw Error("nothing about the text file");
		await page.drop(500, FILM, {
			name: "broken.webm",
			type: "video/webm",
			text: "no",
		});
		await page.until(
			() =>
				editor.texts().some((run) => run.text.startsWith("Can't open broken")),
			"the second message",
		);
		equal((await page.report()).clips, clips, "clips");
	});
	await check("files dropped together go in where they were let go, one after another, in one step", async () => {
		const { clips, scroll = 0 } = await page.report();
		await page.drop(500, FILM, { copies: 2 });
		await page.until(
			(wanted) => editor.report().clips === wanted,
			"both clips",
			8000,
			clips + 2,
		);
		await page.settle();
		if (!(await says("Added 2 files"))) throw Error("nothing says that both are in");
		const from = await tab.evaluate((name) => {
			const { main, overlay } = JSON.parse(editor.projectText()).scenes[0].tracks;
			for (const { elements } of [main, ...overlay]) {
				const second = elements.find((one) => one.name === `2 ${name}`);
				const one = second && elements.find((one) => one.name === name && Math.abs(one.startTime + one.duration - second.startTime) < 120);
				if (one) return one.startTime / 120_000;
			}
			return null;
		}, NAME);
		if (from === null) throw Error("they do not follow one another on one track");
		const wanted = (500 - SIDE) / 40 + scroll / 120_000;
		if (Math.abs(from - wanted) > 0.5) throw Error(`they begin at ${from} s, and were let go at ${wanted} s`);
		await page.key("Control+z");
		equal((await page.report()).clips, clips, "clips after one undo");
		await page.key("Control+Shift+z");
	});
	await check("another project lets go of the files of this one", async () => {
		await tab.evaluate(() => {
			window.released = [];
			const { revokeObjectURL } = URL;
			URL.revokeObjectURL = (url) => {
				released.push(url);
				revokeObjectURL.call(URL, url);
			};
		});
		const videos = () =>
			tab.evaluate(
				() =>
					document
						.getElementById("preview")
						.shadowRoot.querySelectorAll("video").length,
			);
		if (!(await videos())) throw Error("no video is open before");
		await page.openProject(SAMPLE);
		await page.wait(300);
		equal(await videos(), 0, "open videos");
		// The three recordings, and the three tones of the project before.
		await page.until(() => released.length >= 6, "the released files");
		equal(await tab.evaluate(() => released.length), 6, "released files");
	});
	await check("a file that opens after that stays out", async () => {
		await page.drop(952, FILM, {});
		await page.openProject(SAMPLE);
		await page.until(() => released.length === 10, "the end of the opening");
		await page.wait();
		equal((await page.report()).clips, 10, "clips");
	});
	await check("no text is wider than its box", () => page.noTextTooWide());
}
