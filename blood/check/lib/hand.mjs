// A finger on the page of a phone, as the screen tells the browser of it: every press, drag and pinch goes through
// what the browser makes of touches itself, so a page that scrolls by accident is seen here.

/** Points between two steps of a finger. */
const STEP = 12;

export class Hand {
	#session;

	constructor(page) {
		this.page = page;
	}

	/** The fingers as they are now, in the words of the browser's own protocol. `at`: when it was, in milliseconds like `Date.now()`, for a finger whose speed counts. */
	async touch(type, points, at = null) {
		this.#session ??= await this.page.tab.context().newCDPSession(this.page.tab);
		await this.#session.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id, radiusX: 8, radiusY: 8, force: 0.5 })), ...(at !== null && { timestamp: at / 1000 }) });
	}

	/** The free edges of a screen with a notch and a bar for going home. */
	async setEdges(insets) {
		this.#session ??= await this.page.tab.context().newCDPSession(this.page.tab);
		await this.#session.send("Emulation.setSafeAreaInsetsOverride", { insets });
	}

	/** A short press. */
	async tap(x, y) {
		await this.page.tab.touchscreen.tap(x, y);
		await this.page.wait();
	}

	/** A press on what this selector finds first that can be pressed; what is scrolled is brought into view before. */
	async press(selector) {
		await this.tap(...(await this.where(selector)));
	}

	/** Its middle. Fails when something else lies over it. */
	where(selector) {
		return this.page.tab.evaluate(async (selector) => {
			const found = [...document.querySelectorAll(selector)].find((one) => one.getClientRects().length && !one.closest(":disabled, [aria-disabled=true]"));
			if (!found) throw Error(`nothing to press for ${selector}`);
			found.scrollIntoView({ block: "nearest", inline: "center" });
			// Something may still move under it, as after a sheet that has just gone: a finger waits for that too.
			const frame = () => new Promise((done) => requestAnimationFrame(done));
			await frame();
			for (let i = 0, was = ""; i < 60; i++) {
				await frame();
				const { x, y } = found.getBoundingClientRect();
				if (was === (was = `${x} ${y}`)) break;
			}
			const { x, y, width, height } = found.getBoundingClientRect();
			const at = [x + width / 2, y + height / 2];
			const there = document.elementFromPoint(...at);
			if (!found.contains(there)) throw Error(`${selector} is under ${there?.id || there?.className || there?.localName}`);
			return at;
		}, selector);
	}

	/**
	 * Goes from one point to another. `rests` is how long it lies still first, in milliseconds, `ends` whether it is
	 * lifted, taken away by the system ("cancel"), or stays down (null). `during()` runs before the end.
	 */
	async drag(from, to, { rests = 0, ends = "lift", during, slow = 0 } = {}) {
		await this.touch("touchStart", [from]);
		if (rests) await this.page.wait(rests);
		// The finger has a speed of its own, also where the computer is late with its steps.
		const each = Math.max(16, slow);
		const began = Date.now();
		const steps = Math.max(2, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / STEP));
		for (let i = 1; i <= steps; i++) {
			await this.touch("touchMove", [from.map((v, k) => v + ((to[k] - v) * i) / steps)], began + i * each);
			await this.page.wait(each);
		}
		await during?.();
		if (ends) await this.touch(ends === "cancel" ? "touchCancel" : "touchEnd", [], during ? null : began + (steps + 1) * each);
		await this.page.wait();
	}

	/** Waits until nothing scrolls any more. A list runs on after a quick finger, and a tap meanwhile only stops it: whoever wants to press looks until it rests. */
	rests() {
		return this.page.tab.evaluate(async () => {
			let quiet = 0;
			const runs = () => (quiet = 0);
			addEventListener("scroll", runs, true);
			try {
				// Counted in frames, as each of them tells once that it scrolls: a busy computer has fewer.
				for (let i = 0; quiet < 10; i++, quiet++) {
					if (i > 400) throw Error("it never stops scrolling");
					await new Promise((done) => requestAnimationFrame(done));
				}
			} finally {
				removeEventListener("scroll", runs, true);
			}
		});
	}

	/** Goes quickly from one point to another and lifts, whether the page keeps up or not: nothing waits for its answers. */
	async push(from, to) {
		await this.touch("touchStart", [from]);
		const steps = Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / STEP);
		const began = Date.now();
		const sent = [];
		for (let i = 1; i <= steps; i++) sent.push(this.touch("touchMove", [from.map((v, k) => v + ((to[k] - v) * i) / steps)], began + i * 16));
		sent.push(this.touch("touchEnd", [], began + (steps + 1) * 16));
		await Promise.all(sent);
		await this.page.wait();
	}

	/** Lies still on a point for a while. */
	async hold(x, y, ms = 700) {
		await this.touch("touchStart", [[x, y]]);
		await this.page.wait(ms);
		await this.touch("touchEnd", []);
		await this.page.wait();
	}

	/** Two fingers go from their places to others. */
	async pinch(from, to, { during } = {}) {
		await this.touch("touchStart", [from[0]]);
		await this.touch("touchStart", from);
		for (let i = 1; i <= 12; i++) {
			await this.touch("touchMove", from.map((point, one) => point.map((v, k) => v + ((to[one][k] - v) * i) / 12)));
			await this.page.wait(16);
		}
		await during?.();
		await this.touch("touchEnd", []);
		await this.page.wait();
	}
}
