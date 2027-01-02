// A made-up frame and list of sounds with every field in use, as web/frame/read.js answers them, and the numbers
// they are in the buffer, worked out from blood/reel/README.md alone. The tests of `reel` write the same two:
//   node blood/check/frame/sample.mjs     writes blood/reel/samples/cells_tests.blood again, after a change of format
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const look = (more = {}) => ({
	x: 0,
	y: 0,
	z: 0,
	turn: 0,
	turnX: 0,
	turnY: 0,
	scaleX: 1,
	scaleY: 1,
	opacity: 1,
	effects: [],
	masks: [],
	settings: {},
	seconds: null,
	...more,
});
const layer = (clip, source, name, more = {}) => ({
	clip,
	source,
	name,
	time: null,
	frame: null,
	width: null,
	height: null,
	blend: "normal",
	look: look(),
	motion: [],
	settings: {},
	seconds: null,
	duration: null,
	typed: 1,
	letters: null,
	words: [],
	...more,
});
const drawn = (it) => ({ kind: "layer", layer: it });
/** Of a colour as `Settings.get` answers it. */
const COLOR = /^#[0-9a-f]{8}$/;

export const FRAME = {
	width: 1920,
	height: 1080,
	isSpace: false,
	background: {
		kind: "blur",
		intensity: 12.5,
		pictures: [
			{ kind: "image", name: "beach", time: null },
			{ kind: "video", name: "waves", time: 360000 },
		],
	},
	items: [
		drawn(
			layer("one", "image", "beach", {
				width: 1440,
				height: 1080,
				blend: "multiply",
				look: look({
					x: -12.25,
					y: 40,
					turn: -30,
					scaleX: -0.5,
					scaleY: 0.75,
					opacity: 0.8,
					effects: [
						{ kind: "blur", settings: { intensity: 15 }, seconds: null },
						{
							kind: "grain",
							settings: { amount: 0.1, tint: "#ff800040" },
							seconds: 1.5,
						},
					],
					masks: [
						{
							kind: "ellipse",
							mode: "add",
							settings: { feather: 4, inverted: true },
						},
						{ kind: "split", mode: "subtract", settings: {} },
						{ kind: "text", mode: "intersect", settings: { content: "#fff" } },
					],
				}),
				motion: [look({ x: -13 }), look({ x: -11.5, opacity: 0.8, settings: { rotationY: 90 }, seconds: 0.25 })],
			}),
		),
		{
			kind: "adjust",
			clip: "shade",
			effect: { kind: "tint", settings: { color: "#336699ff" }, seconds: null },
		},
		drawn(
			layer("title", "text", null, {
				settings: {
					content: "Olá, 世界 🌊",
					fontSize: 15,
					color: "#ffffffff",
					bold: false,
					runs: [{ from: 0, to: 3 }],
				},
				typed: 0.25,
				letters: {
					kind: "scramble",
					motion: "pop",
					share: 0.4,
					step: 21,
					leaves: true,
				},
				words: [
					{ text: "Olá,", isKey: false, isSpoken: true, shown: 1, isCut: false },
					{ text: "世界", isKey: true, isSpoken: false, shown: 0.5, isCut: true },
				],
			}),
		),
		{
			kind: "transition",
			transition: "wipe",
			share: 0.375,
			numbers: [0, 0.25, -1],
			from: layer("two", "video", "waves", {
				time: 361200,
				width: 1920,
				height: 1080,
			}),
			to: layer("three", "sticker", "icons:sun", { width: 200, height: 200 }),
		},
		drawn(
			layer("group", "scene", "inner", {
				width: 1920,
				height: 1080,
				frame: {
					width: 1080,
					height: 1920,
					isSpace: true,
					background: null,
					items: [
						drawn(
							layer("cam", "graphic", "camera3d", { settings: { fov: 50 } }),
						),
						drawn(
							layer("robot", "other", "model", {
								look: look({ z: -200, turnX: 10, turnY: 45 }),
								seconds: 0.5,
								duration: 4,
							}),
						),
					],
				},
			}),
		),
	],
};

const SOUND = {
	clip: "song",
	start: 120000,
	duration: 240000,
	keepsPitch: false,
	settings: { volume: 0 },
	within: ["group", "inner-group"],
	buses: [
		{ track: "music", within: ["group"], settings: { pan: 0.5 } },
		{ track: "all", within: [], settings: {} },
	],
};
/** What plays from tick 60,000 up to 180,000. */
export const SOUNDS = [
	{
		...SOUND,
		source: "media",
		name: "waves",
		points: [
			// It was cut out of the middle of its file, so it comes within 3 ms.
			[120000, 0, 6000],
			[120360, 1, 6360],
			[180000, 1, 66000],
		],
	},
	{
		...SOUND,
		clip: "bell",
		source: "library",
		name: "https://example.com/bell.mp3",
		start: 0,
		duration: 90000,
		keepsPitch: true,
		settings: {},
		within: [],
		buses: [],
		points: [
			[60000, 1, 60000],
			[90000, 1, 90000],
		],
	},
];

const NONE = Number.NaN;
const SOURCES = ["image", "video", "text", "sticker", "graphic", "scene", "other"];
const WIDTH = [10, 7, 22, 16, 4, 4, 3, 1, 5, 3, 14, 5, 1, 3, 2];
const HEAD = 6 + 2 * WIDTH.length + 2;

/** The numbers of a buffer, as `Float64Array`; `write` fills its tables. */
function encoded(kind, write) {
	const tables = WIDTH.map(() => []);
	const [frames, items, layers, looks, effects, masks, settings, numbers, words, pictures, sounds, buses, names, points, texts] = tables;
	const bytes = [];
	const known = new Map();
	const text = (value) => {
		if (value === null) return NONE;
		if (!known.has(value)) {
			const own = new TextEncoder().encode(value);
			known.set(value, texts.length);
			texts.push([bytes.length, own.length]);
			bytes.push(...own);
		}
		return known.get(value);
	};
	/** The rows of a list lie together: they are taken first and filled one by one. */
	const list = (table, all, row) => {
		const first = table.length;
		for (const _ of all) table.push(null);
		all.forEach((one, i) => {
			table[first + i] = row(one);
		});
		return [first, all.length];
	};
	const some = (x) => x ?? NONE;
	const settingsOf = (all) =>
		list(settings, Object.entries(all), ([key, value]) => {
			const name = text(key);
			if (typeof value === "number") return [name, 0, value];
			if (typeof value === "boolean") return [name, 2, Number(value)];
			if (typeof value === "object") return [name, 3, text(JSON.stringify(value))];
			if (key !== "content" && COLOR.test(value))
				return [name, 4, Number.parseInt(value.slice(1), 16)];
			return [name, 1, text(value)];
		});
	const effect = (e) => [
		text(e.kind),
		...settingsOf(e.settings),
		some(e.seconds),
	];
	const lookRow = (l) => [
		l.x,
		l.y,
		l.z,
		l.turn,
		l.turnX,
		l.turnY,
		l.scaleX,
		l.scaleY,
		l.opacity,
		...list(effects, l.effects, effect),
		...list(masks, l.masks, (m) => [
			text(m.kind),
			["add", "subtract", "intersect"].indexOf(m.mode),
			...settingsOf(m.settings),
		]),
		// Only one that moves in a 3D scene has settings of its own.
		...settingsOf(l.settings ?? {}),
		some(l.seconds),
	];
	const layerRow = (l) => {
		const clip = text(l.clip);
		const name = text(l.name);
		const frame = l.frame ? list(frames, [l.frame], frameRow)[0] : NONE;
		const blend = text(l.blend);
		const looked = list(looks, [l.look, ...l.motion], lookRow);
		const own = settingsOf(l.settings);
		const kind = text(l.letters?.kind ?? null);
		const motion = text(l.letters?.motion ?? null);
		return [
			clip,
			SOURCES.indexOf(l.source),
			name,
			some(l.time),
			frame,
			some(l.width),
			some(l.height),
			blend,
			...looked,
			...own,
			some(l.seconds),
			some(l.duration),
			l.typed,
			kind,
			motion,
			l.letters?.share ?? 0,
			l.letters?.step ?? 0,
			Number(l.letters?.leaves ?? false),
			...list(words, l.words, (w) => [
				text(w.text),
				Number(w.isKey),
				Number(w.isSpoken),
				w.shown,
				Number(w.isCut),
			]),
		];
	};
	const oneLayer = (l) => list(layers, [l], layerRow)[0];
	const itemRow = (item) => {
		if (item.kind === "layer") return [0, NONE, oneLayer(item.layer), 0, 0, 0, 0];
		if (item.kind === "adjust")
			return [1, text(item.clip), list(effects, [item.effect], effect)[0], 0, 0, 0, 0];
		return [
			2,
			text(item.transition),
			oneLayer(item.from),
			oneLayer(item.to),
			item.share,
			...list(numbers, item.numbers, (x) => [x]),
		];
	};
	function frameRow(f) {
		const back = f.background;
		return [
			f.width,
			f.height,
			Number(f.isSpace),
			back ? 3 : 0,
			0,
			back?.intensity ?? 0,
			...(back
				? list(pictures, back.pictures, (p) => [
						SOURCES.indexOf(p.kind),
						text(p.name),
						some(p.time),
					])
				: [0, 0]),
			...list(items, f.items, itemRow),
		];
	}
	const namesOf = (all) => list(names, all, (name) => [text(name)]);
	write({
		frame: (f) => list(frames, [f], frameRow),
		sounds: (all) =>
			list(sounds, all, (s) => [
				text(s.clip),
				Number(s.source === "library"),
				text(s.name),
				s.start,
				s.duration,
				Number(s.keepsPitch),
				...settingsOf(s.settings),
				...namesOf(s.within),
				...list(buses, s.buses, (b) => [
					text(b.track),
					...namesOf(b.within),
					...settingsOf(b.settings),
				]),
				...list(points, s.points, (p) => p),
			]),
	});

	const cells = Array(HEAD).fill(0);
	tables.forEach((rows, i) => {
		cells[6 + 2 * i] = cells.length;
		cells[7 + 2 * i] = rows.length;
		for (const row of rows) {
			if (row.length !== WIDTH[i]) throw Error(`a row of table ${i} has ${row.length} cells`);
			cells.push(...row);
		}
	});
	cells[HEAD - 2] = cells.length;
	cells[HEAD - 1] = bytes.length;
	const size = cells.length + Math.ceil(bytes.length / 8);
	cells.splice(0, 6, 0x5245454c, 2, kind, size, 1, 1);
	const out = new Float64Array(size);
	out.set(cells);
	new Uint8Array(out.buffer).set(bytes, cells.length * 8);
	return out;
}

export const frameCells = () => encoded(1, (to) => to.frame(FRAME));
export const soundCells = () => encoded(2, (to) => to.sounds(SOUNDS));

export const FILE = new URL("../../reel/samples/cells_tests.blood", import.meta.url);

/** One number after another, `-` for none, and the bytes of the texts as they lie in memory. */
function spelled(cells) {
	const texts = cells[HEAD - 2];
	const words = Array.from(cells.subarray(0, texts), (x) => (x !== x ? "-" : String(x)));
	const bits = new BigUint64Array(cells.buffer, texts * 8);
	words.push(...Array.from(bits, (b) => `x${b.toString(16)}`));
	const lines = [];
	for (let i = 0; i < words.length; i += 20) lines.push(words.slice(i, i + 20).join(" "));
	return lines.join("\n");
}

/** The numbers of a constant in the file. */
export function cellsIn(source, name) {
	const found = new RegExp(`${name}: str = "([^"]*)"`).exec(source);
	if (!found) throw Error(`the samples have no ${name}`);
	const words = found[1].trim().split(/\s+/);
	const out = new Float64Array(words.length);
	const bits = new BigUint64Array(out.buffer);
	words.forEach((word, i) => {
		if (word[0] === "x") bits[i] = BigInt(`0x${word.slice(1)}`);
		else out[i] = word === "-" ? NONE : Number(word);
	});
	return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const source = `namespace reel.samples

/// The frame and the sounds of check/frame/sample.mjs, which writes this file, as the numbers of their buffers.
/// A \`-\` is no value, and an \`x\` stands before the bytes of the texts.
pub const FRAME: str = "${spelled(frameCells())}"

pub const SOUNDS: str = "${spelled(soundCells())}"
`;
	fs.writeFileSync(FILE, source);
	console.log(`wrote ${fileURLToPath(FILE)}`);
}
