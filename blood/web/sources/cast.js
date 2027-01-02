// What a frame is made of, in words that are others when something shows that did not show before: a clip, an effect that
// begins to change something, a transition. Two frames with the same words need the same things made.

import { isMoved } from "../gpu/drawer.js";
import { EFFECTS } from "../gpu/effects.js";

/** What an effect asks about its tables: what they hold is not looked at here. */
const TABLES = { curves: () => true, lut: () => true };
const ENV = { width: 1920, height: 1080, unit: 1, px: 1, short: 1080, scale: 1, seconds: 0, open: false, part: [0, 0, 1, 1], room: 0, texel: [1, 1], tables: TABLES };
/** These are painted here and kept by their row: in another row they are painted anew. */
const PAINTED = ["text", "graphic", "sticker"];

function effectOf({ kind, settings, seconds }) {
	if (kind === "cutout") return kind;
	const all = settings.all();
	ENV.seconds = seconds ?? 0;
	const rests = kind === "steady" ? !isMoved(all) : !EFFECTS[kind] || EFFECTS[kind].rest(all, ENV);
	return rests ? "" : kind;
}

/** The words of each part of a frame of the reader, by the object the reader has for it. */
export function castOf(frame) {
	const said = new Map();
	let rows = 0;
	const layer = (read) => {
		if (!read) return "";
		const { look, source } = read;
		const row = rows++;
		const words = [read.clip, source, read.name ?? "", read.blend, look.opacity > 0 ? "seen" : "", read.motion.length > 0 ? "blurred" : "", ...look.effects.map(effectOf), ...look.masks.map(({ kind }) => kind)];
		if (PAINTED.includes(source)) words.push(row);
		if (read.frame) {
			const inner = whole(read.frame);
			if (read.frame.isSpace) words.push(inner);
		}
		said.set(read, words.join(" "));
		return said.get(read);
	};
	const whole = (one) => {
		const words = one.items.map((item) => {
			if (item.kind === "layer") return layer(item.layer);
			if (item.kind === "adjust") said.set(item, `adjust ${effectOf(item.effect)}`);
			else said.set(item, ["transition", item.transition, layer(item.from), layer(item.to)].join(" "));
			return said.get(item);
		});
		const back = one.background;
		if (back) words.push(back.kind, back.css ?? "", ...(back.pictures ?? []).map(({ name }) => name));
		said.set(one, one.isSpace ? words.join("|") : `behind ${back?.kind} ${back?.css ?? ""} ${(back?.pictures ?? []).map(({ name }) => name)}`);
		return words.join("|");
	};
	whole(frame);
	return said;
}
