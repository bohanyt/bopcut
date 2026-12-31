// Looks into a picture, video, sound or table of colors the user dropped.
import { fontIn, isFont } from "./font-names.js";
import { lengthOf, openVideo } from "./frames.js";
import { LARGEST_LOTTIE, lottieFacts } from "./sources/lottie-facts.js";

/** A picture stays on the timeline this long, in seconds. */
export const PICTURE = 3;

/** Browsers know no type for these. */
export const isTable = (file) => /\.cube$/i.test(file.name);

/** What the server reads and a browser does not: photos with their light, 3D models, buildings of blocks, fonts. */
export const FOR_SERVER = [".ttf", ".otf", ".woff", ".woff2", ".hdr", ".glb", ".heic", ".litematic", ".schem", ".schematic", ".nbt"];
export const isForServer = (file) => [...FOR_SERVER, ...OTHER_MODELS].some((ending) => file.name.toLowerCase().endsWith(ending));

/** 3D models of other programs. They are made into a .glb before they come in (`asKnown`). */
export const OTHER_MODELS = [".gltf", ".vrm", ".fbx", ".obj", ".dae", ".stl", ".ply"];

const lottieIn = async (file) => (file.size > LARGEST_LOTTIE ? null : lottieFacts(new Uint8Array(await file.arrayBuffer())));

/** A Lottie animation is often saved as `.json`, as projects are. Answers it under an ending of its own, or null when it is none. */
export async function lottieOf(file) {
	if (!/\.json$/i.test(file.name) || !(await lottieIn(file))) return null;
	return new File([file], file.name.replace(/\.json$/i, ".lottie"), { lastModified: file.lastModified });
}

/** The file as the editor keeps it: a 3D model of another program as a .glb, any other file as it is. */
export async function asKnown(file) {
	const ending = OTHER_MODELS.find((one) => file.name.toLowerCase().endsWith(one));
	if (!ending) return file;
	const { asGlb } = await import("./space/parse.js");
	const bytes = await asGlb(await file.arrayBuffer());
	return new File([bytes], `${file.name.slice(0, -ending.length)}.glb`, { type: "model/gltf-binary", lastModified: file.lastModified });
}

/** Answers what `media.add` needs, or throws an Error whose text the user may read. */
export async function openFile(file) {
	const kind = file.type.split("/")[0];
	if (isTable(file)) {
		if (!/^\s*LUT_[13]D_SIZE\s+\d+/im.test(await file.text())) throw Error("it has no table of colors");
		return { id: crypto.randomUUID(), name: file.name, what: "lut", url: URL.createObjectURL(file) };
	}
	if (isFont(file)) return { id: crypto.randomUUID(), name: file.name, what: "font", font: await fontIn(file), url: URL.createObjectURL(file) };
	if (/\.glb$/i.test(file.name)) return { id: crypto.randomUUID(), name: file.name, what: "model", url: URL.createObjectURL(file) };
	if (/\.lottie$/i.test(file.name)) {
		const facts = await lottieIn(file);
		if (!facts) throw Error("it is no Lottie animation that can be read");
		return { id: crypto.randomUUID(), name: file.name, what: "image", seconds: PICTURE, url: URL.createObjectURL(file), width: facts.width, height: facts.height };
	}
	if (!["image", "video", "audio"].includes(kind))
		throw Error("this kind of file is not supported");
	const url = URL.createObjectURL(file);
	const id = crypto.randomUUID();
	try {
		if (kind === "image") {
			const bitmap = await createImageBitmap(file).catch(() => {
				throw Error("the browser can’t read it");
			});
			const { width, height } = bitmap;
			bitmap.close();
			return { id, name: file.name, what: "image", seconds: PICTURE, url, width, height };
		}
		const opened = await openVideo(url);
		const seconds = await lengthOf(opened);
		// A video file can hold only sound.
		const { videoWidth: width, videoHeight: height } = opened;
		if (!width) return { id, name: file.name, what: "sound", seconds, url };
		return { id, name: file.name, what: "video", seconds, url, width, height };
	} catch (error) {
		URL.revokeObjectURL(url);
		throw error;
	}
}
