import { equal } from "./checks.mjs";

// Where things are in the window, from editor/theme.blood.
/** The left edge of the timeline, right of the names of the tracks. */
export const SIDE = 72;
/** The top of the first track, and the middle of the ruler. */
export const TRACKS = 310;
export const RULER = TRACKS - 14;
/** A line through the film strips of the first track. */
export const FILM = TRACKS + 28;
export const FILM_W = 64;
export const FLOOR = [0x1b, 0x1d, 0x22];
export const MENU = [0x2a, 0x2d, 0x34];
/** Points per second for every zoom step, from editor/app.blood. */
const ZOOM = [10, 20, 40, 80, 160, 320];

/** The editor in a browser tab, with what a user does in it and what can be seen. */
export class EditorPage {
	zoom = 2;
	errors = [];

	/** `eye` is a second tab that reads the pictures. */
	constructor(tab, eye, picture) {
		this.tab = tab;
		this.eye = eye;
		this.picture = picture;
		tab.on("console", (message) => {
			if (message.type() === "error") this.errors.push(message.text());
			if (message.type() === "warning")
				console.log(`  warning: ${message.text().slice(0, 200)}`);
		});
		tab.on("pageerror", (error) => this.errors.push(String(error)));
	}

	async open(address) {
		await this.tab.bringToFront();
		await this.tab.goto(address);
		await this.until(
			() =>
				window.editor?.media.all().length === 4 && editor.stats.pictures > 0,
			"the first pictures",
			20000,
		).catch(async (error) => {
			const shown = await this.tab.textContent("#error");
			throw shown ? Error(shown) : error;
		});
		await this.wait(200);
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
		if (this.errors.length) throw Error(this.errors[0].slice(0, 200));
	}

	// Looking ------------------------------------------------------------------------------------

	wait(ms = 150) {
		return this.tab.waitForTimeout(ms);
	}

	async until(condition, what, timeout = 8000) {
		await this.tab.waitForFunction(condition, null, { timeout }).catch(() => {
			throw Error(`waited too long for ${what}`);
		});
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

	/** Takes a picture and answers a function that reads the colour of a pixel in it. */
	async look(name) {
		const file = await this.tab.screenshot({
			path: `${this.picture}-${name}.png`,
		});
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
			[name, file.toString("base64")],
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

	/** Where a time is on the screen. */
	x(ms, scroll = 0) {
		return SIDE + ((ms - scroll) * ZOOM[this.zoom]) / 1000;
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
				const { info, small } = editor.media.get(id);
				const at = Math.floor((ms * info.count) / info.len);
				const ink = small[Math.min(info.count - 1, at)].getContext("2d");
				return [...ink.getImageData(4, 14, 1, 1).data.slice(0, 3)];
			},
			[clip.media, clip.offset + into],
		);
	}

	/** Texts that are wider than the box they are drawn in. */
	async noTextTooWide() {
		const [count, wide] = await this.tab.evaluate(async () => {
			const { cssFont } = await import("./draw/text.js");
			const ink = document.createElement("canvas").getContext("2d");
			const width = ({ face, size, text }) => {
				ink.font = cssFont(face, size);
				return ink.measureText(text).width;
			};
			const runs = editor.texts();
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

	async button(name, inside = "#surface") {
		const box = await this.tab.evaluate(
			([name, inside]) => {
				const button = [...document.querySelectorAll(`${inside} button`)].find(
					(button) => button.ariaLabel === name,
				);
				return button && !button.disabled
					? button.getBoundingClientRect().toJSON()
					: null;
			},
			[name, inside],
		);
		if (!box) throw Error(`no button "${name}"`);
		return box;
	}

	async press(name, inside) {
		const box = await this.button(name, inside);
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

	/** Puts the playhead at a time that is in view. */
	seek(ms) {
		return this.click(this.x(ms), RULER);
	}

	async openMenu(x, y = FILM) {
		await this.click(x, y, { button: "right" });
	}

	async chooseInMenu(x, command) {
		await this.openMenu(x);
		await this.press(command, "#access-overlay");
	}

	/** Drops a file made of a text on the timeline, or the one in `window.recording`. */
	async drop(x, y, { name, type, text }) {
		await this.tab.evaluate(
			([x, y, name, type, text]) => {
				const dataTransfer = new DataTransfer();
				const file =
					text === undefined
						? window.recording
						: new File([text], name, { type });
				dataTransfer.items.add(file);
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
			[x, y, name, type, text],
		);
	}

	/** Opens a project with these tracks, as if its file was dropped. */
	async openProject(tracks) {
		const text = JSON.stringify({ version: 1, tracks });
		equal(
			await this.tab.evaluate((t) => editor.openProject(t), text),
			true,
			"sent",
		);
		await this.wait(250);
	}

	/** A project of `count` clips on three tracks, 1.5 seconds each. */
	openBigProject(count) {
		const track = (name, type) => ({
			name,
			clips: Array.from({ length: count / 3 }, (_, i) => ({
				name: `${name} ${i + 1}`,
				type,
				start: i * 1600,
				length: 1500,
				trim: (i % 5) * 500,
				source: 6500,
				media: type === "video" ? (i % 4) + 1 : 0,
			})),
		});
		return this.openProject([
			track("Video", "video"),
			track("Titles", "title"),
			track("Audio", "audio"),
		]);
	}
}

/** The second clip of the timeline the editor starts with. */
export const SECOND = { at: 3000, offset: 2000, media: 2 };
