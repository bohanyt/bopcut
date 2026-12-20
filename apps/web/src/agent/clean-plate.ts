// The background behind something that passes through a shot whose camera stands still: the same place at
// other moments, where that thing is somewhere else. Each pixel is what it is at most of some twenty
// moments, so whatever is there for less than half of them is gone. Nothing has to be installed.
import type { RemoveArea } from "@/editing/remove-area-fill";

/** How many moments are looked at: fewer when the area is very large. */
const MOST = 25;
const FEWEST = 7;
/** The most bytes of pictures held at once. */
const ROOM = 192 * 1024 * 1024;
/** A short range is looked at with so many seconds of the source before and after it, where the shot is the same. */
const AROUND = 12;
/** Of the moments, at least so many are of the range itself. */
const INSIDE = 9;

/** Part of the source (seconds) with how many moments of it are looked at, and whether it is the range that gets the background. */
export type PlateStretch = { from: number; to: number; count: number; inside: boolean };

/** What to look at for the range from `start` to `end`, of a source of `length` seconds (null: not known). */
export function plateStretches({ start, end, length, count }: { start: number; end: number; length: number | null; count: number }): PlateStretch[] {
	const last = length ?? end;
	const [before, after] = length === null ? [0, 0] : [Math.min(AROUND, start), Math.max(0, Math.min(AROUND, last - end))];
	const span = Math.min(end, last) - start;
	const inside = before + after < 1 ? count : Math.min(count, Math.max(INSIDE, Math.round((count * span) / (span + before + after))));
	const left = Math.round(((count - inside) * before) / (before + after || 1));
	return [
		{ from: start - before, to: start, count: left, inside: false },
		{ from: start, to: start + span, count: inside, inside: true },
		{ from: end, to: end + after, count: count - inside - left, inside: false },
	].filter((each) => each.count > 0);
}

/** Moments further apart than this (seconds) are read each on its own, at the nearest key frame. */
const FAR_APART = 3;

/**
 * What ffmpeg needs to read those moments: the inputs before the filters, and a file of raw 4:2:0 pictures
 * for each stretch. Read in one go a stretch is quick, as a frame can need all since its last key frame.
 */
export function readMomentsArgs({ file, stretches, filter, out }: { file: string; stretches: readonly PlateStretch[]; filter: string; out: (index: number) => string }): string[] {
	const inputs: string[] = [], filters: string[] = [], outputs: string[] = [];
	let input = 0;
	for (const [index, { from, to, count }] of stretches.entries()) {
		const apart = (to - from) / count;
		if (apart <= FAR_APART) {
			inputs.push("-ss", from.toFixed(3), "-t", (to - from).toFixed(3), "-i", file);
			filters.push(`[${input++}:v:0]fps=${(1 / apart).toFixed(5)},${filter}[s${index}]`);
		} else {
			const parts = Array.from({ length: count }, (_, i) => {
				inputs.push("-noaccurate_seek", "-threads", "1", "-ss", (from + (i + 0.5) * apart).toFixed(3), "-i", file);
				filters.push(`[${input++}:v:0]trim=end_frame=1,setpts=PTS-STARTPTS,${filter}[m${index}_${i}]`);
				return `[m${index}_${i}]`;
			});
			filters.push(`${parts.join("")}concat=n=${count}:v=1:a=0[s${index}]`);
		}
		outputs.push("-map", `[s${index}]`, "-fps_mode", "passthrough", "-f", "rawvideo", "-y", out(index));
	}
	return [...inputs, "-filter_complex", filters.join(";"), ...outputs];
}

/** The bytes of a 4:2:0 picture of this size. */
export const pictureBytes = ({ width, height }: { width: number; height: number }) => (width * height * 3) / 2;
/** How many moments of a part this large are looked at; an odd number, so there is a middle one. */
export const momentsFor = (part: { width: number; height: number }) => {
	const count = Math.max(FEWEST, Math.min(MOST, Math.floor(ROOM / pictureBytes(part))));
	return count % 2 === 1 ? count : count - 1;
};

/** The area with some of the picture around it, by which the moments are compared: even on all sides. */
export function withSurroundings(area: RemoveArea, picture: { width: number; height: number }): RemoveArea {
	const band = 2 * Math.ceil(Math.min(64, Math.max(16, Math.min(area.width, area.height) / 6)) / 2);
	const [x, y] = [Math.max(0, area.x - band), Math.max(0, area.y - band)];
	return { x, y, width: Math.min(picture.width, area.x + area.width + band) - x, height: Math.min(picture.height, area.y + area.height + band) - y };
}

/** So many pixels around the area say whether the camera stands still. */
const COMPARED = 6000;
/** Two grey values this far apart are not the same thing any more. */
const OTHER = 20;
/** Grey values this far apart two pixels on are an edge: there a camera that moves a little shows. */
const EDGE = 24;
/** At an edge that stands still, three of four moments are nearer to the usual than this (the grain of the recording). */
const TREMBLING = 12;
/** More of the edges than this tremble: the camera moves. */
const MOVES = 0.25;

/** Values this near to the middle one are the same thing with its grain. */
const GRAIN = 12;

/** Puts the first `count` values in order, in place. */
const inOrder = (values: Uint8Array, count: number): Uint8Array => {
	// Few values, often in order already: an insertion sort is the quickest.
	for (let i = 1; i < count; i++) {
		const value = values[i];
		let at = i;
		while (at > 0 && values[at - 1] > value) { values[at] = values[at - 1]; at--; }
		values[at] = value;
	}
	return values;
};
const middleOf = (values: Uint8Array, count: number): number => inOrder(values, count)[count >> 1];
/**
 * What most of the values are, without their grain: the middle one leans to the side of what passed (a dark coat
 * makes it a little darker), the mean of those near it does not.
 */
const usualOf = (values: Uint8Array, count: number): number => {
	const middle = middleOf(values, count);
	let sum = 0, near = 0;
	for (let i = 0; i < count; i++) if (Math.abs(values[i] - middle) <= GRAIN) { sum += values[i]; near++; }
	return Math.round(sum / near);
};

/**
 * The background of `area` from pictures of `part` (it with its surroundings) at several moments, as a 4:2:0
 * picture with transparency (yuva420p): soft at its edges, but not where the picture ends (`picture`).
 * `steady`: what is around it stays the same, so the camera does; without that the background does not fit.
 */
export async function cleanPlate({ pictures, inside, part, area, picture }: {
	pictures: readonly Uint8Array[]; inside: readonly boolean[]; part: RemoveArea; area: RemoveArea; picture: { width: number; height: number };
}): Promise<{ plate: Uint8Array; steady: boolean; used: number }> {
	const [left, top] = [area.x - part.x, area.y - part.y];
	const around: number[] = [], all: number[] = [];
	const step = Math.max(1, Math.floor(Math.sqrt((part.width * part.height) / COMPARED / 4)));
	for (let y = 0; y < part.height; y += step) for (let x = 0; x < part.width; x += step) {
		all.push(y * part.width + x);
		if (x < left || y < top || x >= left + area.width || y >= top + area.height) around.push(y * part.width + x);
	}
	// An area that is nearly the whole picture has nothing around it to go by but itself.
	const compared = around.length >= 200 ? around : all;
	const values = new Uint8Array(pictures.length);
	const within = pictures.filter((_, i) => inside[i]);
	const own = within.length >= 3 ? within : pictures;
	const usualAt = (at: number) => { own.forEach((each, i) => { values[i] = each[at]; }); return middleOf(values, own.length); };
	const usual = compared.map(usualAt);
	// Another shot before or after the range has another background.
	const same = pictures.filter((each, i) => inside[i] || compared.reduce((count, at, n) => count + (Math.abs(each[at] - usual[n]) > OTHER ? 1 : 0), 0) <= compared.length / 4);
	let edges = 0, trembling = 0;
	compared.forEach((at, n) => {
		const x = at % part.width, y = (at - x) / part.width;
		const beside = at + (x + 2 < part.width ? 2 : -2), below = at + (y + 2 < part.height ? 2 : -2) * part.width;
		if (Math.abs(usualAt(beside) - usual[n]) < EDGE && Math.abs(usualAt(below) - usual[n]) < EDGE) return;
		edges++;
		same.forEach((each, i) => { values[i] = Math.abs(each[at] - usual[n]); });
		if (inOrder(values, same.length)[Math.floor(same.length * 0.75)] > TREMBLING) trembling++;
	});

	const [width, height] = [area.width, area.height];
	const plate = new Uint8Array(pictureBytes(area) + width * height);
	const plane = async (from: number, stride: number, x0: number, y0: number, wide: number, high: number, into: number) => {
		for (let y = 0; y < high; y++) {
			for (let x = 0; x < wide; x++) {
				const at = from + (y0 + y) * stride + x0 + x;
				for (let i = 0; i < same.length; i++) values[i] = same[i][at];
				plate[into + y * wide + x] = usualOf(values, same.length);
			}
			// The server answers others in between.
			if (y % 64 === 63) await new Promise((next) => setImmediate(next));
		}
	};
	const [whole, half] = [part.width * part.height, (part.width / 2) * (part.height / 2)];
	await plane(0, part.width, left, top, width, height, 0);
	for (const n of [0, 1]) await plane(whole + n * half, part.width / 2, left / 2, top / 2, width / 2, height / 2, width * height + (n * width * height) / 4);

	const soft = Math.min(12, Math.max(2, Math.round(Math.min(width, height) / 16)));
	const into = pictureBytes(area);
	const ends = { left: area.x === 0, top: area.y === 0, right: area.x + width >= picture.width, bottom: area.y + height >= picture.height };
	for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
		const edge = Math.min(ends.left ? soft : x + 1, ends.right ? soft : width - x, ends.top ? soft : y + 1, ends.bottom ? soft : height - y, soft);
		plate[into + y * width + x] = Math.round((255 * edge) / soft);
	}
	return { plate, steady: trembling <= edges * MOVES, used: same.length };
}
