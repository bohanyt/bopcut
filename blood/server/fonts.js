// Fonts of Google Fonts that texts of the person are set in, fetched once and kept for every project, each family with
// its licence as it came:
//
//   <root>/.library/fonts/open-sans/about.json               { family, asked: ["400", "700i"], faces: [{ file, size, weight, italic }] }
//   <root>/.library/fonts/open-sans/open-sans-variable.ttf
//   <root>/.library/fonts/open-sans/OFL.txt
//
// Only the name of the family leaves this computer, and only to Google's font service. What comes back is read as a
// font before it is kept (font-file.js). No name from a project or from the service becomes a path as it is.
// A project that is taken over gets its fonts without a press, and may be a stranger's: see UNASKED.

import { existsSync, readdirSync, statfsSync, statSync } from "node:fs";
import { fontOf, onlyWeight } from "./font-file.js";
import { isDevice } from "./names.js";
import { put, read } from "./outside.js";
import { fetchPublic } from "./public.js";
import { Refusal } from "./refusal.js";

/** Who tells which files a family has, and who has the files. Others are not asked, wherever an answer leads. */
const SITES = { list: "https://fonts.google.com", files: "https://fonts.gstatic.com" };
const CLIENT = { "user-agent": "video-editor/1.0" };
/** A list is this large at most, and all files of a family that are fetched at once. */
const LARGEST_LIST = 4 << 20;
const LARGEST_FAMILY = 64 << 20;
/** What comes without a press, for one take-over: so many families, so much of all together, and nothing when the disk has less room than this. */
const UNASKED = { families: 20, bytes: 200 << 20, room: 2 * 2 ** 30 };
const LONGEST_LICENCE = 200_000;
const LONGEST_NAME = 60;
/** The licences of Google Fonts, by the files they come in. */
const LICENCES = ["OFL.txt", "UFL.txt", "LICENSE.txt"];
const WEIGHTS = { thin: 100, extralight: 200, light: 300, regular: 400, medium: 500, semibold: 600, bold: 700, extrabold: 800, black: 900 };
const FILE = /^[a-z0-9-]+\.(ttf|otf|woff2?)$/;

const keyOf = (family) => String(family).trim().toLowerCase();
/** The folder of a family, or null for a name that no family of the service can have: those are words of plain letters and digits. */
function folderOf(family) {
	const isName = typeof family === "string" && family.length <= LONGEST_NAME && /^[a-z0-9]+( [a-z0-9]+)*$/i.test(family) && !isDevice(family);
	return isName ? family.toLowerCase().replaceAll(" ", "-") : null;
}
const faceKey = ({ weight, italic }) => `${weight}${italic ? "i" : ""}`;

/** How bold and whether leaning a text is, as the preview reads it (web/sources/text.js). */
function faceOf({ fontWeight, fontStyle }) {
	const words = { bold: 700, bolder: 700, lighter: 100 };
	const weight = words[fontWeight] ?? (/^[1-9]00$/.test(String(fontWeight)) ? Number(fontWeight) : 400);
	return { weight, italic: fontStyle === "italic" || fontStyle === "oblique" };
}

/** The families that the texts in a part of a project are set in, each once: `Map(name in small letters → { family, faces: [{ weight, italic }] })`. */
export function familiesIn(value, out = new Map()) {
	if (value === null || typeof value !== "object") return out;
	const family = typeof value.fontFamily === "string" ? value.fontFamily.trim() : "";
	if (family) {
		const key = keyOf(family);
		if (!out.has(key)) out.set(key, { family, faces: [] });
		const { faces } = out.get(key);
		const face = faceOf(value);
		if (!faces.some((one) => faceKey(one) === faceKey(face))) faces.push(face);
	}
	for (const one of Object.values(value)) familiesIn(one, out);
	return out;
}

/** The fonts that are here for every project: those of the packs, then the fetched ones. A family that both have is the pack's. */
export function shelfOf({ packs, fonts }) {
	const first = packs?.fonts() ?? [];
	const taken = new Set(first.map(({ family }) => keyOf(family)));
	return [...first, ...(fonts?.fonts() ?? []).filter(({ family }) => !taken.has(keyOf(family)))];
}

/** What the name of a file in the list says: "static/OpenSans_Condensed-BoldItalic.ttf", "OpenSans-Italic-VariableFont_wdth,wght.ttf". */
function readName({ filename, url }) {
	const [stem, ...rest] = filename.replace(/^.*\//, "").replace(/\.\w+$/, "").split("-");
	const face = rest.join("-");
	const [, axes] = /VariableFont_([\w,]+)$/.exec(face) ?? [];
	return { url, axes: axes?.split(","), weight: WEIGHTS[face.replace(/Italic/i, "").toLowerCase()] ?? 400, italic: /italic/i.test(face), isUsual: !stem.includes("_") };
}

/**
 * The files for these faces. One that has every weight is enough for all, and its family is called as the text says it,
 * which the single ones of some families are not. Else the nearest weight: the browser makes a missing bold or slant itself.
 */
function chosen(list, faces) {
	const files = list.map(readName);
	const out = new Set();
	for (const { weight, italic } of faces) {
		const leaning = files.filter((one) => one.italic === italic);
		const there = leaning.length ? leaning : files;
		const single = there.filter(({ axes }) => !axes);
		const far = (one) => Math.abs(one.weight - weight) + (one.isUsual ? 0 : 1000);
		out.add(there.find(({ axes }) => axes?.includes("wght")) ?? single.sort((a, b) => far(a) - far(b))[0] ?? there[0]);
	}
	return [...out];
}

/** What the file of a font ends with, by how it begins. */
const endingOf = (bytes) => ({ OTTO: "otf", wOFF: "woff", wOF2: "woff2" })[bytes.toString("latin1", 0, 4)] ?? "ttf";

/** Words that the service writes in a way of their own. */
const OWN_SPELLING = new Map(
	(
		"a the of by and One Ace Edu New Two Old Pro Pre Hei Moo M PLUS 1c 1p VT323 JetBrains TikTok SUSE STIX BioRhyme ABeeZee ADLaM BenchNine BhuTuka UDGothic UDMincho UDPGothic UDPMincho " +
		"GoRound DotGothic16 DynaPuff HarunoUmi KoHo K2D EAN13 LINE LXGW WenKai McLaren MedievalSharp MonteCarlo MuseoModerno NKo PhagsPa SignWriting RocknRoll TASA UnifrakturMaguntia UoqMunThenKhung " +
		"WDXL WindSong SemiExpanded ZCOOL KuaiLe QingKe HuangYou XiaoWei"
	)
		.split(" ")
		.map((word) => [word.toLowerCase(), word]),
);

/**
 * How a name may be written there. In a text it can be in small letters, which a page takes and the service does not:
 * "press start 2p" is "Press Start 2P", and "noto sans jp" is "Noto Sans JP".
 */
function spellingsOf(family) {
	const first = (text) => text.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
	const words = first(family);
	const short = first(family.replace(/\b(?:[a-z]{1,3}|\d+[a-z]+)\b/g, (word) => word.toUpperCase()));
	const own = (rest) => family.split(" ").map((word) => OWN_SPELLING.get(word.toLowerCase()) ?? rest(word)).join(" ");
	return [...new Set([family, words, short, own(first), own((word) => (/^(?:[a-z]{1,3}|\d+[a-z]+)$/.test(word) ? word.toUpperCase() : first(word)))])];
}

/** How many bytes are free where the projects are. */
function roomIn(folder) {
	try {
		const { bavail, bsize } = statfsSync(folder);
		return bavail * bsize;
	} catch {
		return 0;
	}
}

const none = (name) => new Refusal("none", `Google Fonts has no "${String(name).slice(0, LONGEST_NAME)}".`, { status: 422 });
const away = () => new Refusal("offline", "Google Fonts can't be reached now. Try again later.", { status: 422 });

export class OwnFonts {
	#last = Promise.resolve();
	#end = new AbortController();
	/** So many bytes came since the start, also of families that are not kept in the end. */
	#came = 0;

	/** `root` is the folder of the projects. With `off`, or BLOOD_FONTS=none around the editor, nobody is asked for a font. `sites`, `anywhere` and `room` are for the checks. */
	constructor({ root, off = process.env.BLOOD_FONTS === "none", sites = SITES, anywhere = false, room = () => roomIn(root) }) {
		this.folder = `${root.replace(/[\\/]+$/, "")}/.library/fonts`;
		Object.assign(this, { off, sites, anywhere, room });
	}

	close() {
		this.#end.abort();
	}

	/** What is kept of a family, or null. A file that somebody took away, or that is not whole after a power cut, counts as never asked for. */
	#about(folder) {
		const about = read(`${this.folder}/${folder}/about.json`);
		if (folderOf(about?.family) !== folder || !Array.isArray(about.faces) || !Array.isArray(about.asked)) return null;
		const faces = about.faces.filter(({ file, size }) => {
			const there = FILE.test(file) && statSync(`${this.folder}/${folder}/${file}`, { throwIfNoEntry: false });
			return there && there.isFile() && there.size > 0 && (size === undefined || there.size === size);
		});
		return { family: about.family, faces, asked: faces.length === about.faces.length ? about.asked : [] };
	}

	/** Every font: `{ id, family, weight, italic, stamp, path }`, as `Packs.fonts` has them. */
	fonts() {
		const out = [];
		for (const folder of existsSync(this.folder) ? readdirSync(this.folder).sort() : []) {
			const { family, faces = [] } = this.#about(folder) ?? {};
			for (const { file, weight, italic } of faces) {
				const path = `${this.folder}/${folder}/${file}`;
				const { size, mtimeMs } = statSync(path);
				out.push({ id: `font~${folder}~${file}`, family, weight, italic, stamp: `${size}-${Math.round(mtimeMs)}`, path });
			}
		}
		return out;
	}

	/** Whether the family is here, with these faces as far as the service has them. */
	has(family, faces = []) {
		const folder = folderOf(family);
		const about = folder && this.#about(folder);
		return !!about?.faces.length && about.asked.length > 0 && faces.every((face) => about.asked.includes(faceKey(face)));
	}

	/** Fetches a family with these faces, unless it is here, and answers how many bytes came. Fails with a `Refusal` whose `kind` is "none", "offline" or "call". */
	get(family, faces) {
		// One after the other: two texts of one family would fetch it twice.
		const now = this.#last.then(() => this.#get(family, faces));
		this.#last = now.catch(() => {});
		return now;
	}

	/**
	 * The same for the fonts of a take-over, `[{ family, faces }]`, as far as `UNASKED` goes: `[{ family, ok, why }]`. The
	 * others come by a press at their text. Without a network only the first one is tried.
	 */
	async getUnasked(wanted) {
		const out = [];
		let cut = null;
		let tried = 0;
		const before = this.#came;
		for (const { family, faces } of wanted) {
			try {
				if (!this.has(family, faces)) {
					if (cut) throw cut;
					if (tried >= UNASKED.families || this.#came - before + LARGEST_FAMILY > UNASKED.bytes) throw new Refusal("call", "So many fonts are not fetched at once.");
					if (this.room() < UNASKED.room) throw new Refusal("call", "The disk is nearly full.");
					tried += 1;
					await this.get(family, faces);
				}
				out.push({ family, ok: true });
			} catch (error) {
				if (error.kind === "offline") cut = error;
				out.push({ family, ok: false, why: error.message });
			}
		}
		return out;
	}

	async #get(family, faces) {
		const folder = folderOf(family);
		if (!folder) throw none(family);
		if (this.has(family, faces)) return 0;
		const were = this.#about(folder) ?? { faces: [], asked: [] };
		// The ordinary one and the bold one always: a text may change between them later, and a browser would smear a bold of its own.
		const both = [...were.asked, "400", "700", ...faces.map(faceKey)];
		const asked = [...new Set(both.some((key) => key.endsWith("i")) ? [...both, "400i", "700i"] : both)];
		const { files, licence } = await this.#find(family);
		const kept = [...were.faces];
		const fresh = [];
		let left = LARGEST_FAMILY;
		for (const { url, axes, weight, italic } of chosen(files, asked.map((key) => ({ weight: Number.parseInt(key, 10), italic: key.endsWith("i") })))) {
			const name = `${folder}-${axes ? "variable" : weight}${italic ? "-italic" : ""}`;
			if (kept.some(({ file }) => file.replace(/\.\w+$/, "") === name)) continue;
			const came = await this.#fetch(url, left).catch((error) => {
				// The list did come: the next family may have all its files.
				throw error.kind === "offline" ? new Refusal("call", `A file of "${family}" did not come. Try again later.`, { status: 422 }) : error;
			});
			left -= came.length;
			let about;
			let bytes;
			try {
				about = fontOf(came);
				bytes = onlyWeight(came);
			} catch (error) {
				throw new Refusal("call", `What came for "${family}" can't be read as a font: ${error.message}.`, { status: 422 });
			}
			const file = `${name}.${endingOf(bytes)}`;
			kept.push({ file, size: bytes.length, weight: about.weight, italic: about.italic });
			fresh.push([file, bytes]);
		}
		try {
			for (const [file, bytes] of fresh) put(`${this.folder}/${folder}/${file}`, bytes);
			put(`${this.folder}/${folder}/${licence.name}`, licence.text);
			// Last: without it the files count for nothing.
			put(`${this.folder}/${folder}/about.json`, JSON.stringify({ family, asked, faces: kept }), { copy: true });
		} catch (error) {
			throw new Refusal("call", `"${family}" can't be kept on the disk (${error.code ?? "unknown"}).`, { status: 422 });
		}
		return LARGEST_FAMILY - left;
	}

	/** The list of a family, however a text writes its name. */
	async #find(family) {
		for (const called of spellingsOf(family)) {
			try {
				return await this.#list(called);
			} catch (error) {
				if (error.kind !== "none") throw error;
			}
		}
		throw none(family);
	}

	/** Which files the family has, and its licence. */
	async #list(family) {
		const text = (await this.#fetch(`${this.sites.list}/download/list?${new URLSearchParams({ family })}`, LARGEST_LIST, family)).toString("utf8");
		let manifest;
		try {
			// Before the list stands a line that keeps other pages from running it.
			({ manifest } = JSON.parse(text.slice(text.indexOf("{"))));
		} catch {
			// A network that wants a login answers with a page of its own.
			throw away();
		}
		const files = (Array.isArray(manifest?.fileRefs) ? manifest.fileRefs : []).filter((one) => typeof one?.filename === "string" && typeof one.url === "string");
		const licence = (Array.isArray(manifest?.files) ? manifest.files : []).find((one) => LICENCES.includes(one?.filename) && typeof one.contents === "string" && one.contents.length <= LONGEST_LICENCE);
		if (!files.length || !licence) throw none(family);
		return { files, licence: { name: licence.filename, text: licence.contents } };
	}

	/** The bytes at an address of the service. With `family` a refusal means that there is none of that name. */
	async #fetch(url, most, family) {
		if (this.off) throw away();
		const allowed = Object.values(this.sites);
		try {
			const { bytes } = await fetchPublic(url, { anywhere: this.anywhere, headers: CLIENT, most, timeout: 15000, signal: this.#end.signal, mayAsk: (_, { origin }) => allowed.includes(origin) });
			this.#came += bytes.length;
			return bytes;
		} catch (error) {
			if (family && [400, 404].includes(error.status)) throw none(family);
			// Too large, or it leads to somebody else.
			if (error.name === "Refusal" && !error.status) throw Object.assign(error, { status: 422 });
			throw away();
		}
	}
}
