// The pictures inside a template file: PNG, JPEG or WebP, as base64, told by their own first bytes and not by
// what the file says they are (pure: the server checks the same way).
import { type MediaCredit, readMediaCredit } from "@/sounds/sound-credit";

export const PICTURE_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export type PictureType = (typeof PICTURE_TYPES)[number];
export const PICTURE_LIMITS = { count: 8, bytes: 2 * 1024 * 1024, side: 4096, name: 100 } as const;

export type TemplatePicture = {
	type: PictureType;
	/** The file's bytes, in base64. */
	data: string;
	/** What it is called in Media. */
	name?: string;
	/** Who made it and under which licence, when that is known. */
	credit?: MediaCredit;
};

const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));

/** Where a JPEG says how large it is: the first frame header, past what comes before it. */
function jpegSize(bytes: Uint8Array, view: DataView): { width: number; height: number } | null {
	for (let at = 2; at + 9 < bytes.length;) {
		if (bytes[at] !== 0xff) return null;
		const marker = bytes[at + 1];
		if (marker === 0xff) at++;
		else if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) at += 2;
		else if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { width: view.getUint16(at + 7), height: view.getUint16(at + 5) };
		else at += 2 + Math.max(2, view.getUint16(at + 2));
	}
	return null;
}

function webpSize(bytes: Uint8Array, view: DataView): { width: number; height: number } | null {
	if (bytes.length < 30) return null;
	switch (ascii(bytes, 12, 16)) {
		case "VP8X":
			return { width: 1 + (view.getUint32(24, true) & 0xffffff), height: 1 + (view.getUint32(26, true) >>> 8) };
		case "VP8L": {
			const bits = view.getUint32(21, true);
			return bytes[20] === 0x2f ? { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) } : null;
		}
		case "VP8 ":
			return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
		default:
			return null;
	}
}

/** What these bytes are and how large a picture; null when they are none of the kinds a template holds. */
export function readPicture(bytes: Uint8Array): { type: PictureType; width: number; height: number } | null {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const found = (type: PictureType, size: { width: number; height: number } | null) => (size && size.width > 0 && size.height > 0 ? { type, ...size } : null);
	if (bytes.length > 24 && view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a) {
		return ascii(bytes, 12, 16) === "IHDR" ? found("image/png", { width: view.getUint32(16), height: view.getUint32(20) }) : null;
	}
	if (bytes[0] === 0xff && bytes[1] === 0xd8) return found("image/jpeg", jpegSize(bytes, view));
	return ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP" ? found("image/webp", webpSize(bytes, view)) : null;
}

/** Marks of what a camera or an app writes beside the picture: where and when it was taken, and by whom. */
const DETAILS = ["Exif\0", "eXIf", "EXIF", "http://ns.adobe.com/xap/", "XML:com.adobe.xmp", "XMP "];

/** Whether the file says more than the picture shows: a photo's place and time do not belong in a file people share. */
export function saysMore(bytes: Uint8Array): boolean {
	const text = new TextDecoder("latin1").decode(bytes);
	return DETAILS.some((mark) => text.includes(mark));
}

export function pictureBytes({ data }: Pick<TemplatePicture, "data">): Uint8Array<ArrayBuffer> {
	const text = atob(data);
	const bytes = new Uint8Array(text.length);
	for (let at = 0; at < text.length; at++) bytes[at] = text.charCodeAt(at);
	return bytes;
}

export function toPictureData(bytes: Uint8Array): string {
	let text = "";
	// In parts: a call takes only so many arguments.
	for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
	return btoa(text);
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const CONTROLS = /[\u0000-\u001f\u007f]/g;

/** A picture of a file, checked. Throws with the reason. */
export function checkPicture(given: unknown, what: string): TemplatePicture {
	const fail = (reason: string): never => {
		throw new Error(`${what} ${reason}`);
	};
	const { type, data, name, credit, ...others } = given && typeof given === "object" && !Array.isArray(given) ? (given as Record<string, unknown>) : fail("is not a picture");
	const other = Object.keys(others)[0];
	if (other) return fail(`has something this bopcut does not know: ${JSON.stringify(other).slice(0, 60)}`);
	if (typeof data !== "string" || data.length % 4 !== 0 || !BASE64.test(data)) return fail("is not a picture");
	if (data.length > Math.ceil(PICTURE_LIMITS.bytes / 3) * 4) return fail("is larger than 2 MB");
	const picture = readPicture(pictureBytes({ data }));
	if (!picture || picture.type !== type) return fail("is not a PNG, JPEG or WebP picture, or not the kind it says");
	if (Math.max(picture.width, picture.height) > PICTURE_LIMITS.side) return fail(`is larger than ${PICTURE_LIMITS.side} pixels`);
	const called = typeof name === "string" ? name.replace(CONTROLS, "").replace(/[\\/]/g, " ").trim().slice(0, PICTURE_LIMITS.name) : "";
	const known = readMediaCredit(credit);
	return { type: picture.type, data, ...(called && { name: called }), ...(known && { credit: known }) };
}
