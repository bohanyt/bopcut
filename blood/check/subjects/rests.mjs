// A voice that nobody has a word of: the page hears where it rests. Its pauses are counted and cut on one press, and music
// makes way for it.
import { equal } from "../lib/checks.mjs";
import { project, scene, TEXT, track } from "../lib/project.mjs";
import { wav } from "../lib/sounds.mjs";

export const seconds = 75;

const S = 120_000;
/** When somebody is heard in the voice, in seconds: it rests for 1, for 0.5 and for 1.5. */
const HEARD = [[0, 2], [3, 4], [4.5, 6], [7.5, 9]];
const voice = (t) => (HEARD.some(([from, to]) => t >= from && t < to) ? 0.3 * Math.sin(t * 300 * 2 * Math.PI) : 0.0004 * Math.sin(t * 900));
const song = (t) => 0.2 * Math.sin(t * 220 * 2 * Math.PI);
const clip = (id, name, what, at, seconds) => ({ id, name, ...what, startTime: at * S, duration: seconds * S, trimStart: 0, trimEnd: 0, params: {}, ...(what.mediaId && { sourceDuration: seconds * S }) });
const sound = (mediaId) => ({ type: "audio", sourceType: "upload", mediaId });
// The title stands in the last rest.
const MADE = project("Rests", [
	scene("s", "Main scene", [track("t0", "Words", "text", [clip("title", "Title", TEXT, 6.3, 0.9)])], track("t1", "Video", "video", []), [track("t2", "Voice", "audio", [clip("voice", "Voice", sound("a1"), 0, 9)]), track("t3", "Song", "audio", [clip("song", "Song", sound("a2"), 0, 12)])], { isMain: true }),
]);

export default async function (first, check) {
	const sounds = [["a1", "voice.wav", 9, voice], ["a2", "song.wav", 12, song]].map(([id, name, seconds, hears]) => ({ id, name, what: "sound", seconds, bytes: wav(seconds, hears).toString("base64") }));
	const open = (page) =>
		page.tab.evaluate(
			async ([made, files]) => {
				const list = madeUpFiles(files.map(({ bytes, ...file }) => file));
				for (const [i, { bytes }] of files.entries()) list[i].url = URL.createObjectURL(await (await fetch(`data:audio/wav;base64,${bytes}`)).blob());
				await editor.openProject(made, list);
			},
			[JSON.stringify(MADE), sounds],
		);
	const clipsOf = async (page) => {
		const { overlay, audio } = JSON.parse(await page.tab.evaluate(() => editor.projectText())).scenes[0].tracks;
		const all = [...overlay, ...audio].flatMap((row) => row.elements);
		return { voice: all.filter((one) => one.mediaId === "a1").sort((a, b) => a.startTime - b.startTime), song: all.filter((one) => one.mediaId === "a2"), title: all.filter((one) => one.type === "text") };
	};
	const { tab } = first;
	const ready = (page) => page.until(() => !!document.querySelector("#pauses .go:not(:disabled)"), "the count of the pauses", 20000);
	const line = (page) => page.tab.evaluate(() => document.querySelector("#pauses [role=status]").textContent);
	const note = () => tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
	const tool = async (name, key) => {
		const box = await first.clip(name);
		await first.click(box.x + box.width / 2, box.y + 8);
		await first.wait(300);
		const fold = tab.locator('#settings [data-key="moments"]');
		if ((await fold.getAttribute("aria-expanded")) === "false") await fold.click();
		await tab.locator(`#settings [data-key="moments tool:${key}"]`).click({ timeout: 5000 });
	};
	await first.setStyle("plain", "id");
	await open(first);
	await first.settle();

	await check("the pauses of a voice without words are counted first, and nothing is cut yet", async () => {
		const before = JSON.stringify(await clipsOf(first));
		await tool("Voice", "tighten");
		await ready(first);
		await first.look("counted");
		const said = await line(first);
		if (!/^3 jeda, hemat 2,[0-5] dtk$/.test(said)) throw Error(`it says "${said}"`);
		equal(await tab.textContent("#pauses .also"), "Ikut hilang: 1 klip di dalam jeda", "what goes with them");
		await tab.locator("#pauses input").fill("1.2");
		const fewer = await line(first);
		if (!/^1 jeda, hemat 1,[1-4] dtk$/.test(fewer)) throw Error(`longer than 1.2 s it says "${fewer}"`);
		await tab.locator("#pauses input").fill("2");
		equal(await line(first), "Tidak ada jeda sepanjang itu.", "longer than 2 s");
		equal(await tab.locator("#pauses .go").isDisabled(), true, "nothing to press then");
		await tab.locator("#pauses input").fill("0.4");
		equal(JSON.stringify(await clipsOf(first)), before, "the clips");
		return said;
	});
	await check("one press cuts them, the song plays on, and it says what it did", async () => {
		await tab.locator("#pauses .go").click();
		await first.until(() => !document.querySelector("#pauses"), "the card to go");
		await first.settle();
		const said = await note();
		if (!/^3 jeda dipotong, 2,[0-5] dtk lebih pendek$/.test(said)) throw Error(`it says "${said}"`);
		await first.look("cut");
		const now = await clipsOf(first);
		equal([now.voice.length, now.song.length, now.title.length].join(), "4,1,0", "parts of the voice, of the song, and titles");
		equal(now.song[0].duration, 12 * S, "how long the song is");
		for (let i = 1; i < 4; i++) equal(now.voice[i].startTime, now.voice[i - 1].startTime + now.voice[i - 1].duration, `where part ${i + 1} begins`);
		await first.key("Control+z");
		const back = await clipsOf(first);
		equal([back.voice.length, back.title.length].join(), "1,1", "after one undo");
		return said;
	});
	await check("the keys change it, and Escape leaves everything as it was", async () => {
		await tool("Voice", "tighten");
		await ready(first);
		await tab.keyboard.press("ArrowRight");
		equal(await tab.textContent("#pauses output"), "0,5 dtk", "after an arrow key");
		await tab.keyboard.press("ArrowLeft");
		await tab.keyboard.press("Escape");
		await first.until(() => !document.querySelector("#pauses"), "the card to go");
		equal((await clipsOf(first)).voice.length, 1, "parts of the voice");
	});
	await check("a song gets quieter while the voice is heard, and it says so", async () => {
		await tool("Song", "duck");
		await first.until(() => /-duck-/.test(editor.projectText()), "the keys of the volume", 20000);
		await first.settle();
		equal(await note(), "Sekarang lebih pelan saat ada yang bicara.", "what it says");
		const { keys } = (await clipsOf(first)).song[0].animations.volume;
		const at = (second) => {
			const [before, after] = [keys.findLast(({ time }) => time <= second * S), keys.find(({ time }) => time >= second * S)];
			return before && after && Math.abs(before.value - after.value) < 0.01 ? before.value : NaN;
		};
		// Half a second between two words is too short to come back.
		equal([1, 3.5, 5, 8].map(at).join(), "-12,-12,-12,-12", "dB while the voice is heard");
		equal(keys.at(-1).value, 0, "dB after it");
		if (!keys.some(({ time, value }) => value === 0 && time > 6 * S && time < 7.5 * S)) throw Error(`it stays down in the long rest: ${JSON.stringify(keys.map(({ time, value }) => [time / S, value]))}`);
		await first.look("quieter");
		await first.key("Control+z");
		equal((await clipsOf(first)).song[0].animations?.volume, undefined, "the keys after undo");
		return `${keys.length} keys`;
	});
	await check("where nobody speaks it says that in the language of the page", async () => {
		await tool("Voice", "duck");
		await first.until(() => document.querySelector("#note")?.textContent.startsWith("Tidak ada yang bicara"), "the reason", 20000);
		equal(await note(), "Tidak ada yang bicara di sini, jadi tidak ada yang berubah.", "what it says");
	});
	await check("on a phone, in English", async () => {
		const phone = await first.another({ project: null, hand: [390, 844], sharpness: 2 });
		try {
			await open(phone);
			await phone.settle();
			const box = await phone.clip("Voice");
			await phone.tab.touchscreen.tap(box.x + 40, box.y + box.height / 2);
			await phone.settle();
			await phone.tab.evaluate(() => editor.send({ kind: "panel", place: "settings", feature: "moments", does: "press", key: "tool:tighten", text: "", held: false }));
			await ready(phone);
			await phone.look("phone");
			const said = await line(phone);
			if (!/^3 pauses, 2\.[0-5] s shorter$/.test(said)) throw Error(`it says "${said}"`);
			const go = await phone.tab.locator("#pauses .go").boundingBox();
			if (go.height < 44 || go.x < 0 || go.x + go.width > 390) throw Error(`the button is ${JSON.stringify(go)}`);
			await phone.tab.touchscreen.tap(go.x + go.width / 2, go.y + go.height / 2);
			await phone.until(() => !document.querySelector("#pauses"), "the card to go");
			equal((await clipsOf(phone)).voice.length, 4, "parts of the voice");
			await phone.noErrors();
		} finally {
			await phone.close();
		}
	});
	await check("no errors in the tab", () => first.noErrors());
}
