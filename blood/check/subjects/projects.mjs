import fs from "node:fs";
import { equal } from "../lib/checks.mjs";
import { FILM } from "../lib/page.mjs";
import { SAMPLE } from "../lib/project.mjs";

export default async function (page, check) {
	const { tab } = page;
	const clips = async () => (await page.report()).clips;
	const says = async (part) => {
		if (!(await page.texts()).some((text) => text.includes(part)))
			throw Error(`nothing says "${part}": ${(await page.texts()).at(-1)}`);
	};
	const drop = async (name, text) => {
		await page.drop(500, FILM, { name, type: "application/json", text });
		await page.settle();
	};
	/** Presses Ctrl+S and reads the file the page offers. */
	const save = async () => {
		const offered = tab.waitForEvent("download", { timeout: 5000 });
		await tab.keyboard.press("Control+s");
		const file = await offered;
		await page.wait();
		const text = fs.readFileSync(await file.path(), "utf8");
		return { name: file.suggestedFilename(), text };
	};
	const renamed = {
		...SAMPLE,
		metadata: { ...SAMPLE.metadata, name: 'A "new" trip: day 1/2' },
		somethingNew: { kept: [1.5, null, "é"] },
	};

	await check("a dropped project opens", async () => {
		await drop("trip.json", JSON.stringify(renamed));
		equal((await page.report()).opened, 2, "opened projects");
		equal(await clips(), 10, "clips");
		await says("Opened A");
	});
	await check(
		"Ctrl+S offers it as a file, to the letter as it was",
		async () => {
			const { name, text } = await save();
			equal(name, "A new trip day 1 2.json", "name");
			equal(text, JSON.stringify(renamed), "text");
			await says("Saved A new trip");
			equal(await clips(), 10, "clips");
		},
	);
	await check("a change is saved, and nothing else changes", async () => {
		await page.click(360, FILM);
		await page.key("Delete");
		equal(await clips(), 9, "clips after Delete");
		const wanted = structuredClone(renamed);
		wanted.scenes[0].tracks.main.elements.splice(1, 1);
		const got = JSON.parse((await save()).text);
		// The rules and the length of the project may write fields of their own.
		equal(
			JSON.stringify(got.scenes[0].tracks.main.elements),
			JSON.stringify(wanted.scenes[0].tracks.main.elements),
			"main track",
		);
		equal(got.metadata.duration, 17 * 120_000, "length");
		await page.key("Control+z");
		equal(await clips(), 10, "clips after undo");
	});
	await check("Ctrl+S works from the name field too", async () => {
		await page.click(360, FILM);
		await page.chooseInMenu(360, "Rename");
		await tab.keyboard.press("End");
		await tab.keyboard.type("!");
		await page.wait();
		if (!(await save()).text.includes('"Stream start!"'))
			throw Error("the new name is not in the file");
		await page.key("Escape");
	});
	await check("times stay right in a project of days", async () => {
		const long = structuredClone(SAMPLE);
		const [clip] = long.scenes[0].tracks.audio[0].elements;
		clip.startTime = 60 * 3600 * 120_000;
		await page.openProject(long);
		equal((await page.report()).length, clip.startTime + 7 * 120_000, "length");
		await page.noTextTooWide();
		await page.openProject(SAMPLE);
		await page.click(360, FILM);
	});
	await check("a damaged project changes nothing and says why", async () => {
		const damaged = structuredClone(SAMPLE);
		damaged.scenes[0].tracks.main.elements[1].duration = "long";
		await drop("damaged.json", JSON.stringify(damaged));
		await says("Can't open the project.");
		await page.noTextTooWide();
		await drop("old.json", JSON.stringify({ ...SAMPLE, version: 9 }));
		await says("older version");
		await drop("no.json", "not a project");
		await says("Can't open the project.");
		equal(await clips(), 10, "clips");
		await page.clip("Stream start");
	});
}
