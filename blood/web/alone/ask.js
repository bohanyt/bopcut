// Asks the worker that keeps the projects of this browser (worker.js), from the editor and from the first page.

let worker = null;
const asked = new Map();
let asks = 0;

/** Asks the worker for something of the store. `tell(bytes)` hears how far a copy is. */
export function ask(what, args = [], { tell, transfer = [] } = {}) {
	worker ??= startWorker();
	return new Promise((resolve, reject) => {
		const id = ++asks;
		asked.set(id, { resolve, reject, tell });
		worker.postMessage({ id, what, args }, transfer);
	});
}

/** An error with its `kind`, see `Trouble` in store.js. */
export const trouble = (kind, why = "") => Object.assign(Error(why || kind), { kind });

function startWorker() {
	const made = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
	made.onmessage = ({ data: { id, ok, value, kind, why, bytes } }) => {
		const one = asked.get(id);
		if (bytes !== undefined) return one?.tell?.(bytes);
		asked.delete(id);
		if (ok) one?.resolve(value);
		else one?.reject(trouble(kind, why));
	};
	made.onerror = (event) => {
		event.preventDefault();
		for (const { reject } of asked.values()) reject(trouble("trouble", event.message ?? ""));
		asked.clear();
	};
	return made;
}

/** The id of a new project of this browser. */
export const newId = () => `here-${crypto.randomUUID().slice(0, 13)}`;

/** Asks the browser not to clear the projects away by itself when the disk gets full. Some ask the person. */
export const askToKeep = () => void navigator.storage?.persist?.().catch(() => {});
