// In a style with cards the panels beside the preview stand in another order than the packages answer them, with signs in
// place of words where a drawing says it. Nothing else changes: each part keeps its key, and does the same.

/** The signs on the quick tools, by their key. */
const QUICK = { tighten: "shrink", face: "face", clean: "voice", captions: "captions", duck: "volume", beats: "own-sound", fade: "wave", styles: "edit", animation: "animation", point: "area" };
/** A press lines the clips up with the frame. */
const ALIGN = { left: "align-left", "center-x": "align-across", right: "align-right", top: "align-top", "center-y": "align-down", bottom: "align-bottom" };

/** The parts of a feature's panel as they stand there. */
export function arranged(feature, parts) {
	if (feature === "moments") return parts.map((part) => (part.kind === "button" ? { ...part, sign: QUICK[part.key.split(/[ :]/).at(-1)] ?? "" } : part));
	if (feature === "model") return parts.map((part) => (part.key.startsWith("add:") ? { ...part, sign: `${part.key.slice(4)}3d` } : part));
	if (feature === "place") return placeFirst(parts);
	return parts;
}

/** Where a clip is: first the place in a pair with what lines it up, then its size, how it is turned and how much of it shows. */
function placeFirst(parts) {
	const left = [...parts];
	const take = (...keys) =>
		keys.flatMap((key) => {
			const at = left.findIndex((part) => part.key === key);
			return at < 0 ? [] : left.splice(at, 1);
		});
	const [x, y] = [take("x"), take("y")];
	const pair = x.length && y.length ? [...x, ...y].map((part) => ({ ...part, half: true })) : [...x, ...y];
	const lines = Object.entries(ALIGN).flatMap(([side, sign]) => take(`align:${side}`).map((part) => ({ ...part, sign, bare: true })));
	const mirrors = take("mirror", "flip").map((part) => ({ ...part, kind: "button", side: part.side === "on" ? "now" : "", sign: "flip", bare: true }));
	take("lines", "mirrors");
	return [...pair, ...lines, ...take("z", "scale"), ...mirrors, ...left];
}
