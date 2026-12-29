// The tab "3D" of the bin: the free characters go on the timeline with one press or are dragged there, and stand in the
// project as clips with a file of its own, also when an AI asks for one by its name.
import { equal } from "../lib/checks.mjs";
import { FILES, clip, project, scene, track, video } from "../lib/project.mjs";

export const seconds = 200;

const TICKS = 120;
const WALK = project("Walk", [
	scene("s", "Main scene", [], track("m", "Video", "video", [clip("c1", "Walk", video("walk"), 0, 8000, { trimStart: 0, trimEnd: 0, sourceDuration: 8000 * TICKS })]), [], { isMain: true }),
]);

export default async function (page, check, { steps }) {
	const { tab } = page;
	/** The clips above the video, those on top first. */
	const others = () => tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.overlay.flatMap(({ elements }) => elements));
	const names = async () => (await others()).map(({ name }) => name).sort().join();
	const tile = (key) => tab.locator(`#bin .tile[data-key="character:${key}"]`);
	const comes = async (count) => {
		await page.until((count) => JSON.parse(editor.projectText()).scenes[0].tracks.overlay.flatMap(({ elements }) => elements).length === count, `clip ${count}`, 20000, count).catch(async (error) => {
			throw Error(`${error.message}. The page says "${await tab.textContent("#note")}"`);
		});
		await page.settle();
	};
	const walk = async () => {
		await tab.evaluate((file) => editor.addFiles(madeUpFiles([file])), { ...FILES[0], id: "walk", name: "walk.webm", seconds: 8, width: 1920, height: 1080 });
		await page.settle();
	};

	await check("seven characters stand in the tab, each with its picture", async () => {
		await page.openProject(WALK);
		await walk();
		await page.press("3D", "#tabs");
		const labels = await tab.locator("#bin .tile .label").allTextContents();
		equal(labels.join(), "Anime streamer,Plain mannequin,Blue shirt,Red cap,Long hair,Girl in a hijab,Suit and tie", "the tiles");
		// Its picture has more than the few colors of a sign.
		await page.until(
			() =>
				[...document.querySelectorAll("#bin .tile canvas")].every((canvas) => {
					const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
					const colors = new Set();
					for (let i = 0; i < data.length; i += 4) colors.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
					return colors.size > 40;
				}),
			"the pictures",
		);
		await page.look("tiles");
	});

	await check("one press puts one at the playhead, selected and with settings of its own", async () => {
		await page.seek(2000);
		await tile("streamer").click();
		await comes(1);
		const [one] = await others();
		equal([one.name, one.type, one.startTime, one.duration].join(), ["Anime streamer", "image", 2000 * TICKS, 5000 * TICKS].join(), "the clip");
		equal(one.params.modelPlacement, "fit", "its placement");
		const about = JSON.parse(JSON.stringify(one.params["model.file"]));
		const { parts } = typeof about === "string" ? JSON.parse(about) : about;
		for (const part of ["Head", "ArmR", "HandL", "ShinR"]) if (!parts.includes(part)) throw Error(`no ${part} among ${parts.join()}`);
		await page.press("3D", "#title");
		equal(await page.offers("Parts"), true, "it has parts to turn");
		await page.look("added");
		await page.key("Control+z");
		equal(await names(), "", "after one undo");
		await page.press("Redo");
		equal(await names(), "Anime streamer", "after redo");
	});

	await check("by keyboard too, and the same one again is the same file", async () => {
		await page.seek(500);
		await tile("suit").focus();
		await tab.keyboard.press("Enter");
		await comes(2);
		equal((await others()).find(({ name }) => name === "Suit and tie").params.modelTexture, "pixel", "how its skin is drawn");
		await tile("suit").focus();
		await tab.keyboard.press("Enter");
		await comes(3);
		const files = (await others()).filter(({ name }) => name === "Suit and tie").map(({ mediaId }) => mediaId);
		equal(files.length, 2, "in suits");
		equal(files[0], files[1], "their file");
		await page.press("Media", "#tabs");
		equal((await tab.locator("#bin .tile .label").allTextContents()).filter((name) => name.endsWith(".glb")).sort().join(), "streamer.glb,suit.glb", "the files of the project");
		await page.press("3D", "#tabs");
	});

	await check("one is dragged to a moment of the timeline", async () => {
		const main = await page.clip("Walk");
		const surface = await tab.locator("#surface").boundingBox();
		await tile("cap").dragTo(tab.locator("#surface"), { targetPosition: { x: main.x + main.width * 0.5 - surface.x, y: main.y - 14 - surface.y } });
		await comes(4);
		const cap = (await others()).find(({ name }) => name === "Red cap");
		if (Math.abs(cap.startTime - 4000 * TICKS) > 200 * TICKS) throw Error(`it starts at ${cap.startTime / TICKS / 1000} s`);
		await page.look("dragged");
	});

	await check("the tab in both languages, in a narrow and a wide window", async () => {
		await page.pictures("bin", "#bin", async () => {
			await page.press("3D", "#tabs");
			await page.wait(400);
		});
	});

	await check("an AI finds them by name, and a person sees them", async () => {
		if (!steps) throw Error("CORE_WASM is not set: see check/run.mjs");
		const id = `characters-${Date.now().toString(36)}`;
		await steps.make(id, JSON.stringify(WALK));
		equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
		await page.settle();
		await steps.edit(id, [{ do: "model.add", character: "streamer", start: 1, duration: 3 }, { do: "model.move", clip: "streamer", move: "wave", at: 0.5, seconds: 1.5 }]);
		await comes(1);
		const [one] = await others();
		equal([one.name, one.startTime].join(), ["Anime streamer", 1000 * TICKS].join(), "the clip");
		// The person's own press takes the same file.
		await page.press("3D", "#tabs");
		await page.seek(5000);
		await tile("streamer").click();
		await comes(2);
		const all = await others();
		equal(all[0].mediaId, all[1].mediaId, "the file of both");
		await page.look("shared");
	});
}
