import { equal, sameColor } from "../lib/checks.mjs";
import { FILM, MAIN_FLOOR, MENU, MENUS } from "../lib/page.mjs";

/** On the second clip. */
const HERE = 330;

export default async function (page, check) {
	const { tab } = page;
	const clips = async () => (await page.report()).clips;
	/** The commands that can be chosen. */
	const names = () =>
		tab.evaluate(
			(menus) =>
				[...document.querySelectorAll(menus)]
					.flatMap((menu) => [...menu.querySelectorAll("button")])
					.filter((button) => button.ariaDisabled !== "true")
					.map(
						(button) =>
							button.ariaLabel ?? button.querySelector(".label").textContent,
					)
					.join(),
			MENUS,
		);
	const menuShows = async (name) => {
		// Under its last line, where nothing is marked.
		const [x, y] = await tab.evaluate(() => {
			const { left, right, bottom } = [...document.querySelectorAll("#menu button")].at(-1).getBoundingClientRect();
			return [(left + right) / 2, bottom + 2];
		});
		sameColor(await (await page.look(name))(x, y), MENU, "menu", 20);
	};

	await check(
		"a right click opens our own menu, and Escape closes it",
		async () => {
			await tab.evaluate(() =>
				addEventListener("contextmenu", (event) => {
					window.heldBack = event.defaultPrevented;
				}),
			);
			// Split works only where the playhead is.
			await page.seek(4000);
			await page.openMenu(HERE);
			equal(await tab.evaluate(() => heldBack), true, "browser menu held back");
			equal(
				await names(),
				"Split,Cut,Copy,Duplicate,Mute,Hide,Lock,Make a compound clip,Detach sound,Reduce noise,Separate voice,Speed,Reverse,Slow down here,Put in a 3D scene,Replace…,Show in Media,Follow the face…,Game and face…,Split into shots…,Fine trim,Attach to…,Rename,Delete",
				"menu",
			);
			await menuShows("open");
			await page.key("Escape");
			equal(await names(), "", "menu after Escape");
		},
	);
	await check("it splits and deletes; Ctrl+Z and Delete work", async () => {
		await page.chooseInMenu(HERE, "Split");
		equal(await clips(), 11, "clips after Split");
		await page.key("Control+z");
		equal(await clips(), 10, "clips after Ctrl+Z");
		await page.key("Control+Shift+z");
		equal(await clips(), 11, "clips after Ctrl+Shift+Z");
		await page.chooseInMenu(HERE, "Delete");
		equal(await clips(), 10, "clips after Delete");
		await page.key("Control+z");
		await page.click(HERE + 30, FILM);
		await page.key("Delete");
		equal(await clips(), 10, "clips after the Delete key");
		await page.key("Control+z");
		await page.key("Control+z");
		equal(await clips(), 10, "clips after two times undo");
	});
	await check(
		"Rename goes to the name field, which takes any letters",
		async () => {
			await page.chooseInMenu(HERE, "Rename");
			equal(
				await tab.evaluate(() => document.activeElement?.tagName),
				"INPUT",
				"focus",
			);
			await tab.keyboard.press("Control+a");
			await tab.keyboard.type("New name é 你好 end");
			await page.wait(250);
			equal(
				(await page.clip("New name é 你好 end")).says,
				"New name é 你好 end, 0:03.0 to 0:07.2",
				"clip",
			);
			await page.key("Escape");
			await page.press("Undo");
			await page.clip("Stream start");
		},
	);
	await check(
		"it is gone completely when the window changes its height",
		async () => {
			// Only shrinking ever left a menu behind.
			for (const height of [620, 760, 720]) {
				await page.openMenu(HERE);
				await menuShows("before");
				await tab.setViewportSize({ width: 1100, height });
				await page.wait(250);
				await page.key("Escape");
				await tab.setViewportSize({ width: 1100, height: 720 });
				await page.wait(250);
				await page.key("Escape");
				// Between the clips, where the menu was: the track and nothing else.
				const pixel = await page.look("after");
				sameColor(await pixel(466, FILM), MAIN_FLOOR, `after ${height}`);
			}
		},
	);
	await check("a menu that becomes another one while the pointer rests on a group opens nothing of the old one", async () => {
		await page.setStyle("capcut", "en");
		const clip = await page.clip("Stream start");
		await page.openMenu(clip.x + clip.width / 2, clip.y + clip.height / 2);
		await page.until(() => !!document.querySelector("#menu button[aria-haspopup=menu]"), "a menu with a group");
		await tab.mouse.move(5, 300);
		await page.wait(200);
		await tab.evaluate(() => {
			const group = document.querySelector("#menu button[aria-haspopup=menu]");
			group.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
			// The other one is there before the pointer rested long enough.
			const menu = document.getElementById("menu");
			menu.replaceChildren(...[...menu.children].map((line) => line.cloneNode(true)));
		});
		await page.wait(250);
		page.noErrors();
		await page.key("Escape");
		await page.setStyle("plain", "en");
	});
}
