// What stands in the window is what the exported file shows: films go through the whole page, their preview is taken as a
// picture of the window, and the file that the button writes is read by another program. The drawing alone is compared
// much more closely in check/frames, whose films and media these are. It needs WebGPU, ffmpeg, and SCRATCH with the
// media of check/frames/make-media.sh.
import fs from "node:fs";
import { equal } from "../lib/checks.mjs";
import { asVideo, compared, decoded, smaller } from "../frames/compare.mjs";
import films, { FILES, T } from "../frames/films.mjs";

export const seconds = 300;
/** Seconds of the files in them. */
const LENGTHS = { "wide.mp4": 5, "tall.mp4": 5 };
/** Decibels: the window is smaller than the film, and without a card an export reads the colours of a video a little otherwise. Another contrast, as a jump in the middle of a film, is under 25. */
const LEAST = 28;

export default async function (first, check, { steps }) {
	const page = await first.another({ film: true, project: null, sharpness: 2 });
	const { tab } = page;
	// The window to choose a file is the browser's: without it the video is downloaded.
	await tab.evaluate(() => {
		window.showSaveFilePicker = undefined;
	});
	/** A PNG as the browser reads it. */
	const pointsOf = async (png) => {
		const { width, height, data } = await tab.evaluate(async (png) => {
			const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
			const ink = new OffscreenCanvas(image.width, image.height).getContext("2d");
			ink.drawImage(image, 0, 0);
			const { data } = ink.getImageData(0, 0, image.width, image.height);
			let text = "";
			for (let i = 0; i < data.length; i += 30000) text += String.fromCharCode(...data.subarray(i, i + 30000));
			return { width: image.width, height: image.height, data: btoa(text) };
		}, png.toString("base64"));
		return { width, height, data: Buffer.from(data, "base64") };
	};
	for (const [name, what] of [["join-wipe", "a transition between two videos"], ["captions", "a video with captions"], ["compound-half", "a compound clip with a mask, half see-through"]])
		await check(`${what}: the window shows what the file has`, async () => {
			const { text, width, height, fps } = films.find((one) => one.name === name);
			const project = JSON.parse(text);
			project.metadata.id = name;
			await steps.make(name, JSON.stringify(project));
			steps.fill(name, FILES.filter(({ id }) => text.includes(`"${id}"`)).map(({ id, width, height }) => ({ id, name: id, kind: "video", duration: LENGTHS[id], width, height, bytes: fs.readFileSync(`${process.env.SCRATCH}/media/${id}`) })));
			equal(await tab.evaluate((id) => editor.openShared(id), name), true, "opened");
			await page.settle();
			await page.until(() => "left" in (editor.picture() ?? {}), "the drawer", 30000);
			const count = Math.round((project.metadata.duration / T) * fps);
			const shots = [];
			for (const index of [0, Math.floor(count / 3), Math.floor(count / 2), count - 1]) {
				const at = Math.ceil((index * T) / fps) / T;
				await page.go(at);
				await page.until(
					(seconds) => {
						const { seconds: at, left } = editor.picture() ?? {};
						return left && left.sources + left.spaces === 0 && Math.abs(at - seconds) < 0.01;
					},
					`picture ${index}`,
					20000,
					at,
				);
				// Its video may still be on its way: until then the picture before it stands there.
				await page.wait(800);
				const png = await tab.locator("#preview canvas").first().screenshot();
				fs.writeFileSync(`${page.picture}-${name}-${index}.png`, png);
				shots.push([index, png]);
			}
			await page.press("Export", "#head");
			await page.until(() => /^About/.test(document.querySelector("#export footer .line")?.textContent), "the plan", 40000);
			const download = tab.waitForEvent("download", { timeout: 120000 });
			await tab.locator("#export .go").click();
			const { list } = decoded(await (await download).path(), shots.map(([index]) => index), [width, height]);
			await page.key("Escape");
			const size = [width / 2, height / 2];
			const said = [];
			for (const [i, [index, png]] of shots.entries()) {
				const shown = await pointsOf(png);
				const best = smaller(shown.data, shown.width, shown.height, width, height);
				const far = compared(smaller(asVideo(best, [width, height]), width, height, ...size), smaller(list[i], width, height, ...size), ...size);
				said.push(`${index}: ${far.db.toFixed(1)}`);
				if (far.db < LEAST) throw Error(`picture ${index} is another one in the file: ${far.db.toFixed(1)} dB, all of it by ${far.shift.map((x) => x.toFixed(1)).join(" ")}`);
			}
			return `${said.join(", ")} dB`;
		});
	await page.noErrors();
	await page.close();
}
