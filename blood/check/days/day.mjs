// What a person does on a working day, as parts that can come in any order once the film is cut (run.mjs). Each part
// presses, types and drags, and fails when the page does not do what was asked.
import { clipsOf, S, sceneOf } from "./person.mjs";

const end = (clip) => clip.startTime + clip.duration;
const frame = (seconds) => Math.round(seconds * 30) / 30;
const LINES = [["Semua orang pernah ketemu dia.", 1300], ["Waktu itu hujan, dan jalanan kosong.", 2100], ["Nggak ada yang nanya.", 900], ["Jadi aku ikut duduk sampai hujannya berhenti.", 1700]];
/** The tone of a line, apart from those of the recording and the other files. */
export const humOf = (line) => 1660 + 60 * line;
const MISREAD = 2050;

/** `day` has `p` (person.mjs), `chance()`, `id`, `media`, `at`, `short` and `agent(ops)`. */
export function parts(day) {
	const { p, chance, media } = day;
	const { page, t, key, wait, until, go, main, clips, becomes, press, pressAt, pick, drag, openTab } = p;
	const any = (list) => list[Math.floor(chance() * list.length)];
	const between = (a, b) => a + chance() * (b - a);
	const length = async () => end((await main()).at(-1)) / S;
	const count = async () => (await clips()).length;
	const tile = async (name) => {
		const one = page.locator("#bin .tile", { has: page.locator(".label", { hasText: name }) }).first();
		// In the middle of the list: at its edge the head of the list may lie over it.
		await one.evaluate((one) => one.scrollIntoView({ block: "center" }));
		const { x, y, width, height } = await one.boundingBox();
		return [x + width / 2, y + height / 3];
	};
	/** Drags a file of the bin to a second, above the clips of the main track, on it or under everything. */
	async function dragFile(name, second, where) {
		await openTab("Media");
		// The main track may be scrolled out of view.
		await pick((await main())[0]);
		await key("Shift+z");
		await wait(250);
		await go(second);
		const from = await tile(name);
		const x = await playheadAt();
		const rows = await page.evaluate(() => [...document.querySelectorAll("#access button")].filter((one) => one.ariaLabel && / \d+:\d/.test(one.ariaLabel)).map((one) => one.getBoundingClientRect().toJSON()));
		const [mainClip] = await main();
		const [seen] = await p.inView(mainClip.name);
		const lowest = Math.max(...rows.map((one) => one.y + one.height));
		const y = where === "above" ? seen.y - 12 : where === "on" ? seen.y + seen.height / 2 : Math.min(lowest + 20, page.viewportSize().height - 40);
		const before = await count();
		await drag(from, [x + 1, y], { steps: 16 });
		await becomes(`${name} on the timeline`, (_, all) => all.length > before);
		return (await clips()).find((clip) => !day.ids.has(clip.id)) ?? null;
	}
	/** Where the playhead is on the screen, by the clip under it. */
	async function playheadAt() {
		const { playhead } = await p.report();
		const at = await page.evaluate(() => [...document.querySelectorAll("#access button")].map((one) => {
			const span = /, ([\d:.]+) \D+ ([\d:.]+)/.exec(one.ariaLabel);
			const { x, width } = one.getBoundingClientRect();
			const read = (text) => text.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
			return span && width > 3 ? { x, width, from: read(span[1]), to: read(span[2]) } : null;
		}).filter(Boolean).sort((a, b) => b.width - a.width)[0]);
		if (!at) throw Error("no clip is in view");
		return at.x + ((playhead / S - at.from) * at.width) / (at.to - at.from);
	}
	const known = async () => {
		day.ids = new Set((await clips()).map(({ id }) => id));
	};
	/** Types into the field of a setting, as one does: press it, all of it away, the new value, Enter. */
	async function setting(name, value) {
		const field = page.locator(`#settings [data-key="${name}"] input:not([type=range])`).first();
		await field.scrollIntoViewIfNeeded({ timeout: 5000 });
		await field.click();
		await key("Control+a");
		await page.keyboard.type(String(value));
		await key("Enter");
		await wait(120);
	}

	const all = {
		async bringIn() {
			const names = day.files;
			const { x, y, width, height } = await page.locator("#bin").boundingBox();
			await p.dropFiles(names.map((name) => `${media}/${name}`), [x + width / 2, y + height * 0.7]);
			const began = Date.now();
			await until((count) => document.querySelectorAll("#bin .tile").length === count, names.length, 90000);
			return `${names.length} files after ${Date.now() - began} ms`;
		},
		/** The recording goes on the main track, and with Q and a split only the good seconds of it stay. */
		async cut() {
			await wait(500);
			const from = await tile("recording.mp4");
			const bar = await page.locator("#bar").boundingBox();
			await drag(from, [bar.x + 168, bar.y + bar.height + 52], { steps: 16 });
			await becomes("the recording on the main track", (scene) => scene.tracks.main.elements.length === 1);
			await press(t("Fill the frame", "Penuhi frame"));
			await becomes("a filled frame", (scene) => scene.tracks.main.elements[0].params["transform.scaleX"] > 2);
			const wanted = day.short ? 8 : 44;
			const long = day.short ? 60 : 1200;
			const room = (long - 2) / wanted;
			let [at, source] = [0, 0];
			const took = [];
			for (let i = 0; i < wanted; i++) {
				const start = frame(i * room + between(0.1, room - 2.4));
				const stays = frame(between(1, 2.1));
				if (start > source) {
					await go(at + start - source);
					await key("q");
					await becomes(`the left of piece ${i + 1} gone`, ({ tracks }) => tracks.main.elements.some((one) => Math.abs(one.startTime / S - at) < 0.001 && Math.abs(one.trimStart / S - start) < 0.02));
				}
				await go(at + stays);
				const began = Date.now();
				await key("Control+Shift+b");
				await becomes(`piece ${i + 1} cut`, ({ tracks }) => tracks.main.elements.length === i + 2);
				took.push(Date.now() - began);
				at = frame(at + stays);
				source = start + stays;
			}
			await pick((await main()).at(-1));
			await key("Delete");
			await becomes("the rest gone", ({ tracks }) => tracks.main.elements.length === wanted);
			await key("Shift+z");
			return `${wanted} pieces, ${at.toFixed(1)} s; a cut takes ${took.sort((a, b) => a - b)[took.length >> 1]} ms`;
		},
		async titles() {
			const words = any(["BARU KALI INI", "Jangan lakukan ini!", "Nobody told us 😅", "3 menit kemudian…"]);
			await go(between(0.3, (await length()) - 4));
			await openTab("Text", "Teks");
			const before = await count();
			await known();
			// A style would go to a text that is still selected.
			await key("Escape");
			await pressAt(`#bin [data-key="${any(["style:Bold", "style:Pop", "style:Box", "title"])}"]`);
			await becomes("a text", (_, now) => now.length === before + 1);
			await wait(300);
			const area = page.locator("#settings textarea").first();
			await area.scrollIntoViewIfNeeded({ timeout: 5000 });
			await area.click();
			await key("Control+a");
			await page.keyboard.type(words, { delay: 15 });
			await go((await p.report()).playhead / S + 0.5);
			await becomes("the words", (_, now) => now.some(({ params }) => params.content === words));
			// Higher in the picture, with the mouse.
			const made = (await clips()).find(({ id }) => !day.ids.has(id));
			const box = await page.locator("#preview").boundingBox();
			const { width, height } = await p.report();
			const fit = Math.min(box.width / width, box.height / height);
			const on = [box.x + box.width / 2 + (made.params["transform.positionX"] ?? 0) * fit, box.y + box.height / 2 + (made.params["transform.positionY"] ?? 0) * fit];
			const was = made.params["transform.positionY"] ?? 0;
			await drag(on, [on[0], on[1] - 30 - Math.round(between(0, 25))]);
			await becomes("the text higher", (_, now) => (now.find(({ id }) => id === made.id).params["transform.positionY"] ?? 0) < was);
			return words;
		},
		async captions() {
			await day.hear();
			await key("Escape");
			await openTab("Captions", "Caption");
			const before = await clips();
			await pressAt('#bin [data-key="caption"]');
			await becomes("captions", (_, now) => now.filter(({ caption }) => caption).length > 3);
			const made = (await clips()).filter(({ caption }) => caption);
			const words = made.flatMap(({ caption }) => caption.words);
			if (!words.length || words.some(({ start, end }) => !(end > start))) throw Error("captions without times of their words");
			return `${made.length} captions with ${words.length} words, ${before.length} clips before`;
		},
		async zoom() {
			const list = await main();
			// One that has keyframes already loses one where a second press falls on it.
			const piece = any(list.filter(({ duration, animations }) => duration > S && !Object.keys(animations ?? {}).length));
			if (!piece) return "every long piece has keyframes";
			await pick(piece);
			await go(piece.startTime / S + 0.1);
			await pressAt('#settings [data-key="scale"] .mark');
			await until(() => document.querySelector('#settings [data-key="scale"] .mark')?.ariaPressed === "true");
			await go(end(piece) / S - 0.2);
			const value = await page.evaluate(() => [...document.querySelectorAll("#settings [data-key=scale] input")].map((one) => one.value).at(-1));
			await setting("scale", Math.round(Number.parseFloat(value) * between(1.15, 1.5)));
			await becomes("two keyframes", (_, now) => /"keys":\[\{.*\},\{/.test(JSON.stringify(now.find(({ id }) => id === piece.id).animations ?? {})));
			return `${piece.name} at ${(piece.startTime / S).toFixed(2)}`;
		},
		async three() {
			await go(between(1, Math.max(1.1, (await length()) - 6)));
			await openTab("3D");
			const before = await count();
			await pressAt(`#bin [data-key="character:${any(["casual", "cap", "suit", "plain"])}"]`);
			await becomes("a character", (_, now) => now.length === before + 1, 30000);
			await wait(500);
			await press("3D", "#title");
			await pressAt(`#settings [data-key="move:${any(["wave", "nod", "cheer"])}"]`);
			await becomes("a motion", (_, now) => now.some(({ animations, type }) => type === "image" && animations && Object.keys(animations).length));
			await pressAt('#settings [data-key="into"]');
			const scene = await becomes("a 3D scene", (_, now) => now.some(({ type }) => type === "compound"));
			return clipsOf(scene).filter(({ type }) => type === "compound").length + " scenes";
		},
		async transition() {
			const list = await main();
			const i = 1 + Math.floor(chance() * (list.length - 1));
			const before = await count();
			await openTab("Transitions", "Transisi");
			const kind = any(["crossfade", "flash", "slide-left", "whip", "zoom-in", "spin"]);
			await pick(list[i]);
			await pressAt(`#bin [data-key="cut:${kind}"]`, { clickCount: 2 });
			await becomes("a transition", (_, now) => now.length > before || JSON.stringify(now).includes(kind));
			return `${kind} at ${(list[i].startTime / S).toFixed(2)}`;
		},
		async music() {
			await known();
			const song = await dragFile("song.mp3", 0, "under");
			if (song?.name !== "song.mp3") throw Error(`what came is ${song?.name}`);
			const last = await length();
			if (end(song) / S > last + 0.05) {
				await pick(song);
				await go(last);
				await key("w");
				await becomes("a song as long as the film", (_, now) => end(now.find(({ id }) => id === song.id)) / S < last + 0.1);
			}
			await pick((await clips()).find(({ id }) => id === song.id));
			await pressAt('#settings [data-key="duck"]');
			await becomes("a quieter song", (_, now) => /duck/i.test(JSON.stringify(now.find(({ id }) => id === song.id))), 45000);
		},
		async photos() {
			const last = await length();
			const names = [];
			for (let i = 0; i < (day.short ? 2 : 4); i++) {
				await known();
				const name = any(day.files.filter((one) => one.startsWith("photo")));
				const clip = await dragFile(name, between(0, last - 3), "above");
				if (!clip) throw Error(`${name} did not come`);
				await pick(clip);
				await setting("scale", Math.round(between(20, 60)));
				names.push(name);
			}
			return names.join(", ");
		},
		async phone() {
			await known();
			const name = any(["phone-1.mp4", "phone-2.mp4"]);
			const last = await length();
			const start = between(0, last - 4);
			const clip = await dragFile(name, start, "above");
			await pick(clip);
			await go(clip.startTime / S + Math.min(2.5, clip.duration / S / 2));
			await key("w");
			await becomes("a short part of the phone video", (_, now) => now.find(({ id }) => id === clip.id).duration < 3 * S);
			await pick((await clips()).find(({ id }) => id === clip.id));
			await setting("volume", -60).catch(() => {});
			return name;
		},
		async sounds() {
			for (const name of ["whoosh.wav", "ding.mp3", "boom.wav"]) {
				await openTab("Media");
				await go(any((await main()).slice(1)).startTime / S);
				const before = await count();
				// A second press would open it: the plus on the tile puts it there.
				const [x, y] = await tile(name);
				await page.mouse.move(x, y);
				await page.locator("#bin .tile", { has: page.locator(".label", { hasText: name }) }).first().locator(".add").click();
				await becomes(name, (_, now) => now.length === before + 1);
			}
		},
		async pieces() {
			// A piece goes, two change places, and one is made shorter at its end.
			const list = await main();
			await pick(any(list.slice(1, -1)));
			await key("Delete");
			await becomes("one piece less", ({ tracks }) => tracks.main.elements.length === list.length - 1);
			const now = await main();
			const one = any(now.slice(1, -2).filter(({ duration }) => duration > S)) ?? now.toSorted((a, b) => b.duration - a.duration)[0];
			await pick(one);
			await go(end(one) / S - Math.min(0.3, one.duration / S / 2));
			await key("w");
			await becomes("a shorter piece", (_, all) => all.find(({ id }) => id === one.id).duration < one.duration);
			const after = await main();
			const moved = after[1];
			const { place } = await pick(moved);
			const next = after[Math.min(4, after.length - 1)];
			const where = (await p.inView(next.name)).find((box) => box.x > place[0] + 30);
			if (where) await drag(place, [where.x + where.width - 4, place[1]], { steps: 14 });
			await wait(300);
			return `${after.length} pieces`;
		},
		async nudges() {
			const loose = (await clips()).filter(({ type, caption, name, locked }) => !caption && !locked && type !== "video" && name !== "song.mp3");
			if (!loose.length) return "nothing to move";
			const one = any(loose);
			await pick(one);
			for (let i = 0; i < 5; i++) await key("Alt+ArrowRight");
			for (let i = 0; i < 3; i++) await key("Alt+ArrowLeft");
			await key("Control+d");
			await becomes("a copy", (_, now) => now.length >= loose.length + 1);
			return one.name;
		},
		/** A clip is locked, and what is refused then is said in the person's words. */
		async locked() {
			const all = await main();
			const one = any(all.filter(({ duration }) => duration > S / 2)) ?? all.toSorted((a, b) => b.duration - a.duration)[0];
			const { place } = await pick(one);
			await page.mouse.click(...place, { button: "right" });
			await press(t("Lock", "Kunci"), "#menu");
			await becomes("a locked clip", (_, now) => now.find(({ id }) => id === one.id).locked === true);
			await key("Delete");
			await wait(250);
			const told = await p.note();
			if (!(await clips()).some(({ id }) => id === one.id)) throw Error("a locked clip was deleted");
			if (!new RegExp(t("locked", "kunci")).test(told)) throw Error(`the page says "${told}"`);
			await page.mouse.click(...place, { button: "right" });
			await press(t("Unlock", "Buka kunci"), "#menu");
			await becomes("a clip that is not locked", (_, now) => !now.find(({ id }) => id === one.id).locked);
			return told;
		},
		/** Lines of a script, one misread, one said twice, one said again at the end, and a former take taken back. */
		async voice() {
			const lines = "#script li:not([aria-hidden])";
			const hums = (hertz) => page.evaluate((hertz) => window.hums(hertz), hertz);
			const is = (phase) => page.locator(`#voice-during[data-phase="${phase}"]:not([hidden])`).waitFor({ timeout: 12000 }).catch(async () => {
				throw Error(`the recorder is not at "${phase}" but at "${await page.evaluate(() => document.querySelector("#voice-during")?.dataset.phase)}". The page says "${await p.note()}"`);
			});
			const idle = () => until(() => document.querySelector("#voice-during").hidden, null, 12000);
			const spoken = async () => (await clips()).filter(({ params }) => params?.["voice.takes"]).sort((a, b) => a.startTime - b.startTime);
			const before = (await spoken()).length;
			await key("Escape");
			if (!(await page.locator("#script").isVisible())) await pressAt('#bar [data-key="script"]');
			await page.locator("#script").waitFor({ timeout: 5000 });
			const has = await page.locator(lines).count();
			if (!has) {
				const typed = page.locator("#script textarea");
				if (!(await typed.isVisible())) await page.locator("#script .edit").first().click();
				await typed.fill(LINES.map(([text], i) => `A0${i + 1}. ${text}`).join("\n\n"));
				await page.locator("#script .go").click();
				await page.locator("#script .record").waitFor({ timeout: 5000 });
			}
			const say = async (line, long) => {
				await is("recording");
				await hums(humOf(line));
				await wait(long);
				await key("Enter");
				await is("review");
			};
			if (!has) {
				for (const [line, [, long]] of LINES.entries()) {
					await hums(line === 1 ? MISREAD : humOf(line));
					if (line) await key("Enter");
					else await page.locator("#script .record").click();
					if (line === 1) {
						await is("recording");
						await wait(700);
						await key("Backspace");
						await wait(300);
					}
					await say(line, long);
					await key("Enter");
					await idle();
				}
				const now = await spoken();
				if (now.length !== before + LINES.length) throw Error(`${now.length} lines on the timeline, not ${before + LINES.length}`);
			}
			// Said again, and then the former take all the same.
			const line = Math.floor(chance() * LINES.length);
			const code = `A0${line + 1}`;
			const mine = async () => (await spoken()).find(({ name }) => name.includes(code));
			const was = await mine();
			await page.locator(lines).nth(line).locator("button").first().click();
			await hums(humOf(line));
			await page.locator("#script .record").click();
			await say(line, 1000 + Math.round(chance() * 1500));
			await key("Enter");
			await idle();
			const again = await mine();
			if (!again || again.mediaId === was?.mediaId) throw Error(`line ${code} still plays its old take`);
			await pressAt('#bar [data-key="script"]');
			if (was && chance() < 0.7) {
				await pick(again);
				await pressAt('#settings [data-key="take:1"]');
				await becomes("the first take", (_, now) => now.find(({ id }) => id === again.id)?.mediaId !== again.mediaId);
			}
			return `${code} said again`;
		},
		/** An AI works through its tools while the person goes on. */
		async ai() {
			const list = await main();
			// The person's is long enough to be hit, and the one of the AI to be cut.
			const theirs = list.slice(3).toSorted((a, b) => b.duration - a.duration)[0];
			const mine = list.slice(1).filter(({ id }) => id !== theirs.id).toSorted((a, b) => (b.duration > S / 2) - (a.duration > S / 2))[0];
			const middle = (theirs.startTime + theirs.duration / 2) / S;
			const text = `AI ${Math.floor(chance() * 1000)}`;
			const last = await length();
			const work = (async () => {
				await day.agent([{ do: "text.add", text, start: Number(between(0, last - 3).toFixed(2)), duration: 2 }]);
				await day.agent([{ do: "animation.zoom", clip: theirs.id, slow: true, amount: 115 }]);
				await day.agent([{ do: "split", clip: theirs.id, at: Number(middle.toFixed(3)) }]);
				await day.agent([{ do: "looks.look", clips: [theirs.id], look: "warm" }]);
			})();
			// It is waited for below; until then nobody else hears that it failed.
			work.catch(() => {});
			await pick(mine);
			await setting("opacity", Math.round(between(70, 95)));
			await go(mine.startTime / S);
			await key("m");
			await key("Escape");
			await work;
			await becomes("the text of the AI", (_, now) => now.some(({ params }) => params?.content === text));
			await becomes("the cut of the AI and the opacity of the person", ({ tracks }, now) => tracks.main.elements.length === list.length + 1 && now.find(({ id }) => id === mine.id).params.opacity < 1);
			return text;
		},
	};
	return { ...all, known, sceneOf, LINES };
}
