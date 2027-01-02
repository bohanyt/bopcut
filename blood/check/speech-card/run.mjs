// Goes through the card for captions from speech in Chrome, with the keyboard and the mouse:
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
	const path = pathname.startsWith("/speech/") ? here(`../../web${pathname}`) : here(`.${pathname === "/" ? "/page.html" : pathname}`);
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
const card = page.locator(".speech");
const seen = (name) => page.screenshot({ path: `${pictures}/${name}.png` });
const trial = (what, given) => page.evaluate(([what, given]) => (given === undefined ? window.trial[what] : window.trial[what](given)), [what, given]);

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

await step("the first time it asks which model", async () => {
	await trial("begin", 40);
	await card.getByText("Better, 249 MB").waitFor();
	await card.getByText("Much weaker in Indonesian").waitFor();
	assert.equal(await card.locator("input:checked").inputValue(), "small");
	await seen("model");
	// The button says what comes and from where, for the one that is picked.
	await card.getByText("Smaller download").click();
	await card.getByRole("button", { name: "Fetch 77 MB from models.example" }).waitFor();
	await card.getByText("Better, 249 MB").click();
	await card.getByRole("button", { name: "Fetch 249 MB from models.example" }).click();
});
await step("it says how far the model is, then shows the words as they come", async () => {
	await card.getByText("Fetching the speech model: 40%").waitFor();
	await card.getByText("About 2 min left").waitFor();
	await seen("fetching");
	await card.locator(".words span").first().waitFor();
	await card.getByText(/take 1\.mp4, 0:\d\d \/ 0:40/).waitFor();
	await seen("listening");
	await card.getByRole("button", { name: "Make it small" }).click();
	assert.ok((await trial("places")).includes("small"));
});
await step("afterwards the words that may be wrong are marked", async () => {
	await card.getByText("8 words may be wrong").waitFor();
	const [press] = await trial("posts");
	assert.deepEqual(press, { do: "text.press", key: "caption", clips: [] });
	assert.equal((await trial("shares")).at(-1), null);
	await seen("words");
});
await step("a word is played and written anew, and Tab goes to the next one", async () => {
	await card.getByRole("button", { name: "Next unsure word" }).click();
	const field = card.locator("input.word");
	assert.equal(await field.inputValue(), "five");
	assert.equal((await trial("played")).length, 1);
	await seen("writing");
	await field.fill("lima lima");
	await page.keyboard.press("Tab");
	await card.getByText("7 words may be wrong").waitFor({ state: "hidden" });
	assert.equal(await field.inputValue(), "five");
	const fix = (await trial("posts")).at(-1);
	assert.deepEqual([fix.do, fix.clip, fix.word, fix.was, fix.text, fix.person], ["text.fix", "cap-2", 2, "five", "lima lima", true]);
	const [, second] = await trial("played");
	assert.ok(second[0] > 5 && second[1] - second[0] < 1.3, String(second));
	await page.keyboard.press("Shift+Tab");
	await page.keyboard.press("Escape");
});
await step("a word that can't be changed is in question again, and nothing is offered for it", async () => {
	const left = await card.locator("button.unsure").count();
	const offered = await card.locator(".more").textContent();
	await trial("refuse", "The words were changed meanwhile.");
	await card.locator("button.unsure").last().click();
	await card.locator("input.word").fill("kalian");
	await page.keyboard.press("Enter");
	await card.getByRole("alert").getByText("Not changed: The words were changed meanwhile.").waitFor();
	await page.keyboard.press("Escape");
	await card.getByText(`${left - 1} words may be wrong`).waitFor();
	assert.equal(await card.locator("button.word", { hasText: "kalian" }).count(), 0);
	assert.equal(await card.locator(".more").textContent(), offered);
	assert.ok(await card.locator("button.unsure").last().getAttribute("aria-label"));
	await seen("refused");
	// It stays until that word is written again, and leaving a word as it is takes it out of question.
	await card.locator("button.unsure").last().click();
	assert.equal(await card.getByRole("alert").count(), 0);
	await page.keyboard.press("Escape");
	await card.getByText(`${left - 2} words may be wrong`).waitFor();
	assert.deepEqual((await trial("notes")).splice(0), ["The words were changed meanwhile."]);
	await page.evaluate(() => window.trial.notes.splice(0));
});
await step("the same word elsewhere is changed with one press", async () => {
	await card.getByRole("button", { name: /"five" to "lima lima" in 7 more/ }).click();
	await card.getByText("No unsure words left.").waitFor();
	const fix = (await trial("posts")).at(-1);
	assert.deepEqual([fix.heard, fix.written], ["five", "lima lima"]);
	await seen("done");
});
await step("what was written after a refused word goes to the right word", async () => {
	const row = card.locator(".captions > p").first();
	await trial("refuse", "The project was being saved.");
	await row.locator("button.word", { hasText: "one" }).click();
	await card.locator("input.word").fill("satu satu");
	await page.keyboard.press("Enter");
	await row.locator("button.word", { hasText: "three" }).click();
	await card.locator("input.word").fill("tiga");
	await card.getByText("Check the words").click();
	await page.waitForFunction(() => window.trial.posts.at(-1).text === "tiga");
	const fix = (await trial("posts")).at(-1);
	assert.deepEqual([fix.clip, fix.word, fix.was], ["cap-1", 3, "three"]);
	await row.locator("button.word", { hasText: "tiga" }).waitFor();
	assert.deepEqual(await row.locator("button.word").allTextContents(), ["one", "two", "tiga"]);
	await page.evaluate(() => window.trial.notes.splice(0));
});
await step("a click on any word writes it, and a word that is emptied is gone", async () => {
	await card.locator("button.word", { hasText: "one" }).first().click();
	await card.locator("input.word").fill("");
	await page.keyboard.press("Enter");
	await page.waitForFunction(() => window.trial.posts.at(-1).text === "");
	assert.deepEqual(await trial("notes"), []);
	await card.getByRole("button", { name: "Close" }).click();
	assert.equal((await trial("places")).at(-1), "closed");
});
await step("the second time it knows the model and how long it takes; Stop ends it", async () => {
	await page.evaluate(() => { document.documentElement.lang = "id"; window.trial.pause = 400; });
	await trial("begin", 60);
	await card.getByText("take 1.mp4").waitFor();
	await seen("listening-id");
	await card.getByRole("button", { name: "Stop" }).click();
	await page.waitForFunction(() => window.trial.over);
	assert.match((await trial("notes")).at(-1), /^Dihentikan/);
	assert.equal((await trial("places")).at(-1), "closed");
});
await step("without internet it says so and tries again", async () => {
	await trial("serve", [502, 200]);
	await trial("begin", 20);
	await card.getByRole("button", { name: "Download 249 MB dari models.example" }).click();
	await card.getByRole("alert").getByText("Model ucapan tidak bisa di-download. Cek internetnya").waitFor();
	await seen("away");
	await card.getByRole("button", { name: "Coba lagi" }).click();
	await card.getByRole("button", { name: "Download 249 MB dari models.example" }).click();
	await card.getByText(/kata mungkin salah/).waitFor();
});
await step("a server that does not answer is said in the language of the page", async () => {
	await trial("gone", true);
	await trial("begin", 20);
	await card.getByRole("alert").getByText("bopcut tidak menjawab. Masih jalan?").waitFor();
	await trial("gone", false);
	await card.getByRole("button", { name: "Coba lagi" }).click();
	await card.getByText(/kata mungkin salah|Belum ada caption/).waitFor();
});
await step("when nothing could be heard, the reason stays on the card and no captions are asked for", async () => {
	await trial("keepNone", "The disk is full.");
	const before = (await trial("posts")).length;
	await trial("begin", 20);
	await card.getByRole("alert").getByText("The disk is full.").waitFor();
	assert.equal((await trial("posts")).length, before);
	await trial("keepNone", "");
	await card.getByRole("button", { name: "Coba lagi" }).click();
	await card.getByText(/kata mungkin salah|Belum ada caption/).waitFor();
});
await step("no error was thrown in the page", async () => assert.deepEqual(errors, []));

await browser.close();
server.close();
process.exitCode = failed ? 1 : 0;
