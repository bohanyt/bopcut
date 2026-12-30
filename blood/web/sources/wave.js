// Paints the wave of a sound, the graphic `wave` (shapes/README.md). A frame says how loud it is: `levels`, in
// thousandths, from the middle of the wave to its ends (`picture/wave.blood`). Silence is a flat row, never nothing.

const clamp = (x, low, high) => (x < low ? low : x > high ? high : x);
const number = (x, rest) => (Number.isFinite(Number(x)) ? Number(x) : rest);

/** How high a place is at most, by its distance from the middle, 0 to 1: a wave gets thinner to its ends. */
const room = (far) => 1 - 0.62 * far ** 1.7;
/** No two bars beside each other are as high: each keeps a share of its own, the same at both sides. */
const own = (i) => 0.8 + 0.2 * Math.cos(i * 2.4 + 0.3);

/** The levels of all places from the left, each held to its room. */
export function levelsOf(levels, count) {
	const list = String(levels ?? "").split(",").map((x) => clamp(number(x, 0) / 1000, 0, 1));
	const out = [];
	const middle = (count - 1) / 2;
	for (let i = 0; i < count; i++) {
		const far = Math.abs(i - middle);
		out.push((list[Math.floor(far)] ?? 0) * room(middle > 0 ? far / middle : 0) * own(Math.floor(far)));
	}
	return out;
}

/** Bars with round ends that go up and down from the middle. A silent one is a dot. */
function bars(ink, levels, w, h, slot, wide) {
	const thick = Math.min(wide, h);
	ink.lineWidth = thick;
	ink.beginPath();
	levels.forEach((level, i) => {
		// A line of no length would not be drawn, and so have no round ends.
		const half = Math.max(0.01, (level * (h - thick)) / 2);
		const x = (i + 0.5) * slot;
		ink.moveTo(x, h / 2 - half);
		ink.lineTo(x, h / 2 + half);
	});
	ink.stroke();
}

/** One soft line that swings up and down, level where nothing is heard. */
function line(ink, levels, w, h, slot, wide) {
	const thick = Math.min(wide * 0.7, h);
	ink.lineWidth = thick;
	const most = (h - thick) / 2;
	const at = [[thick / 2, h / 2], ...levels.map((level, i) => [(i + 0.5) * slot, h / 2 + (i % 2 ? level : -level) * most]), [w - thick / 2, h / 2]];
	ink.beginPath();
	ink.moveTo(...at[0]);
	for (let i = 1; i < at.length; i++) {
		const [[ax, ay], [bx, by]] = [at[i - 1], at[i]];
		ink.bezierCurveTo((ax + bx) / 2, ay, (ax + bx) / 2, by, bx, by);
	}
	ink.stroke();
}

/** Columns of dots, more of them the louder it is. The last one grows, so that nothing jumps. */
function dots(ink, levels, w, h, slot, wide) {
	const r = Math.min(wide, h) / 2;
	const rows = Math.max(0, Math.floor((h / 2 - r) / slot));
	ink.beginPath();
	const dot = (x, y, size) => {
		ink.moveTo(x + size, y);
		ink.arc(x, y, size, 0, 2 * Math.PI);
	};
	levels.forEach((level, i) => {
		const x = (i + 0.5) * slot;
		dot(x, h / 2, r);
		for (let row = 1; row <= rows; row++) {
			const size = r * clamp(level * rows - row + 1, 0, 1);
			if (size < 0.2) break;
			dot(x, h / 2 - row * slot, size);
			dot(x, h / 2 + row * slot, size);
		}
	});
	ink.fill();
}

const LOOKS = { bars, line, dots };

export const wave = {
	rest: { style: "bars", color: "#ffffff", count: 40, thickness: 0.55, levels: "" },
	// It is painted anew when its levels change, not with the time.
	step: () => 0,
	reach: () => 0,
	paint(ink, s, w, h) {
		const count = Math.round(clamp(number(s.count, 40), 5, 120));
		const slot = w / count;
		ink.fillStyle = ink.strokeStyle = s.color;
		ink.lineCap = "round";
		ink.lineJoin = "round";
		(LOOKS[s.style] ?? bars)(ink, levelsOf(s.levels, count), w, h, slot, slot * clamp(number(s.thickness, 0.55), 0.1, 1));
	},
};
