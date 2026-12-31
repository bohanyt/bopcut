// Freeze frame: takes the picture a video shows at a moment into the project, as a file of its own. The editor puts it on
// the timeline then ("still" in editor/news.blood).
import { send, wake } from "./bridge.js";
import { media } from "./media.js";
import { askMedia, cannotOpen, isShared, takeIn } from "./projects.js";
import { say } from "./words.js";

const CACHE = 24 * 1024 * 1024;

/** The picture of the video at `address` at a second of it, as a PNG. */
async function pictureAt(address, second) {
	const [{ CanvasSink }, { openInput }] = await Promise.all([import("mediabunny"), import("./sources/files.js")]);
	const input = openInput(address, { cache: CACHE });
	try {
		const track = await input.getPrimaryVideoTrack();
		const sink = track && new CanvasSink(track, { poolSize: 1 });
		const shown = sink && ((await sink.getCanvas(second)) ?? (await sink.getCanvas(await track.getFirstTimestamp())));
		if (!shown) throw Error(say("This browser can't read a picture out of it.", "Browser ini tidak bisa membaca gambarnya."));
		const { canvas } = shown;
		return await (canvas.convertToBlob?.({ type: "image/png" }) ?? new Promise((done) => canvas.toBlob(done, "image/png")));
	} finally {
		input.dispose();
	}
}

/** The server takes it out of the whole file. Without one, or when it can't, this page does. */
async function takeStill(id, second) {
	if (isShared()) {
		try {
			return (await askMedia({ do: "still", media: id, second }))?.media;
		} catch (error) {
			console.info(`The page takes the picture itself: ${error.message}`);
		}
	}
	const file = media.get(id);
	const name = `${file.info.name.replace(/\.[^.]*$/, "")} ${say("at", "di")} ${Math.round(second * 100) / 100} s.png`;
	return (await takeIn(new File([await pictureAt(file.url, second)], name, { type: "image/png" })))?.info.id;
}

let isBusy = false;
/** Does what `Editor.ask_still` asks for, as the words of a JSON. */
export async function freezeFrame(...words) {
	if (isBusy) return;
	const { clip, media: id, second, at } = JSON.parse(words.join(" "));
	const name = media.get(id)?.info.name ?? id;
	isBusy = true;
	try {
		const image = await takeStill(id, second);
		if (image) send({ kind: "still", clip, at, image });
	} catch (error) {
		send({ kind: "note", text: cannotOpen(name, error) });
	} finally {
		isBusy = false;
		wake();
	}
}
