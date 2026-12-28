// Captions from speech, the whole way, as a person goes it: the packed editor in Chrome, a file in which sentences are
// read out, the press, the model fetched and run, the words, the captions, one word put right, and Undo.
//   PLAYWRIGHT=…/index.mjs node blood/check/speech-way/run.mjs http://127.0.0.1:4870 CLIPS PICTURES
// CLIPS is what check/speech/clips.mjs made.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { EditorPage } from "../lib/page.mjs";

const [, , at, clips, pictures] = process.argv;
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT).href);
mkdirSync(pictures, { recursive: true });

const RATE = 16_000;
const BREAK = 1.2;
const said = JSON.parse(readFileSync(`${clips}/clips.json`, "utf8"));
/** The sentences one after the other, with a pause between them. */
const sound = Buffer.concat(said.flatMap(({ id }) => [readFileSync(`${clips}/${id}.raw`), Buffer.alloc(BREAK * RATE * 2)]));
const long = sound.length / 2 / RATE;
const head = Buffer.alloc(44);
head.write("RIFF", 0);
head.writeUInt32LE(36 + sound.length, 4);
head.write("WAVEfmt ", 8);
head.writeUInt32LE(16, 16);
head.writeUInt16LE(1, 20);
head.writeUInt16LE(1, 22);
head.writeUInt32LE(RATE, 24);
head.writeUInt32LE(RATE * 2, 28);
head.writeUInt16LE(2, 32);
head.writeUInt16LE(16, 34);
head.write("data", 36);
head.writeUInt32LE(sound.length, 40);

const wordsOf = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "").split(/\s+/).filter(Boolean);
/** How many words have to be put in, taken out or changed to make one text of the other. */
function apart(one, other) {
	let row = [...Array(other.length + 1).keys()];
	for (const [i, word] of one.entries()) {
		const next = [i + 1];
		for (const [k, there] of other.entries()) next.push(Math.min(next[k] + 1, row[k + 1] + 1, row[k] + (word === there ? 0 : 1)));
		row = next;
	}
	return row.at(-1);
}

let calls = 0;
async function agent(project, op) {
	const answer = await fetch(`${at}/agent/mcp`, {
		method: "POST",
		headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
		body: JSON.stringify({ jsonrpc: "2.0", id: (calls += 1), method: "tools/call", params: { name: "do", arguments: { project, ops: [op] } } }),
	});
	const { result } = await answer.json();
	assert.ok(result && !result.isError, JSON.stringify(result));
	return result.content[0].text;
}
const models = async () => (await (await fetch(`${at}/models/speech`)).json()).models;

const chrome = await chromium.launch({ channel: "chrome", headless: true, args: (process.env.CHROME_ARGS ?? "").split(" ").filter(Boolean) });
const tab = await (await chrome.newContext({ viewport: { width: 1280, height: 800 }, locale: "en-US" })).newPage();
const page = new EditorPage(tab, null, `${pictures}/way`);
const asked = [];
tab.on("request", (request) => request.method() === "POST" && request.url().includes("/models/speech") && asked.push(request.url()));
/** What the server refused, with its reasons: the browser says only the number. */
tab.on("response", async (answer) => {
	if (answer.status() >= 400) console.log(`  ${answer.status()} ${answer.request().method()} ${new URL(answer.url()).pathname}: ${(await answer.text().catch(() => "")).slice(0, 300)}`);
});
const outside = [];
tab.on("request", (request) => /^https?:/.test(request.url()) && !request.url().startsWith(at) && outside.push(request.url()));
const picture = (name) => tab.screenshot({ path: `${pictures}/${name}.png` });

try {
	await tab.goto(`${at}/`);
	await tab.click("#new");
	await tab.waitForFunction(() => window.editor?.seat()?.online, null, { timeout: 60_000 });
	const project = new URL(tab.url()).searchParams.get("shared");
	const kept = await (await fetch(`${at}/media/${project}?name=sentences.wav`, { method: "PUT", body: Buffer.concat([head, sound]) })).json();
	assert.equal(kept.ok, true, JSON.stringify(kept));
	console.log(await agent(project, { do: "place", media: kept.media, duration: long, id: "talk" }));
	await tab.waitForFunction((id) => window.editor.projectText().includes(id), kept.media, { timeout: 10_000 });
	const list = () => agent(project, { do: "text.list" });
	/** The words of the captions, as `text.list` has them. */
	const written = async () => (await list()).split("\n").filter((line) => /^\S+ [\d.]+-[\d.]+: /.test(line)).map((line) => line.replace(/^\S+ [\d.]+-[\d.]+: /, "").replaceAll("*", "")).join(" ");
	const card = tab.locator("#speech");
	const becomes = async (what, holds) => {
		for (let i = 0; i < 100; i += 1) {
			if (await holds()) return;
			await tab.waitForTimeout(100);
		}
		throw Error(`waited too long for ${what}:\n${await list()}`);
	};

	// The press. Nothing is fetched before the person presses the button that says how much, and from where.
	await page.press("Text", "#tabs");
	await page.press("Add captions", "#bin");
	const fetches = card.locator("button.go");
	await fetches.waitFor({ timeout: 10_000 });
	const small = (await models()).find(({ id }) => id === "small");
	assert.equal(await fetches.textContent(), `Fetch ${Math.round(small.bytes / 1e6)} MB from ${small.site}`);
	assert.deepEqual([small.here, asked.length], [0, 0], "fetched before the press");
	await picture("1-offer");

	const began = Date.now();
	await fetches.click();
	await card.locator(".words span, [role=alert]").first().waitFor({ timeout: 600_000 });
	assert.equal(await card.getByRole("alert").count(), 0, (await card.textContent()) ?? "");
	console.log(`the first words after ${Math.round((Date.now() - began) / 1000)} s`);
	await picture("2-words");
	const word = card.locator("button.word");
	await word.first().waitFor({ timeout: 600_000 });
	console.log(`the captions after ${Math.round((Date.now() - began) / 1000)} s, for ${long.toFixed(1)} s of speech`);
	assert.equal((await models()).find(({ id }) => id === "small").ready, true);
	await picture("3-captions");

	// They say what was read out, when it was read out.
	const before = await list();
	console.log(before);
	const truth = wordsOf(said.map(({ text }) => text).join(" "));
	const wrong = apart(truth, wordsOf(await written()));
	console.log(`${wrong} of ${truth.length} words are wrong`);
	assert.ok(wrong <= truth.length * 0.4, "too many words are wrong");
	const times = [...before.matchAll(/^\S+ ([\d.]+)-([\d.]+): /gm)].map(([, from, to]) => [Number(from), Number(to)]);
	assert.ok(times.every(([from, to], i) => to > from && to <= long + 0.1 && (!i || from >= times[i - 1][1] - 0.001)), "the times");
	let start = 0;
	for (const one of said) {
		assert.ok(times.some(([from]) => from >= start - 0.3 && from <= start + 2), `no caption begins with the sentence at ${start.toFixed(1)} s`);
		assert.ok(!times.some(([from]) => from > start + one.long + 0.2 && from < start + one.long + BREAK - 0.3), `a caption in the pause after ${(start + one.long).toFixed(1)} s`);
		start += one.long + BREAK;
	}

	// One word is put right.
	const was = await written();
	await word.first().click();
	await tab.keyboard.press("Control+A");
	await tab.keyboard.type("Rightly");
	await tab.keyboard.press("Enter");
	await becomes("the word", async () => (await written()).startsWith("Rightly "));
	assert.equal((await written()).split(" ").slice(1).join(" "), was.split(" ").slice(1).join(" "), "another word changed too");
	await tab.keyboard.press("Escape");
	await picture("4-right");

	// Undo takes the word back, then the captions, which were one step.
	await card.locator("button.close").click();
	await page.press("Undo");
	await becomes("the word as it was", async () => (await written()) === was);
	await page.press("Undo");
	await becomes("no captions", async () => (await written()) === "");
	assert.ok((await tab.evaluate(() => window.editor.projectText())).includes(kept.media), "the recording is gone too");

	// It was heard, so it isn't heard again.
	const fetched = asked.length;
	await becomes("the button for new captions", () => tab.locator("#bin").getByRole("button", { name: "Add captions" }).count());
	await page.press("Add captions", "#bin");
	await becomes("the captions again", async () => (await written()) === was);
	assert.equal(asked.length, fetched, "the model was asked for again");
	await picture("5-again");
	assert.deepEqual(outside, [], "the page asked somebody outside");
	page.noErrors();
	console.log("PASS  captions from speech, the whole way");
} finally {
	await picture("last").catch(() => {});
	if (page.errors.length) console.log(page.errors.join("\n"));
	await chrome.close();
}
