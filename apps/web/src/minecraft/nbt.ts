// Reads NBT, the format Minecraft keeps its data in: named values, lists and lists of numbers, one inside another.
import { gunzipSync } from "node:zlib";

export type Nbt = { [name: string]: NbtValue };
/** A list of 64 bit numbers is a Uint32Array: the low half of each before its high half. */
export type NbtValue = number | string | Uint8Array | Int32Array | Uint32Array | NbtValue[] | Nbt;

/** Far more than a building takes, and little enough for a damaged file to do no harm. */
const MAX_BYTES = 256 * 1024 * 1024, MAX_DEPTH = 512;

export const isNbt = (value: NbtValue | undefined): value is Nbt => typeof value === "object" && !Array.isArray(value) && !ArrayBuffer.isView(value);

/** The compound a file holds, gzipped or not. */
export function readNbt(file: Uint8Array): Nbt {
	const bytes = file[0] === 0x1f && file[1] === 0x8b ? new Uint8Array(gunzipSync(file, { maxOutputLength: MAX_BYTES })) : file;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), decoder = new TextDecoder();
	let at = 0;
	const step = (size: number) => { const from = at; at += size; if (size < 0 || at > bytes.length) throw new Error("the file ends too early"); return from; };
	const text = () => { const size = view.getUint16(step(2)), from = step(size); return decoder.decode(bytes.subarray(from, at)); };
	const count = () => { const many = view.getInt32(step(4)); if (many > bytes.length) throw new Error("the file is damaged"); return Math.max(0, many); };
	const read = (kind: number, depth: number): NbtValue => {
		if (depth > MAX_DEPTH) throw new Error("the file is damaged");
		switch (kind) {
			case 1: return view.getInt8(step(1));
			case 2: return view.getInt16(step(2));
			case 3: return view.getInt32(step(4));
			case 4: { const from = step(8); return view.getInt32(from) * 2 ** 32 + view.getUint32(from + 4); }
			case 5: return view.getFloat32(step(4));
			case 6: return view.getFloat64(step(8));
			case 7: { const size = count(), from = step(size); return bytes.slice(from, from + size); }
			case 8: return text();
			case 9: { const inside = view.getUint8(step(1)), many = count(); return inside ? Array.from({ length: many }, () => read(inside, depth + 1)) : []; }
			case 10: {
				const value: Nbt = Object.create(null);
				for (;;) { const inside = view.getUint8(step(1)); if (!inside) return value; const name = text(); value[name] = read(inside, depth + 1); }
			}
			case 11: { const many = count(), from = step(many * 4), value = new Int32Array(many); for (let i = 0; i < many; i++) value[i] = view.getInt32(from + i * 4); return value; }
			case 12: { const many = count(), from = step(many * 8), value = new Uint32Array(many * 2); for (let i = 0; i < many * 2; i++) value[i ^ 1] = view.getUint32(from + i * 4); return value; }
			default: throw new Error("the file is damaged");
		}
	};
	if (view.getUint8(step(1)) !== 10) throw new Error("it holds no NBT data");
	text();
	return read(10, 0) as Nbt;
}
