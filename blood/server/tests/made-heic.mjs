// A photo as a phone writes it, made up: six pieces of one colour each (red, green, blue over yellow, white, black),
// 128 across, of which 300x200 are the picture, and which way up it is.

const about = Buffer.from("AQQIAAAAn6gAAAAAHvAA/P34+AAADwOgAAEAF0ABDAH//wQIAAADAJ+oAAADAAAeugJAoQABACtCAQEECAAAAwCfqAAAAwAAHqAQICBZbqSTK8BbhgaDAgAAAwACAAADADIQogABAAdEAcFysCJA", "base64");
const PIECES = [
	"AAAAHCgBr3jrAgH/8MMf/f4KXu9HUVGEe5JbuAOgF1A=",
	"AAAAHCgBr3jrAgGF1rv/77aP+0JlRUYR7klu4A6AXUA=",
	"AAAAHCgBr3jrAgH/98qaD1ewP44NRUYR7klu4A6AXUA=",
	"AAAAHCgBr3jrAgGF96R//1htpYbVRUYR7klu4A6AXUA=",
	"AAAAFSgBr3jrrvvC/KLhXysFxQxb1wkCRg==",
	"AAAAFSgBr3jrrvv//KelXysFxQxb1wkCRg==",
].map((one) => Buffer.from(one, "base64"));
const [SIDE, WIDE, HIGH] = [128, 300, 200];

const u8 = (...values) => Buffer.from(values);
const u16 = (value) => u8(value >> 8, value & 255);
const u32 = (value) => Buffer.concat([u16(value >>> 16), u16(value & 0xffff)]);
const box = (name, ...parts) => {
	const inside = Buffer.concat(parts);
	return Buffer.concat([u32(inside.length + 8), Buffer.from(name, "latin1"), inside]);
};
const full = (name, version, flags, ...parts) => box(name, u8(version, 0, 0, flags), ...parts);

/** `turn`: quarters against the clock. `mirror`: 0 swaps top and bottom, 1 left and right. `profile`: bytes that say what its colours mean. */
export function madeHeic({ turn = 0, mirror = null, profile = null } = {}) {
	const grid = Buffer.concat([u8(0, 0, 1, 2), u16(WIDE), u16(HIGH)]);
	const more = [...(turn ? [box("irot", u8(turn))] : []), ...(mirror === null ? [] : [box("imir", u8(mirror))]), ...(profile ? [box("colr", Buffer.from("prof"), profile)] : [])];
	const holds = box("ipco", box("hvcC", about), full("ispe", 0, 0, u32(SIDE), u32(SIDE)), full("ispe", 0, 0, u32(WIDE), u32(HIGH)), ...more);
	const items = PIECES.map((data, i) => ({ id: i + 1, kind: "hvc1", data, holds: [1, 2] }));
	const shown = { id: 7, kind: "grid", data: grid, holds: [3, ...more.map((_, i) => i + 4)] };
	const build = (first) => {
		let at = first;
		// The list of the pieces lies beside the list of where things are, as phones have it.
		const places = [...items, shown].map((one) => {
			const from = one === shown ? 0 : at;
			if (one !== shown) at += one.data.length;
			return Buffer.concat([u16(one.id), u16(one === shown ? 1 : 0), u16(0), u16(1), u32(from), u32(one.data.length)]);
		});
		const meta = full("meta", 0, 0,
			full("hdlr", 0, 0, u32(0), Buffer.from("pict"), Buffer.alloc(13)),
			full("pitm", 0, 0, u16(7)),
			full("iloc", 1, 0, u8(0x44, 0), u16(7), ...places),
			full("iinf", 0, 0, u16(7), ...[...items, shown].map((one) => full("infe", 2, one === shown ? 0 : 1, u16(one.id), u16(0), Buffer.from(one.kind), u8(0)))),
			full("iref", 0, 0, box("dimg", u16(7), u16(6), ...items.map((one) => u16(one.id)))),
			box("iprp", holds, full("ipma", 0, 0, u32(7), ...[...items, shown].map((one) => Buffer.concat([u16(one.id), u8(one.holds.length, ...one.holds)])))),
			box("idat", grid));
		return Buffer.concat([box("ftyp", Buffer.from("heic"), u32(0), Buffer.from("mif1heic")), meta]);
	};
	return Buffer.concat([build(build(0).length + 8), box("mdat", ...PIECES)]);
}
