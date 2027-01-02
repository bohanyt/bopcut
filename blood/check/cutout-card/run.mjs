// Goes through the card for cutouts in Chrome:
//   PLAYWRIGHT=… node run.mjs PICTURES
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

const pictures = process.argv[2] ?? "pictures";
mkdirSync(pictures, { recursive: true });
const { chromium } = await import(process.env.PLAYWRIGHT ?? "playwright-core");
const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const TYPES = { js: "text/javascript", css: "text/css", html: "text/html" };
const server = createServer(async (request, response) => {
	const { pathname } = new URL(request.url, "http://here");
	const path = /^\/(speech|cutout)\//.test(pathname) ? here(`../../web${pathname}`) : here(`.${pathname === "/" ? "/page.html" : pathname}`);
	const bytes = await readFile(path).catch(() => null);
	response.writeHead(bytes ? 200 : 404, { "content-type": TYPES[path.split(".").at(-1)] ?? "text/plain" }).end(bytes ?? "");
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));

const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 300, height: 420 }, deviceScaleFactor: 2 });
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
page.setDefaultTimeout(20_000);
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.waitForFunction(() => window.trial);
const card = page.locator(".cutout");
const press = (name) => card.getByRole("button", { name }).click();
const seen = (name) => page.screenshot({ path: `${pictures}/${name}.png` });
const trial = (what, given) => page.evaluate(([what, given]) => (given === undefined ? window.trial[what] : window.trial[what](given)), [what, given]);
const isOver = () => page.waitForFunction(() => window.trial.over);

let failed = 0;
async function step(name, does) {
	try {
		await does();
		console.log(`ok ${name}`);
	} catch (error) {
		failed += 1;
		console.log(`FAILED ${name}: ${error.message}`);
		await seen(`failed-${failed}`);
	}
}

await step("without a graphics card it says so, and asks for nothing", async () => {
	await page.evaluate(() => { window.trial.good = window.trial.gpu; window.trial.gpu = undefined; });
	await trial("begin", {});
	await card.getByRole("alert").getByText("This needs a graphics card").waitFor();
	assert.equal(await card.getByRole("button", { name: /Fetch|Try/ }).count(), 0);
	await seen("no-card");
	await press("Close");
	await isOver();
	assert.deepEqual(await trial("asked"), []);
	await page.evaluate(() => { window.trial.gpu = window.trial.good; });
});
await step("nothing is fetched before the press that says how much, and closing is a no", async () => {
	await trial("begin", {});
	await card.getByRole("button", { name: "Fetch 203 MB from library.example, models.example" }).waitFor();
	await seen("fetch");
	await press("Close");
	await isOver();
	assert.deepEqual(await trial("asked"), []);
});
await step("it fetches, looks, and shows one picture first", async () => {
	await trial("begin", {});
	await press("Fetch 203 MB from library.example, models.example");
	await card.getByText("Fetching the cutout model: 5%").waitFor();
	await card.getByText(/^About \d+ min left$/).waitFor();
	await seen("fetching");
	const picture = card.getByRole("img", { name: "What stays of the picture" });
	await picture.waitFor();
	await card.getByText("Takes about 3 min").waitFor();
	assert.equal(await picture.evaluate((one) => one.decode().then(() => one.naturalWidth)), 320);
	await seen("look");
	assert.deepEqual(await trial("posts"), []);
});
await step("then the whole clip, and the message goes with the mask", async () => {
	await press("Cut out the whole clip");
	await card.getByText(/Cutting out: [1-9]\d%/).waitFor();
	await seen("cutting");
	await isOver();
	assert.deepEqual(await trial("posts"), [{ do: "cutout.make", clip: "take", of: "take", mask: { media: "take-mask", from: 1, to: 9 } }]);
	assert.deepEqual(await trial("kept"), [["take-mask.webm", "image/png"]]);
	assert.equal((await trial("places")).at(-1), "closed");
	assert.equal((await trial("shares")).at(-1), null);
});
await step("a box fetches the second model only, and goes back to the box", async () => {
	await trial("begin", { what: "box", box: [0.1, 0.2, 0.3, 0.6], at: 4 });
	await press("Fetch 65 MB from models.example");
	await card.getByRole("img").waitFor();
	await press("Move the box");
	await isOver();
	assert.deepEqual(await trial("boxes"), ["take"]);
	assert.equal((await trial("posts")).length, 1);
});
await step("Stop ends it, and the clip stays as it was", async () => {
	await page.evaluate(() => { document.documentElement.lang = "id"; });
	await trial("begin", {});
	await card.getByText("Sekitar 3 menit").waitFor();
	await seen("look-id");
	await press("Potong latar seluruh klip");
	await card.getByText(/Memotong latar: [1-9]\d%/).waitFor();
	await press("Stop");
	await isOver();
	assert.equal((await trial("posts")).length, 1);
	assert.equal((await trial("places")).at(-1), "closed");
});
await step("where nothing is found it leads to the box", async () => {
	await trial("begin", { media: "empty" });
	await card.getByRole("alert").getByText("No drawn character was found.").waitFor();
	await press("Gambar kotak");
	await isOver();
	assert.equal((await trial("boxes")).length, 2);
});
await step("without internet it says so and tries again", async () => {
	await trial("serve", [502, 200]);
	await trial("begin", { kind: "image", from: undefined, to: undefined, look: undefined });
	await press("Download 203 MB dari library.example, models.example");
	await card.getByRole("alert").getByText("There is no internet.").waitFor();
	await seen("away");
	await press("Coba lagi");
	await press("Download 203 MB dari library.example, models.example");
	await press("Pakai");
	await isOver();
	assert.deepEqual((await trial("posts")).at(-1).mask, { media: "take-mask" });
});
await step("no error was thrown in the page", async () => assert.deepEqual(errors, []));

await browser.close();
server.close();
process.exitCode = failed ? 1 : 0;
