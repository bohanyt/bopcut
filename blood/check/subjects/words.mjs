// The words a person reads, once in English and once in Indonesian: what is the same in both was not said in
// Indonesian yet. Names, and words that Indonesian editors say in English too, are listed here.
import { equal } from "../lib/checks.mjs";
import { FILES, SAMPLE } from "../lib/project.mjs";

export const seconds = 240;

/** These are said the same way: words of the trade, and names. */
const SAME = [
	...["Media", "Reset", "Volume", "Filter", "Chroma key", "LUT", "Preset", "Emoji", "Camera shake", "Motion blur", "Font"],
	...["Retro", "Noir", "VHS", "Blur", "Grain", "Glow", "Zoom", "Vignette", "Crossfade", "Flash", "Whip", "Cross zoom", "Glitch"],
	...["Auto", "Mask", "Edit", "File", "Myinstants", "Openverse", "Monster"],
	...["Export", "Import", "Opacity", "Layer", "Fade in", "Fade out", "Loudness"],
	// The styles of captions that come with the editor.
	...["Bold", "Outline", "Box", "Keyword", "Pop"],
	...["bopcut", "Premiere Pro", "After Effects", "DaVinci Resolve", "Filmora", "CapCut"],
];
/** Keys, and the mark for a keyframe of a setting that is said the same way. */
const isSame = (text) => /^(Ctrl\+|Alt\+|Del$)/.test(text) || SAME.includes(text.replace(/: keyframe$/, ""));
const NAMES = [
	...SAMPLE.scenes.flatMap(({ name, tracks: { overlay, main, audio } }) => [name, ...[...overlay, main, ...audio].flatMap((row) => [row.name, ...row.elements.map((one) => one.name)])]),
	...FILES.map(({ name }) => name),
	SAMPLE.metadata.name,
];

/** What can be read or heard in the page now. */
const read = () => {
	const all = new Set(editor.texts().map(({ text }) => text));
	const isSeen = (one) => one.checkVisibility?.({ visibilityProperty: true }) ?? true;
	for (const one of document.querySelectorAll("body *")) {
		if (one.closest("script, style, #access") || !isSeen(one)) continue;
		// The fonts are names.
		if (one.localName === "option" && /font/i.test(one.parentElement.ariaLabel ?? "")) continue;
		for (const node of one.childNodes) if (node.nodeType === Node.TEXT_NODE) all.add(node.textContent);
		for (const name of ["aria-label", "title", "placeholder"]) if (one.hasAttribute(name)) all.add(one.getAttribute(name));
	}
	return [...all].map((text) => text.replace(/\s+/g, " ").trim()).filter((text) => /\p{L}{3}/u.test(text));
};

export default async function (page, check) {
	const { tab } = page;
	const long = new Set();

	/** Every tab and menu a person comes by, in this language: `{ place: texts }`. */
	async function walk(lang) {
		await page.setStyle("capcut", lang);
		const found = {};
		const keep = async (place) => {
			found[place] = await tab.evaluate(read);
			for (const text of await tab.locator('#settings input[role="spinbutton"]').evaluateAll((all) => all.filter((one) => /[.,]\d\d/.test(one.value)).map((one) => `${one.ariaLabel} ${one.value}`))) long.add(`${place}: ${text}`);
		};
		const unfold = async (inside) => {
			for (let i = 0; i < 12; i++) {
				const shut = tab.locator(`${inside} button[aria-expanded="false"]:visible`).first();
				if (!(await shut.count())) return;
				await shut.click();
				await page.wait(80);
			}
		};
		const keys = (inside) => tab.locator(`${inside} button[data-key]`).evaluateAll((all) => all.map((one) => one.dataset.key));
		for (const key of await keys("#tabs")) {
			await tab.locator(`#tabs button[data-key="${key}"]`).click();
			await page.wait(200);
			await unfold("#bin");
			await keep(`bin ${key}`);
		}
		for (const name of ["Reaction", "Sticker", "Music"]) {
			const box = await page.clip(name);
			const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
			await page.click(x, y);
			for (const key of await keys("#title")) {
				await tab.locator(`#title button[data-key="${key}"]`).click();
				await page.wait(200);
				await unfold("#settings");
				await keep(`${name} ${key}`);
			}
			await page.openMenu(x, y);
			await keep(`menu of ${name}`);
			await page.key("Escape");
		}
		for (const key of ["menu", "gear"]) {
			await tab.locator(`#head button[data-key="${key}"]`).click();
			await page.wait(200);
			await keep(`header ${key}`);
			await page.key("Escape");
		}
		return found;
	}

	await check("nothing is left in English in Indonesian", async () => {
		const english = await walk("en");
		const indonesian = await walk("id");
		equal(Object.keys(indonesian).join(), Object.keys(english).join(), "places");
		await page.look("indonesian");
		// A file is told with how long it is.
		const isName = (text) => NAMES.includes(text.replace(/, \d+:\d\d$/, ""));
		const left = new Map();
		for (const [place, texts] of Object.entries(indonesian)) for (const text of texts) if (english[place].includes(text) && !isSame(text) && !isName(text) && !left.has(text)) left.set(text, place);
		if (left.size) throw Error([...left].map(([text, place]) => `"${text}" (${place})`).join(", "));
		return `${new Set(Object.values(indonesian).flat()).size} words and lines`;
	});

	await check("no number has more digits than a person reads", () => {
		if (long.size) throw Error([...long].join(", "));
	});
}
