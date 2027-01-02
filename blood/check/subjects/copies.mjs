import { equal } from "../lib/checks.mjs";
import { EditorPage, FILM, TITLES } from "../lib/page.mjs";
import { NESTED, project, scene, track } from "../lib/project.mjs";
import { tone, wav } from "../lib/sounds.mjs";

export const seconds = 100;

export default async function (page, check, { steps }) {
	const { tab } = page;
	const count = async () => (await page.report()).clips;

	await check("Ctrl+C and Ctrl+V put a copy at the playhead", async () => {
		await page.click(page.x(1900), TITLES);
		await page.key("Control+c");
		await page.seek(9000);
		await page.key("Control+v");
		equal(await count(), 11, "clips");
		equal(
			(await page.clips("Title")).join("; "),
			"Title, 0:01.0 to 0:02.8; Title, 0:09.0 to 0:10.8",
			"clips",
		);
		equal((await page.report()).selected, 1, "selected");
	});
	await check("Ctrl+X takes a clip away until it is pasted", async () => {
		await page.click(page.x(6000), TITLES);
		await page.key("Control+x");
		equal((await page.clips("Meme")).length, 0, "clips after Ctrl+X");
		await page.chooseInMenu(page.x(14000), "Paste", TITLES);
		equal((await page.clips("Meme")).length, 1, "clips after Paste");
	});
	await check("Ctrl+D copies onto a track of its own", async () => {
		await page.press("Undo");
		await page.press("Undo");
		await page.press("Undo");
		equal(await count(), 10, "clips after three times undo");
		await page.click(page.x(12000), FILM);
		await page.key("Control+d");
		equal((await page.report()).rows, 4, "tracks");
		await page.clip("Reaction (copy)");
	});
	await check("in the name field these keys are for the text", async () => {
		const before = await count();
		await tab.locator('input[aria-label="Clip name"]').focus();
		await page.key("Control+a");
		await page.key("Control+c");
		await page.key("End");
		await page.key("Control+v");
		await page.wait(250);
		equal(await count(), before, "clips");
		await page.clip("Reaction (copy)Reaction (copy)");
		await page.key("Escape");
	});
	await check("a copied compound clip can be changed on its own", async () => {
		await page.openProject(NESTED);
		const inCompound = page.x(5000);
		await page.click(inCompound, FILM - 32);
		await page.key("Control+c");
		await page.key("Control+v");
		const { scenes } = JSON.parse(
			await tab.evaluate(() => editor.projectText()),
		);
		const shown = scenes
			.filter((scene) => scene.id === "s")
			.flatMap((scene) => [...scene.tracks.overlay, scene.tracks.main])
			.flatMap((track) => track.elements)
			.filter((clip) => clip.type === "compound")
			.map((clip) => clip.sceneId);
		equal(new Set(shown).size, 2, "scenes that show");
	});
	if (steps) await between(page, check, steps);
}

const S = 120_000;
const sound = (id, name, mediaId) => ({ id, name, type: "audio", sourceType: "upload", mediaId, startTime: 0, duration: 2 * S, sourceDuration: 2 * S, trimStart: 0, trimEnd: 0, params: { volume: -6 } });

/** Two projects of the server, each in a window of its own. */
async function between(first, check, steps) {
	const mark = Date.now().toString(36);
	const shared = await first.another({ project: null });
	let isTaken = false;
	/** The first window, and then another one of the same browser. */
	const window = async () => {
		if (!isTaken) return (isTaken = true) && shared;
		const tab = await shared.tab.context().newPage();
		await tab.addInitScript(() => {
			window.plainPreview = true;
		});
		const page = new EditorPage(tab, shared.eye, `${shared.picture}-two`);
		await page.open(shared.tab.url(), null);
		return page;
	};
	const open = async (name, ...clips) => {
		const id = `${name}-${mark}`;
		await steps.make(id, JSON.stringify(project(name, [scene("s", "Main scene", [], track("t1", "Video", "video", []), [track("t2", "Sound", "audio", clips)], { isMain: true })])));
		// Both have a file of this name, and it is another one.
		steps.fill(id, [{ id: "a1", name: "bell.wav", kind: "audio", duration: 2, bytes: wav(2, tone(0.1, clips.length ? 440 : 880)) }]);
		const page = await window();
		equal(await page.tab.evaluate((id) => editor.openShared(id), id), true, "opened");
		await page.settle();
		await page.readZoom();
		return { page, id };
	};
	const one = await open("one", sound("c1", "Bell", "a1"));
	const two = await open("two");
	const inTwo = () => two.page.tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.audio.flatMap(({ elements }) => elements));
	await check("a clip is copied into another project, with its file, and one undo takes it away", async () => {
		await one.page.tab.bringToFront();
		const box = await one.page.clip("Bell");
		await one.page.click(box.x + 20, box.y + box.height / 2);
		await one.page.key("Control+c");
		await two.page.tab.bringToFront();
		await two.page.seek(1000);
		await two.page.key("Control+v");
		await two.page.until(() => editor.report().clips === 1, "the clip in the other project", 10000);
		const [clip] = await inTwo();
		if (clip.mediaId === "a1") throw Error("it plays the other file of that name, which was there");
		equal(`${clip.name} ${clip.params.volume} ${clip.startTime}`, `Bell -6 ${S}`, "the clip");
		await two.page.settled();
		const { bytes, files } = await two.page.tab.evaluate(async ([id, media]) => {
			const at = new URL(`../media/${id}`, location.href).href;
			return { bytes: (await (await fetch(`${at}/${media}`)).arrayBuffer()).byteLength, files: (await (await fetch(at)).json()).files.length };
		}, [two.id, clip.mediaId]);
		equal(`${files} ${bytes}`, `2 ${wav(2, tone(0.1)).length}`, "the files there, and how large the new one is");
		// Once more, and the file is there already.
		await two.page.key("Control+v");
		await two.page.until(() => editor.report().clips === 2, "a second one", 5000);
		equal((await inTwo()).every(({ mediaId }) => mediaId === clip.mediaId), true, "both play that file");
		for (const left of [1, 0]) {
			await two.page.key("Control+z");
			equal((await two.page.report()).clips, left, "clips after an undo");
		}
	});
	await check("what is copied last is pasted, wherever that was", async () => {
		await two.page.key("Control+v");
		await two.page.until(() => editor.report().clips === 1, "the clip", 5000);
		await two.page.key("Control+c");
		await one.page.tab.bringToFront();
		await one.page.seek(5000);
		await one.page.key("Control+v");
		await one.page.until(() => editor.report().clips === 2, "the clip from there", 10000);
		const clips = await one.page.tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.audio.flatMap(({ elements }) => elements));
		// It plays the file this one had all along.
		equal(clips.map(({ mediaId }) => mediaId).join(" "), "a1 a1", "the files");
		for (const { page } of [one, two]) page.noErrors();
	});
	await check("on a phone a clip of another project is pasted with a finger, and one whose project is gone is refused in the person's words", async () => {
		const kept = await one.page.tab.evaluate(() => localStorage.getItem("editor.copied"));
		const phone = await first.another({ project: null, hand: [390, 844], lang: "id-ID" });
		const clips = () => phone.tab.evaluate(() => editor.report().clips);
		const had = await (async () => {
			await phone.tab.evaluate((text) => localStorage.setItem("editor.copied", text), kept);
			equal(await phone.tab.evaluate((id) => editor.openShared(id), two.id), true, "opened");
			await phone.settle();
			return clips();
		})();
		const paste = phone.tab.locator('button[data-key="paste"]:visible').first();
		await paste.scrollIntoViewIfNeeded();
		await phone.look("phone-paste");
		await paste.tap();
		await phone.until((had) => editor.report().clips === had + 1, "the clip", 10000, had);
		// "a1" is another sound here: it is not what was copied.
		await phone.tab.evaluate((text) => localStorage.setItem("editor.copied", JSON.stringify({ ...JSON.parse(text), name: "later", from: "gone" })), kept);
		await phone.tab.evaluate(() => dispatchEvent(new StorageEvent("storage", { key: "editor.copied" })));
		await phone.key("Control+v");
		await phone.until(() => /tempel lagi/.test(document.querySelector("#note")?.textContent), "the reason", 10000);
		equal(await clips(), had + 1, "clips");
		await phone.close();
	});
	await shared.close();
}
