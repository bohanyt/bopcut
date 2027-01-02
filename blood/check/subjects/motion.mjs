// The Animation and Effects tabs with the answers of their packages (blood/animation, blood/looks), by a
// person's hand: beside the preview for the selected clip, and the tiles of the bin.
import { equal } from "../lib/checks.mjs";
import { FILM } from "../lib/page.mjs";
import { WINDOWS } from "../lib/windows.mjs";

export const seconds = 300;

export default async function (page, check) {
	const { tab } = page;
	const one = (id) =>
		tab.evaluate((id) => {
			const { overlay, main, audio } = JSON.parse(editor.projectText()).scenes[0].tracks;
			return [...overlay, main, ...audio].flatMap((row) => row.elements).find((clip) => clip.id === id);
		}, id);
	const note = () => tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
	const select = async (name) => {
		const box = await page.clip(name);
		await page.click(box.x + box.width / 2, box.y + box.height / 2);
	};
	const settle = async (style, lang = "en") => {
		await tab.evaluate(
			(text) => editor.send({ kind: "settings", text }),
			JSON.stringify({ style, lang, upper: 0, bin: 0, settings: 0, given: [], taken: [] }),
		);
		await page.wait(250);
	};
	/** The parts that go out of a panel at its right. */
	const wide = () =>
		tab.evaluate(() =>
			[...document.querySelectorAll(".panel")].flatMap((panel) => {
				const { right } = panel.getBoundingClientRect();
				return [...panel.querySelectorAll("*")]
					.filter((one) => one.offsetParent && one.getBoundingClientRect().right > right + 0.5)
					.map((one) => one.ariaLabel || one.textContent || one.className);
			}),
		);

	await check("a clip comes in with an animation that is chosen", async () => {
		await select("Reaction");
		await page.press("Animation", "#title");
		await tab.locator('#settings select[aria-label="In"]').selectOption("fade");
		await page.wait();
		equal((await one("c4")).params["animation.in"], "fade", `how it comes (${await note()})`);
		equal(await tab.locator('#settings input[type="range"][aria-label="In duration"]').count(), 1, "the slider for how long");
		await page.look("animation");
	});

	await check("what moves by itself is turned into keyframes", async () => {
		await tab.locator('#settings select[aria-label="While it shows"]').selectOption("float");
		await page.wait();
		await page.look("bake");
		await page.press("Turn into keyframes", "#settings");
		const made = (await one("c4")).animations;
		if (!/keyframes|keys/.test(JSON.stringify(made ?? ""))) throw Error(`no keyframes: ${JSON.stringify(made).slice(0, 200)} (${await note()})`);
		equal(await tab.locator('#settings select[aria-label="While it shows"]').inputValue(), "none", "the loop");
		equal(await page.offers("Turn into keyframes"), false, "the button is still there");
		await page.key("Control+z");
		equal(await tab.locator('#settings select[aria-label="While it shows"]').inputValue(), "float", "the loop after undo");
		await page.key("Control+z");
	});

	/** Where the middle of these clips stands in the picture at each of these times, in thousandths of it. */
	const ways = async (times, ...ids) => {
		const all = [];
		for (const at of times) {
			await page.seek(at);
			all.push(await tab.evaluate(async (ids) => {
				const { placeOf } = await import("./placed.js");
				return ids.map((id) => placeOf(id)?.at(0.5, 0.5).map((part) => Math.round(part * 1000)));
			}, ids));
		}
		return ids.map((_, i) => all.map((one) => one[i]));
	};
	const isNear = (one, other, by) => one.flat().every((n, i) => Math.abs(n - other.flat()[i]) <= by);
	const message = (name, fields) => tab.evaluate(async ([name, fields]) => (await import("./projects.js")).post(name, fields), [name, fields]);

	await check("sway, wiggle, spring and follow turn into keyframes that play the same, and back", async () => {
		const TIMES = [12100, 12400, 12700, 13000, 13300];
		const cases = [
			["sway", "Reaction", "c4", [["animation.sway", { clip: "c4", set: "x", amount: 200, seconds: 1.3 }]]],
			["wiggle", "Reaction", "c4", [["animation.wiggle", { clip: "c4", set: "x", amount: 200 }]]],
			["spring", "Reaction", "c4", [["animation.keys", { clip: "c4", set: "x", keys: [[1, -500], [1.5, 0]] }], ["animation.spring", { clip: "c4", set: "x" }]]],
			["follow", "Sticker", "c7", [["animation.keys", { clip: "c4", set: "x", keys: [[1, -500], [2.3, 300]] }]]],
		];
		for (const [name, label, id, messages] of cases) {
			const before = JSON.stringify(await one(id));
			for (const [does, fields] of messages) await message(does, fields);
			await select(label);
			await page.press("Animation", "#title");
			if (name === "follow") {
				if (!(await tab.locator('#settings select[aria-label="Follow"]').isVisible())) await page.press("Follow, motion blur", "#settings");
				await tab.locator('#settings select[aria-label="Follow"]').selectOption({ label: "Reaction" });
				await page.wait();
			}
			const [moves] = await ways(TIMES, id);
			if (new Set(moves.map(([x]) => x)).size < 3) throw Error(`${name} does not move: ${JSON.stringify(moves)} (${await note()})`);
			const ruled = JSON.stringify(await one(id));
			await page.press("Turn into keyframes", "#settings");
			const baked = JSON.stringify(await one(id));
			if (baked === ruled) throw Error(`${name}: nothing was turned (${await note()})`);
			equal(await page.offers("Turn into keyframes"), false, `${name}: the button is still there`);
			const [after] = await ways(TIMES, id);
			if (!isNear(moves, after, 3)) throw Error(`${name} plays another way: ${JSON.stringify(moves)}, then ${JSON.stringify(after)}`);
			await page.look(`baked-${name}`);
			await page.key("Control+z");
			equal(JSON.stringify(await one(id)), ruled, `${name} after undo`);
			for (let i = 0; i < messages.length + (name === "follow" ? 1 : 0); i++) await page.key("Control+z");
			equal(JSON.stringify(await one(id)), before, `${name}: the clip as it was`);
		}
	});

	await check("a clip that goes with another one goes along when that is moved by hand", async () => {
		await page.seek(12600);
		const attached = async () => JSON.stringify((await one("c7")).attachedTo ?? null);
		const stand = async () => (await ways([12600], "c4", "c7")).map(([at]) => at);
		const [c4, c7] = await stand();
		await select("Sticker");
		await page.press("Transform", "#title");
		const goesWith = tab.locator('#settings select[aria-label="Goes with"]');
		await goesWith.scrollIntoViewIfNeeded();
		await goesWith.selectOption({ label: "Reaction" });
		await page.wait();
		if (!(await attached()).includes("c4")) throw Error(`it goes with ${await attached()} (${await note()})`);
		equal(JSON.stringify(await stand()), JSON.stringify([c4, c7]), "where they stand");
		await page.look("goes-with");
		/** Moves the clip below: by its numbers, as without a graphics card there is no box to pull (that is in film.mjs). */
		const pull = async () => {
			await select("Reaction");
			await page.press("Transform", "#title");
			for (const [name, far] of [["Position X", "300"], ["Position Y", "200"]]) {
				const field = tab.locator(`#settings input[type="text"][aria-label="${name}"]`);
				await field.scrollIntoViewIfNeeded();
				await field.click();
				await tab.keyboard.type(far);
				await tab.keyboard.press("Enter");
				await page.wait();
			}
			const [leader, own] = await stand();
			return [leader[0] - c4[0], leader[1] - c4[1], own[0] - c7[0], own[1] - c7[1]];
		};
		const [right, down, ownRight, ownDown] = await pull();
		if (right < 100 || down < 100) throw Error(`the clip was not moved: ${right}, ${down} (${await note()})`);
		if (Math.abs(right - ownRight) > 1 || Math.abs(down - ownDown) > 1) throw Error(`it went ${ownRight}, ${ownDown}, and the other ${right}, ${down}`);
		await page.look("went-along");
		for (let i = 0; i < 2; i++) await page.key("Control+z");
		equal(JSON.stringify(await stand()), JSON.stringify([c4, c7]), "both after undo");
		// Let go in the menu, it stays where it is.
		const titles = await page.clip("Sticker");
		const menu = (name) => page.chooseInMenu(titles.x + titles.width / 2, name, titles.y + titles.height / 2);
		await menu("Detach");
		equal(await attached(), "null", `after Detach (${await note()})`);
		const alone = await pull();
		if (alone[0] < 100 || alone[2] || alone[3]) throw Error(`after Detach: ${alone}`);
		for (let i = 0; i < 2; i++) await page.key("Control+z");
		await menu("Attach to…");
		await page.look("attach-menu");
		await page.press("Reaction", "#menu");
		if (!(await attached()).includes("c4")) throw Error(`from the menu it goes with ${await attached()} (${await note()})`);
		for (let i = 0; i < 3; i++) await page.key("Control+z");
		equal(await attached(), "null", "after undo");
	});

	await check("where a clip loses the point it stays by is marked on it and listed, and can be picked again there", async () => {
		const points = Array.from({ length: 16 }, (_, i) => (i > 4 && i < 11 ? [12 + i / 10] : [12 + i / 10, 0.2 + i / 50, 0.5]));
		await message("place.follow", { clip: "c7", video: "c4", on: true, points, sizes: { m4: [1920, 1080] } });
		if (!(await one("c7")).attachedTo?.offset) throw Error(`it stays by no point (${await note()})`);
		if (!/its point is lost/.test((await page.clip("Sticker")).says)) throw Error(`the clip says ${(await page.clip("Sticker")).says}`);
		await page.seek(12100);
		await select("Sticker");
		await page.press("Transform", "#title");
		await page.press("Not seen 0:12.4 to 0:13.1", "#settings");
		equal(Math.round((await page.report()).playhead / 12000), 124, "the playhead, in tenths of a second");
		const again = tab.locator('#settings [data-key="pointAgain"]');
		equal((await again.textContent()).trim(), "Click it again, from where it was lost", "what can be done there");
		await again.scrollIntoViewIfNeeded();
		await page.look("point-lost");
		await page.seek(13300);
		equal((await again.textContent()).trim(), "Click it again, from here on", "what can be done later");
		await page.key("Control+z");
		equal((await one("c7")).attachedTo, undefined, "after undo");
	});

	await check("a keyframe is set at the playhead, and found again", async () => {
		await page.seek(12000);
		await select("Reaction");
		await page.press("Animation", "#title");
		const at = (await page.report()).playhead;
		const mark = tab.locator('#settings [data-key="scale"] .mark');
		equal(await mark.getAttribute("aria-pressed"), "false", "the mark before");
		await mark.click();
		await page.wait();
		equal(await mark.getAttribute("aria-pressed"), "true", `the mark (${await note()})`);
		await page.seek(14000);
		equal(await mark.getAttribute("aria-pressed"), "false", "the mark at another time");
		await page.press("Previous keyframe", "#settings");
		equal((await page.report()).playhead, at, "the playhead at the keyframe");
		await page.look("keyframe");
	});

	await check("a curve shaped by hand is kept beside the ready ones, used again and taken away", async () => {
		const mark = tab.locator('#settings [data-key="scale"] .mark');
		await page.seek(14000);
		// Another size there: between two equal ones there is no way to shape.
		const size = tab.locator('#settings [data-key="scale"] input[role="spinbutton"]');
		await size.fill("150");
		await size.press("Enter");
		await page.wait();
		equal(await mark.getAttribute("aria-pressed"), "true", `the second keyframe (${await note()})`);
		await page.press("Previous keyframe", "#settings");
		const graph = tab.locator("#settings .easing .graph");
		if (!(await graph.isVisible())) await tab.locator("#settings button.more", { hasText: "More keyframes" }).click();
		const own = tab.locator('#settings .easing [data-way*=" "]');
		const linear = tab.locator('#settings .easing [data-way="linear"]');
		const keep = tab.locator("#settings .easing .keep");
		const count = async (wanted, when) => {
			for (let i = 0; i < 40 && (await own.count()) !== wanted; i++) await page.wait(50);
			equal(await own.count(), wanted, `curves of the person ${when} (${await note()})`);
		};
		await linear.click();
		await page.wait();
		equal(await keep.isVisible(), false, "the button to keep a ready one");
		await graph.locator("circle").first().focus();
		for (let i = 0; i < 10; i++) await page.key("ArrowUp");
		equal(await keep.isVisible(), true, "the button to keep this one");
		await page.look("curve-by-hand");
		await keep.click();
		await count(1, "after it was kept");
		equal((await own.textContent()).trim(), "Yours 1", "its name");
		equal(await own.getAttribute("aria-pressed"), "true", "it is the one of this keyframe");
		equal(await keep.isVisible(), false, "the button once it is kept");
		await linear.click();
		await page.wait();
		equal(await own.getAttribute("aria-pressed"), "false", "after another one was pressed");
		await own.click();
		await page.wait();
		equal(await own.getAttribute("aria-pressed"), "true", "after it was pressed");
		await page.look("curve-kept");
		await page.key("Control+z");
		equal(`${await own.count()}, ${await linear.getAttribute("aria-pressed")}`, "1, true", "it stays when the project goes a step back");
		await settle("plain", "id");
		equal((await own.textContent()).trim(), "Punyamu 1", "its name in Indonesian");
		equal(await keep.getAttribute("aria-label"), "Simpan kurva ini", "the button in Indonesian");
		await page.look("curve-kept-id");
		await settle("plain");
		await own.click();
		await page.wait();
		await own.focus();
		await page.key("Delete");
		await count(0, "after Delete");
		equal(!!(await one("c4")), true, "the clip is still there");
		// Its keyframe has it still, so it can be kept again.
		await keep.click();
		await count(1, "after it was kept again");
		await own.hover();
		await own.locator(".away").click();
		await count(0, "after the press on its cross");
		equal(await tab.locator("#gone-line span").textContent(), "Curve deleted. Kept for 30 days.", "the line that offers it back");
		await page.key("Control+z");
		await count(1, "after Ctrl+Z");
		await own.hover();
		await own.locator(".away").click();
		await count(0, "after the cross once more");
	});

	await check("a filter and an effect are put on from the bin", async () => {
		await page.press("Effects", "#tabs");
		await tab.locator('#bin .panel input[type="search"]').fill("blur");
		await page.look("search");
		const blur = tab.locator('#bin .tile[data-key="effect:blur"]');
		await blur.locator(".face").hover();
		await blur.locator(".add").click();
		await page.wait();
		equal((await one("c4")).effects?.length, 1, `effects of the selected clip (${await note()})`);
		// A press anywhere on it does the same, and the second of a double press does nothing more.
		await page.key("Control+z");
		equal((await one("c4")).effects?.length ?? 0, 0, "effects after undo");
		await blur.locator(".face").dblclick();
		await page.wait();
		equal((await one("c4")).effects?.length, 1, `effects after a double press (${await note()})`);
		await tab.locator('#bin .panel input[type="search"]').fill("");
		// Let go over a clip that is not selected.
		const surface = await tab.locator("#surface").boundingBox();
		const other = await page.clip("Opening");
		await tab.locator('#bin .tile[data-key="look:warm"]').dragTo(tab.locator("#surface"), {
			targetPosition: { x: other.x + other.width / 2 - surface.x, y: FILM - surface.y },
		});
		await page.wait(250);
		if (!(await one("c1")).effects?.length) throw Error(`no filter on the clip it was let go on (${await note()})`);
	});

	await check("its settings unfold beside the preview, and it is taken off there", async () => {
		await select("Reaction");
		await page.press("Effects", "#title");
		await page.press("Blur", "#settings");
		equal(await page.offers("Remove"), true, "Remove can be pressed");
		await page.look("effect");
		await page.press("Remove", "#settings");
		equal((await one("c4")).effects?.length ?? 0, 0, `effects (${await note()})`);
	});

	await check("both tabs in every style and size", async () => {
		for (const { style, lang, width, height, name } of WINDOWS) {
			await tab.setViewportSize({ width, height });
			await settle(style, lang);
			await select("Reaction");
			for (const feature of ["animation", "looks"]) {
				await tab.locator(`#title button[data-key="${feature}"]`).click();
				await page.wait(150);
				const out = await wide();
				if (out.length) throw Error(`${name} ${feature}: ${out.slice(0, 4).join(", ")}`);
				await page.look(`${name}-${feature}`);
			}
		}
		await tab.setViewportSize({ width: 1100, height: 720 });
		await settle("plain");
	});

	await check("the button for keyframes in both languages and sizes", async () => {
		await page.pictures("bake", "#settings", async (say) => {
			await page.settle();
			await select("Reaction");
			await page.press(say("Animation", "Animasi"), "#title");
			await tab.locator(`#settings select[aria-label="${say("While it shows", "Selama tampil")}"]`).selectOption("float");
			await page.wait();
			await tab.locator('#settings [data-key="bake"]').scrollIntoViewIfNeeded();
			await page.wait();
		});
	});
}
