// A finger on the page of a phone, as the screen tells the browser of it: every press, drag and pinch goes through
// what the browser makes of touches itself, so a page that scrolls by accident is seen here.

/** Points between two steps of a finger. */
const STEP = 12;

export class Hand {
	#session;

	constructor(page) {
		this.page = page;
	}

	async #tell(type, points) {
		this.#session ??= await this.page.tab.context().newCDPSession(this.page.tab);
		await this.#session.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id, radiusX: 8, radiusY: 8, force: 0.5 })) });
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

	/** A press on a button by its name, as `EditorPage.press`; what is scrolled is brought into view first. */
	async press(name, inside) {
		const [x, y] = await this.where(name, inside);
		await this.tap(x, y);
	}

	/** The middle of a button that can be pressed there. Fails when something else lies over it. */
	where(name, inside = "body") {
		return this.page.tab.evaluate(
			async ([name, inside]) => {
				const says = (button) => button.ariaLabel ?? button.querySelector(".label")?.textContent ?? button.textContent;
				for (const root of document.querySelectorAll(inside))
					for (const button of root.querySelectorAll("button, [role=button], a, select, input")) {
						if (says(button) !== name || button.disabled || button.ariaDisabled === "true" || !button.getClientRects().length) continue;
						button.scrollIntoView({ block: "nearest", inline: "center" });
						await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
						const { x, y, width, height } = button.getBoundingClientRect();
						const at = [x + width / 2, y + height / 2];
						const there = document.elementFromPoint(...at);
						if (!button.contains(there)) throw Error(`"${name}" is under ${there?.id || there?.className || there?.localName}`);
						return at;
					}
				throw Error(`no button "${name}"`);
			},
			[name, inside],
		);
	}

	/**
	 * Goes from one point to another. `rests` is how long it lies still first, in milliseconds, `ends` whether it is
	 * lifted, taken away by the system ("cancel"), or stays down (null). `during()` runs before the end.
	 */
	async drag(from, to, { rests = 0, ends = "lift", during, slow = 0 } = {}) {
		await this.#tell("touchStart", [from]);
		if (rests) await this.page.wait(rests);
		const steps = Math.max(2, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / STEP));
		for (let i = 1; i <= steps; i++) {
			await this.#tell("touchMove", [from.map((v, k) => v + ((to[k] - v) * i) / steps)]);
			await this.page.wait(Math.max(16, slow));
		}
		await during?.();
		if (ends) await this.#tell(ends === "cancel" ? "touchCancel" : "touchEnd", []);
		await this.page.wait();
	}

	/** Lies still on a point for a while. */
	async hold(x, y, ms = 700) {
		await this.#tell("touchStart", [[x, y]]);
		await this.page.wait(ms);
		await this.#tell("touchEnd", []);
		await this.page.wait();
	}

	/** Two fingers go from their places to others. */
	async pinch(from, to, { during } = {}) {
		await this.#tell("touchStart", [from[0]]);
		await this.#tell("touchStart", from);
		for (let i = 1; i <= 12; i++) {
			await this.#tell("touchMove", from.map((point, one) => point.map((v, k) => v + ((to[one][k] - v) * i) / 12)));
			await this.page.wait(16);
		}
		await during?.();
		await this.#tell("touchEnd", []);
		await this.page.wait();
	}
}
