import { equal, sameColor } from "../lib/checks.mjs";
import { FILM } from "../lib/page.mjs";

const TWO_TRACKS = {
	version: 1,
	tracks: [
		{
			name: "Video",
			clips: [
				{
					name: "One",
					type: "video",
					start: 0,
					length: 3000,
					trim: 500,
					source: 7000,
					media: 1,
				},
				{
					name: "Two with quite a long name",
					type: "video",
					start: 4000,
					length: 2000,
					media: 3,
				},
			],
		},
		{
			name: "Text",
			clips: [{ name: "字幕", type: "title", start: 1000, length: 1500 }],
		},
	],
};

export default async function (page, check) {
	const clips = async () => (await page.report()).clips;
	const drop = async (name, project) => {
		const text = JSON.stringify(project);
		await page.drop(500, FILM, { name, type: "application/json", text });
		await page.wait(300);
	};

	await check("a dropped project opens, with its own height", async () => {
		await drop("trip.json", TWO_TRACKS);
		equal(await clips(), 3, "clips");
		const height = await page.tab.evaluate(
			() => document.getElementById("surface").clientHeight,
		);
		equal(height, 506, "height for two tracks");
		const film = await page.filmColor({ at: 0, offset: 500, media: 1 }, 80);
		sameColor(await (await page.look("open"))(80, FILM), film, "film strip");
	});
	await check("editing it can be undone", async () => {
		await page.click(100, FILM);
		await page.key("Delete");
		equal(await clips(), 2, "clips after Delete");
		await page.key("Control+z");
		equal(await clips(), 3, "clips after undo");
	});
	await check("a broken project changes nothing and says why", async () => {
		await drop("broken.json", { version: 9, tracks: [] });
		equal(await clips(), 3, "clips");
		if (!(await page.texts()).some((text) => text.includes("version 9")))
			throw Error("nothing says why");
	});
}
