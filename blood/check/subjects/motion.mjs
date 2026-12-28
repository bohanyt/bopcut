// The Animation and Effects tabs with the answers of their packages (blood/animation, blood/looks), by a
// person's hand: beside the preview for the selected clip, and the tiles of the bin.
import { equal } from "../lib/checks.mjs";
import { FILM } from "../lib/page.mjs";
import { WINDOWS } from "../lib/windows.mjs";

export const seconds = 180;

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

	await check("a keyframe is set at the playhead, and found again", async () => {
		await page.seek(12000);
		await select("Reaction");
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

	await check("a filter and an effect are put on from the bin", async () => {
		await page.press("Effects", "#tabs");
		await tab.locator('#bin input[type="search"]').fill("blur");
		await page.look("search");
		const blur = tab.locator('#bin .tile[data-key="effect:blur"]');
		await blur.locator(".face").hover();
		await blur.locator(".add").click();
		await page.wait();
		equal((await one("c4")).effects?.length, 1, `effects of the selected clip (${await note()})`);
		await tab.locator('#bin input[type="search"]').fill("");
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
		await settle("bopcut");
	});

	await check("the button for keyframes in both languages and sizes", async () => {
		await page.pictures("bake", "#settings", async (say) => {
			await page.settle();
			await select("Reaction");
			await page.press(say("Animation", "Animasi"), "#title");
			await tab.locator(`#settings select[aria-label="${say("While it shows", "Selama tampil")}"]`).selectOption("float");
			await page.wait();
			await tab.locator("#settings button", { hasText: say("Turn into keyframes", "Jadikan keyframe") }).scrollIntoViewIfNeeded();
			await page.wait();
		});
	});
}
