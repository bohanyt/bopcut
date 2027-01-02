// A film of ten minutes is most of a gigabyte. Where the browser puts files among the downloads without asking for a place, as
// on a phone, it is written to a file of the browser's own on the disk first: the memory of the page would have to hold
// all of it, and a phone closes a page for that.

/** From so many bytes on. A short film is in the memory. An object, so that a check can have a short one on the disk too. */
export const large = { from: 150e6 };
const FOLDER = "exports";
/** What a page that was closed in the middle left here goes with the next film after a day. */
const OLD = 24 * 3600e3;
/** The browser still copies it to the downloads for a while after the page is done with it. */
const COPIED = 10 * 60e3;

/**
 * A file for a film of about so many bytes, as `{ file, drop(), dropLater() }`. Null for a short one, and where the browser
 * has no such files or too little room.
 */
export async function ownFile(bytes, ending) {
	if (!(bytes >= large.from)) return null;
	try {
		const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle(FOLDER, { create: true });
		const there = [];
		for await (const name of folder.keys()) there.push(name);
		for (const name of there) if (Date.now() - Number.parseInt(name, 10) > OLD) await folder.removeEntry(name).catch(() => {});
		// Only now is it known how much room there is: those could have been what fills it.
		const { quota = 0, usage = 0 } = await navigator.storage.estimate();
		if (quota - usage < 1.5 * bytes) return null;
		const name = `${Date.now()}-${Math.random().toString(36).slice(2)}.${ending}`;
		const file = await folder.getFileHandle(name, { create: true });
		const drop = () => folder.removeEntry(name).catch(() => {});
		if (file.createWritable) return { file, drop, dropLater: () => setTimeout(drop, COPIED) };
		await drop();
	} catch (error) {
		console.info(`The film is written in the memory: ${error.message}`);
	}
	return null;
}
