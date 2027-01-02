// The hands and the eyes of a person in front of the editor, for the days (run.mjs): the mouse, the keys, and what the
// page shows. Only the playhead may also be put somewhere without the mouse.
import { writeFileSync } from "node:fs";

export const S = 120_000;
export const clipsOf = ({ tracks: { overlay, main, audio } }) => [...overlay, main, ...audio].flatMap((track) => track.elements.map((clip) => ({ ...clip, track: track.id })));
export const sceneOf = (project) => project.scenes.find(({ id }) => id === project.currentSceneId) ?? project.scenes[0];

/** Runs in the page before anything else: a microphone that hums as high as `hums(hertz)` says, and how long the page was stuck. */
export function hummer() {
	let now = 1700;
	const all = [];
	window.hums = (hertz) => {
		now = hertz;
		for (const one of all) one.frequency.value = hertz;
	};
	const open = async () => {
		const context = new AudioContext();
		await context.resume();
		const voice = new OscillatorNode(context, { frequency: now });
		all.push(voice);
		const out = context.createMediaStreamDestination();
		voice.connect(new GainNode(context, { gain: 0.3 })).connect(out);
		voice.start();
		return out.stream;
	};
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", { value: open });
	// The window to choose a file belongs to the system: without it the film is downloaded.
	window.showSaveFilePicker = undefined;
}

/** `tongue` is `en` or `id`, `pictures` the folder for what was seen. */
export function person(page, { tongue, pictures }) {
	const t = (en, id) => (tongue === "id" ? id : en);
	const wait = (ms) => page.waitForTimeout(ms);
	const key = (name) => page.keyboard.press(name);
	const note = () => page.evaluate(() => document.querySelector("#note:not([hidden])")?.textContent ?? "");
	const until = (condition, given = null, timeout = 15000) => page.waitForFunction(condition, given, { timeout, polling: 50 });
	const text = () => page.evaluate(() => window.editor.projectText());
	const project = async () => JSON.parse(await text());
	const scene = async () => sceneOf(await project());
	const clips = async () => clipsOf(await scene());
	const main = async () => [...(await scene()).tracks.main.elements].sort((a, b) => a.startTime - b.startTime);
	const report = () => page.evaluate(() => window.editor.report());

	/** Until the project fulfils `condition(scene, clips, project)`. */
	async function becomes(what, condition, timeout = 12000) {
		for (const end = Date.now() + timeout; ; await wait(60)) {
			const all = await project();
			const now = sceneOf(all);
			if (condition(now, clipsOf(now), all)) return now;
			if (Date.now() > end) throw Error(`waited for: ${what}. The page says "${await note()}"`);
		}
	}
	/** The middle of what has these words on it. It has to be in view and not under something else. */
	async function placeOf(words, inside = "body") {
		const look = () =>
			page.evaluate(
				([words, inside]) => {
					const says = (one) => [one.ariaLabel, one.querySelector(".label")?.textContent, one.textContent, one.dataset?.tip?.split("  ")[0]].filter(Boolean).map((text) => text.trim());
					let grey = null;
					for (const root of [...document.querySelectorAll(inside)].filter((root) => root.checkVisibility()))
						for (const one of root.querySelectorAll("button, a, [role=tab], [role=menuitem], [role=switch], input, select, .tile")) {
							if (!says(one).includes(words) || !one.checkVisibility()) continue;
							one.scrollIntoView({ block: "nearest", inline: "nearest" });
							const { x, y, width, height } = one.getBoundingClientRect();
							const [px, py] = [x + width / 2, y + height / 2];
							const over = document.elementFromPoint(px, py);
							const found = { x: px, y: py, off: one.disabled || one.ariaDisabled === "true", over: over && (one.contains(over) || over.contains(one) || over.closest("label")?.contains(one)) ? "" : over?.id || over?.className || over?.localName || "nothing" };
							if (!found.off && !found.over) return found;
							grey ??= found;
						}
					return grey;
				},
				[words, inside],
			);
		let found = null;
		for (let i = 0; i < 20; i++) {
			found = await look();
			if (found && !found.off && !found.over) return found;
			await wait(100);
		}
		if (!found) throw Error(`there is no "${words}" in ${inside}`);
		throw Error(found.off ? `"${words}" is grey. The page says "${await note()}"` : `"${words}" lies under ${found.over}`);
	}
	async function press(words, inside, how) {
		const { x, y } = await placeOf(words, inside);
		await page.mouse.click(x, y, how);
	}
	/** Something of the page by its selector, pressed in its middle where a hand would. */
	async function pressAt(selector, how) {
		const one = page.locator(selector).first();
		// A panel that is drawn anew meanwhile has another one in its place.
		await one.scrollIntoViewIfNeeded({ timeout: 5000 }).catch((error) => (/not attached/.test(error.message) ? wait(200).then(() => one.scrollIntoViewIfNeeded({ timeout: 5000 })) : Promise.reject(error)));
		const { x, y, width, height } = await one.boundingBox();
		await page.mouse.click(x + width / 2, y + height / 2, how);
	}
	/** Puts the playhead at a second; the keys go to the timeline. */
	async function go(seconds) {
		await page.evaluate((at) => {
			window.editor.send({ kind: "go", scene: window.editor.where().scene, at });
			document.getElementById("surface").focus();
		}, Math.round(seconds * S));
		await until((at) => Math.abs(window.editor.report().playhead - at) < 4001, Math.round(seconds * S), 5000).catch(async () => {
			throw Error(`the playhead is at ${(await report()).playhead / S}, not at ${seconds}`);
		});
	}
	const inView = (name) =>
		page.evaluate((name) => [...document.querySelectorAll("#access button")].filter((one) => one.ariaLabel.startsWith(`${name}, `)).map((one) => ({ ...one.getBoundingClientRect().toJSON(), says: one.ariaLabel })).sort((a, b) => a.x - b.x), name);
	/** Brings a clip into view by its time and presses it, `nth` among those of its name from the left of the film. */
	async function pick(clip, how = {}) {
		await key("Shift+z");
		await wait(150);
		await go((clip.startTime + clip.duration / 2) / S);
		const bar = await page.locator("#bar").boundingBox();
		const over = [bar.x + bar.width / 2, page.viewportSize().height - 60];
		let down = 0;
		for (let i = 0; i < 30; i++) {
			const found = await page.evaluate((clip) => {
				const at = (text) => text.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
				let best = null;
				for (const one of document.querySelectorAll("#access button")) {
					if (!one.ariaLabel.startsWith(`${clip.name}, `)) continue;
					const span = /, ([\d:.]+) \D+ ([\d:.]+)/.exec(one.ariaLabel);
					const { x, y, width, height } = one.getBoundingClientRect();
					// The label has tenths, cut off. Two very short ones can begin in the same one: then they end apart.
					const off = span ? Math.max(Math.abs(at(span[1]) + 0.05 - clip.from), Math.abs(at(span[2]) + 0.05 - clip.to)) : 1e9;
					if (!best || off < best.off) best = { x, y, width, height, off, says: one.ariaLabel };
				}
				return best;
			}, { name: clip.name, from: clip.startTime / S, to: (clip.startTime + clip.duration) / S });
			// Its middle has to be seen: below the ruler and above the lower edge.
			const middle = found ? found.y + found.height / 2 : 0;
			const hides = !found || found.off >= 0.06 ? null : middle < bar.y + bar.height + 46 ? -60 : middle > page.viewportSize().height - 26 ? 60 : 0;
			if (hides) {
				await page.mouse.move(...over);
				await page.mouse.wheel(0, hides);
				await wait(150);
				continue;
			}
			if (found && found.off < 0.06 && found.width >= 14) {
				const from = await page.evaluate(() => document.querySelector("#bar").getBoundingClientRect().x + 146);
				const [left, right] = [Math.max(found.x, from), Math.min(found.x + found.width, page.viewportSize().width)];
				// Its keyframes stand in its upper half, and where they are shown in lanes below it: a press on one is about that.
				const place = [left + Math.min(40, (right - left) / 2), found.y + Math.min(found.height, 56) * 0.7];
				await page.mouse.click(...place, how);
				await wait(80);
				return { ...found, place };
			}
			if (!found || found.off >= 0.06) {
				// On a track that is scrolled out of view: from the top one down.
				await page.mouse.move(...over);
				await page.mouse.wheel(0, down++ ? 100 : -3000);
				await wait(150);
				continue;
			}
			// Too small to be hit: closer, around the playhead.
			await key("=");
			await wait(120);
		}
		throw Error(`the clip "${clip.name}" at ${clip.startTime / S} can't be pressed`);
	}
	async function drag(from, to, { drop = true, steps = 12 } = {}) {
		await page.mouse.move(...from);
		await page.mouse.down();
		await page.mouse.move(from[0] + Math.sign(to[0] - from[0]) * 6, from[1] + Math.sign(to[1] - from[1]) * 6, { steps: 2 });
		await page.mouse.move(...to, { steps });
		if (drop) await page.mouse.up();
	}
	/** Lets files go over the page, as from a folder of the computer. */
	async function dropFiles(paths, [x, y]) {
		const session = await page.context().newCDPSession(page);
		const data = { items: [], files: paths, dragOperationsMask: 1 };
		for (const type of ["dragEnter", "dragOver", "drop"]) await session.send("Input.dispatchDragEvent", { type, x, y, data });
		await session.detach();
	}
	/** Where a part stands that has no tab of its own in every style: the tabs to look in, in this order. */
	const PLACES = { Scenes: [["AI", "AI"]], Captions: [["Text", "Teks"]], Transitions: [["Effects", "Efek"]], "3D": [["Media", "Media"], ["Stickers", "Stiker"]] };
	/** Whether something in `inside` that can be seen has exactly these words. */
	const shows = (words, inside) =>
		page.evaluate(([words, inside]) => [...document.querySelectorAll(`${inside} button`)].some((one) => one.checkVisibility() && [one.ariaLabel, one.textContent].some((text) => text?.trim() === words)), [words, inside]);
	/** Opens a tab of the bin, and the part of it with that name where it has parts. */
	async function openTab(english, indonesian = english) {
		const name = t(english, indonesian);
		const isTab = await shows(name, "#tabs");
		for (const place of isTab ? [name] : (PLACES[english] ?? []).map((place) => t(...place))) {
			if (!(await shows(place, "#tabs"))) continue;
			await press(place, "#tabs");
			await wait(150);
			if (await shows(name, "#bin-places")) return press(name, "#bin-places");
			if (isTab) return;
		}
		throw Error(`no tab of the bin has "${name}"`);
	}
	/** Until nothing of the picture is missing. */
	const whole = (timeout = 40000) =>
		until(() => {
			const { left } = window.editor?.picture() ?? {};
			return left && left.sources + left.spaces === 0;
		}, null, timeout).catch(async () => {
			throw Error(`the picture never gets whole: ${JSON.stringify(await page.evaluate(() => window.editor?.picture()))}`);
		});
	/** The film at the playhead as the drawer has it: `{ width, height, data }` in RGB, and as a file when it has a name. */
	async function still(name = "") {
		await whole();
		const got = await page.evaluate(async () => {
			const { width, height } = window.editor.report();
			const bitmap = await window.editor.still({ width: Math.round(((width / height) * 320) / 2) * 2, height: 320 });
			const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
			const ink = canvas.getContext("2d");
			ink.drawImage(bitmap, 0, 0);
			const { data } = ink.getImageData(0, 0, bitmap.width, bitmap.height);
			const file = new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
			const text = (bytes) => {
				let out = "";
				for (let i = 0; i < bytes.length; i += 32768) out += String.fromCharCode(...bytes.subarray(i, i + 32768));
				return btoa(out);
			};
			return { width: bitmap.width, height: bitmap.height, data: text(data), file: text(file) };
		});
		if (name) writeFileSync(`${pictures}/${name}.png`, Buffer.from(got.file, "base64"));
		const from = Buffer.from(got.data, "base64");
		const rgb = Buffer.alloc((from.length / 4) * 3);
		for (let i = 0, k = 0; i < from.length; i += 4) for (let c = 0; c < 3; c++) rgb[k++] = from[i + c];
		return { width: got.width, height: got.height, data: rgb };
	}
	return { sceneIn: (text) => sceneOf(JSON.parse(text)), page, t, tongue, wait, key, note, until, text, project, scene, clips, main, report, becomes, placeOf, press, pressAt, go, inView, pick, drag, dropFiles, openTab, whole, still };
}

/** How far two pictures of one size are apart: the average, and the share of pixels that are clearly off, in percent. */
export function apart(a, b) {
	if (a.width !== b.width || a.height !== b.height) return { average: 100, off: 100 };
	let [sum, off] = [0, 0];
	for (let i = 0; i < a.data.length; i += 3) {
		let most = 0;
		for (let k = 0; k < 3; k++) {
			const by = Math.abs(a.data[i + k] - b.data[i + k]);
			sum += by;
			most = Math.max(most, by);
		}
		if (most > 48) off++;
	}
	return { average: (sum / a.data.length / 255) * 100, off: (off / (a.data.length / 3)) * 100 };
}
