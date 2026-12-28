// The page of the first editor in a browser, for what only a person can do there. The names are those written on its
// buttons and fields: a person finds them by reading, and so does this.
//   DRIVER=<folder with playwright-core> EDITOR=<address>
import { createRequire } from "node:module";
import { resolve } from "node:path";

const { DRIVER, EDITOR = "http://127.0.0.1:3111" } = process.env;
/** Where a clip is pressed: at its start, beside its name, and never on its line of volume. */
const ON = { x: 14, y: 6 };
let browser = null;

/** Opens a project as a person does. The runner has no graphics card, so the picture is drawn by the processor. */
export async function openPage(projectId) {
	const { chromium } = createRequire(resolve(DRIVER, "index.js"))("playwright-core");
	browser ??= await chromium.launch({ channel: "chrome", args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
	const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: "en-US" });
	const page = await context.newPage();
	page.setDefaultTimeout(8000);
	await context.addInitScript(() => localStorage.setItem("bopcut.setupSkipped", "1"));
	await page.goto(`${EDITOR}/editor/${projectId}`);
	await page.waitForFunction(() => window.agent?.ready?.().ready, null, { timeout: 90_000 });
	const row = page.getByRole("region", { name: "Timeline" });
	/** A clip on the timeline is called as its file, or as its words. */
	const clip = (name) => row.getByRole("button", { name: new RegExp(`^${name}`) }).last();
	const named = (name) => (name instanceof RegExp ? { name } : { name, exact: true });
	const me = {
		page,
		clip,
		async rest() {
			for (let i = 0; i < 3; i++) await page.keyboard.press("Escape");
			await page.waitForTimeout(200);
		},
		async select(...names) {
			await me.rest();
			for (const [i, name] of names.entries()) await clip(name).click({ position: ON, modifiers: i ? ["Control"] : [] });
			await page.waitForTimeout(300);
		},
		press: (name, role = "button") => page.getByRole(role, named(name)).last().click(),
		/** Picks one of a list that opens. */
		async choose(name, option) {
			await page.getByRole("combobox", named(name)).last().click();
			await page.getByRole("option", named(option)).first().click();
		},
		/** Types into a field of the properties. */
		async type(name, value) {
			const field = page.getByRole("textbox", named(name)).last();
			await field.click();
			await page.keyboard.press("Control+A");
			await page.keyboard.type(String(value));
			await page.keyboard.press("Enter");
		},
		/** The arrow keys in a field: those of several clips move each from its own value. */
		async arrows(name, key, times) {
			const field = page.getByRole("textbox", named(name)).last();
			await field.click();
			for (let i = 0; i < times; i++) await page.keyboard.press(key);
			await page.keyboard.press("Tab");
		},
		/** Drags the unit that stands before a field, which changes it by how far the mouse goes. */
		async pull(name, far) {
			const field = page.getByRole("textbox", named(name)).last();
			await field.scrollIntoViewIfNeeded();
			const { x, y, height } = await field.boundingBox();
			await me.drag([x - 10, y + height / 2], [far, 0]);
		},
		/** The menu of a clip (of all that are selected, when it is one of them), and what is chosen there. */
		async menu(name, ...way) {
			await clip(name).click({ position: ON, button: "right" });
			for (const [i, one] of way.entries()) {
				const item = page.getByRole(/^menuitem/.test(one.role ?? "") ? one.role : "menuitem", named(one.name ?? one)).first();
				if (i === way.length - 1) await item.click();
				// A menu that opens beside this one can come to lie over the mouse, and then the press doesn't end.
				else await item.click({ timeout: 2000 }).catch(async () => { await item.focus(); await page.keyboard.press("ArrowRight"); });
			}
		},
		async frame(...way) {
			await me.rest();
			await page.getByRole("button", { name: /^Scenes, frame/ }).click();
			for (const one of way) await page.getByRole("button", named(one)).first().click();
		},
		/** Drags in the preview, by pixels of the screen. The frame of a wide project is 666 of them wide here, with its middle at 800, 260. */
		async drag(from, by) {
			await page.mouse.move(...from);
			await page.mouse.down();
			for (let i = 1; i <= 12; i++) await page.mouse.move(from[0] + (by[0] * i) / 12, from[1] + (by[1] * i) / 12);
			await page.waitForTimeout(150);
			await page.mouse.up();
		},
		close: () => context.close(),
	};
	return me;
}
