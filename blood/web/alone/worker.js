// The worker that keeps the projects of this browser (store.js): what is written and read here never holds up the page.
// A message is `{ id, does, args }`, and its answer `{ id, ok, value }` or `{ id, ok: false, kind, why }`. A copy tells
// `{ id, bytes }` on its way.
import { Store, troubleOf } from "./store.js";

const store = new Store({
	root: () => navigator.storage?.getDirectory?.() ?? Promise.reject(new DOMException("", "SecurityError")),
	locks: navigator.locks,
	async room() {
		const { quota, usage } = (await navigator.storage.estimate?.().catch(() => null)) ?? {};
		return quota === undefined ? null : quota - usage;
	},
});

const DOES = new Set(["take", "letGo", "list", "open", "save", "rescue", "putFile"]);

self.onmessage = async ({ data: { id, does, args } }) => {
	try {
		if (!DOES.has(does)) throw Error(`there is no "${does}"`);
		let told = 0;
		const tell = (bytes) => {
			if (Date.now() - told < 200) return;
			told = Date.now();
			self.postMessage({ id, bytes });
		};
		self.postMessage({ id, ok: true, value: await store[does](...args, ...(does === "putFile" ? [tell] : [])) });
	} catch (error) {
		const { kind, message } = troubleOf(error);
		self.postMessage({ id, ok: false, kind, why: message });
	}
};
