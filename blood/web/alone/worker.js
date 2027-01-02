// The worker that keeps the projects of this browser (store.js): what is written and read here never holds up the page.
// A message is `{ id, what, args }`, and its answer `{ id, ok, value }` or `{ id, ok: false, kind, why }`. A copy tells
// `{ id, bytes }` on its way.
import { pack, unpack } from "./bundle.js";
import { Store, troubleOf } from "./store.js";

const store = new Store({
	root: () => navigator.storage?.getDirectory?.() ?? Promise.reject(new DOMException("", "SecurityError")),
	locks: navigator.locks,
	async room() {
		const { quota, usage } = (await navigator.storage.estimate?.().catch(() => null)) ?? {};
		return quota === undefined ? null : quota - usage;
	},
});

const does = {
	take: (id, wait) => store.take(id, wait),
	letGo: (id) => store.letGo(id),
	list: () => store.list(),
	open: (id) => store.open(id),
	read: (id) => store.read(id),
	save: (id, project) => store.save(id, project),
	rescue: (id, project, wait) => store.rescue(id, project, wait),
	remove: (id) => store.remove(id),
	removed: () => store.removed(),
	back: (id) => store.back(id),
	end: (id) => store.end(id),
	pictureOf: (id) => store.pictureOf(id),
	putPicture: (id, n, blob) => store.putPicture(id, n, blob),
	/** These read or write whole files, and tell how far they are. */
	putFile: (tell, id, name, blob, among) => store.putFile(id, name, blob, { among, tell }),
	/** `project` is the id of one that is stored, or what `pack` takes. */
	pack: async (tell, project) => pack(typeof project === "string" ? await store.read(project) : project, tell),
	unpack: (tell, file) => unpack(file, tell),
};
const LONG = new Set(["putFile", "pack", "unpack"]);

self.onmessage = async ({ data: { id, what, args } }) => {
	try {
		let told = 0;
		const tell = (bytes) => {
			if (Date.now() - told < 200) return;
			told = Date.now();
			self.postMessage({ id, bytes });
		};
		self.postMessage({ id, ok: true, value: await does[what](...(LONG.has(what) ? [tell] : []), ...args) });
	} catch (error) {
		const { kind, message } = troubleOf(error);
		self.postMessage({ id, ok: false, kind, why: message });
	}
};
