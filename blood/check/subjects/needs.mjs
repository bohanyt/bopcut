// Presses that need more than the project: clips that are heard first, words the server keeps, files that go to it.
import { equal } from "../lib/checks.mjs";
import { project, scene, track } from "../lib/project.mjs";
import { knocks, tone, wav } from "../lib/sounds.mjs";

export const seconds = 120;

const S = 120_000;
const sound = (id, name, mediaId, seconds) => ({
	id, name, type: "audio", sourceType: "upload", mediaId, startTime: 0, duration: seconds * S, sourceDuration: seconds * S, trimStart: 0, trimEnd: 0, params: {},
});
const SONG = project("Song", [
	scene(
		"s",
		"Main scene",
		[],
		track("t1", "Video", "video", []),
		[track("t2", "Tone", "audio", [sound("c1", "Tone", "a1", 4)]), track("t3", "Knocks", "audio", [sound("c2", "Knocks", "a2", 12)])],
		{ isMain: true },
	),
]);

export default async function (first, check, { steps }) {
	if (!steps) {
		await check("the server of the steps runs", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	const id = `song-${Date.now().toString(36)}`;
	await steps.make(id, JSON.stringify(SONG));
	steps.fill(id, [
		{ id: "a1", name: "tone.wav", kind: "audio", duration: 4, bytes: wav(4, tone(0.1)) },
		{ id: "a2", name: "knocks.wav", kind: "audio", duration: 12, bytes: wav(12, knocks) },
	]);
	const page = await first.another({ project: null });
	const { tab } = page;
	equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
	await page.settle();
	await page.readZoom();
	const read = () => tab.evaluate(() => JSON.parse(editor.projectText()));
	const clip = async (id) => (await read()).scenes[0].tracks.audio.flatMap((row) => row.elements).find((one) => one.id === id);
	const note = () => tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
	const select = async (name) => {
		const box = await page.clip(name);
		await page.click(box.x + box.width / 2, box.y + box.height / 2);
	};
	/** Waits until a clip passes, and says what stands in the news when it never does. */
	const becomes = async (id, passes, what) => {
		for (let i = 0; i < 100; i++) {
			const one = await clip(id);
			if (passes(one)) return one;
			await page.wait(100);
		}
		throw Error(`${what}: ${JSON.stringify((await clip(id)).params)}. The page says "${await note()}"`);
	};

	await check("a clip is heard, and made as loud as a voice", async () => {
		await select("Tone");
		await page.look("sound");
		await page.press("As loud as a voice", "#settings");
		const { params } = await becomes("c1", (one) => (one.params.volume ?? 0) !== 0, "the volume stays");
		if (!(params.volume > 2 && params.volume < 9)) throw Error(`the volume is ${params.volume} dB`);
		await page.key("Control+z");
		equal((await clip("c1")).params.volume ?? 0, 0, "the volume after undo");
		return `${params.volume} dB`;
	});

	await check("a voice is cleaned, and the preview still draws and sounds", async () => {
		await page.press("Clean voice", "#settings");
		const { params } = await becomes("c1", (one) => one.params.audioChain, "nothing was cleaned");
		await page.look("clean");
		return params.audioChain;
	});

	await check("the beats of a song are found", async () => {
		await select("Knocks");
		await page.press("Find the beats", "#settings");
		let beats = null;
		for (let i = 0; i < 150 && !beats; i++) {
			await page.wait(100);
			beats = /"sound\.beats":(\{.*?\})/.exec(JSON.stringify(await read()))?.[1];
		}
		if (!beats) throw Error(`no beats. The page says "${await note()}"`);
		const { at } = JSON.parse(beats);
		if (at.length < 20 || at.length > 26) throw Error(`${at.length} beats in 12 s: ${at.slice(0, 5)}`);
		return `${at.length} beats`;
	});

	await check("captions are made from the words the server has", async () => {
		const words = [["Nobody", 0.2], ["saw", 0.8], ["that.", 1.2]].map(([text, start]) => ({ text, start, end: start + 0.4 }));
		const said = await tab.evaluate(
			async ([id, words]) => (await fetch(`/media/${id}`, { method: "POST", body: JSON.stringify({ do: "words", media: "a1", words }) })).json(),
			[id, words],
		);
		equal(said.ok, true, `the words are kept (${said.why})`);
		await select("Tone");
		await page.press("Text", "#tabs");
		await page.press("Add captions", "#bin");
		for (let i = 0; i < 50 && !JSON.stringify(await read()).includes("Nobody"); i++) await page.wait(100);
		if (!JSON.stringify(await read()).includes("Nobody")) throw Error(`no caption. The page says "${await note()}"`);
		await page.look("captions");
	});

	await check("a file that is brought in goes to the server, and to everybody", async () => {
		const other = await first.another({ project: null });
		await other.tab.evaluate((id) => editor.openShared(id), id);
		await page.press("Media", "#tabs");
		const chooser = tab.waitForEvent("filechooser");
		await page.press("Import", "#bin");
		await (await chooser).setFiles({ name: "third.wav", mimeType: "audio/wav", buffer: wav(1, tone(0.2)) });
		for (const one of [page, other])
			await one.until(
				() => [...document.querySelectorAll("#bin .tile")].some((tile) => tile.ariaLabel.startsWith("third.wav")),
				`the file in the ${one === page ? "first" : "other"} tab`,
				10000,
			);
		const { files } = await tab.evaluate(async (id) => (await fetch(`/media/${id}`)).json(), id);
		const kept = files.find((file) => file.name.startsWith("third"));
		equal(files.length, 3, "files at the server");
		equal(kept.missing ?? false, false, "missing");
		await other.close();
	});

	await check("no errors in the tab", () => page.noErrors());
	await page.close();
}
