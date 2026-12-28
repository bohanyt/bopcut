import { equal, sameColor } from "../lib/checks.mjs";
import { FILM } from "../lib/page.mjs";

const GREEN = [0, 160, 0];

/** Records a video of 2.2 seconds, green for the first second and then blue. */
async function record() {
	const canvas = document.createElement("canvas");
	canvas.width = 320;
	canvas.height = 180;
	const ink = canvas.getContext("2d");
	const started = performance.now();
	const paint = () => {
		ink.fillStyle = performance.now() - started < 1000 ? "#00a000" : "#0000c0";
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
	recorder.start();
	const timer = setInterval(paint, 30);
	await new Promise((done) => setTimeout(done, 2200));
	recorder.stop();
	clearInterval(timer);
	await stopped;
	if (!parts.some((part) => part.size))
		throw Error("the browser recorded nothing");
	const name = "a recording with quite a long name.webm";
	window.recording = new File(parts, name, { type: "video/webm" });
}

export default async function (page, check) {
	const { tab } = page;
	const says = async (start) =>
		(await page.texts()).some((text) => text.startsWith(start));

	await check("a video can be dropped on the timeline", async () => {
		await tab.evaluate(record);
		await page.drop(900, FILM, {});
		const shown = await page.texts();
		if (!shown.some((text) => /^Open(ing|ed) a rec/.test(text)))
			throw Error(
				`nothing says that the file is being opened: ${shown.at(-1)}`,
			);
		await page.until(() => editor.report().clips === 11, "the new clip");
		await page.wait(250);
		const { count, len } = await tab.evaluate(
			() => editor.media.all().at(-1).info,
		);
		if (count < 2 || len < 1500 || len > 3500)
			throw Error(`${count} pictures, ${len} ms`);
		if (!(await says("Opened")))
			throw Error("nothing says that the file is open");
		return `${len} ms, ${count} pictures`;
	});
	await check("none of its pictures is empty", async () => {
		const colors = await tab.evaluate(() =>
			editor.media
				.all()
				.at(-1)
				.small.map((canvas) => [
					...canvas.getContext("2d").getImageData(64, 36, 1, 1).data,
				]),
		);
		const empty = colors.findIndex((color) => color[3] !== 255);
		if (empty >= 0) throw Error(`picture ${empty + 1} of ${colors.length}`);
		sameColor(colors[0].slice(0, 3), GREEN, "first picture", 40);
	});
	await check("it plays in the preview", async () => {
		const x = await tab.evaluate(() => {
			const clip = [...document.querySelectorAll("#access button")].find(
				(button) => button.ariaLabel?.startsWith("a recording"),
			);
			return clip?.getBoundingClientRect().x;
		});
		if (!x) throw Error("no clip with its name");
		await page.click(x + 16, 296);
		await page.until(() => {
			const video = document
				.getElementById("preview")
				.shadowRoot.querySelector("video");
			const wanted = editor.report().sourceTime / 1000;
			return (
				video && !video.seeking && Math.abs(video.currentTime - wanted) < 0.1
			);
		}, "the right moment");
		await page.wait(250);
		const pixel = await page.look("video");
		sameColor(await pixel(x + 8, FILM), GREEN, "film strip", 40);
		sameColor(await pixel(550, 100), GREEN, "preview", 40);
		const time = () =>
			tab.evaluate(() => {
				const { shadowRoot } = document.getElementById("preview");
				return shadowRoot.querySelector("video").currentTime;
			});
		const from = await time();
		await tab.keyboard.press("Space");
		await page.wait(700);
		const to = await time();
		const { sourceTime } = await page.report();
		await page.key("Space");
		if (to - from < 0.3) throw Error(`the video went from ${from} to ${to} s`);
		if (Math.abs(to - sourceTime / 1000) > 0.35)
			throw Error(`video at ${to} s, timeline at ${sourceTime} ms`);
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
	await check("no text is wider than its box", () => page.noTextTooWide());
}
