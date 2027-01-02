import fs from "node:fs";
import { equal } from "../lib/checks.mjs";
import { FILM } from "../lib/page.mjs";
import { SAMPLE } from "../lib/project.mjs";
import { png } from "../space/made-up.mjs";

export const seconds = 150;

const LONG = "The long way home, with everybody who came along and everything that was said about it afterwards (second version, for the big screen)";
/** Projects of the server: name, width, height, and whether there is a picture. */
const LISTED = [
	["Weekend by the sea", 1920, 1080, true],
	["Cooking for one", 1080, 1920, true],
	[LONG, 1080, 1920, false],
	["Shoes on a table", 1080, 1080, true],
	["Square and new", 1080, 1080, false],
	["Portrait of a town", 1080, 1350, true],
	["Harbour at night", 1920, 1080, false],
	["Broken picture", 1920, 1080, null],
];

/** A picture with a sky, a ground and a sun, so that it is seen when it is cut or pulled. */
function view(width, height) {
	const [w, h] = [width, height].map((side) => Math.round((side * 320) / Math.max(width, height)));
	const sun = [w * 0.7, h * 0.3, Math.min(w, h) * 0.16];
	return png(Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => (Math.hypot(x - sun[0], y - sun[1]) < sun[2] ? [250, 214, 120] : y < h * 0.62 ? [70 + Math.round((y / h) * 160), 110, 170] : [40, 74, 66]))));
}

export default async function (page, check, { steps }) {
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
	if (!steps) return;

	const mine = (name) => tab.locator("#projects li").filter({ has: tab.getByRole("link", { name, exact: true }) });
	const open = async (say = (english) => english) => {
		await page.press(say("Project", "Proyek"), "#head");
		await page.press(say("Projects", "Proyek"), "#menu");
		await mine(LISTED[0][0]).waitFor();
		await page.until(() => [...document.querySelectorAll("#projects img")].every((one) => one.complete), "the pictures of the list");
	};
	/** What goes out of its place in the list. */
	const outside = () =>
		tab.evaluate(() => {
			const found = [];
			const list = document.querySelector("#projects ul");
			if (list.scrollWidth > list.clientWidth) found.push("the list goes to the side");
			for (const line of list.querySelectorAll("li.project")) {
				const name = line.querySelector(".label").textContent.slice(0, 24);
				const box = line.getBoundingClientRect();
				const about = line.querySelector(".about").getBoundingClientRect();
				if (box.height !== 56) found.push(`${name} is ${box.height} high`);
				if (about.width < 100) found.push(`${name} has ${about.width} for its name`);
				if (line.querySelector(".tools").getBoundingClientRect().left < about.right - 0.5) found.push(`the buttons of ${name} lie over it`);
				if (line.querySelector(".facts").scrollWidth > line.querySelector(".facts").clientWidth) found.push(`what is known of ${name} is cut off`);
			}
			return found.join(", ");
		});

	await check("a window that grows while a project is on its way is filled when the project is there", async () => {
		await steps.make("grown", JSON.stringify(SAMPLE));
		const lowest = () => tab.evaluate(() => Math.max(...[...document.querySelectorAll("#access button")].map((button) => button.getBoundingClientRect().bottom)));
		let grown = false;
		await tab.route("**/steps/grown**", async (route) => {
			if (!grown) {
				grown = true;
				await tab.setViewportSize({ width: 1100, height: 1100 });
				await page.wait(300);
			}
			await route.continue();
		});
		await page.openShared("grown");
		await tab.unroute("**/steps/grown**");
		const there = await lowest();
		// Small, and as large again while nothing else goes on.
		const sizes = [];
		for (const height of [720, 1100]) {
			await tab.setViewportSize({ width: 1100, height });
			await page.wait(300);
			sizes.push(await lowest());
		}
		await tab.setViewportSize({ width: 1100, height: 720 });
		await page.settle();
		equal(grown && sizes[0] < sizes[1], true, "a larger window shows more of the timeline");
		equal(there, sizes[1], "how far down the timeline goes");
	});

	await check("the list of projects shows each by its picture, its length and its shape", async () => {
		for (const [i, [name, width, height, has]] of LISTED.entries()) {
			const id = `listed-${i}`;
			await steps.make(id, JSON.stringify({ ...SAMPLE, metadata: { ...SAMPLE.metadata, id, name, duration: (42 + i * 700) * 120_000 }, settings: { ...SAMPLE.settings, canvasSize: { width, height } } }));
			if (has !== false) fs.writeFileSync(`${steps.root}/${id}/picture-0.png`, has ? view(width, height) : "no picture");
			// The first is the one changed last.
			const then = new Date(Date.now() + 3600_000 - i * 26 * 3600_000);
			fs.utimesSync(`${steps.root}/${id}/project.json`, then, then);
		}
		await open();
		await page.look("list");
		for (const [name, width, height, has] of LISTED) {
			const line = mine(name);
			equal(await line.count(), 1, `lines whose link is called "${name}"`);
			const { shape, images, facts, link } = await line.evaluate((one) => {
				const { width, height } = one.querySelector(".frame").getBoundingClientRect();
				return { shape: width / height, images: [...one.querySelectorAll("img")].map((image) => `${image.naturalWidth > 0} ${image.getAttribute("alt")}`).join(), facts: [...one.querySelectorAll(".facts > *")].map((part) => part.textContent), link: one.querySelector("a").getAttribute("href") };
			});
			if (Math.abs(shape / (width / height) - 1) > 0.04) throw Error(`${name} stands in a shape of ${shape}`);
			equal(images, has ? "true " : "", `the picture of ${name}`);
			equal(facts[1], { "1920x1080": "16:9", "1080x1920": "9:16", "1080x1080": "1:1", "1080x1350": "4:5" }[`${width}x${height}`], `the shape of ${name}`);
			if (!link.startsWith("?shared=listed-")) throw Error(link);
		}
		equal((await mine(LISTED[0][0]).locator(".facts > span").first().textContent()), "0:42", "the length of the first");
		equal((await mine(LISTED[7][0]).locator(".facts > span").first().textContent()), "1:22:22", "the length of the last");
		equal(await outside(), "", "what is out of its place");
	});
	await check("the whole line opens a project, its buttons are reached with the keys, and the question keeps its height", async () => {
		const line = mine(LONG);
		const remove = ["Delete", LONG].join(": ");
		// The projects of other checks may stand before it.
		await line.scrollIntoViewIfNeeded();
		equal(await line.evaluate((one) => {
			const { left, right, top } = one.querySelector(".picture").getBoundingClientRect();
			return document.elementFromPoint((left + right) / 2, top + 20).localName;
		}), "a", "what is under the mouse at the picture");
		await line.getByRole("link").focus();
		const at = () => tab.evaluate(() => document.activeElement.ariaLabel ?? document.activeElement.textContent);
		await tab.keyboard.press("Tab");
		equal(await at(), `Save as a file: ${LONG}`, "after the name");
		await page.look("list-keys");
		await tab.keyboard.press("Tab");
		equal(await at(), remove, "after that");
		await tab.keyboard.press("Enter");
		equal(await at(), "Cancel", "what the question offers first");
		equal(await tab.evaluate(() => document.activeElement.closest("li").getBoundingClientRect().height), 56, "the height of the line with the question");
		await page.look("list-question");
		await tab.keyboard.press("Enter");
		equal(await at(), remove, "after Keep");
		await page.key("Escape");
	});
	await check("the list looks right in both languages and in a narrow window", async () => {
		const wrong = [];
		try {
			await page.setStyle("plain", "en");
			await open();
			await tab.setViewportSize({ width: 400, height: 720 });
			await page.wait(300);
			await page.look("list-narrow");
			wrong.push(await outside());
			await page.key("Escape");
		} finally {
			await tab.setViewportSize({ width: 1100, height: 720 });
			await page.setStyle("plain", "en");
		}
		equal(wrong.filter(Boolean).join("; "), "", "what is out of its place");
		await page.pictures("list", "#projects", open, "plain");
	});
}
