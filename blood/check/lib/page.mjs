import fs from "node:fs";
import path from "node:path";
import { equal } from "./checks.mjs";
import { FILES, SAMPLE } from "./project.mjs";

// Where things are in a window of 1100 by 720 points, from editor/theme.blood.
/** The left edge of the timeline, right of the names of the tracks. */
export const SIDE = 172;
/** The top of the first track, and the middle of the ruler. */
export const TRACKS = 376;
export const RULER = TRACKS - 14;
/** The height of a track with film strips and of one without. */
export const HIGH = 56;
export const LOW = 32;
/** In `SAMPLE`: the middle of the texts, and a line through the film strips above their middle. */
export const TITLES = TRACKS + LOW / 2;
export const FILM = TRACKS + LOW + 24;
export const SOUND = TRACKS + LOW + HIGH + LOW / 2;
export const FILM_W = 57;
/** The colours of the tracks, the main one second, and of a menu. */
export const FLOOR = [0x1b, 0x1d, 0x22];
export const MAIN_FLOOR = [0x22, 0x26, 0x2e];
export const MENU = [0x2a, 0x2d, 0x34];
/** Where the commands of an open menu are. */
export const MENUS = "#menu";
/** Points per second for every zoom step from editor/app.blood that a film of less than an hour has. */
const ZOOM = [0.2, 0.5, 1, 2, 5, 10, 20, 40, 80, 160, 320, 640, 1280, 2560];
const TICKS = 120;

/** The editor in a browser tab, with what a user does in it and what can be seen. */
export class EditorPage {
	/** The step of `ZOOM` the timeline has. A project opens with the one that shows all of it. */
	zoom = 7;
	errors = [];
	/** Who asked for each address. */
	asked = new Map();

	/** The pages that are open now. */
	static all = new Set();

	/** What is on the screen when a check fails, as `failed-<number>-….png` beside the other pictures. */
	static async seen(number) {
		for (const page of [...EditorPage.all].slice(-4)) {
			const [folder, name] = [path.dirname(page.picture), path.basename(page.picture)];
			if (page.tab.isClosed()) EditorPage.all.delete(page);
			else await page.tab.screenshot({ path: `${folder}/failed-${number}-${name}-${[...EditorPage.all].indexOf(page)}.png`, timeout: 5000 }).catch(() => {});
		}
	}

	/** `eye` is a second tab that reads the pictures. */
	constructor(tab, eye, picture) {
		EditorPage.all.add(this);
		this.tab = tab;
		this.eye = eye;
		this.picture = picture;
		tab.on("console", (message) => {
			// A file that did not come: which one is in the place of the message, not in its words.
			const { url } = message.location();
			const where = message.text().startsWith("Failed to load resource") ? ` ${url}${this.asked.has(url) ? `, asked for ${this.asked.get(url)}` : ""}` : "";
			if (message.type() === "error") this.errors.push(message.text() + where);
			if (message.type() === "warning")
				console.log(`  warning: ${message.text().slice(0, 200)}`);
		});
		tab.on("pageerror", (error) => this.errors.push(String(error)));
		this.#follow();
		const { mouse } = tab;
		const plain = mouse.dblclick.bind(mouse);
		mouse.dblclick = async (x, y, options) => (options || !(await this.#twice(x, y)) ? plain(x, y, options) : undefined);
	}

	/**
	 * Two presses as quick as a hand makes them, also where a busy computer is late with the second: the browser is told when
	 * each was. False in a browser that can't be told.
	 */
	async #twice(x, y) {
		const wire = await this.tab.context().newCDPSession(this.tab).catch(() => null);
		if (!wire) return false;
		await this.tab.mouse.move(x, y);
		const began = Date.now();
		for (const [i, [type, clickCount]] of [["mousePressed", 1], ["mouseReleased", 1], ["mousePressed", 2], ["mouseReleased", 2]].entries())
			await wire.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount, timestamp: (began + i) / 1000 });
		await wire.detach();
		return true;
	}

	/** Remembers which line asked for each address. Only Chrome tells it. */
	async #follow() {
		const wire = await this.tab.context().newCDPSession(this.tab).catch(() => null);
		if (!wire) return;
		wire.on("Network.requestWillBeSent", ({ request, initiator: { type, stack, url = "" }, type: kind }) => {
			const frames = (stack?.callFrames ?? []).slice(0, 3).map(({ url, lineNumber, functionName }) => `${url.replace(/^.*\/web\//, "")}:${lineNumber + 1} ${functionName}`);
			this.asked.set(request.url, `by a ${kind} of ${frames.join(" < ") || url || type}`);
		});
		await wire.send("Network.enable").catch(() => {});
	}

	/** Opens the page, and `project` in it. */
	async open(address, project = SAMPLE) {
		await this.tab.bringToFront();
		await this.tab.goto(address);
		await this.until(
			() => window.editor?.stats.drawn > 0 && editor.report(),
			"the first frame",
			20000,
		).catch(async (error) => {
			const shown = await this.tab.textContent("#error");
			throw shown ? Error(shown) : error;
		});
		await this.prepare();
		if (project) await this.openProject(project);
	}

	/** Opens a project, with the made-up media of `FILES`. */
	async openProject(project) {
		const opened = await this.tab.evaluate(
			async ([text, files]) => {
				const list = madeUpFiles(files);
				const before = editor.report().opened;
				await editor.openProject(text, list);
				return editor.report().opened - before;
			},
			[JSON.stringify(project), FILES],
		);
		equal(opened, 1, "projects opened");
		await this.settle();
		await this.readZoom();
	}

	/** Opens the project `id` of the server in this tab, with the made-up media of `FILES`. */
	async openShared(id) {
		const opened = await this.tab.evaluate(
			async ([id, files]) => {
				const opened = await editor.openShared(id);
				if (opened) editor.addFiles(madeUpFiles(files));
				return opened;
			},
			[id, FILES],
		);
		equal(opened, true, "the server's project opened");
		await this.settle();
		await this.readZoom();
	}

	/** Gives the page the made-up files again. The server has none of them, so any news of its files takes them away. */
	async haveFiles() {
		await this.tab.evaluate((files) => editor.addFiles(madeUpFiles(files)), FILES);
		await this.settle();
	}

	/** Waits until the server has every step of this tab, and this tab every step of the server. */
	async settled() {
		await this.tab.evaluate(() => editor.seat().settled());
		await this.wait();
	}

	/** Puts `madeUpFiles` into the page: the files of `FILES` as pictures and tones made there. */
	async prepare() {
		await this.tab.evaluate(() => {
			window.madeUpFiles = (files) => {
				const paint =
					({ hue, seconds }) =>
					(ink, w, h, at) => {
						const part = at / seconds;
						ink.fillStyle = `hsl(${hue + 60 * part} 65% 45%)`;
						ink.fillRect(0, 0, w, h);
						ink.fillStyle = "#fff";
						ink.fillRect(w * 0.9 * part, h * 0.4, w * 0.1, h * 0.2);
					};
				const tone = ({ tone, seconds }) => {
					const samples = 8000 * seconds;
					const wav = new DataView(new ArrayBuffer(44 + samples));
					const write = (at, letters) =>
						[...letters].forEach((c, i) =>
							wav.setUint8(at + i, c.charCodeAt(0)),
						);
					write(0, "RIFF");
					wav.setUint32(4, 36 + samples, true);
					write(8, "WAVEfmt ");
					wav.setUint32(16, 16, true);
					wav.setUint16(20, 1, true);
					wav.setUint16(22, 1, true);
					wav.setUint32(24, 8000, true);
					wav.setUint32(28, 8000, true);
					wav.setUint16(32, 1, true);
					wav.setUint16(34, 8, true);
					write(36, "data");
					wav.setUint32(40, samples, true);
					for (let i = 0; i < samples; i++) {
						const wave = Math.sin((i * tone * 2 * Math.PI) / 8000);
						wav.setUint8(44 + i, 128 + 4 * wave);
					}
					return URL.createObjectURL(new Blob([wav], { type: "audio/wav" }));
				};
				window.madeUp = Object.fromEntries(
					files.map((file) => [file.id, { ...file, paint: paint(file) }]),
				);
				return files.map(({ hue, tone: hertz, ...file }) =>
					hertz
						? { ...file, url: tone({ ...file, tone: hertz }) }
						: { ...file, paint: madeUp[file.id].paint },
				);
			};
		});
	}

	/** Finds the zoom from the first clip that is wholly in view, by its times and its width. */
	async readZoom() {
		const found = await this.tab.evaluate(() => {
			const right = document.getElementById("surface").clientWidth - 14;
			for (const button of document.querySelectorAll("#access button")) {
				const span = /, (\d+):([\d.]+) to (\d+):([\d.]+)/.exec(
					button.ariaLabel,
				);
				const { width, right: end } = button.getBoundingClientRect();
				if (!span || end >= right) continue;
				const [, m0, s0, m1, s1] = span.map(Number);
				return width / ((m1 - m0) * 60 + s1 - s0);
			}
			return 0;
		});
		if (!found) return;
		const off = (points) => Math.abs(Math.log(points / found));
		this.zoom = ZOOM.indexOf(ZOOM.toSorted((a, b) => off(a) - off(b))[0]);
	}

	/** Waits until the frame is drawn and all of its small pictures are there. */
	async settle() {
		await this.wait(100);
		// However many there are and however slow the computer is: only when no other one comes they are late.
		// The editor itself tries three times to open a file, for eight seconds each (film.js), and that is no fault yet.
		await this.untilNoneComes(() => editor.filmsReady(), () => editor.filmsCame() + editor.waves.heard + editor.waves.kept, "the film strips", 30000);
		await this.wait();
	}

	/** The editor in this style and language, its frame as it comes. */
	async setStyle(style, lang) {
		await this.tab.evaluate((text) => editor.send({ kind: "settings", text }), JSON.stringify({ style, lang, upper: 0, bin: 0, settings: 0, given: [], taken: [] }));
		await this.wait(400);
	}

	/**
	 * Pictures of what lies over the editor at `inside`, in CapCut's style or another one, in both languages and in a
	 * narrow and a wide window. `open(say)` opens it, with `say(english, indonesian)` for the names it presses, and Escape closes it.
	 * Fails when a control goes out of it.
	 */
	async pictures(name, inside, open, style = "capcut") {
		try {
			for (const lang of ["en", "id"]) {
				await this.setStyle(style, lang);
				for (const [width, height] of [[1100, 720], [1920, 1080]]) {
					await this.tab.setViewportSize({ width, height });
					await this.wait(300);
					await open((english, indonesian) => (lang === "id" ? indonesian : english));
					await this.look(`${name}-${lang}-${width}`);
					const out = await this.tab.evaluate((inside) => {
						const box = document.querySelector(inside).getBoundingClientRect();
						const goesOut = (one) => {
							const { right, left } = one.getBoundingClientRect();
							return right > box.right + 0.5 || left < box.left - 0.5 || (one.localName === "button" && one.scrollWidth > one.clientWidth + 1);
						};
						return [...document.querySelectorAll(`${inside} :is(button, select, input)`)].filter((one) => one.offsetParent && goesOut(one)).map((one) => one.ariaLabel || one.textContent);
					}, inside);
					if (out.length) throw Error(`${lang}, ${width} wide: ${out.join(", ")} go out`);
					await this.key("Escape");
				}
			}
		} finally {
			// What comes after it finds the window as it was, also when this fails.
			await this.tab.setViewportSize({ width: 1100, height: 720 });
			await this.setStyle("plain", "en");
		}
	}

	/** Loses the graphics card, for the time `times`. */
	async loseGraphics(times) {
		await this.tab.evaluate(() => editor.loseGraphics());
		for (let i = 0; i < 40 && (await this.stats()).losses < times; i++)
			await this.wait(50);
		equal((await this.stats()).losses, times, "losses");
		await this.wait(500);
	}

	close() {
		return this.tab.context().close();
	}

	noErrors() {
		// A part of a file that did not come whole, as when the page is left: the reader says that it asks once more. One that
		// does not come then either is a note of the page.
		const errors = this.errors.filter((error) => !/^(Retrying failed fetch|Error while reading response stream\. Attempting to resume)\./.test(error));
		if (errors.length) throw Error(errors[0].slice(0, 200));
	}

	// Looking ------------------------------------------------------------------------------------

	wait(ms = 150) {
		return this.tab.waitForTimeout(ms);
	}

	/** `given` is handed to `condition`, which runs in the page. */
	async until(condition, what, timeout = 8000, given = null) {
		await this.tab.waitForFunction(condition, given, { timeout }).catch(() => {
			throw Error([`waited too long for ${what}`, ...this.errors].join("; "));
		});
	}

	/**
	 * For work whose length is up to the computer: waits for `condition` as long as `count`, which also runs in the page,
	 * goes on changing, and fails when it stood still for `quiet` milliseconds.
	 */
	async untilNoneComes(condition, count, what, quiet = 10000) {
		let [came, since, first] = [null, 0, null];
		for (;;) {
			const [isDone, now] = await this.tab.evaluate(`[!!(${condition})(), (${count})()]`);
			if (isDone) return;
			first ??= now;
			if (now !== came) [came, since] = [now, Date.now()];
			else if (Date.now() - since > quiet) throw Error([`waited too long for ${what}: nothing new after ${now - first} that came`, ...this.errors].join("; "));
			await this.wait(50);
		}
	}

	/**
	 * Milliseconds that the page's own thread had the processor while `run` ran, and its answer: `[ms, answer]`. Other
	 * programs that run beside the page make the clock go on, and not this.
	 */
	async worked(run) {
		const wire = await this.tab.context().newCDPSession(this.tab);
		await wire.send("Performance.enable", { timeDomain: "threadTicks" });
		const now = async () => (await wire.send("Performance.getMetrics")).metrics.find(({ name }) => name === "TaskDuration").value;
		const before = await now();
		const answer = await run();
		const ms = 1000 * ((await now()) - before);
		await wire.detach();
		return [ms, answer];
	}

	/** What the interface tells the page, see `report` in web/bridge.js. */
	report() {
		return this.tab.evaluate(() => editor.report());
	}

	stats() {
		return this.tab.evaluate(() => ({ ...editor.stats }));
	}

	texts() {
		return this.tab.evaluate(() => editor.texts().map((run) => run.text));
	}

	/**
	 * Takes a picture and answers a function that reads the colour of a pixel in it. `clip` is the
	 * part of the window to take, `{ x, y, width, height }`.
	 */
	async look(name, clip) {
		const file = await this.tab.screenshot({
			path: `${this.picture}-${name}.png`,
			clip,
		});
		return this.#pixels(name, file.toString("base64"));
	}

	/**
	 * The picture of the film as the drawer has it, answered like `look`. A screenshot is white there: a software
	 * card shows nothing on the canvas itself.
	 */
	async still(name, how = { width: 320, height: 180 }) {
		const data = await this.tab.evaluate(async (how) => {
			const bitmap = await editor.still(how);
			const canvas = Object.assign(document.createElement("canvas"), { width: bitmap.width, height: bitmap.height });
			canvas.getContext("2d").drawImage(bitmap, 0, 0);
			return canvas.toDataURL().split(",")[1];
		}, how);
		fs.writeFileSync(`${this.picture}-${name}.png`, Buffer.from(data, "base64"));
		return this.#pixels(name, data);
	}

	/** Puts the playhead at a second of the open scene, also one that is not in view. */
	go(seconds) {
		return this.tab.evaluate((at) => editor.send({ kind: "go", scene: editor.where().scene, at }), seconds * 120000);
	}

	/** Goes to a second of the film and waits until the preview has it whole. Answered like `still`. */
	async stillAt(seconds, name) {
		await this.go(seconds);
		await this.until(
			(seconds) => {
				const { seconds: at, left } = editor.picture() ?? {};
				return left && left.sources + left.spaces === 0 && Math.abs(at - seconds) < 0.05;
			},
			`the picture at ${seconds} s`,
			15000,
			seconds,
		);
		return this.still(name);
	}

	/** Answers a function that gives the colour at a place of this PNG. */
	async #pixels(name, png) {
		await this.eye.evaluate(
			async ([name, data]) => {
				const response = await fetch(`data:image/png;base64,${data}`);
				const bitmap = await createImageBitmap(await response.blob());
				const { width, height } = bitmap;
				const ink = new OffscreenCanvas(width, height).getContext("2d");
				ink.drawImage(bitmap, 0, 0);
				window.seen ??= {};
				window.seen[name] = ink.getImageData(0, 0, width, height);
			},
			[name, png],
		);
		return (x, y) =>
			this.eye.evaluate(
				([name, x, y]) => {
					const { data, width } = seen[name];
					const at = (y * width + x) * 4;
					return [...data.slice(at, at + 3)];
				},
				[name, Math.round(x), Math.round(y)],
			);
	}

	/**
	 * How different two pictures are: the average per colour, and the share of pixels that are clearly
	 * off, both in percent.
	 */
	difference(one, other) {
		return this.eye.evaluate(
			([one, other]) => {
				const a = seen[one].data;
				const b = seen[other].data;
				let sum = 0;
				let off = 0;
				for (let i = 0; i < a.length; i += 4) {
					let most = 0;
					for (let k = 0; k < 3; k++) {
						const by = Math.abs(a[i + k] - b[i + k]);
						sum += by;
						most = Math.max(most, by);
					}
					if (most > 40) off++;
				}
				const percent = 100 / (a.length / 4);
				return { average: (sum * percent) / 3 / 255, off: off * percent };
			},
			[one, other],
		);
	}

	/** Pretends that the window moved to another screen: 2 is two pixels per point. */
	async setSharpness(scale) {
		const session = await this.tab.context().newCDPSession(this.tab);
		await session.send("Emulation.setDeviceMetricsOverride", {
			width: 1100,
			height: 720,
			deviceScaleFactor: scale,
			mobile: false,
		});
		await this.wait(300);
	}

	/** Where a time is on the screen. `scroll` is in ticks, as in the report. */
	x(ms, scroll = 0) {
		return SIDE + ((ms - scroll / TICKS) * ZOOM[this.zoom]) / 1000;
	}

	/**
	 * The colour the film strip of a clip must have at `x`: that of the small picture that belongs
	 * there. A clip is `{ at, offset, media }`.
	 */
	async filmColor(clip, x) {
		const { scroll } = await this.report();
		const step = Math.floor((x - this.x(clip.at, scroll)) / FILM_W);
		const into = Math.round(((step + 0.5) * FILM_W * 1000) / ZOOM[this.zoom]);
		return this.tab.evaluate(
			([id, ms]) => {
				const { seconds, paint } = madeUp[id];
				// One picture for every second, from its middle.
				const count = Math.round(seconds);
				const at = Math.floor((ms / 1000 / seconds) * count);
				const middle = (Math.min(count - 1, at) + 0.5) * (seconds / count);
				const ink = new OffscreenCanvas(8, 8).getContext("2d");
				paint(ink, 8, 8, middle);
				return [...ink.getImageData(1, 1, 1, 1).data.slice(0, 3)];
			},
			[clip.media, clip.offset + into],
		);
	}

	/** Texts that are wider than the box they are drawn in. */
	async noTextTooWide() {
		const [count, wide] = await this.tab.evaluate(async () => {
			const { cssFont } = await import(new URL("draw/text.js", document.querySelector('script[src$="main.js"]').src).href);
			const ink = document.createElement("canvas").getContext("2d");
			const width = ({ face, size, text }) => {
				ink.font = cssFont(face, size);
				return ink.measureText(text).width;
			};
			// The page cuts its own texts.
			const runs = editor.texts().filter((run) => !run.page);
			const wide = runs.filter((run) => width(run) > run.w + 0.5);
			return [
				runs.length,
				wide.map((run) => `${run.text} (${width(run).toFixed(1)} in ${run.w})`),
			];
		});
		if (wide.length) throw Error(wide.slice(0, 4).join(", "));
		return `${count} texts`;
	}

	// Doing --------------------------------------------------------------------------------------

	/** The box of a button that can be pressed: a clip or a switch of the canvas, or one the page laid out. */
	async button(name, inside = "body") {
		const box = await this.tab.evaluate(
			([name, inside]) => {
				const says = (button) =>
					button.ariaLabel ??
					button.querySelector(".label")?.textContent ??
					button.textContent;
				const off = (button) =>
					button.disabled || button.ariaDisabled === "true" || !button.getClientRects().length;
				for (const root of document.querySelectorAll(inside))
					for (const button of root.querySelectorAll("button"))
						if (says(button) === name && !off(button)) {
							// A panel or a row of tabs is scrolled to it, as a person would.
							if (button.closest(".panel, #tabs, #title")) button.scrollIntoView({ block: "nearest" });
							return button.getBoundingClientRect().toJSON();
						}
				return null;
			},
			[name, inside],
		);
		if (!box) throw Error(`no button "${name}"`);
		return box;
	}

	/** Whether a button can be pressed. One that is switched off is not among the controls. */
	offers(name) {
		return this.button(name).then(
			() => true,
			() => false,
		);
	}

	/**
	 * A button in a part of the bin that is not shown now: with the tabs as signs a few stand in one place, and their names
	 * over the panel (`web/bin-places.js`).
	 */
	async buttonElsewhere(name, inside, error) {
		const open = (selector, i) =>
			this.tab.evaluate(([selector, i]) => {
				const button = document.querySelectorAll(selector)[i];
				if (!button?.offsetParent) return false;
				button.click();
				return true;
			}, [selector, i]);
		const isTab = /#tabs/.test(inside ?? "");
		const row = isTab ? "#tabs button" : "#bin-places button";
		if (!(await this.tab.evaluate(() => !!document.querySelector(".cards #bin-places")))) throw error;
		const was = await this.tab.evaluate((row) => [...document.querySelectorAll(row)].findIndex((one) => one.ariaSelected === "true"), row);
		for (let i = 0; await open(row, i); i++) {
			await this.wait();
			const found = await this.button(name, isTab ? "#bin-places" : inside).catch(() => null);
			if (found) return found;
		}
		if (await open(row, was)) await this.wait();
		throw error;
	}

	/** A line of a menu may be in a group that opens beside it: the group is opened first, as a person would. */
	groupOf(name) {
		return this.tab.evaluate((name) => {
			for (const line of document.querySelectorAll("#menu .beside[hidden] button"))
				if (line.querySelector(".label")?.textContent === name) return line.parentNode.previousElementSibling.querySelector(".label").textContent;
			return null;
		}, name);
	}

	async press(name, inside) {
		if (inside === "#menu") {
			// It opens in the next frame, which can take a while without a graphics card.
			await this.tab.waitForFunction(() => document.querySelector("#menu")?.getClientRects().length > 0, null, { timeout: 5000 }).catch(() => {});
			const group = await this.groupOf(name);
			if (group) await this.press(group, inside);
		}
		const box = await this.button(name, inside).catch((error) => this.buttonElsewhere(name, inside, error));
		await this.click(box.x + box.width / 2, box.y + box.height / 2);
	}

	async click(x, y, options) {
		await this.tab.mouse.click(x, y, options);
		await this.wait();
	}

	async key(name) {
		await this.tab.keyboard.press(name);
		await this.wait();
	}

	/** Puts the playhead at a time that is in view: by a press on the ruler, where the plain style has it. */
	async seek(ms) {
		if (!(await this.tab.evaluate(() => document.body.classList.contains("cards")))) return this.click(this.x(ms), RULER);
		await this.go(ms / 1000);
		await this.tab.evaluate(() => document.getElementById("surface").focus());
		await this.wait();
	}

	/** The box of the clip with this name, as far as it is in view. */
	clip(name) {
		return this.tab.evaluate((name) => {
			const found = [...document.querySelectorAll("#access button")].find(
				(button) => button.ariaLabel.startsWith(`${name}, `),
			);
			if (!found) throw Error(`no clip "${name}"`);
			const { x, y, width, height } = found.getBoundingClientRect();
			return { x, y, width, height, says: found.ariaLabel };
		}, name);
	}

	/** What a screen reader is told of every clip with this name. */
	clips(name) {
		return this.tab.evaluate(
			(name) =>
				[...document.querySelectorAll("#access button")]
					.map((button) => button.ariaLabel)
					.filter((label) => label.startsWith(`${name}, `)),
			name,
		);
	}

	async openMenu(x, y = FILM) {
		await this.click(x, y, { button: "right" });
	}

	async chooseInMenu(x, command, y = FILM) {
		await this.openMenu(x, y);
		await this.press(command, MENUS);
	}

	/** Drops a file made of a text on the timeline, or the one in `window.recording`. */
	async drop(x, y, { name, type, text, copies = 1 }) {
		await this.tab.evaluate(
			([x, y, name, type, text, copies]) => {
				const dataTransfer = new DataTransfer();
				const file =
					text === undefined
						? window.recording
						: new File([text], name, { type });
				dataTransfer.items.add(file);
				// More files in the same drop, with the same content.
				for (let i = 2; i <= copies; i++)
					dataTransfer.items.add(
						new File([file], `${i} ${file.name}`, { type: file.type }),
					);
				const surface = document.getElementById("surface");
				const where = {
					clientX: x,
					clientY: y,
					bubbles: true,
					cancelable: true,
				};
				for (const kind of ["dragover", "drop"])
					surface.dispatchEvent(
						new DragEvent(kind, { ...where, dataTransfer }),
					);
			},
			[x, y, name, type, text, copies],
		);
	}

	/** Drops a link out of another tab at this point, on what is there. */
	async dropLink(x, y, link) {
		await this.tab.evaluate(
			([x, y, link]) => {
				const dataTransfer = new DataTransfer();
				dataTransfer.setData("text/uri-list", link);
				const where = { clientX: x, clientY: y, bubbles: true, cancelable: true };
				for (const kind of ["dragover", "drop"])
					document.elementFromPoint(x, y).dispatchEvent(new DragEvent(kind, { ...where, dataTransfer }));
			},
			[x, y, link],
		);
		await this.wait();
	}

	/** Drags from one point to another, in steps as a hand does. */
	async drag(from, to, { drop = true } = {}) {
		await this.tab.mouse.move(...from);
		await this.tab.mouse.down();
		await this.tab.mouse.move(...to, { steps: 5 });
		if (drop) await this.tab.mouse.up();
		await this.wait();
	}
}

/** The second video of `SAMPLE`. */
export const SECOND = { at: 3000, offset: 2000, media: "m2" };
