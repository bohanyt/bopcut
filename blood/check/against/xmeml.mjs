// Reads a timeline as Final Cut Pro 7 XML, as Premiere and Resolve get it, and compares two of them clip by clip. It knows
// the format and neither of the two editors that write it.

const names = { "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&amp;": "&" };
const plain = (text) => text.replace(/&(lt|gt|quot|apos|amp);/g, (sign) => names[sign]);

/** The elements of a text: `{ name, marks, text, kids }`. Fails on one that is not closed. */
function parse(text) {
	const root = { name: "", kids: [], text: "" };
	const open = [root];
	for (const [, close, name, marks, empty, words] of text.replace(/^<\?.*?\?>|<!DOCTYPE[^>]*>/gs, "").matchAll(/<(\/?)([\w:]+)([^>]*?)(\/?)>([^<]*)/gs)) {
		const here = open.at(-1);
		if (close) {
			if (here.name !== name) throw Error(`</${name}> closes <${here.name}>`);
			open.pop();
			continue;
		}
		const node = { name, marks: Object.fromEntries([...marks.matchAll(/([\w:]+)="([^"]*)"/g)].map(([, key, value]) => [key, plain(value)])), text: plain(words), kids: [] };
		here.kids.push(node);
		if (!empty) open.push(node);
	}
	if (open.length !== 1) throw Error(`<${open.at(-1).name}> is not closed`);
	return root.kids[0];
}

const kids = (node, name) => node?.kids.filter((k) => k.name === name) ?? [];
const first = (node, ...way) => way.reduce((at, name) => kids(at, name)[0], node);
const words = (node, ...way) => first(node, ...way)?.text;
const number = (node, ...way) => Number(words(node, ...way));
const rate = (node) => (number(node, "rate", "timebase") * (words(node, "rate", "ntsc") === "TRUE" ? 1000 : 1001)) / 1001;

/** A setting as a function of the frame of the media, going straight from key to key. */
function dial(clip, id, read = (value) => Number(value.text)) {
	const all = kids(clip, "filter").flatMap((f) => kids(first(f, "effect"), "parameter"));
	const one = all.find((p) => words(p, "parameterid") === id);
	if (!one) return null;
	const keys = kids(one, "keyframe").map((k) => [number(k, "when"), read(first(k, "value"))]);
	if (!keys.length) return () => read(first(one, "value"));
	return (frame) => {
		const next = keys.findIndex(([when]) => when >= frame);
		if (next <= 0) return keys[next < 0 ? keys.length - 1 : 0][1];
		const [[from, a], [to, b]] = [keys[next - 1], keys[next]];
		return a + ((b - a) * (frame - from)) / (to - from);
	};
}

/** The timeline of a file: its clips with what they show at each of their frames. */
export function readTimeline(text) {
	const files = new Map();
	const scenes = new Map();
	const top = parse(text);
	if (top.name !== "xmeml") throw Error(`the file begins with <${top.name}>`);
	const look = (node) => {
		for (const k of node.kids) {
			if (k.name === "file" && k.kids.length) files.set(k.marks.id, k);
			if (k.name === "sequence" && k.kids.length) scenes.set(k.marks.id, k);
			look(k);
		}
	};
	look(top);
	const source = (clip) => {
		const [file, scene] = [first(clip, "file"), first(clip, "sequence")];
		if (scene) return `scene ${words(scenes.get(scene.marks.id), "name")}`;
		const known = files.get(file?.marks.id);
		if (!known) throw Error(`${words(clip, "name")} plays nothing that is described`);
		// Where the project lies is another folder in each of the two.
		return { file: decodeURIComponent((words(known, "pathurl") ?? "").split("/").at(-1)), rate: rate(known), size: [number(known, "media", "video", "samplecharacteristics", "width"), number(known, "media", "video", "samplecharacteristics", "height")] };
	};
	const read = (scene) => {
		const track = (medium) => (t) => ({
			on: words(t, "enabled") !== "FALSE",
			side: words(t, "outputchannelindex"),
			clips: kids(t, "clipitem").map((c) => {
				const [start, end, from, to] = ["start", "end", "in", "out"].map((name) => number(c, name));
				const at = (id, usual, more) => {
					const value = dial(c, id, more);
					return Array.from({ length: end - start }, (_, i) => value?.(from + i) ?? usual);
				};
				const side = (name) => (value) => number(value, name);
				return {
					name: words(c, "name"), on: words(c, "enabled") !== "FALSE", start, end, from, to, length: number(c, "duration"), rate: rate(c), plays: source(c),
					speed: dial(c, "speed")?.(0) ?? 100, back: kids(c, "filter").some((f) => kids(first(f, "effect"), "parameter").some((p) => words(p, "parameterid") === "reverse" && words(p, "value") === "TRUE")),
					links: kids(c, "link").length,
					...(medium === "video"
						? { blend: words(c, "compositemode"), scale: at("scale", 100), turn: at("rotation", 0), x: at("center", 0, side("horiz")), y: at("center", 0, side("vert")), solid: at("opacity", 100) }
						: { channel: number(c, "sourcetrack", "trackindex"), kind: c.marks.premiereChannelType, level: at("level", 1) }),
				};
			}),
			marks: t.marks,
		});
		return {
			name: words(scene, "name"), length: number(scene, "duration"), rate: rate(scene),
			size: ["width", "height"].map((side) => number(scene, "media", "video", "format", "samplecharacteristics", side)),
			pictures: kids(first(scene, "media", "video"), "track").map(track("video")),
			sounds: kids(first(scene, "media", "audio"), "track").map(track("audio")),
			markers: kids(scene, "marker").map((m) => ({ name: words(m, "name"), comment: words(m, "comment"), in: number(m, "in"), out: number(m, "out") })),
		};
	};
	const main = first(top, "sequence");
	return { ...read(main), within: [...scenes.values()].filter((s) => s !== main).map(read) };
}

/** How far two values may be apart that are drawn from keys: percent of size and of opacity, degrees, shares of the picture, and a factor. */
const NEAR = { scale: 0.35, turn: 0.1, x: 0.002, y: 0.002, solid: 1, level: 0.012, speed: 0.01 };

/** All values of two timelines, as `[where, first, second]`. A value that is near enough counts as the same. */
export function besides(a, b, at = "", key = "") {
	const both = [a, b].every((one) => one && typeof one === "object");
	if (!both || Array.isArray(a) !== Array.isArray(b)) {
		const same = key in NEAR && Math.abs(a - b) <= NEAR[key];
		return [[at, a, same ? a : b]];
	}
	// A setting on every frame of a clip: the frame where the two are farthest apart says it.
	if (key in NEAR && Array.isArray(a) && a.length === b.length) {
		const worst = a.reduce((most, _, i) => (Math.abs(a[i] - b[i]) > Math.abs(a[most] - b[most]) ? i : most), 0);
		return besides(a[worst], b[worst], `${at} at ${worst}`, key);
	}
	if (Array.isArray(a) && a.length !== b.length) return [[`${at}/count`, a.length, b.length]];
	return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) => besides(a[k], b[k], `${at}/${a[k]?.name ?? b[k]?.name ?? k}`, k));
}
