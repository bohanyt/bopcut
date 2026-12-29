// A picture from an address on the internet. What it is, is told by its first bytes: names and what a site says of it are
// often wrong, and most addresses that people copy lead to a page.
import { basename, extname } from "node:path";
import { fetchPublic } from "./public.js";
import { Refusal } from "./refusal.js";

const LARGEST = 32 << 20;
/** Some sites answer nobody who does not say what asks. */
const CLIENT = { "user-agent": "video-editor/1.0", accept: "image/*" };
export const NO_PICTURE = "There is a web page at this address, no picture. Drag the picture itself, or save it first.";

/** The ending of a picture with these bytes, or null when they are none that the editor takes. */
export function endingOf(bytes) {
	const says = (at, word) => bytes.toString("latin1", at, at + word.length) === word;
	if (says(0, "\x89PNG\r\n")) return ".png";
	if (says(0, "\xff\xd8\xff")) return ".jpg";
	if (says(0, "GIF87a") || says(0, "GIF89a")) return ".gif";
	if (says(0, "RIFF") && says(8, "WEBP")) return ".webp";
	if (says(4, "ftypavi")) return ".avif";
	// A page may hold a drawing too: only a file that is one from its first element on counts.
	if (/^\ufeff?\s*(<\?xml[^>]*>\s*)?(<!--[^]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(bytes.toString("utf8", 0, 4096))) return ".svg";
	return null;
}

/** Fetches a picture. Answers `{ url, bytes, name }`: where the address led to, and a name with the right ending. */
export async function fetchPicture(address, how) {
	const { url, bytes } = await fetchPublic(address, { ...how, headers: CLIENT, most: LARGEST, timeout: 30000 });
	const ending = endingOf(bytes);
	if (!ending) throw new Refusal("call", NO_PICTURE);
	const last = basename(new URL(url).pathname);
	const plain = /\.(png|jpe?g|webp|gif|avif|svg)$/i.test(last) ? decoded(last.slice(0, -extname(last).length)) : "";
	return { url, bytes, name: `${plain.slice(0, 80) || "picture"}${ending}` };
}

/** A name without its "%20". */
function decoded(name) {
	try {
		return decodeURIComponent(name);
	} catch {
		return name;
	}
}
