import { afterEach, expect, spyOn, test } from "bun:test";
import { keepScreenAwake } from "./wake-lock";

const saved = Object.getOwnPropertyDescriptors(globalThis);
afterEach(() => {
	for (const key of ["navigator", "document"] as const) {
		const descriptor = saved[key];
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});

type FakeLock = EventTarget & { released: boolean; release: () => Promise<void> };

/**
 * A page with a screen wake lock. `refuse` rejects every request; `hold` keeps requests pending until
 * `grant()`; `flagOnHide: false` drops locks on hide with only the release event, not the flag.
 */
function page({ refuse = false, hold = false, flagOnHide = true } = {}) {
	const events = new EventTarget();
	const locks: FakeLock[] = [];
	const types: string[] = [];
	const pending: ((granted: boolean) => void)[] = [];
	const document = Object.assign(events, { visibilityState: "visible" as DocumentVisibilityState });
	const newLock = () => {
		const lock: FakeLock = Object.assign(new EventTarget(), {
			released: false,
			release: async () => {
				lock.released = true;
				lock.dispatchEvent(new Event("release"));
			},
		});
		locks.push(lock);
		return lock;
	};
	const wakeLock = {
		request: (type: string) => {
			types.push(type);
			if (refuse) return Promise.reject(new DOMException("Refused", "NotAllowedError"));
			if (!hold) return Promise.resolve(newLock());
			return new Promise<FakeLock>((resolve, reject) => pending.push((granted) => {
				if (granted) resolve(newLock());
				else reject(new DOMException("The page was hidden", "NotAllowedError"));
			}));
		},
	};
	Object.defineProperty(globalThis, "navigator", { value: { wakeLock }, configurable: true, writable: true });
	Object.defineProperty(globalThis, "document", { value: document, configurable: true, writable: true });
	/** The browser hides the page (and drops its lock), or shows it again. */
	const show = (visible: boolean) => {
		document.visibilityState = visible ? "visible" : "hidden";
		if (!visible) {
			for (const lock of locks.filter(({ released }) => !released)) {
				if (flagOnHide) lock.released = true;
				lock.dispatchEvent(new Event("release"));
			}
		}
		events.dispatchEvent(new Event("visibilitychange"));
	};
	/** Settles the oldest pending request: granted, or refused. */
	const grant = (granted = true) => pending.shift()?.(granted);
	return { locks, types, document, show, grant };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const held = (locks: FakeLock[]) => locks.map(({ released }) => !released);

test("the screen stays on until released, and the lock is asked for again when the page shows", async () => {
	const { locks, types, show } = page();
	const release = keepScreenAwake();
	await settle();
	expect(held(locks)).toEqual([true]);
	show(false);
	await settle();
	expect(locks).toHaveLength(1);
	show(true);
	show(true);
	await settle();
	expect(held(locks)).toEqual([false, true]);
	release();
	release();
	await settle();
	expect(held(locks)).toEqual([false, false]);
	show(false);
	show(true);
	await settle();
	expect(locks).toHaveLength(2);
	expect(types).toEqual(["screen", "screen"]);
});

test("a page shown again while a request is pending asks once more when it settles", async () => {
	const { locks, types, show, grant } = page({ hold: true });
	const debug = spyOn(console, "debug").mockImplementation(() => {});
	try {
		const release = keepScreenAwake();
		show(false);
		show(true);
		// The page was hidden meanwhile, so the browser refuses the first request.
		grant(false);
		await settle();
		expect(types).toHaveLength(2);
		grant();
		await settle();
		expect(held(locks)).toEqual([true]);
		release();
	} finally {
		debug.mockRestore();
	}
});

test("a lock dropped with only its release event is asked for again", async () => {
	const { locks, show } = page({ flagOnHide: false });
	const release = keepScreenAwake();
	await settle();
	show(false);
	show(true);
	await settle();
	expect(locks).toHaveLength(2);
	release();
});

test("a lock granted after the release is let go at once", async () => {
	const { locks } = page();
	keepScreenAwake()();
	await settle();
	expect(held(locks)).toEqual([false]);
});

test("a refused lock leaves the job running and is asked for again when the page shows, until released", async () => {
	const { locks, types, document, show } = page({ refuse: true });
	const debug = spyOn(console, "debug").mockImplementation(() => {});
	const removed = spyOn(document, "removeEventListener");
	try {
		const release = keepScreenAwake();
		await settle();
		show(false);
		show(true);
		await settle();
		expect(types).toHaveLength(2);
		release();
		expect(removed).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
		show(false);
		show(true);
		await settle();
		expect(types).toHaveLength(2);
		expect(locks).toEqual([]);
	} finally {
		debug.mockRestore();
		removed.mockRestore();
	}
});

test("a browser without a wake lock changes nothing", () => {
	const { document } = page();
	Object.defineProperty(globalThis, "navigator", { value: {}, configurable: true, writable: true });
	const added = spyOn(document, "addEventListener");
	keepScreenAwake()();
	expect(added).not.toHaveBeenCalled();
});
