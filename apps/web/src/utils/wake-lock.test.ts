import { afterEach, expect, test } from "bun:test";
import { keepScreenAwake } from "./wake-lock";

const saved = Object.getOwnPropertyDescriptors(globalThis);
afterEach(() => {
	for (const key of ["navigator", "document"] as const) {
		const descriptor = saved[key];
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});

function page({ refuse = false } = {}) {
	const events = new EventTarget();
	const locks: { released: boolean; release: () => Promise<void> }[] = [];
	const document = Object.assign(events, { visibilityState: "visible" as DocumentVisibilityState });
	const wakeLock = {
		request: async (type: string) => {
			expect(type).toBe("screen");
			if (refuse) throw new Error("NotAllowedError");
			const lock = { released: false, release: async () => { lock.released = true; } };
			locks.push(lock);
			return lock;
		},
	};
	Object.defineProperty(globalThis, "navigator", { value: { wakeLock }, configurable: true, writable: true });
	Object.defineProperty(globalThis, "document", { value: document, configurable: true, writable: true });
	/** The browser hides the page (and drops its lock), or shows it again. */
	const show = (visible: boolean) => {
		document.visibilityState = visible ? "visible" : "hidden";
		if (!visible) for (const lock of locks) lock.released = true;
		events.dispatchEvent(new Event("visibilitychange"));
	};
	return { locks, show };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("the screen stays on until released, and the lock is asked for again when the page shows", async () => {
	const { locks, show } = page();
	const release = keepScreenAwake();
	await settle();
	expect(locks.map(({ released }) => released)).toEqual([false]);
	show(false);
	await settle();
	expect(locks).toHaveLength(1);
	show(true);
	show(true);
	await settle();
	expect(locks.map(({ released }) => released)).toEqual([true, false]);
	release();
	release();
	await settle();
	expect(locks.map(({ released }) => released)).toEqual([true, true]);
	show(false);
	show(true);
	await settle();
	expect(locks).toHaveLength(2);
});

test("a lock granted after the release is let go at once", async () => {
	const { locks } = page();
	keepScreenAwake()();
	await settle();
	expect(locks.map(({ released }) => released)).toEqual([true]);
});

test("a refused lock or a browser without one changes nothing", async () => {
	page({ refuse: true });
	const release = keepScreenAwake();
	await settle();
	release();
	Object.defineProperty(globalThis, "navigator", { value: {}, configurable: true, writable: true });
	keepScreenAwake()();
});
