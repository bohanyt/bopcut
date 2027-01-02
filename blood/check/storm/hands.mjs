// What random hands do in the page, each thing by the mouse, the keys and the page's own controls. One is `{ do, seed, tab }`:
// where exactly it goes follows from its seed and from what is on the screen then, so that a list with fewer of them still works.
import { join } from "node:path";
import { seeded } from "../random/seeded.mjs";
import { later } from "./world.mjs";

/** Keys with a tool behind them, in the plain style, and how often each is pressed compared to the others. */
const KEYS = [
	["s", 6], ["w", 2], ["Delete", 4], ["q", 2], ["e", 2], ["Shift+Q", 1], ["Shift+Delete", 1], ["i", 1], ["o", 1], ["Alt+x", 1],
	["Control+x", 2], ["Control+c", 3], ["Control+v", 5], ["Control+d", 3], ["Control+Shift+V", 1], ["Control+g", 1], ["Control+Shift+G", 1],
	["Alt+g", 2], ["Alt+Shift+G", 2], ["t", 2], ["m", 2], ["Shift+M", 1], ["u", 1], ["ArrowDown", 3], ["ArrowUp", 3], ["ArrowLeft", 2], ["ArrowRight", 2],
	["Shift+ArrowRight", 2], ["Shift+ArrowLeft", 1], ["Home", 1], ["End", 1], ["Alt+ArrowLeft", 3], ["Alt+ArrowRight", 3], ["Alt+Shift+ArrowLeft", 1], ["Alt+Shift+ArrowRight", 2],
	["=", 1], ["-", 1], ["Shift+Z", 1], ["n", 1], ["v", 1], ["Shift+N", 1], ["y", 1], ["Shift+U", 1], ["Control+a", 1], ["a", 1], ["]", 1], ["[", 1], ["Space", 1], ["Escape", 2], ["Control+s", 1],
].flatMap(([key, often]) => Array(often).fill(key));

/** Controls that lead out of the project, ask the system or the internet, or make a film. */
const NOT = /^(projects|proyek|export|ekspor|save frame|download|setup|projects page|back to|full screen|install|open project|new project|search|find|delete project|update|feedback|what takes space|read aloud|speak|connect|let an ai)|(link|youtube|website|google|folder|browse|search online|from the internet|as a file|3D)/i;

/** What moves and presses in a tab: the mouse, or a finger on a phone. It is called as Playwright's mouse; what a right click does is a long press. */
const fingers = new WeakMap();
const mouseOf = (tab) => fingers.get(tab) ?? tab.mouse;
async function useFinger(tab) {
	if (fingers.has(tab)) return;
	const wire = await tab.context().newCDPSession(tab);
	let at = [0, 0];
	let isDown = false;
	const to = (type) => wire.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: at[0], y: at[1] }] });
	const finger = {
		async move(x, y, { steps = 1 } = {}) {
			const from = at;
			for (let n = 1; n <= steps; n += 1) {
				at = [from[0] + ((x - from[0]) * n) / steps, from[1] + ((y - from[1]) * n) / steps];
				if (isDown) await to("touchMove");
			}
		},
		async down() {
			isDown = true;
			await to("touchStart");
		},
		async up() {
			if (isDown) await to("touchEnd");
			isDown = false;
		},
		async click(x, y, { button } = {}) {
			at = [x, y];
			await finger.down();
			if (button === "right") await later(700);
			await finger.up();
		},
		async dblclick(x, y) {
			await finger.click(x, y);
			await finger.click(x, y);
		},
		async wheel() {},
	};
	fingers.set(tab, finger);
}

const middle = ({ x, y, width, height }) => [x + width / 2, y + height / 2];

/** The clips that are in view: `{ x, y, width, height, name }`. */
const clipsOf = (tab) =>
	tab.evaluate(() => {
		const surface = document.getElementById("surface").getBoundingClientRect();
		return [...document.querySelectorAll("#access button")]
			.map((one) => ({ ...one.getBoundingClientRect().toJSON(), name: one.ariaLabel }))
			.filter(({ name, x, y, width, right, bottom }) => / to \d+:/.test(name) && width > 2 && x < surface.right && right > surface.left && y > surface.top && bottom < surface.bottom + 4);
	});

/** The controls of the page that could be pressed, the same order every time. Inside an open window only those of it. */
const controlsOf = (tab, inside) =>
	tab.evaluate(
		([inside, not]) => {
			const bad = new RegExp(not, "i");
			const over = [...document.querySelectorAll("dialog[open], #menu:not([hidden]), #tile-menu, [popover]")].filter((one) => one.checkVisibility() && (one.localName === "dialog" ? one.open : true)).at(-1);
			const root = inside ? document.querySelector(inside) : (over ?? document.body);
			window.stormFound = [...(root?.querySelectorAll("button, input, select, textarea, [role=tab], [role=menuitem], [role=switch], summary") ?? [])].filter((one) => {
				const words = (one.ariaLabel || one.querySelector(".label")?.textContent || one.textContent || one.placeholder || "").trim();
				if (one.closest("#access, #projects, #speak, #links") || one.matches("a, [type=file], [type=password], :disabled, [aria-disabled=true]") || !one.checkVisibility() || bad.test(words)) return false;
				return true;
			});
			return window.stormFound.map((one) => ({ what: one.localName, type: one.type ?? "", words: (one.ariaLabel || one.textContent || "").trim().slice(0, 40) }));
		},
		[inside, NOT.source],
	);

/** Brings one of them into view and answers its middle, or null when something lies over it. */
const placeOf = (tab, n) =>
	tab.evaluate((n) => {
		const one = window.stormFound[n];
		if (!one?.isConnected) return null;
		one.scrollIntoView({ block: "nearest", inline: "nearest" });
		const { x, y, width, height } = one.getBoundingClientRect();
		const at = [x + width / 2, y + height / 2];
		const there = document.elementFromPoint(...at);
		return there && (one.contains(there) || there.closest("label")?.contains(one) || there.contains(one)) ? [...at, width, height] : null;
	}, n);

/** Gives the keys to the timeline, as a press on it does. */
export const toEditor = async (tab) => {
	for (let i = 0; i < 3 && (await tab.evaluate(() => !!document.querySelector("dialog[open], #menu:not([hidden])"))); i += 1) await tab.keyboard.press("Escape");
	await tab.evaluate(() => {
		document.activeElement?.blur();
		document.getElementById("surface").focus();
	});
};
const frames = (tab, count = 2) => tab.evaluate(async (count) => { for (let i = 0; i < count; i++) await new Promise((done) => requestAnimationFrame(done)); }, count);

async function use(tab, random, list, n) {
	const at = await placeOf(tab, n);
	if (!at) return "";
	const [x, y, width] = at;
	const { what, type, words } = list[n];
	if (what === "select") {
		await tab.evaluate(
			([n, part]) => {
				const one = window.stormFound[n];
				const options = [...one.options].filter((option) => !option.disabled);
				if (!options.length) return;
				one.value = options[Math.floor(part * options.length)].value;
				for (const kind of ["input", "change"]) one.dispatchEvent(new Event(kind, { bubbles: true }));
			},
			[n, random()],
		);
	} else if (type === "range") {
		const to = x + (random() - 0.5) * width;
		await mouseOf(tab).move(x, y);
		await mouseOf(tab).down();
		await mouseOf(tab).move(to, y, { steps: 4 });
		await mouseOf(tab).up();
		if (random.below(3) === 0) await tab.keyboard.press(random.pick(["ArrowLeft", "ArrowRight"]));
	} else if (type === "text" || type === "number" || type === "search" || what === "textarea") {
		await mouseOf(tab).click(x, y);
		await tab.keyboard.press("Control+a");
		const numbers = type === "number" || random.below(3) === 0;
		await tab.keyboard.type(numbers ? String(random.below(400) / random.pick([1, 10]) - 20) : random.pick(["wait what", "ok", "Halo semua", "x", "one two three four"]));
		if (random.below(3)) await tab.keyboard.press(random.pick(["Enter", "Tab", "Escape"]));
	} else await mouseOf(tab).click(x, y);
	return `${what} "${words}"`;
}

export const HANDS = {
	async key({ tab, random }) {
		await toEditor(tab);
		const key = random.pick(KEYS);
		// Some are held.
		for (let n = /Arrow/.test(key) ? 1 + random.below(4) : 1; n > 0; n -= 1) await tab.keyboard.press(key);
		return key;
	},
	async press({ tab, random }) {
		const clips = await clipsOf(tab);
		if (!clips.length) return "";
		const clip = random.pick(clips);
		const held = random.below(4) === 0 ? random.pick(["Control", "Shift"]) : null;
		if (held) await tab.keyboard.down(held);
		await mouseOf(tab).click(clip.x + clip.width * (0.1 + 0.8 * random()), clip.y + clip.height / 2);
		if (held) await tab.keyboard.up(held);
		return clip.name;
	},
	async drag({ tab, random }) {
		const clips = await clipsOf(tab);
		if (!clips.length) return "";
		const clip = random.pick(clips);
		// By its middle, or by one of its ends.
		const part = random.pick([0.5, 0.5, 0.3, 0, 1]);
		const from = [clip.x + (part === 0 ? 2 : part === 1 ? clip.width - 2 : clip.width * part), clip.y + clip.height / 2];
		const alt = random.below(8) === 0;
		await mouseOf(tab).move(...from);
		if (alt) await tab.keyboard.down("Alt");
		await mouseOf(tab).down();
		await mouseOf(tab).move(from[0] + (random() - 0.5) * 300, from[1] + (part === 0 || part === 1 ? 0 : random.pick([0, 0, -40, 40, 90, -90])), { steps: 3 + random.below(5) });
		// Now and then it is given up, or a key comes in the middle of it.
		const during = random.below(12);
		if (during === 0) await tab.keyboard.press("Escape");
		if (during === 1) await tab.keyboard.press(random.pick(["Control+z", "s", "Delete"]));
		await mouseOf(tab).up();
		if (alt) await tab.keyboard.up("Alt");
		return `${clip.name} at ${part}`;
	},
	async menu({ tab, random }) {
		const clips = await clipsOf(tab);
		const at = clips.length && random.below(6) ? middle(random.pick(clips)) : [300 + random.below(700), 560 + random.below(150)];
		await mouseOf(tab).click(...at, { button: "right" });
		await frames(tab, 3);
		let said = "";
		for (let deep = 0; deep < 2; deep += 1) {
			if (!(await tab.evaluate(() => !!document.querySelector("#menu:not([hidden])")))) break;
			const list = await controlsOf(tab, "#menu");
			if (!list.length) break;
			said += ` ${await use(tab, random, list, random.below(list.length))}`;
			await frames(tab, 3);
		}
		return said.trim();
	},
	async control({ tab, random }) {
		const list = await controlsOf(tab);
		return list.length ? use(tab, random, list, random.below(list.length)) : "";
	},
	/** The settings of the clip that is selected. */
	async setting({ tab, random }) {
		const list = await controlsOf(tab, "#details");
		return list.length ? use(tab, random, list, random.below(list.length)) : "";
	},
	async seek({ tab, random }) {
		const clips = await clipsOf(tab);
		if (!clips.length) return "";
		const clip = random.pick(clips);
		const top = Math.min(...clips.map(({ y }) => y));
		await mouseOf(tab).click(clip.x + clip.width * random(), top - 20);
		return "";
	},
	/** Into a compound clip, or back out of one. */
	async inside({ tab, random }) {
		const ways = await controlsOf(tab, "#path");
		if (ways.length && random.below(2)) return use(tab, random, ways, random.below(ways.length));
		const clips = await clipsOf(tab);
		if (!clips.length) return "";
		const clip = random.pick(clips);
		await mouseOf(tab).dblclick(...middle(clip));
		return clip.name;
	},
	/** What is in the picture, moved with the mouse. */
	async picture({ tab, random }) {
		const box = await tab.evaluate(() => document.getElementById("preview")?.getBoundingClientRect().toJSON());
		if (!box?.width) return "";
		const from = [box.x + box.width * (0.2 + 0.6 * random()), box.y + box.height * (0.2 + 0.6 * random())];
		await mouseOf(tab).move(...from);
		await mouseOf(tab).down();
		await mouseOf(tab).move(from[0] + (random() - 0.5) * 120, from[1] + (random() - 0.5) * 90, { steps: 4 });
		await mouseOf(tab).up();
		return "";
	},
	/** A tile of the bin, or of the effects, onto the timeline. */
	async tile({ tab, random }) {
		const tiles = await tab.evaluate(() => [...document.querySelectorAll("[draggable=true]")].filter((one) => one.checkVisibility()).map((one) => one.getBoundingClientRect().toJSON()).filter(({ bottom, top }) => top > 0 && bottom < innerHeight));
		if (!tiles.length) return "";
		const clips = await clipsOf(tab);
		const from = middle(random.pick(tiles));
		const to = clips.length ? middle(random.pick(clips)) : [500, 620];
		await mouseOf(tab).move(...from);
		await mouseOf(tab).down();
		await mouseOf(tab).move(from[0] + 10, from[1] + 10, { steps: 3 });
		await mouseOf(tab).move(to[0] + random.below(200) - 60, to[1] + random.pick([0, 0, -40, 40]), { steps: 5 });
		await mouseOf(tab).up();
		return "";
	},
	/** What the menu of a file in the bin offers: another name, taken out of the project, used in another place. */
	async tileMenu({ tab, random }) {
		const tiles = await tab.evaluate(() => [...document.querySelectorAll("[draggable=true]")].filter((one) => one.checkVisibility()).map((one) => one.getBoundingClientRect().toJSON()).filter(({ bottom, top }) => top > 0 && bottom < innerHeight));
		if (!tiles.length) return "";
		await mouseOf(tab).click(...middle(random.pick(tiles)), { button: "right" });
		await frames(tab, 4);
		const list = await controlsOf(tab, "#tile-menu");
		return list.length ? use(tab, random, list, random.below(list.length)) : "";
	},
	/** A file of the computer is dropped on the timeline or the bin. */
	async file({ tab, random, world }) {
		const name = random.pick(["later.mp4", "extra.png", "boom.wav"]);
		const clips = await clipsOf(tab);
		const at = clips.length && random.below(3) ? middle(random.pick(clips)) : [150, 300];
		const wire = await tab.context().newCDPSession(tab);
		const data = { items: [], files: [join(world.files, name)], dragOperationsMask: 1 };
		for (const type of ["dragEnter", "dragOver", "drop"]) await wire.send("Input.dispatchDragEvent", { type, x: at[0], y: at[1], data });
		await wire.detach();
		return name;
	},
	/** A line is recorded, for a moment. */
	async record({ tab, random }) {
		await toEditor(tab);
		await tab.keyboard.press("Shift+R");
		await later(300);
		for (let n = 0; n < 2 + random.below(3); n += 1) {
			await tab.keyboard.press(random.pick(["Enter", "Shift+R", "Enter"]));
			await later(200 + random.below(900));
		}
		if (random.below(3) === 0) await tab.keyboard.press("Escape");
		return "";
	},
	async undo({ tab, random, count }) {
		await toEditor(tab);
		for (let n = count ?? 1 + random.below(random.pick([2, 4, 12])); n > 0; n -= 1) await tab.keyboard.press("Control+z");
		return "";
	},
	async redo({ tab, random, count }) {
		await toEditor(tab);
		for (let n = count ?? 1 + random.below(random.pick([2, 4, 12])); n > 0; n -= 1) await tab.keyboard.press(random.pick(["Control+y", "Control+Shift+Z"]));
		return "";
	},
	/** Many keys at once, and nobody waits for the picture in between. */
	async swift({ tab, random }) {
		await toEditor(tab);
		const keys = Array.from({ length: 4 + random.below(12) }, () => random.pick(["s", "Control+z", "Control+z", "Control+y", "Control+d", "Control+v", "Delete", "ArrowRight", "ArrowDown", "Alt+ArrowRight", "m", "Control+c"]));
		await Promise.all(keys.map((key) => tab.keyboard.press(key)));
		return keys.join(" ");
	},
	/** Undo or redo is held down. */
	async held({ tab, random }) {
		await toEditor(tab);
		const key = random.pick(["z", "z", "y"]);
		await tab.keyboard.down("Control");
		for (let n = 5 + random.below(20); n > 0; n -= 1) await tab.keyboard.down(key);
		await tab.keyboard.up(key);
		await tab.keyboard.up("Control");
		return key;
	},
	/** A clip is held for a while, as by somebody who thinks: others go on meanwhile. */
	async think({ tab, random }) {
		const clips = await clipsOf(tab);
		if (!clips.length) return "";
		const [x, y] = middle(random.pick(clips));
		await mouseOf(tab).move(x, y);
		await mouseOf(tab).down();
		for (let n = 3; n > 0; n -= 1) {
			await mouseOf(tab).move(x + (random() - 0.5) * 200, y + random.pick([0, 0, 30, -30]), { steps: 2 });
			await later(random.below(500));
		}
		await mouseOf(tab).up();
		return "";
	},
	/** Some words, or several lines of them, come from another program. */
	async paste({ tab, random }) {
		await toEditor(tab);
		await tab.evaluate((text) => navigator.clipboard.writeText(text), random.pick(["One line", "First line\nSecond line\n\nThird one", "1\n00:00:00,000 --> 00:00:01,500\nHello there\n\n2\n00:00:01,600 --> 00:00:03,000\nAgain\n"])).catch(() => {});
		await tab.keyboard.press("Control+v");
		return "";
	},
	/** The timeline is moved and zoomed with the wheel. */
	async wheel({ tab, random }) {
		const [clip] = await clipsOf(tab);
		await mouseOf(tab).move(...(clip ? middle(clip) : [500, 620]));
		const held = random.pick([null, "Control", "Shift", "Alt"]);
		if (held) await tab.keyboard.down(held);
		for (let n = 1 + random.below(4); n > 0; n -= 1) await mouseOf(tab).wheel(0, (random() - 0.5) * 600);
		if (held) await tab.keyboard.up(held);
		return held ?? "";
	},
	/** Something is pressed with a finger. */
	async touch({ tab, random }) {
		const clips = await clipsOf(tab);
		if (!clips.length) return "";
		const [x, y] = middle(random.pick(clips));
		const wire = await tab.context().newCDPSession(tab);
		const to = (type, points) => wire.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
		await to("touchStart", [[x, y]]);
		const how = random.pick(["tap", "swipe", "hold", "pinch"]);
		if (how === "hold") await later(700);
		if (how === "swipe" || how === "hold") for (let n = 1; n < 6; n += 1) await to("touchMove", [[x + n * 15 * (random() - 0.3), y]]);
		if (how === "pinch") {
			await to("touchStart", [[x, y], [x + 80, y]]);
			for (let n = 1; n < 5; n += 1) await to("touchMove", [[x - n * 5, y], [x + 80 + n * 10, y]]);
		}
		// Now and then the system takes the finger away.
		await to(random.below(5) ? "touchEnd" : "touchCancel", []);
		await wire.detach();
		return how;
	},
	async rest({ random }) {
		await later(random.pick([20, 200, 700, 1700]));
		return "";
	},
};

/** How often each of them comes. */
const OFTEN = { key: 30, press: 14, drag: 16, menu: 12, control: 8, setting: 14, seek: 8, inside: 3, picture: 3, tile: 4, tileMenu: 2, file: 2, record: 2, undo: 6, redo: 4, rest: 3, swift: 5, held: 3, think: 3, paste: 2, wheel: 3, touch: 4 };
const ALL = Object.entries(OFTEN).flatMap(([name, often]) => Array(often).fill(name));
export const anyHand = (random) => random.pick(ALL);

/** Does one, and answers what it was in a few words. */
export async function hand(world, { do: what, seed, tab: n = 0, count }) {
	const tab = world.tabs[n];
	if (!tab || tab.isClosed()) return "no tab";
	// It went to another page while the server was away: there is nothing to do there.
	if (world.isAway && !(await world.isHere(tab))) return "elsewhere";
	await tab.bringToFront();
	if (world.isPhone) await useFinger(tab);
	const said = await HANDS[what]({ tab, random: seeded(seed), world, count });
	await frames(tab).catch(() => {});
	await world.comeBack(tab);
	return said;
}
