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
await step("open", async () => {});
writeFileSync(join(out, "timeline.html"), await page.evaluate(() => {
	const found = [...document.querySelectorAll("*")].filter((x) => x.children.length === 0 && /^(one|photo|two|title|voice|song)$/.test(x.textContent.trim()));
	return found.map((x) => { let up = x; const way = []; while (up && way.length < 7) { way.push(up.cloneNode(false).outerHTML.slice(0, 400)); up = up.parentElement; } return way.join("\n  < "); }).join("\n\n");
}));
const at = (name) => page.getByText(name, { exact: true }).last();
for (const name of ["one", "photo", "title", "song"]) {
	await step(`select ${name}`, () => at(name).click());
	for (const tab of await page.getByRole("tab").allInnerTexts()) if (/audio|video|transform|image|text|blending/i.test(tab)) await step(`${name} tab ${tab}`, () => page.getByRole("tab", { name: tab }).last().click());
	await step(`menu ${name}`, () => at(name).click({ button: "right" }));
	const subs = await page.locator('[role=menuitem][aria-haspopup=menu]').allInnerTexts().catch(() => []);
	for (const sub of subs) await step(`menu ${name} ${sub}`, async () => { await page.getByRole("menuitem", { name: sub }).first().hover(); });
	await page.keyboard.press("Escape");
	await page.keyboard.press("Escape");
}
await step("select two clips", async () => { await at("one").click(); await at("photo").click({ modifiers: ["Control"] }); });
await step("menu of two", () => at("photo").click({ button: "right" }));
for (const sub of await page.locator('[role=menuitem][aria-haspopup=menu]').allInnerTexts().catch(() => [])) await step(`menu of two ${sub}`, async () => { await page.getByRole("menuitem", { name: sub }).first().hover(); });
await page.keyboard.press("Escape");
await page.keyboard.press("Escape");
await step("export", () => page.getByRole("button", { name: /^Export/ }).first().click());
await close();
process.exit(0);
