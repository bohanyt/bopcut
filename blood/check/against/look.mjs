// Looks at the page of the first editor, to find out what a person presses there: pictures, and the page as text.
//   EDITOR=… DATA=… DRIVER=<folder with playwright-core> node look.mjs OUT
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { draft, tool, withFiles } from "./old.mjs";
import { openPage } from "./person.mjs";

const [out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const { projectId } = await tool("create_project", { name: "look", shape: "wide", fps: 30, mode: "editing" });
const clip = (agent_id, asset, start, duration, more = {}) => ({ agent_id, name: agent_id, asset, start, duration, ...more });
const said = await draft(projectId, "start", withFiles([
	{ op: "add", track: { name: "Main", type: "video" }, element: clip("one", "film", 0, 4, { sourceAudio: true, trimStart: 1 }) },
	{ op: "add", track: { name: "Main", type: "video" }, element: clip("photo", "photo", 4, 3) },
	{ op: "add", track: { name: "Main", type: "video" }, element: clip("two", "second", 7, 3, { sourceAudio: true }) },
	{ op: "add", track: { name: "Titles", type: "text" }, element: { agent_id: "title", name: "title", text: "Hello there", start: 1, duration: 3 } },
	{ op: "add", track: { name: "Sound", type: "audio" }, element: clip("voice", "voice", 0, 5) },
	{ op: "add", track: { name: "Music", type: "audio" }, element: clip("song", "song", 0, 9) },
], {}));
console.log(JSON.stringify(said).slice(0, 600));
const { page, close } = await openPage(projectId);
let n = 0;
const keep = async (name) => {
	n += 1;
	const file = join(out, `${String(n).padStart(2, "0")}-${name.replace(/\W+/g, "-")}`);
	await page.screenshot({ path: `${file}.png` });
	writeFileSync(`${file}.txt`, await page.locator("body").ariaSnapshot());
	console.log(`kept ${name}`);
};
const step = async (name, run) => {
	try {
		await run();
		await page.waitForTimeout(600);
	} catch (error) {
		console.log(`${name}: ${error.message.slice(0, 400)}`);
	}
	await keep(name);
};
const row = page.getByRole("region", { name: "Timeline" });
const clipOf = (name) => row.getByRole("button", { name: new RegExp(`^${name}`) }).last();
const away = async () => { for (let i = 0; i < 3; i++) await page.keyboard.press("Escape"); };
/** What the properties say, scrolled through to the end: the text is whole anyway. */
for (const name of ["film", "photo", "Hello there", "song"]) {
	await step(`select ${name}`, () => clipOf(name).click({ position: { x: 40, y: 12 } }));
	const tabs = page.getByRole("tab");
	for (let i = 0; i < (await tabs.count()); i++) {
		const label = (await tabs.nth(i).getAttribute("aria-label")) ?? (await tabs.nth(i).innerText());
		const { x } = (await tabs.nth(i).boundingBox()) ?? { x: 0 };
		if (x > 1190) await step(`${name} tab ${label}`, () => tabs.nth(i).click());
	}
	for (const sub of ["Edit", "Sound", "File"]) {
		await away();
		await step(`menu ${name} ${sub}`, async () => {
			await clipOf(name).click({ position: { x: 40, y: 12 }, button: "right" });
			await page.getByRole("menuitem", { name: sub, exact: true }).click({ timeout: 2000 });
		});
	}
	await away();
}
await step("two clips", async () => { await clipOf("film").click({ position: { x: 40, y: 12 } }); await clipOf("photo").click({ position: { x: 40, y: 12 }, modifiers: ["Control"] }); });
for (const sub of ["Edit", "Sound"]) {
	await away();
	await clipOf("film").click({ position: { x: 40, y: 12 } });
	await clipOf("photo").click({ position: { x: 40, y: 12 }, modifiers: ["Control"] });
	await step(`menu of two ${sub}`, async () => {
		await clipOf("photo").click({ position: { x: 40, y: 12 }, button: "right" });
		await page.getByRole("menuitem", { name: sub, exact: true }).click({ timeout: 2000 });
	});
}
await away();
await step("two videos", async () => { await clipOf("film").click({ position: { x: 40, y: 12 } }); await clipOf("second").click({ position: { x: 40, y: 12 }, modifiers: ["Control"] }); });
await away();
await step("frame menu", () => page.getByRole("button", { name: /^Scenes, frame/ }).click());
await away();
await step("preview actions", () => page.getByRole("button", { name: "More preview actions" }).click());
await away();
await step("preview menu", () => page.getByRole("application").click({ button: "right" }));
await away();
await step("export", () => page.getByRole("button", { name: /^Export/ }).first().click());
await step("export later", () => page.waitForTimeout(3000));
await close();
process.exit(0);
