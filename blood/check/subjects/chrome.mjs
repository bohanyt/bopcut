// What the page lays out itself (web/chrome.js): the toolbar, the row at the bottom, a menu and a
// dialog, with what a screen reader, the keyboard and an input method get from them.
import { equal, sameColor } from "../lib/checks.mjs";
import { FILM, MENU, MENUS, TITLES } from "../lib/page.mjs";

/** Arabic, Hindi and an emoji that is five code points. */
const SCRIPTS = "مرحبا नमस्ते 👩‍👩‍👧";
/** Roles a person can act on, as the accessibility tree has them. */
const CONTROLS = ["button", "textbox", "menuitem", "switch", "checkbox"];
/** The grounds behind a label of the dialog and behind its field, from editor/theme.blood. */
const FIELD = "#23262c";
const PANEL = "#1e2025";

/** What a screen reader gets: the controls, those without a name, and the roles there are. */
async function readAloud(tab) {
	const session = await tab.context().newCDPSession(tab);
	const { nodes } = await session.send("Accessibility.getFullAXTree");
	await session.detach();
	const live = nodes.filter((node) => !node.ignored);
	const controls = live.filter((node) => CONTROLS.includes(node.role?.value));
	const nameless = controls.filter((node) => !node.name?.value?.trim());
	if (nameless.length)
		throw Error(`${nameless.length} controls without a name`);
	const named = (role) =>
		live.find((node) => node.role?.value === role)?.name?.value;
	const off = controls.filter((node) =>
		node.properties?.some(
			(property) => property.name === "disabled" && property.value.value,
		),
	);
	return { count: controls.length, off: off.length, named };
}

/** The box around the commands of the open menu. */
const menuBox = (tab) =>
	tab.evaluate((menus) => {
		const boxes = [...document.querySelectorAll(menus)]
			.flatMap((root) => [...root.querySelectorAll("button")])
			.map((button) => button.getBoundingClientRect());
		if (!boxes.length) return null;
		return {
			left: Math.min(...boxes.map((box) => box.left)),
			right: Math.max(...boxes.map((box) => box.right)),
			top: Math.min(...boxes.map((box) => box.top)),
			bottom: Math.max(...boxes.map((box) => box.bottom)),
		};
	}, MENUS);

/**
 * Marks the element `find` answers, and answers its box. With `ground`, a plain element of the
 * browser with the same text and style is put over it first.
 */
const mark = (tab, find, ground) =>
	tab.evaluate(
		([find, ground]) => {
			document.getElementById("reference")?.remove();
			const real = new Function(`return (${find})()`)();
			if (!real) throw Error("nothing to compare");
			real.style.caretColor = "transparent";
			if (real.value !== undefined)
				real.setSelectionRange(real.value.length, real.value.length);
			const box = real.getBoundingClientRect();
			if (ground) {
				const copy = document.createElement(real.tagName);
				const style = getComputedStyle(real);
				copy.id = "reference";
				if (real.value === undefined) copy.textContent = real.textContent;
				else copy.value = real.value;
				copy.dir = real.dir;
				Object.assign(copy.style, {
					all: "initial",
					position: "fixed",
					zIndex: 2147483647,
					left: `${box.left}px`,
					top: `${box.top}px`,
					width: `${box.width}px`,
					height: `${box.height}px`,
					boxSizing: "border-box",
					font: style.font,
					lineHeight: style.lineHeight,
					color: style.color,
					padding: style.padding,
					textAlign: style.textAlign,
					direction: style.direction,
					unicodeBidi: style.unicodeBidi,
					whiteSpace: style.whiteSpace,
					overflow: "hidden",
					textOverflow: style.textOverflow,
					display: real.value === undefined ? "block" : "inline-block",
					background: ground,
					caretColor: "transparent",
				});
				// A dialog of the page is above everything outside it.
				(real.closest("dialog") ?? document.body).append(copy);
			}
			// Without the round corners of the ground.
			return {
				x: Math.ceil(box.left) + 3,
				y: Math.ceil(box.top) + 1,
				width: Math.floor(box.width) - 6,
				height: Math.floor(box.height) - 2,
			};
		},
		[String(find), ground],
	);

export default async function (page, check) {
	const { tab } = page;
	const clips = async () => (await page.report()).clips;
	const focused = () =>
		tab.evaluate(() => {
			const at = document.activeElement;
			return at?.ariaLabel ?? at?.textContent ?? "";
		});
	const tabTo = async (wanted) => {
		for (let presses = 1; presses <= 90; presses++) {
			await tab.keyboard.press("Tab");
			if (wanted(await focused())) return presses;
		}
		throw Error(`Tab never got there; it ended at "${await focused()}"`);
	};
	const askName = async () => {
		await page.chooseInMenu(60, "Rename track", TITLES);
		await page.until(
			() => document.activeElement?.ariaLabel === "Track name",
			"the field of the dialog",
		);
	};
	const trackName = () =>
		tab.evaluate(
			() => JSON.parse(editor.projectText()).scenes[0].tracks.overlay[0].name,
		);
	/** How far the real element is from the browser's own drawing of the same text. */
	const likeTheBrowser = async (name, find, ground) => {
		await page.look(name, await mark(tab, find));
		await page.look(`${name}-browser`, await mark(tab, find, ground));
		await tab.evaluate(() => document.getElementById("reference").remove());
		const { average, off } = await page.difference(
			name,
			`${name}-browser`,
		);
		if (average > 0.5 || off > 0.5)
			throw Error(`${name}: average ${average.toFixed(2)}%, ${off.toFixed(2)}% off`);
		return `${name} ${average.toFixed(2)}%`;
	};

	await check("the toolbar splits and takes it back", async () => {
		await page.seek(4000);
		await page.click((await page.clip("Stream start")).x + 30, FILM);
		await page.press("Split");
		// The music under it is cut too.
		equal(await clips(), 12, "clips after Split");
		await page.press("Undo");
		equal(await clips(), 10, "clips after Undo");
		await page.key("Escape");
		const { count, off } = await readAloud(tab);
		return `${count} controls with a name, ${off} of them switched off`;
	});
	await check(
		"a menu lies over the preview and over the timeline",
		async () => {
			// So low that the menu of a clip has to go up, and just high enough that it stays under the head.
			const low = 783;
			await tab.setViewportSize({ width: 1100, height: low });
			await page.wait(300);
			const clip = await page.clip("Stream start");
			await page.openMenu(clip.x + 30, clip.y + 10);
			const box = await menuBox(tab);
			if (!box) throw Error("no menu");
			const preview = await tab.evaluate(() =>
				document.getElementById("preview").getBoundingClientRect().toJSON(),
			);
			const pixel = await page.look("menu-over");
			const x = (box.left + box.right) / 2;
			if (!(box.top - 2 < preview.bottom - 4 && box.top - 2 > preview.top))
				throw Error(`the menu starts at ${box.top}, the preview ends at ${preview.bottom}`);
			if (!(box.top >= 0 && box.bottom <= low))
				throw Error(`the menu is at ${box.top} to ${box.bottom} in a window of ${low}`);
			if (!(box.bottom + 2 > clip.y))
				throw Error(`the menu ends at ${box.bottom}, the clip starts at ${clip.y}`);
			sameColor(await pixel(x, box.top - 2), MENU, "over the preview");
			sameColor(await pixel(x, box.bottom + 2), MENU, "over the timeline");
			const { count, named } = await readAloud(tab);
			await page.key("Escape");
			equal(await menuBox(tab), null, "menu after Escape");
			await tab.setViewportSize({ width: 1100, height: 720 });
			await page.wait(300);
			return `${count} controls with a name, as a menu: ${named("menu") ?? "no"}`;
		},
	);
	await check("keys alone delete and rename a clip", async () => {
		const isClip = (says) => says.startsWith("Boss fight, ");
		const presses = await tabTo(isClip);
		await tab.keyboard.press("Enter");
		await tab.keyboard.press("Delete");
		await page.wait();
		equal(await clips(), 9, "clips after Delete");
		await tab.keyboard.press("Control+z");
		await page.wait();
		equal(await clips(), 10, "clips after undo");
		await tabTo(isClip);
		await tab.keyboard.press("Enter");
		await page.wait();
		const more = await tabTo((says) => says === "Clip name");
		await tab.keyboard.press("Control+a");
		await tab.keyboard.type("Fight");
		await page.wait(250);
		await page.clip("Fight");
		await page.key("Escape");
		return `Tab ${presses} times to the clip, ${more} more to its name`;
	});
	await check("S and Delete typed in a name are letters, not commands", async () => {
		await page.seek(4000);
		await page.click((await page.clip("Stream start")).x + 30, FILM);
		await tab.locator('input[aria-label="Clip name"]').focus();
		await tab.keyboard.press("End");
		await tab.keyboard.type("s");
		await tab.keyboard.press("Delete");
		await page.wait(250);
		equal(await clips(), 10, "clips");
		await page.clip("Stream starts");
		await page.key("Escape");
		await page.key("Control+z");
		await page.clip("Stream start");
	});
	await check(
		"a dialog takes a composition and names the track",
		async () => {
			await askName();
			await page.look("dialog");
			const { count, named } = await readAloud(tab);
			await tab.keyboard.press("Control+a");
			const session = await tab.context().newCDPSession(tab);
			for (const text of ["に", "にほ", "にほん"])
				await session.send("Input.imeSetComposition", {
					text,
					selectionStart: text.length,
					selectionEnd: text.length,
				});
			await session.send("Input.insertText", { text: "日本" });
			await session.detach();
			await page.wait(250);
			equal(
				await tab.evaluate(() => document.activeElement.value),
				"日本",
				"field",
			);
			await page.key("Enter");
			equal(await trackName(), "日本", "name of the track");
			await page.key("Control+z");
			equal(await trackName(), "Titles", "name after undo");
			return `${count} controls with a name, as a dialog: ${named("dialog") ?? "no"}`;
		},
	);
	await check("two presses on the head of a track ask for its name", async () => {
		await tab.mouse.dblclick(40, TITLES);
		await page.wait(250);
		equal(await tab.evaluate(() => document.activeElement.value), "Titles", "the field");
		await page.key("Escape");
	});
	await check("Escape and Cancel leave the name alone", async () => {
		await askName();
		await tab.keyboard.type("x");
		await page.key("Escape");
		equal(await trackName(), "Titles", "name after Escape");
		await askName();
		await tab.keyboard.type("x");
		await page.press("Cancel");
		equal(await trackName(), "Titles", "name after Cancel");
		// Nothing behind the dialog was done by a key.
		equal(await clips(), 10, "clips");
	});
	await check(
		"Arabic, Hindi and emoji look as the browser draws them",
		async () => {
			await askName();
			await tab.keyboard.press("Control+a");
			await tab.keyboard.insertText(SCRIPTS);
			await page.wait(250);
			await page.key("Enter");
			equal(await trackName(), SCRIPTS, "name of the track");
			await askName();
			await page.look("scripts");
			const field = await likeTheBrowser(
				"field",
				() => document.activeElement,
				FIELD,
			);
			const label = await likeTheBrowser(
				"label",
				() => document.getElementById("dialog-title"),
				PANEL,
			);
			await page.key("Escape");
			return `${field}, ${label} away from a plain element`;
		},
	);
}
