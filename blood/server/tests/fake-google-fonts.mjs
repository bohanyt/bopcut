// Stands in for Google Fonts in the checks: no real site is asked.
import http from "node:http";

const u16 = (...all) => Buffer.concat(all.map((n) => (([b] = [Buffer.alloc(2)]) => (b.writeUInt16BE(n), b))()));
const u32 = (...all) => Buffer.concat(all.map((n) => (([b] = [Buffer.alloc(4)]) => (b.writeUInt32BE(n), b))()));

/** A font without letters that says this of itself. `range`: it has every weight from one to the other. */
export function fontNamed(family, { weight = 400, italic = false, range } = {}) {
	const name = Buffer.from(family, "utf16le").swap16();
	const tables = {
		cmap: u16(0, 0),
		name: Buffer.concat([u16(0, 1, 18), u16(3, 1, 0x409, 1, name.length, 0), name]),
		"OS/2": Buffer.concat([u16(3, 500, weight, 5), Buffer.alloc(54), u16(italic ? 1 : 0), Buffer.alloc(14)]),
		...(range && { fvar: Buffer.concat([u16(1, 0, 16, 2, 1, 20, 0, 0), Buffer.from("wght"), u32(range[0] * 65536, 400 * 65536, range[1] * 65536), u16(0, 256)]) }),
	};
	return fileOf(tables);
}

/** The file with these tables. */
function fileOf(tables) {
	const all = Object.entries(tables);
	let at = 12 + all.length * 16;
	const heads = all.map(([tag, bytes]) => {
		const head = Buffer.concat([Buffer.from(tag), u32(0, at, bytes.length)]);
		at += bytes.length + (-bytes.length & 3);
		return head;
	});
	return Buffer.concat([u32(0x00010000), u16(all.length, 0, 0, 0), ...heads, ...all.flatMap(([, bytes]) => [bytes, Buffer.alloc(-bytes.length & 3)])]);
}

/**
 * A font that a browser draws: every letter is the same block, 0.6 of its size wide. It has an axis for the size that it is
 * drawn for, from 6 over 14 to 72 points: at 72 each letter takes 0.8. Its weights look alike.
 */
export function fontOfSizes(family) {
	const letters = 0x7e - 0x20 + 1;
	const count = letters + 1;
	const many = (n, bytes) => Buffer.concat(Array(n).fill(bytes));
	const block = Buffer.concat([u16(1, 0, 0, 500, 700, 3, 0), Buffer.from([1, 1, 1, 1]), u16(0, 0, 500, 0), u16(0, 700, 0, 65536 - 700), Buffer.alloc(2)]);
	const named = Buffer.from(family, "utf16le").swap16();
	const axis = (tag, least, usual, most) => Buffer.concat([Buffer.from(tag), u32(least * 65536, usual * 65536, most * 65536), u16(0, 256)]);
	const one = 0x4000;
	return fileOf({
		HVAR: Buffer.concat([u16(1, 0), u32(20, 0, 0, 0), u16(1), u32(12), u16(1), u32(28), u16(2, 1, 0, one, one, 0, 0, 0), u16(count, 1, 1, 0), many(count, u16(200))]),
		"OS/2": Buffer.concat([u16(0, 600, 400, 5), Buffer.alloc(54), u16(0x40, 0x20, 0x7e, 800, 65536 - 200, 0, 800, 200)]),
		cmap: Buffer.concat([u16(0, 1, 3, 1), u32(12), u16(4, 32, 0, 4, 4, 1, 0, 0x7e, 0xffff, 0, 0x20, 0xffff, 65536 - 0x1f, 1, 0, 0)]),
		fvar: Buffer.concat([u16(1, 0, 16, 2, 2, 20, 0, 0), axis("opsz", 6, 14, 72), axis("wght", 100, 400, 900)]),
		glyf: many(count, block),
		gvar: Buffer.concat([u16(1, 0, 2, 0), u32(20 + 4 * (count + 1)), u16(count, 1), u32(20 + 4 * (count + 1)), many(count + 1, u32(0))]),
		head: Buffer.concat([u32(0x00010000, 0x00010000, 0, 0x5f0f3cf5), u16(0, 1000), Buffer.alloc(16), u16(0, 0, 500, 700, 0, 8, 2, 1, 0)]),
		hhea: Buffer.concat([u32(0x00010000), u16(800, 65536 - 200, 0, 800, 0, 0, 500, 1, 0, 0, 0, 0, 0, 0, 0, 1)]),
		hmtx: Buffer.concat([u16(600, 0), many(count - 1, u16(0))]),
		loca: Buffer.concat(Array.from({ length: count + 1 }, (_, i) => u32(i * block.length))),
		maxp: Buffer.concat([u32(0x00010000), u16(count, 4, 1, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0)]),
		name: Buffer.concat([u16(0, 1, 18), u16(3, 1, 0x409, 1, named.length, 0), named]),
		post: Buffer.concat([u32(0x00030000), Buffer.alloc(28)]),
	});
}

/**
 * Starts it. `families` is `{ "Open Sans": { files: { "static/OpenSans-Bold.ttf": bytes }, licence: ["OFL.txt", "…"] } }` and
 * can be changed while it runs; a string in the place of the bytes is the address the list gives instead. Answers
 * `{ sites, families, asked, heads, answers, close }`: `asked` the addresses in order, `heads` what else was sent,
 * `answers` a function that may answer a request in another way.
 */
export async function fakeGoogle(families = {}) {
	const made = { families, asked: [], heads: [], answers: null };
	const server = http.createServer((request, response) => {
		made.asked.push(decodeURIComponent(request.url.replaceAll("+", " ")));
		made.heads.push(request.headers);
		if (made.answers?.(request, response)) return;
		const { pathname, searchParams } = new URL(request.url, "http://x");
		const at = `http://${request.headers.host}`;
		if (pathname === "/download/list") {
			const family = made.families[searchParams.get("family")];
			if (!family) return response.writeHead(400).end(`)]}'\n{"error":"Unable to find family"}`);
			const [filename, contents] = family.licence ?? ["OFL.txt", "SIL OPEN FONT LICENSE"];
			const fileRefs = Object.entries(family.files).map(([filename, bytes]) => ({ filename, url: typeof bytes === "string" ? bytes : `${at}/s/${encodeURIComponent(searchParams.get("family"))}/${encodeURIComponent(filename)}` }));
			return response.end(`)]}'\n${JSON.stringify({ zipName: "x.zip", manifest: { files: [{ filename: "README.txt", contents: "about it" }, { filename, contents }], fileRefs } })}`);
		}
		const [, , family, file] = pathname.split("/").map(decodeURIComponent);
		const bytes = made.families[family]?.files[file];
		if (bytes) response.end(bytes);
		else response.writeHead(404).end();
	});
	await new Promise((done) => server.listen(0, "127.0.0.1", done));
	server.unref();
	const at = `http://127.0.0.1:${server.address().port}`;
	return Object.assign(made, {
		sites: { list: at, files: at },
		close() {
			server.close();
			server.closeAllConnections();
		},
	});
}
