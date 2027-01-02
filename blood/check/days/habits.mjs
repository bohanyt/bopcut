// More that a person does on a working day, and the ways of others who edit: what day.mjs has not. Each is a part as there.
import { rmSync } from "node:fs";
import { apart, clipsOf, S } from "./person.mjs";

const end = (clip) => clip.startTime + clip.duration;
const sorted = (clips) => clips.toSorted((a, b) => a.startTime - b.startTime);

/** `day` as in day.mjs, and `same(before, now, what)` and `plain(text)` of run.mjs. */
export function habits(day) {
	const { p, chance, same, plain } = day;
	const { page, t, key, wait, go, main, clips, becomes, press, pressAt, pick, drag, openTab, text } = p;
	const any = (list) => list[Math.floor(chance() * list.length)];
	const length = async () => end((await main()).at(-1)) / S;
	/** Presses a key and waits until the project is another one. */
	async function does(keys, what = keys) {
		const was = plain(await text());
		await key(keys);
		for (let i = 0; i < 60; i++) {
			await wait(40);
			const now = await text();
			if (plain(now) !== was) return now;
		}
		throw Error(`${what} changed nothing. The page says "${await p.note()}"`);
	}
	/** One step back is the project from before it, and one on the one after it. */
	async function oneStep(before, what) {
		const after = await text();
		same(before, await does("Control+z", `undo of ${what}`), `one undo after ${what}`);
		same(after, await does("Control+Shift+z", `redo of ${what}`), `redo of ${what}`);
	}
	/** A line of the menu of a clip. */
	async function choose(clip, ...lines) {
		const { place } = await pick(clip);
		await page.mouse.click(...place, { button: "right" });
		for (const line of lines) {
			await press(line, "#menu");
			await wait(120);
		}
	}
	/** A caption is called by the words of it that are still heard. */
	const seen = (clip) => {
		const [from, to] = [clip.trimStart / S, (clip.trimStart + clip.duration) / S];
		return { ...clip, name: clip.caption.words.filter((one) => one.end > from && one.start < to).map((one) => one.text).join(" ") };
	};
	/** Pieces worth doing something with: the long ones, and the longest when a film of many days has none left. */
	const long = async () => {
		const all = (await main()).filter(({ locked, type }) => !locked && type === "video");
		const out = all.filter(({ duration }) => duration > S);
		return out.length ? out : all.toSorted((a, b) => b.duration - a.duration).slice(0, 2);
	};

	return {
		/** Many like to go back some steps and try something else. What they went back from is gone then, and the rest stays. */
		async branch() {
			const steps = 3 + Math.floor(chance() * 5);
			const last = await length();
			for (let i = 0; i < steps; i++) {
				await go(last * ((i + 0.5) / steps));
				await does("m", "a note");
				await key("Escape");
			}
			const trail = [await text()];
			for (let i = 0; i < steps; i++) trail.push(await does("Control+z"));
			const before = trail.at(-1);
			await go(last * 0.37);
			const other = await does("Control+Shift+b", "another cut");
			await key("Control+Shift+z");
			await wait(300);
			same(other, await text(), "redo after something else was done");
			same(before, await does("Control+z"), "undo of what was done instead");
			return `${steps} steps back and another way`;
		},
		/** F5 right after a press, without waiting for anything. */
		async reload() {
			const last = await length();
			for (let i = 0; i < 4; i++) {
				await go(last * (0.1 + 0.2 * i) + 0.07);
				await does("m", "a note");
				await key("Escape");
			}
			const was = await text();
			await page.reload();
			await day.isOpen();
			day.forget();
			same(was, await text(), "after the page was loaded again");
		},
		/** The server is away for long, and the person goes on with real work. */
		async offline() {
			const last = await length();
			await day.server.away();
			const list = (await long()).slice(0, 3);
			for (const clip of list) {
				await go((clip.startTime + clip.duration / 2) / S);
				await does("Control+Shift+b", "a cut");
			}
			await go(last * 0.3);
			await does("m", "a note");
			await key("Escape");
			await pick((await main()).at(-1));
			await does("Control+d", "a copy");
			await does("Control+z");
			const was = await text();
			await day.server.back();
			same(was, await text(), "after work without the server");
			return `${list.length} cuts without the server`;
		},
		/** A second tab with the same project: both work, and undo takes back what was done in its own tab. */
		async tabs() {
			const other = await day.another();
			try {
				const [a, b] = [await length(), 0.21];
				await go(a * 0.63);
				await does("m", "a note");
				await key("Escape");
				await p.page.evaluate(() => window.editor.seat().settled());
				await wait(400);
				same(await text(), await other.text(), "the second tab after the first one worked");
				await other.page.bringToFront();
				await other.go(a * b);
				const was = plain(await other.text());
				await other.key("m");
				for (let i = 0; i < 40 && plain(await other.text()) === was; i++) await wait(40);
				await other.key("Escape");
				await other.page.evaluate(() => window.editor.seat().settled());
				await wait(500);
				same(await other.text(), await text(), "the first tab after the second one worked");
				await page.bringToFront();
				await key("Control+z");
				await wait(500);
				const notes = (await p.scene()).bookmarks ?? [];
				if (!notes.some(({ time }) => Math.abs(time / S - a * b) < 0.05)) throw Error("undo in one tab took back the note of the other one");
				if (notes.some(({ time }) => Math.abs(time / S - a * 0.63) < 0.02)) throw Error("undo did not take back the note of its own tab");
				await p.page.evaluate(() => window.editor.seat().settled());
				await wait(400);
				same(await text(), await other.text(), "both tabs after undo");
			} finally {
				await other.page.close();
				await page.bringToFront();
			}
		},
		async speed() {
			const list = await long();
			if (!list.length) return "no long piece";
			const clip = any(list);
			const before = await text();
			const rate = any(["0.5x", "1.5x", "2x"]);
			await choose(clip, t("Edit", "Edit"), t("Speed", "Kecepatan"), rate);
			const now = await becomes("another speed", (_, all) => all.find(({ id }) => id === clip.id).duration !== clip.duration);
			const is = clipsOf(now).find(({ id }) => id === clip.id);
			const wanted = clip.duration / ((Number.parseFloat(rate) || 1) / (clip.retime?.rate ?? 1));
			if (Math.abs(is.duration - wanted) > S / 10) throw Error(`${clip.duration / S} s at ${rate} is ${is.duration / S} s`);
			await oneStep(before, `speed ${rate}`);
			return `${rate} at ${(clip.startTime / S).toFixed(2)}`;
		},
		async freeze() {
			const clip = any(await long());
			const before = await text();
			await key("Escape");
			await go((clip.startTime + clip.duration * 0.4) / S);
			const all = (await clips()).length;
			await pressAt('#bar [data-key="cuts"]');
			await wait(150);
			const line = page.locator("#menu button", { hasText: t("Freeze frame", "Bekukan") }).first();
			if (!(await line.isVisible())) throw Error("the button for a frozen frame is not there");
			if (await line.evaluate((one) => one.disabled || one.ariaDisabled === "true")) return (await key("Escape"), "something else stands there");
			await line.click();
			await becomes("a frozen frame", (_, now) => now.length > all, 20000);
			await oneStep(before, "a frozen frame");
		},
		/** Some clips become one, and it is taken apart again. */
		async compound() {
			const list = await main();
			const from = Math.floor(chance() * (list.length - 3));
			const two = list.slice(from, from + 2);
			const before = await text();
			const { place } = await pick(two[0]);
			const next = (await p.inView(two[1].name)).filter(({ x }) => x > place[0]).at(0);
			if (!next) return "the next one is out of view";
			await page.keyboard.down("Shift");
			await page.mouse.click(next.x + Math.min(20, next.width / 2), next.y + next.height / 2);
			await page.keyboard.up("Shift");
			await does("Alt+g", "a compound clip");
			await becomes("a compound clip", ({ tracks }) => tracks.main.elements.some(({ type }) => type === "compound"));
			await oneStep(before, "a compound clip");
			await p.whole();
			await pick((await main()).find(({ type }) => type === "compound"));
			if (chance() < 0.5) {
				await does("Alt+Shift+g", "taking it apart");
				const now = await main();
				if (now.length !== list.length) throw Error(`${now.length} pieces after it was taken apart, and ${list.length} before`);
				return "made and taken apart";
			}
			return "made";
		},
		/** Several clips are cut out and pasted elsewhere. */
		async carry() {
			const loose = (await clips()).filter(({ type, caption, locked }) => ["text", "image"].includes(type) && !caption && !locked);
			if (!loose.length) return "nothing to carry";
			const one = any(loose);
			const before = await text();
			await pick(one);
			await does("Control+x", "cutting it out");
			await go(((await length()) - one.duration / S) * chance());
			await does("Control+v", "pasting it");
			const now = await clips();
			const there = now.find(({ name, duration, type }) => name === one.name && type === one.type && duration === one.duration);
			if (!there) throw Error(`${one.name} did not come back as it was`);
			await does("Control+z");
			same(before, await does("Control+z"), "two undos after cutting and pasting");
			await does("Control+Shift+z");
			await does("Control+Shift+z");
			return one.name;
		},
		/** The part between In and Out goes, and all tracks close up. */
		async range() {
			const last = await length();
			const a = last * (0.2 + 0.5 * chance());
			const before = await text();
			const cuts = (await main()).length;
			await key("Escape");
			await go(a);
			await key("i");
			await wait(100);
			await go(a + 0.5);
			await key("o");
			await wait(100);
			await does("Shift+Delete", "cutting out the part");
			const now = await length();
			if (now > last - 0.4) throw Error(`the film is ${now} s after half a second was cut out of ${last} s`);
			await key("Alt+x");
			await wait(200);
			for (let i = 0; i < 4 && plain(await text()) !== plain(before); i++) await key("Control+z"), await wait(250);
			same(before, await text(), "undo after cutting out a part");
			for (let i = 0; i < 4; i++) await key("Control+Shift+z"), await wait(200);
			return `${cuts} pieces, ${(last - now).toFixed(2)} s gone`;
		},
		/** The words of a caption are put right, and one goes. */
		async recaption() {
			const all = sorted((await clips()).filter(({ caption }) => caption));
			if (all.length < 3) return "no captions";
			const one = any(all.slice(0, -1));
			await pick(seen(one));
			const area = page.locator("#settings textarea").first();
			if (!(await area.isVisible())) throw Error("the words of the caption are not there to change");
			const words = `yang benar ${Math.floor(chance() * 100)}`;
			await area.click();
			await key("Control+a");
			await page.keyboard.type(words, { delay: 12 });
			await key("Escape");
			await becomes("other words of the caption", (_, now) => JSON.stringify(now.find(({ id }) => id === one.id) ?? "").includes(words.split(" ").at(-1)));
			const left = (await clips()).filter(({ caption }) => caption);
			const gone = left.find(({ id }) => id !== one.id);
			await pick(seen(gone));
			await does("Delete", "deleting a caption");
			const now = await clips();
			if (now.some(({ id }) => id === gone.id) || now.filter(({ caption }) => caption).length !== left.length - 1) throw Error("not that one caption is gone");
			return words;
		},
		async sound() {
			const clip = any(await long());
			const before = await text();
			const all = (await clips()).length;
			await pick(clip);
			await does("Control+Shift+s", "detaching the sound");
			if ((await clips()).length !== all + 1) throw Error(`${(await clips()).length} clips after the sound was detached, ${all} before`);
			await oneStep(before, "detaching the sound");
			return `${clip.name} at ${(clip.startTime / S).toFixed(2)}`;
		},
		/** A file that clips play is not taken out of the bin, and one without clips is. */
		async bin() {
			const used = (await main())[0].name;
			await openTab("Media");
			const tile = page.locator("#bin .tile", { has: page.locator(".label", { hasText: used }) }).first();
			await tile.evaluate((one) => one.scrollIntoView({ block: "center" }));
			const before = await text();
			await tile.click({ button: "right" });
			await press(t("Remove", "Keluarkan"), "#tile-menu");
			await wait(500);
			const told = await p.note();
			// The browser writes down each answer that is a no.
			day.expected(/status of 422/);
			if (!told.includes(used)) throw Error(`nothing says why ${used} stays: "${told}"`);
			same(before, await text(), "a file that is used stays");
			await key("Escape");
			return told;
		},
		/** It plays while the person cuts. */
		async playing() {
			await go(0);
			await key("Escape");
			const was = await text();
			const before = (await main()).length;
			await key("Space");
			for (let i = 0; i < 3; i++) {
				await wait(900 + chance() * 500);
				await key("Control+Shift+b");
			}
			const { playhead } = await p.report();
			await key("Space");
			if (!(playhead > S / 2)) throw Error(`the film stands at ${playhead / S} s`);
			// A busy computer does the last one a moment later.
			await wait(600);
			const cuts = (await main()).length - before;
			if (!cuts) throw Error("no cut was made while it played");
			// A press on a cut of the main track may cut only what lies above it: that is a step too.
			for (let i = 0; i < 3 && plain(await text()) !== plain(was); i++) await does("Control+z");
			same(was, await text(), "after the cuts are taken back");
			return `${cuts} cuts while it played`;
		},
		/** Everything after the playhead is taken and moved on by frames. */
		async shove() {
			const before = await text();
			const loose = (await clips()).filter(({ type, caption, locked }) => type === "text" && !caption && !locked);
			if (!loose.length) return "no text";
			// One that has room after it.
			const all = await clips();
			const one = any(loose.filter((text) => !all.some((next) => next.track === text.track && next.startTime >= end(text) && next.startTime < end(text) + S)));
			if (!one) return "no text has room";
			await pick(one);
			await page.keyboard.down("Alt");
			for (let i = 0; i < 12; i++) await page.keyboard.down("ArrowRight"), await wait(30);
			await page.keyboard.up("ArrowRight");
			await page.keyboard.up("Alt");
			await becomes("the text later", (_, now) => now.find(({ id }) => id === one.id)?.startTime > one.startTime);
			await wait(200);
			same(before, await does("Control+z"), "one undo after a held key");
			await does("Control+Shift+z");
			return one.name;
		},
		/** The same project goes on a phone, and then here again. */
		async onPhone() {
			const other = await day.another({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
			try {
				await other.wait(800);
				await other.page.screenshot({ path: `${day.pictures}/${day.label()}-phone.png` });
				same(await text(), await other.text(), "the phone has another project");
				const half = (await long())[0];
				await other.go((half.startTime + half.duration / 2) / S);
				const was = (await main()).length;
				const now = await other.report();
				// The piece under the playhead is tapped, and then the button.
				const piece = (await main()).find((one) => one.startTime <= (now.playhead ?? 0) && end(one) > now.playhead);
				// Closer, until a finger can meet it.
				for (let i = 0; i < 12 && !(await other.inView(piece.name)).some(({ width }) => width > 30); i++) await other.key("="), await wait(150);
				// With many tracks the main one is below the edge.
				const line = await other.page.locator("#surface").boundingBox();
				for (let i = 0; i < 20 && !(await other.inView(piece.name)).some(({ y, height }) => height > 20 && y + height < other.page.viewportSize().height - 70); i++) {
					await other.page.mouse.move(line.x + 200, other.page.viewportSize().height - 200);
					await other.page.mouse.wheel(0, 60);
					await wait(120);
				}
				const at = await other.page.evaluate(({ name, from }) => {
					const starts = (one) => /, ([\d:.]+) /.exec(one.ariaLabel)[1].split(":").reduce((sum, part) => sum * 60 + Number(part), 0) + 0.05;
					const all = [...document.querySelectorAll("#access button")].filter((one) => one.ariaLabel.startsWith(`${name}, `));
					const { x, y, width, height } = all.toSorted((a, b) => Math.abs(starts(a) - from) - Math.abs(starts(b) - from))[0].getBoundingClientRect();
					return [x + width / 2, y + height / 2];
				}, { name: piece.name, from: piece.startTime / S });
				await other.page.touchscreen.tap(...at);
				await other.wait(300);
				await other.page.locator('#bar [data-key="split-picked"]').tap({ timeout: 5000 });
				await becomes("the cut of the phone", ({ tracks }) => tracks.main.elements.length === was + 1);
				await other.page.evaluate(() => window.editor.seat().settled());
				same(await other.text(), await text(), "after a cut on the phone");
			} finally {
				await other.page.screenshot({ path: `${day.pictures}/${day.label()}-phone-cut.png` }).catch(() => {});
				await other.page.context().close();
			}
		},
		/** The wrong text, dragged by its end and back, with Escape in the middle. */
		async regret() {
			const clip = any(await long());
			const { x, y, width, height } = await pick(clip);
			const before = await text();
			await drag([x + width - 2, y + height / 2], [x + width - 40, y + height / 2], { drop: false });
			await key("Escape");
			await page.mouse.up();
			await wait(300);
			same(before, await text(), "a drag that ended with Escape");
		},
		/** Everything is deleted by mistake, and is there again after one step. */
		async all() {
			const before = await text();
			await key("Escape");
			await key("Control+a");
			await wait(150);
			await does("Delete", "deleting everything");
			const left = (await clips()).filter(({ locked }) => !locked).length;
			if (left) throw Error(`${left} clips are left after everything was deleted`);
			await p.page.screenshot({ path: `${day.pictures}/${day.label()}-empty.png` });
			await oneStep(before, "deleting everything");
			same(before, await does("Control+z"), "undo once more");
			await p.whole();
		},
		/** The film becomes square to see how that looks, and upright again. */
		async square() {
			const before = await text();
			await pressAt('#head [data-key="frame"]');
			await pressAt('#scene-card [data-key="size:1:1"]');
			await wait(400);
			if (plain(await text()) === plain(before)) throw Error(`the frame is the same. The page says "${await p.note()}"`);
			await key("Escape");
			if (await page.locator("#scene-card").isVisible()) await pressAt('#head [data-key="frame"]');
			await p.still(`${day.label()}-square`);
			await day.focus();
			same(before, await does("Control+z"), "one undo after another frame");
		},
		/** A version is kept, pieces go, and the version comes back. */
		async version() {
			const before = await text();
			const open = async () => {
				await press(t("Project", "Proyek"), "#head");
				await press(t("Earlier versions", "Versi sebelumnya"), "#menu");
			};
			const rows = page.locator("#versions li button");
			await open();
			await press(t("Save this one", "Simpan yang ini"), "#versions");
			await wait(700);
			await page.screenshot({ path: `${day.pictures}/${day.label()}-versions.png` });
			await key("Escape");
			await day.focus();
			for (let i = 0; i < 2; i++) {
				await pick((await main()).at(-2));
				await does("Delete", "deleting a piece");
			}
			const after = await text();
			await open();
			await rows.first().click();
			await becomes("the version", (_, __, all) => plain(JSON.stringify(all)) === plain(before));
			await wait(300);
			await day.focus();
			same(after, await does("Control+z"), "undo of an earlier version");
			await does("Control+z");
			same(before, await does("Control+z"), "three undos after an earlier version");
		},
		/** Pauses of a piece are closed by one press. */
		async pauses() {
			const clip = (await long()).toSorted((a, b) => b.duration - a.duration)[0];
			const before = await text();
			await pick(clip);
			await press(t("Tighten pauses", "Rapatkan jeda"), "#settings");
			await page.waitForFunction(() => /\d|long|panjang/.test(document.querySelector("#pauses p")?.textContent ?? ""), null, { timeout: 15000 }).catch(() => {});
			await wait(300);
			const go = page.locator("#pauses button").last();
			const has = await go.isEnabled();
			await (has ? go : page.locator("#pauses button").first()).click();
			await wait(800);
			const said = has ? await p.note() : "no pause";
			await day.focus();
			if (plain(await text()) === plain(before)) {
				if (!said) throw Error("nothing happens and nothing is said");
				return said;
			}
			await oneStep(before, "closing the pauses");
			return said;
		},
		/** Captions are made again after the film was cut in another way. */
		async captionsAgain() {
			if (!(await clips()).some(({ caption }) => caption)) return "no captions";
			const before = await text();
			await key("Escape");
			await openTab("Captions", "Caption");
			await pressAt('#bin [data-key="caption"]');
			await wait(1500);
			await day.focus();
			const now = (await clips()).filter(({ caption }) => caption);
			if (now.length < 3) throw Error(`${now.length} captions after they were made again. The page says "${await p.note()}"`);
			if (plain(await text()) !== plain(before)) await oneStep(before, "captions made again");
			return `${now.length} captions`;
		},
		/** The server dies while an AI works. What it was told is done is there. */
		async aiCut() {
			const before = (await main()).length;
			let done = 0;
			const work = (async () => {
				for (let i = 0; i < 60; i++) {
					await day.agent([{ do: "text.add", text: `cut off ${i}`, start: 0.1 + i * 0.1, duration: 0.1 }]);
					done++;
				}
			})().catch(() => {});
			await wait(40 + chance() * 250);
			await day.server.away();
			await work;
			await day.server.back();
			await wait(300);
			const now = await clips();
			const there = now.filter(({ params }) => /^cut off \d+$/.test(params?.content ?? "")).length;
			if (there < done) throw Error(`the AI heard that ${done} texts are there, and ${there} are`);
			if (now.filter(({ type }) => type === "video").length < before) throw Error("pieces are gone");
			return `${done} of 60 texts`;
		},
		/** Two tabs lose the server, both go on with the same pieces, and it comes back: then both show one project. */
		async apartAgain() {
			const other = await day.another();
			try {
				const list = await long();
				const both = any(list);
				const mine = list.find(({ id }) => id !== both.id) ?? both;
				await day.server.away();
				const does2 = async (how) => {
					const was = plain(await other.text());
					await how();
					for (let i = 0; i < 60 && plain(await other.text()) === was; i++) await wait(40);
					if (plain(await other.text()) === was) throw Error("nothing happened in the second tab");
				};
				await other.page.bringToFront();
				await does2(async () => (await other.pick(both), await other.key("Delete")));
				await does2(async () => (await other.go(0.5), await other.key("m"), await other.key("Escape")));
				await page.bringToFront();
				await go((both.startTime + both.duration / 2) / S);
				await does("Control+Shift+b", "a cut without the server");
				await pick(mine);
				await does("Control+d", "a copy without the server");
				await day.server.back();
				await other.page.waitForFunction(() => window.editor.seat().online, null, { timeout: 30000, polling: 50 });
				for (const one of [other, p, other]) await one.page.evaluate(() => window.editor.seat().settled());
				for (let i = 0; i < 50 && plain(await text()) !== plain(await other.text()); i++) await wait(100);
				same(await text(), await other.text(), "two tabs that worked without the server");
				await page.screenshot({ path: `${day.pictures}/${day.label()}-together.png` });
				const now = plain(await text());
				await key("Control+z");
				await wait(500);
				if (plain(await text()) === now) throw Error(`undo does nothing after that. The page says "${await p.note()}"`);
				await p.page.evaluate(() => window.editor.seat().settled());
				for (let i = 0; i < 50 && plain(await text()) !== plain(await other.text()); i++) await wait(100);
				same(await text(), await other.text(), "two tabs after undo");
			} finally {
				await other.page.close();
				await page.bringToFront();
			}
		},
		/** All the way back to where the page was opened, and on to the end again. */
		async far() {
			// After something new nothing is left to redo from before.
			await go((await length()) * 0.77);
			await does("m", "a note");
			await key("Escape");
			const now = await text();
			/** As long as the button for it can be pressed: a busy computer does a press a moment later. */
			const offered = (which) => page.locator(`#bar [data-key="${which}"]`).evaluate((one) => !one.disabled && one.ariaDisabled !== "true");
			const press = async (keys, which) => {
				let count = 0;
				for (let still = 0; still < 20 && count < 600; ) {
					if (!(await offered(which))) {
						await wait(100);
						if (!(await offered(which))) break;
					}
					const was = await text();
					await key(keys);
					await wait(25);
					if ((await text()) === was) still++, await wait(50);
					else (still = 0), count++;
				}
				return count;
			};
			const back = await press("Control+z", "undo");
			const on = await press("Control+Shift+z", "redo");
			day.same(now, await text(), `${back} steps back and ${on} on`);
			return `${back} steps back and ${on} on`;
		},
		/** The server goes and comes four times in a row, and the person never stops. */
		async flicker() {
			const last = await length();
			let on = true;
			let presses = 0;
			const work = (async () => {
				while (on) {
					await go(last * chance());
					await key("m");
					await key("Escape");
					if (chance() < 0.3) await key("Control+z");
					presses++;
					await wait(50);
				}
			})();
			work.catch(() => {});
			try {
				for (let i = 0; i < 4; i++) {
					await wait(200 + chance() * 500);
					await day.server.away();
					await wait(chance() * 600);
					await day.server.back();
				}
			} finally {
				on = false;
			}
			await work;
			return `${presses} presses`;
		},
		/** A held key goes back far, and a held key comes again. */
		async heldUndo() {
			const last = await length();
			for (let i = 0; i < 8; i++) {
				await go(last * (0.05 + 0.1 * i) + 0.03);
				await does("m", "a note");
				await key("Escape");
			}
			const now = await text();
			const hold = async (keys, letter) => {
				for (const one of keys) await page.keyboard.down(one);
				for (let i = 0; i < 8; i++) await page.keyboard.down(letter), await wait(35);
				await page.keyboard.up(letter);
				for (const one of keys) await page.keyboard.up(one);
				await wait(500);
			};
			await hold(["Control"], "z");
			if (plain(await text()) === plain(now)) throw Error("a held undo does nothing");
			await hold(["Control", "Shift"], "z");
			same(now, await text(), "as many redos as undos with a held key");
		},
		/** A small window, as on a laptop with the browser's bars, for a while. */
		async small() {
			const size = page.viewportSize();
			await page.setViewportSize({ width: 1200, height: 620 });
			try {
				await wait(500);
				await pick((await main())[1]);
				await page.screenshot({ path: `${day.pictures}/${day.label()}-in-a-small-window.png` });
				const before = await text();
				await does("Control+d", "a copy in a small window");
				same(before, await does("Control+z"), "undo in a small window");
			} finally {
				await page.setViewportSize(size);
				await wait(400);
			}
		},
		async reverse() {
			const clip = (await long()).toSorted((a, b) => a.duration - b.duration)[0];
			const before = await text();
			await choose(clip, "Edit", t("Reverse", "Balik"));
			await becomes("a piece that plays backwards", (_, now) => JSON.stringify(now.find(({ id }) => id === clip.id)) !== JSON.stringify(clipsOf(p.sceneIn(before)).find(({ id }) => id === clip.id)), 90000);
			await p.whole();
			await oneStep(before, "playing backwards");
		},
		/** The project goes into one file and is opened from that, as on another computer. */
		async oneFile() {
			const got = page.waitForEvent("download", { timeout: 60000 });
			got.catch(() => {});
			await press(t("Project", "Proyek"), "#head");
			await press(t("Save as one file", "Simpan jadi satu file"), "#menu");
			const file = await got;
			const path = `${day.pictures}/${day.label()}-${file.suggestedFilename()}`;
			await file.saveAs(path);
			await day.focus();
			const moments = [0.2, 0.5, 0.8];
			const last = await length();
			const look = async (who, name) => {
				const out = [];
				for (const [i, part] of moments.entries()) {
					await who.go(Math.round(part * last * 30) / 30);
					await who.wait(100);
					out.push(await who.still(`${day.label()}-${name}-${i}`));
				}
				return out;
			};
			const here = await look(p, "here");
			const other = await day.fresh();
			try {
				await other.page.locator("#new").waitFor();
				await other.dropFiles([path], [700, 500]);
				await other.page.waitForURL(/shared=/, { timeout: 60000 });
				await other.page.waitForFunction(() => window.editor?.seat()?.online && window.editor.report() && !document.querySelector("#opening[open]"), null, { timeout: 60000, polling: 50 });
				await wait(1500);
				// The files have other ids there, and the project a name of its own.
				const bare = (text) => {
					const all = JSON.parse(text);
					const names = new Map();
					return JSON.stringify(all.scenes, (key, value) => {
						if (["createdAt", "updatedAt", "revision"].includes(key)) return 0;
						if (key !== "mediaId" || !value) return value;
						if (!names.has(value)) names.set(value, names.size);
						return `file ${names.get(value)}`;
					});
				};
				same(bare(await text()), bare(await other.text()), "the project out of one file");
				const there = await look(other, "there");
				for (const [i, one] of here.entries()) {
					const by = apart(one, there[i]);
					if (by.average > 2 || by.off > 1) throw Error(`out of one file the picture at ${(moments[i] * last).toFixed(2)} s is off by ${by.average.toFixed(1)} and ${by.off.toFixed(1)} %`);
				}
			} finally {
				await other.page.close();
				await page.bringToFront();
				rmSync(path, { force: true });
			}
			return file.suggestedFilename();
		},
	};
}
