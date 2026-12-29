// What a font file says of itself:
//   node --test blood/server/tests/font-file.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { namesOfFont } from "../../web/font-names.js";
import { fontOf } from "../font-file.js";

const shipped = (name) => readFileSync(new URL(`../../web/fonts/${name}.woff2`, import.meta.url));
const u16 = (...all) => Buffer.concat(all.map((n) => (([b] = [Buffer.alloc(2)]) => (b.writeUInt16BE(n), b))()));
const u32 = (...all) => Buffer.concat(all.map((n) => (([b] = [Buffer.alloc(4)]) => (b.writeUInt32BE(n), b))()));

/** The table of names: `[platform, language, number, text]` each. */
function names(rows) {
	const texts = rows.map(([platform, , , text]) => (platform === 3 ? Buffer.from(text, "utf16le").swap16() : Buffer.from(text, "latin1")));
	let at = 0;
	const heads = rows.map(([platform, language, id], i) => {
		const head = u16(platform, platform === 3 ? 1 : 0, language, id, texts[i].length, at);
		at += texts[i].length;
		return head;
	});
	return Buffer.concat([u16(0, rows.length, 6 + rows.length * 12), ...heads, ...texts]);
}
/** How bold, how wide (5 is usual) and whether it leans. */
const about = (weight, width = 5, leans = 0) => Buffer.concat([u16(3, 500, weight, width), Buffer.alloc(54), u16(leans), Buffer.alloc(14)]);
const variable = (tag, from, to) => Buffer.concat([u16(1, 0, 16, 2, 1, 20, 0, 0), Buffer.from(tag), u32(from * 65536, 400 * 65536, to * 65536), u16(0, 256)]);

function plain(tables, kind = u32(0x00010000)) {
	const all = Object.entries({ cmap: u16(0, 0), ...tables });
	let at = 12 + all.length * 16;
	const heads = all.map(([tag, bytes]) => {
		const head = Buffer.concat([Buffer.from(tag), u32(0, at, bytes.length)]);
		at += bytes.length;
		return head;
	});
	return Buffer.concat([kind, u16(all.length, 0, 0, 0), ...heads, ...all.map(([, bytes]) => bytes)]);
}
function woff(tables) {
	const all = Object.entries({ cmap: u16(0, 0), ...tables }).map(([tag, bytes]) => {
		const small = deflateSync(bytes);
		return [tag, bytes, small.length < bytes.length ? small : bytes];
	});
	let at = 44 + all.length * 20;
	const heads = all.map(([tag, whole, bytes]) => {
		const head = Buffer.concat([Buffer.from(tag), u32(at, bytes.length, whole.length, 0)]);
		at += bytes.length;
		return head;
	});
	return Buffer.concat([Buffer.from("wOFF"), u32(0x00010000, 0), u16(all.length, 0), Buffer.alloc(28), ...heads, ...all.map(([, , bytes]) => bytes)]);
}

const PEN = { name: names([[1, 0, 1, "Pen of a Mac"], [3, 0x421, 1, "Pena"], [3, 0x409, 1, "Brush Pen"], [3, 0x409, 2, "Regular"]]), "OS/2": about(400) };

test("the files that come with the editor", () => {
	assert.deepEqual(fontOf(shipped("anton-400-latin")), { family: "Anton", weight: 400, italic: false });
	assert.deepEqual(fontOf(shipped("poppins-700-latin")), { family: "Poppins", weight: 700, italic: false });
	assert.equal(fontOf(shipped("newsreader-400i-latin")).italic, true);
});

test("a .ttf, an .otf and a .woff say the same", () => {
	const wanted = { family: "Brush Pen", weight: 400, italic: false };
	assert.deepEqual(fontOf(plain(PEN)), wanted);
	assert.deepEqual(fontOf(plain(PEN, Buffer.from("OTTO"))), wanted);
	assert.deepEqual(fontOf(woff(PEN)), wanted);
});

test("faces of one family go together, but a narrow one has its own", () => {
	const name = names([[3, 0x409, 1, "Pen SemiBold"], [3, 0x409, 2, "Italic"], [3, 0x409, 16, "Pen"]]);
	assert.deepEqual(fontOf(plain({ name, "OS/2": about(600, 5, 1) })), { family: "Pen", weight: 600, italic: true });
	assert.equal(fontOf(plain({ name, "OS/2": about(600, 3) })).family, "Pen SemiBold");
	assert.deepEqual(fontOf(plain({ ...PEN, fvar: variable("wght", 100, 900) })).weight, [100, 900]);
	assert.equal(fontOf(plain({ ...PEN, fvar: variable("opsz", 8, 72) })).weight, 400);
});

test("only the names that count are read, however many and long a file says they are", () => {
	const long = Buffer.from("Pen ".repeat(15000), "latin1");
	const rows = (count, id) => Buffer.concat(Array.from({ length: count }, () => u16(1, 0, 0, id, long.length, 0)));
	const table = (count, id) => Buffer.concat([u16(0, count, 6 + count * 12), rows(count, id), long]);
	const start = performance.now();
	assert.equal(fontOf(plain({ name: table(5000, 1) })).family, "Pen ".repeat(25).trim());
	assert.throws(() => fontOf(plain({ name: table(5000, 4) })), /doesn't say what it is called/);
	assert.ok(performance.now() - start < 1000, "5000 names of 60 kB took a second");
	assert.equal(fontOf(plain({ name: names([[3, 0x409, 1, "Pen\u200b\u202e of\n Ana"]]) })).family, "Pen of Ana");
});

test("what is no font, or a damaged one, is refused in a few words", () => {
	assert.throws(() => fontOf(Buffer.from("<!doctype html><title>Not found</title>")), /^Error: it is no font$/);
	assert.throws(() => fontOf(plain(PEN, Buffer.from("ttcf"))), /^Error: it holds several fonts$/);
	assert.throws(() => fontOf(plain({ "OS/2": about(400) })), /^Error: it has no names or no letters$/);
	const whole = shipped("anton-400-latin");
	for (const length of [0, 3, 11, 40, 60, 200, whole.length - 500]) assert.throws(() => fontOf(whole.subarray(0, length)), /^Error: (it is no font|it is damaged|a table reaches out of the file)$/, String(length));
	const cut = plain(PEN);
	for (let length = 0; length < cut.length - 1; length++) assert.throws(() => fontOf(cut.subarray(0, length)), /^Error: /, String(length));
});

test("the reader of a page without a server says the same", async () => {
	const name = names([[1, 0, 1, "Pen of a Mac"], [3, 0x421, 1, "Pena"], [3, 0x409, 1, "Pen SemiBold"], [3, 0x409, 2, "Italic"], [3, 0x409, 16, "Pen"]]);
	const all = [PEN, { name }, { name, "OS/2": about(600, 5, 1) }, { name, "OS/2": about(7, 3) }, { ...PEN, fvar: variable("wght", 100, 900) }, { ...PEN, fvar: variable("opsz", 8, 72) }, { name: names([[1, 0, 1, "Old Pen"], [1, 0, 2, "Oblique"]]) }];
	for (const tables of all)
		for (const bytes of [plain(tables), plain(tables, Buffer.from("OTTO")), woff(tables)]) assert.deepEqual(await namesOfFont(new Uint8Array(bytes)), fontOf(bytes));
	const whole = new Uint8Array(woff({ ...PEN, name: names([[3, 0x409, 1, "Pen ".repeat(20)]]) }));
	for (const [bytes, why] of [[new Uint8Array(plain({})), /no names/], [new TextEncoder().encode("this is no font at all"), /no font/], [new Uint8Array(3), /damaged/], ...[60, 90, 120, 150].map((length) => [whole.subarray(0, length), /damaged/])])
		await assert.rejects(namesOfFont(bytes), why);
	assert.throws(() => fontOf(Buffer.from(whole.subarray(0, 120))));
});
