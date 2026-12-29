// The parts of a 3D character, in the tab "3D" of its settings: one is picked there or over the preview, and turned by
// numbers, by a drag and with the keys, with keyframes. The lines are there while the preview is, so this needs WebGPU.
// film.mjs looks at the picture.
import fs from "node:fs";
import { equal } from "../lib/checks.mjs";
import { clip, project, scene, track, video } from "../lib/project.mjs";

export const seconds = 240;

const TICKS = 120;
const WALK = project("Walk", [
	scene("s", "Main scene", [], track("m", "Video", "video", [clip("c1", "Walk", video("walk"), 0, 6000, { trimStart: 0, trimEnd: 0, sourceDuration: 6000 * TICKS })]), [], { isMain: true }),
]);

export default async function (first, check, { steps }) {
	const id = "parts";
	await steps.make(id, JSON.stringify(WALK));
	steps.fill(id, [{ id: "walk", name: "walk.mp4", kind: "video", duration: 6, width: 320, height: 180, audio: 0, bytes: fs.readFileSync(process.env.FILM) }]);
	const page = await first.another({ film: true, project: null });
	const { tab } = page;
	const one = () => tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.overlay.flatMap(({ elements }) => elements)[0]);
	const turnOf = async (part) => {
		const { params } = await one();
		return ["X", "Y", "Z"].map((axis) => params[`part.${part}.rotation${axis}`] ?? 0);
	};
	/** The keyframes of a turn, as "1000=30": the time in the clip in thousandths of a second. */
	const keysOf = async (name) => ((await one()).animations?.[name]?.keys ?? []).map(({ time, value }) => `${Math.round(time / TICKS)}=${Math.round(value)}`).join(" ");
	const picked = () => tab.locator('#settings select[aria-label="Part"]').inputValue();
	const near = (a, b, most, what) => {
		if (!(Math.abs(a - b) <= most)) throw Error(`${what} is ${a}, not ${b}`);
	};
	/** A place on the line of a part over the preview, as a share of the way from where it turns to its end. */
	const on = (part, share) =>
		tab.evaluate(
			([part, share]) => {
				const line = document.querySelector(`#pose .limb[data-part="${part}"] .line`);
				const { left, top } = line.ownerSVGElement.getBoundingClientRect();
				const { x, y } = line.getPointAtLength(line.getTotalLength() * share);
				return [left + x, top + y];
			},
			[part, share],
		);
	/** Which way the line goes, in degrees with the clock from the right. */
	const wayOf = async (part) => {
		await page.wait(250);
		const [from, to] = [await on(part, 0), await on(part, 1)];
		return (Math.atan2(to[1] - from[1], to[0] - from[0]) * 180) / Math.PI;
	};
	const turned = (now, was) => ((now - was + 540) % 360) - 180;
	/** Takes a part by its end and leads it around where it turns, by degrees with the clock. */
	const lead = async (part, degrees, { key = null, drop = true } = {}) => {
		const [[x, y], from] = [await on(part, 0), await on(part, 0.8)];
		const [far, start] = [Math.hypot(from[0] - x, from[1] - y), Math.atan2(from[1] - y, from[0] - x)];
		await tab.mouse.move(...from);
		if (key) await tab.keyboard.down(key);
		await tab.mouse.down();
		for (let i = 1; i <= 6; i++) {
			const angle = start + ((degrees * Math.PI) / 180) * (i / 6);
			await tab.mouse.move(x + far * Math.cos(angle), y + far * Math.sin(angle));
		}
		if (!drop) return;
		await tab.mouse.up();
		if (key) await tab.keyboard.up(key);
		await page.settle();
	};
	const type = async (key, text) => {
		const field = tab.locator(`#settings [data-key="${key}"] input[type="text"]`);
		await field.scrollIntoViewIfNeeded();
		await field.click();
		await tab.keyboard.press("Control+a");
		await tab.keyboard.type(text);
		await tab.keyboard.press("Enter");
		await page.settle();
	};

	await check("a character has its parts in a list, and each is a line over the preview", async () => {
		equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
		await page.settle();
		await page.readZoom();
		await page.press("3D", "#tabs");
		await page.seek(1000);
		await tab.locator('#bin .tile[data-key="character:plain"]').click();
		await page.until(() => JSON.parse(editor.projectText()).scenes[0].tracks.overlay.length === 1, "the character", 20000);
		await page.settle();
		await page.press("3D", "#title");
		equal(await tab.locator("#pose .limb").count(), 0, "lines while the fold is closed");
		await page.press("Parts", "#settings");
		await tab.locator('#pose .limb[data-part="HandL"]').waitFor({ timeout: 20000 });
		equal(await tab.locator("#pose .limb").count(), 13, "lines");
		const names = await tab.locator('#settings select[aria-label="Part"] option:not([hidden])').allTextContents();
		equal(names.slice(0, 5).join(), "Head,Chest,Body,Right arm,Right forearm", "the first of the list");
		equal(await picked(), "Head", "the one that is picked at first");
		// It is seen from the front: its right arm is on the left, and hangs down.
		const [right, left] = [await on("ArmR", 0), await on("ArmL", 0)];
		if (!(right[0] < left[0] - 20)) throw Error(`the right arm is at ${right[0]}, the left one at ${left[0]}`);
		near(await wayOf("ArmR"), 90, 8, "the way of an arm that hangs down");
		await page.look("lines");
	});

	await check("an arm is picked in the list and turned by a number, as one step", async () => {
		await tab.locator('#settings select[aria-label="Part"]').selectOption({ label: "Right arm" });
		await page.until(() => document.querySelector('#pose .limb[data-part="ArmR"]')?.ariaPressed === "true", "the picked line");
		await type("part.ArmR.rotationZ", "-90");
		equal((await turnOf("ArmR")).join(), "0,0,-90", "its turns");
		near(Math.abs(await wayOf("ArmR")), 180, 8, "the way of the arm to the side");
		await page.look("number");
		await page.key("Control+z");
		equal((await turnOf("ArmR")).join(), "0,0,0", "after one undo");
	});

	await check("a drag over the preview picks a part and turns it as far as the pointer goes", async () => {
		const before = await wayOf("ArmL");
		const steps = (await page.report()).revision;
		await lead("ArmL", -70, { drop: false });
		near(turned(await wayOf("ArmL"), before), -70, 9, "the way of the arm while it is held");
		await page.look("held");
		await tab.mouse.up();
		await page.settle();
		equal(await picked(), "ArmL", "the picked part");
		near(turned(await wayOf("ArmL"), before), -70, 9, "the way of the arm");
		const now = await turnOf("ArmL");
		near(now[2], 70, 9, "its lean");
		equal(await tab.locator('#settings [data-key="part.ArmL.rotationZ"] input[type="text"]').inputValue(), String(Math.round(now[2] * 10) / 10), "the number in the panel");
		if ((await page.report()).revision === steps) throw Error("no step was made");
		await page.key("Control+z");
		equal((await turnOf("ArmL")).join(), "0,0,0", "after one undo");
		await page.press("Redo");
		equal((await turnOf("ArmL")).join(), now.join(), "after redo");
	});

	await check("with Shift a part comes to the front, and Escape leaves it as it was", async () => {
		await lead("ForearmR", 0);
		equal((await turnOf("ForearmR")).join(), "0,0,0", "after a press without a way");
		const from = await on("ForearmR", 0.6);
		await tab.keyboard.down("Shift");
		await page.drag(from, [from[0], from[1] - 60]);
		await tab.keyboard.up("Shift");
		const [x, y, z] = await turnOf("ForearmR");
		if (!(x < -15 && Math.abs(y) < 5 && Math.abs(z) < 5)) throw Error(`its turns are ${[x, y, z].join(" ")}`);
		await lead("LegR", 40, { drop: false });
		if (!(await turnOf("LegR")).some((turn) => Math.abs(turn) > 20)) throw Error("the leg does not go along");
		await tab.keyboard.press("Escape");
		await tab.mouse.up();
		await page.settle();
		equal((await turnOf("LegR")).join(), "0,0,0", "the leg after Escape");
	});

	await check("by keyboard: Tab goes to a part, the arrows turn it", async () => {
		await tab.locator('#pose .limb[data-part="Head"]').focus();
		const before = await wayOf("Head");
		for (let i = 0; i < 3; i++) {
			await tab.keyboard.press("ArrowRight");
			await page.settle();
		}
		near(turned(await wayOf("Head"), before), 15, 3, "the way of the head");
		equal(await picked(), "Head", "the picked part");
		equal(await tab.evaluate(() => document.activeElement?.dataset.part), "Head", "what has the keys");
		await tab.keyboard.press("ArrowDown");
		await page.settle();
		near((await turnOf("Head"))[0], 5, 2, "its tip");
		await tab.keyboard.press("Tab");
		equal(await tab.evaluate(() => document.activeElement?.dataset.part), "Chest", "the next one");
	});

	await check("with a keyframe the next drag makes another one at the playhead", async () => {
		await tab.locator('#settings select[aria-label="Part"]').selectOption({ label: "Left arm" });
		await page.settle();
		const was = Math.round((await turnOf("ArmL"))[2]);
		const mark = tab.locator('#settings [data-key="part.ArmL.rotationZ"] .mark');
		await mark.scrollIntoViewIfNeeded();
		await mark.click();
		await page.settle();
		equal(await keysOf("part.ArmL.rotationZ"), `0=${was}`, "the first keyframe");
		await page.seek(2000);
		await lead("ArmL", 50);
		const [, second] = (await keysOf("part.ArmL.rotationZ")).split(" ");
		if (!/^1000=/.test(second ?? "")) throw Error(`the keyframes are ${await keysOf("part.ArmL.rotationZ")}`);
		near(Number(second.split("=")[1]), was - 50, 10, "the second keyframe");
		// Between them the line stands between them.
		await page.seek(1500);
		await page.settle();
		await page.look("between");
		const ways = [];
		for (const at of [1000, 1500, 2000]) {
			await page.seek(at);
			await page.settle();
			ways.push(await wayOf("ArmL"));
		}
		near(turned(ways[1], ways[0]), turned(ways[2], ways[0]) / 2, 8, "half of the way");
	});

	await check("a hand takes hold of the head, and lets go again", async () => {
		const choose = async (key, label) => {
			const list = tab.locator(`#settings [data-key="${key}"] select`);
			await list.scrollIntoViewIfNeeded();
			await list.selectOption({ label });
			await page.settle();
		};
		await choose("part", "Right hand");
		const [hung, was] = [await on("HandR", 0), await turnOf("ArmR")];
		const things = await tab.locator('#settings [data-key="hold:HandR"] option:not([hidden])').allTextContents();
		equal(things.filter((name) => ["Nothing", "Head", "Left hand", "Right arm", "Right forearm", "Right hand"].includes(name)).sort().join(), "Head,Left hand,Nothing", "what it can hold, without its own arm");
		await choose("hold:HandR", "Head");
		await page.until(() => JSON.parse(editor.projectText()).scenes[0].tracks.overlay[0].elements[0].params["hold.HandR.object"] === "Head", "the hold", 10000).catch(async (error) => {
			throw Error(`${error.message}. The page says "${await tab.textContent("#note")}"`);
		});
		await page.wait(400);
		const [hand, neck] = [await on("HandR", 0), await on("Head", 0)];
		if (!(hand[1] < hung[1] - 40)) throw Error(`the hand is at ${hand}, and hung at ${hung}`);
		if (Math.hypot(hand[0] - neck[0], hand[1] - neck[1]) > 80) throw Error(`the hand is at ${hand}, the neck at ${neck}`);
		equal((await turnOf("ArmR")).join(), was.join(), "the turns of the arm itself");
		equal(await tab.locator('#pose .limb[data-part="ArmR"]').count(), 0, "the line of the arm, which goes with the hand");
		await page.look("holds");
		await choose("part", "Right arm");
		if (!(await tab.locator("#settings").textContent()).includes("pick the hand and let go")) throw Error("nothing says why the arm can't be posed");
		await page.key("Control+z");
		equal((await one()).params["hold.HandR.object"] ?? "", "", "after one undo");
		await page.press("Redo");
		equal((await one()).params["hold.HandR.object"], "Head", "after redo");
		await choose("part", "Right hand");
		await choose("hold:HandR", "Nothing");
		equal((await one()).params["hold.HandR.object"], "", "after it let go");
		const back = await on("HandR", 0);
		near(back[0], hung[0], 2, "the place of the hand, across,");
		near(back[1], hung[1], 2, "the place of the hand, down,");
	});

	await check("beside its lines the character is moved as before, and with the fold closed it has its handles", async () => {
		const [x, y] = [await on("Head", 0), await on("ArmR", 0)].reduce(([ax, ay], [bx, by]) => [(ax + bx) / 2, Math.max(ay, by) + 25]);
		const before = (await one()).params["transform.positionX"] ?? 0;
		await page.drag([x, y], [x + 60, y]);
		await page.settle();
		if (!((await one()).params["transform.positionX"] > before + 50)) throw Error(`it is at ${(await one()).params["transform.positionX"]}, from ${before}`);
		await page.key("Control+z");
		await page.press("Parts", "#settings");
		await page.wait(300);
		equal(await tab.locator("#pose").isVisible(), false, "the lines");
		await page.press("Parts", "#settings");
		await tab.locator('#pose .limb[data-part="HandL"]').waitFor();
	});

	await check("in both languages, in a narrow and a wide window", async () => {
		await page.pictures("panel", "#settings", async () => {
			const { x, y, height } = await page.clip("Plain mannequin");
			await page.click(x + 20, y + height / 2);
			await page.wait(400);
			await tab.locator('#settings [data-key="part"]').scrollIntoViewIfNeeded();
		});
	});

	await check("no errors in the tab", () => page.noErrors());
	await page.close();
}
