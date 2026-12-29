// The ready-made motions of a 3D character, in the tab "3D" of its settings: one goes on at the playhead as keyframes,
// another one after it, and all come off again, while the way of the clip itself stays. The lines of the parts say
// where the arm is, so this needs WebGPU. film.mjs looks at the picture.
import fs from "node:fs";
import { equal } from "../lib/checks.mjs";
import { clip, project, scene, track, video } from "../lib/project.mjs";

export const seconds = 180;

const TICKS = 120;
const WALK = project("Walk", [
	scene("s", "Main scene", [], track("m", "Video", "video", [clip("c1", "Walk", video("walk"), 0, 6000, { trimStart: 0, trimEnd: 0, sourceDuration: 6000 * TICKS })]), [], { isMain: true }),
]);

export default async function (first, check, { steps }) {
	const id = "motions";
	await steps.make(id, JSON.stringify(WALK));
	steps.fill(id, [{ id: "walk", name: "walk.mp4", kind: "video", duration: 6, width: 320, height: 180, audio: 0, bytes: fs.readFileSync(process.env.FILM) }]);
	const page = await first.another({ film: true, project: null });
	const { tab } = page;
	const one = () => tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.overlay.flatMap(({ elements }) => elements)[0]);
	/** What has keyframes, by its name. */
	const moving = async () => Object.entries((await one()).animations ?? {}).filter(([, channel]) => channel?.keys?.length).map(([name]) => name).sort();
	/** The keyframes of a setting as [thousandths of a second in the clip, value]. */
	const keysOf = async (name) => ((await one()).animations?.[name]?.keys ?? []).map(({ time, value }) => [Math.round(time / TICKS), Math.round(value)]);
	const motion = (name) => tab.locator(`#settings [data-key="move:${name}"]`);
	const press = async (button) => {
		await button.scrollIntoViewIfNeeded();
		await button.click();
		await page.settle();
	};
	/** How far the hand is above the shoulder over the preview, by the lines of the parts. */
	const raised = () =>
		tab.evaluate(() => {
			const [arm, hand] = ["ArmR", "HandR"].map((part) => {
				const line = document.querySelector(`#pose .limb[data-part="${part}"] .line`);
				return line.getPointAtLength(0).y;
			});
			return arm - hand;
		});

	await check("a motion goes on with one press, at the playhead, as one step", async () => {
		equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
		await page.settle();
		await page.readZoom();
		await page.press("3D", "#tabs");
		await page.seek(1000);
		await tab.locator('#bin .tile[data-key="character:casual"]').click();
		await page.until(() => JSON.parse(editor.projectText()).scenes[0].tracks.overlay.length === 1, "the character", 20000);
		await page.settle();
		await page.press("3D", "#title");
		equal(await tab.locator('#settings [data-key^="move:"]').allTextContents().then((all) => all.join()), "Wave,Nod,Shake head,Point,Shrug,Cheer,Walk,Jump,Talk,Breathe", "the motions");
		equal(await tab.locator('#settings [data-key="still"]').count(), 0, "a way to take off what is not on");
		await page.seek(2000);
		await press(motion("wave"));
		equal((await moving()).join(), "part.ArmR.rotationZ,part.ForearmR.rotationX,part.Head.rotationZ", "what moves");
		const keys = await keysOf("part.ArmR.rotationZ");
		equal([keys[0], keys[1], keys.at(-1)].join(" "), "1000,0 1300,-158 3000,0", "the arm: down, up, and down at the end");
		await page.look("wave");
		await page.key("Control+z");
		equal((await moving()).join(), "", "what moves after one undo");
		await page.press("Redo");
		equal((await keysOf("part.ArmR.rotationZ")).join(" "), keys.join(" "), "after redo");
	});

	await check("the arm goes up in the preview while it lasts", async () => {
		await page.press("Parts", "#settings");
		await tab.locator('#pose .limb[data-part="HandR"]').waitFor({ timeout: 20000 });
		const heights = [];
		for (const at of [2000, 2900, 4500]) {
			await page.seek(at);
			await page.settle();
			await page.wait(250);
			heights.push(await raised());
			if (at === 2900) await page.look("arm-up");
		}
		if (!(heights[0] < -20 && heights[1] > 20 && Math.abs(heights[2] - heights[0]) < 2)) throw Error(`the hand is above the shoulder by ${heights.join(", ")}`);
		await page.press("Parts", "#settings");
	});

	await check("by keyboard another one goes on after it, and the first stays", async () => {
		const wave = (await keysOf("part.ArmR.rotationZ")).join(" ");
		await page.seek(4500);
		await motion("nod").focus();
		await tab.keyboard.press("Enter");
		await page.settle();
		const nod = await keysOf("part.Head.rotationX");
		equal([nod[0][0], nod.at(-1)[0], Math.max(...nod.map(([, turn]) => turn))].join(), "3500,4500,16", "from, until, and how far the head tips");
		equal((await keysOf("part.ArmR.rotationZ")).join(" "), wave, "the arm");
	});

	await check("where there is no room it says so, and nothing changes", async () => {
		const before = JSON.stringify(await one());
		await page.seek(6500);
		await press(motion("jump"));
		equal((await tab.textContent("#note")).trim(), "The motion has no room here. Put the playhead over the clip, further from its end.", "what the page says");
		equal(JSON.stringify(await one()), before, "the clip");
	});

	await check("they come off with one press, and the way of the clip stays", async () => {
		await page.seek(2000);
		await page.press("Transform", "#title");
		await press(tab.locator('#settings [data-key="x"] .mark'));
		await page.press("3D", "#title");
		const before = await one();
		await press(tab.locator('#settings [data-key="still"]'));
		equal((await moving()).join(), "transform.positionX", "what moves");
		const after = await one();
		equal(JSON.stringify(after.params), JSON.stringify(before.params), "its settings");
		equal(JSON.stringify(after.animations["transform.positionX"]), JSON.stringify(before.animations["transform.positionX"]), "its way");
		equal(await tab.locator('#settings [data-key="still"]').count(), 0, "the button, with nothing left to take off");
		await page.key("Control+z");
		equal(JSON.stringify((await one()).animations), JSON.stringify(before.animations), "after one undo");
	});

	await check("the motions in both languages, in a narrow and a wide window", async () => {
		await page.pictures("panel", "#settings", async () => {
			const { x, y, height } = await page.clip("Blue shirt");
			await page.click(x + 20, y + height / 2);
			await page.wait(400);
			await motion("wave").scrollIntoViewIfNeeded();
		});
	});

	await check("no errors in the tab", () => page.noErrors());
	await page.close();
}
