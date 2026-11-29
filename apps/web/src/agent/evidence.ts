// The `evidence` draft op: a screenshot shown full, then zoomed to each box in turn with a highlighter
// mark drawn across it, expanded into ordinary clips and keyframes that stay editable (pure).
import type { AgentAsset, AgentElement, AgentKeyframe, AgentTrackRef } from "./elements";

/** A box on the image, in fractions of its width and height from its top left; `at` in seconds from the op's start. */
export type EvidenceBox = { x: number; y: number; w: number; h: number; at: number; hold?: number };
export type EvidenceStyle = {
	/** How much of the canvas a box fills when zoomed to (0.2 to 1, default 0.7). */
	fill?: number;
	/** The largest zoom (default 4). */
	maxZoom?: number;
	/** Seconds the zoom takes to reach a box (default 0.6). */
	move?: number;
	/** Seconds the highlighter takes to draw across a box (default 0.35). */
	draw?: number;
	/** Highlighter colour and opacity (default #ffe14d, 0.5, drawn with multiply so text stays readable). */
	color?: string;
	opacity?: number;
	/** false: no zoom, the boxes are highlighted where they are. */
	zoom?: boolean;
	/** false: zoom only, no highlighter strokes. */
	highlight?: boolean;
	/** The highlighters' track (default "Highlights"). */
	highlightTrack?: string;
};
export type EvidenceOp = {
	op: "evidence"; agent_id?: string; name?: string;
	/** The screenshot: a file under AGENT_FILES_ROOT or a section, as `asset` on add; or `mediaId` of the project. */
	image?: string | AgentAsset; mediaId?: string;
	start: number; duration: number; boxes: EvidenceBox[];
	track?: AgentTrackRef; style?: EvidenceStyle;
};

const images = new WeakMap<object, AgentElement>();

/** The op's image element: the same object on every call, so its loaded media can be found again. */
export function evidenceImage(op: EvidenceOp): AgentElement {
	let image = images.get(op);
	if (!image) {
		if (!op || typeof op !== "object") throw new Error("evidence needs an op object");
		if (op.image === undefined && typeof op.mediaId !== "string") throw new Error("evidence needs image (a file or section) or mediaId");
		image = {
			agent_id: op.agent_id, name: op.name ?? "Evidence", start: op.start, duration: op.duration,
			...(op.image !== undefined ? { asset: op.image } : { mediaId: op.mediaId }),
		};
		images.set(op, image);
	}
	return image;
}

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const round = (value: number) => Math.round(value * 1000) / 1000;
const round4 = (value: number) => Math.round(value * 10000) / 10000;

/**
 * The image's zoom and pan keyframes and the highlighter clips for the boxes. The image is fitted
 * inside the canvas (as an image clip is by default); a box is zoomed to so it fills `fill` of the
 * canvas and moved to the centre, as far as the zoomed image still covers the canvas (no empty edge
 * shows); its highlighter is a see-through box over it, drawn left to right once the zoom has
 * arrived, until the next box (or `hold`).
 */
export function planEvidence({ op, media, canvas }: {
	op: EvidenceOp; media: { width?: number; height?: number }; canvas: { width: number; height: number };
}): { keyframes: AgentKeyframe[]; highlights: { track: AgentTrackRef; element: AgentElement }[] } {
	if (!finite(op.start) || op.start < 0) throw new Error("evidence needs start (seconds)");
	if (!finite(op.duration) || op.duration <= 0) throw new Error("evidence needs a positive duration");
	if (!Array.isArray(op.boxes) || op.boxes.length === 0 || op.boxes.length > 24) throw new Error("evidence needs 1 to 24 boxes");
	const boxes = op.boxes.map((box, index) => {
		const { x, y, w, h, at, hold } = box ?? ({} as EvidenceBox);
		if (![x, y, w, h, at].every(finite) || w <= 0 || h <= 0 || x < 0 || y < 0 || x + w > 1.0001 || y + h > 1.0001) {
			throw new Error(`evidence box ${index + 1}: x, y, w, h are fractions of the image (inside it) and at is seconds`);
		}
		if (at < 0 || at >= op.duration) throw new Error(`evidence box ${index + 1}: at must be within the duration`);
		if (hold !== undefined && (!finite(hold) || hold <= 0)) throw new Error(`evidence box ${index + 1}: hold must be positive seconds`);
		return { x, y, w, h, at, hold };
	}).sort((a, b) => a.at - b.at);
	if (!finite(media.width) || !finite(media.height) || media.width <= 0 || media.height <= 0) throw new Error("evidence needs an image whose size is known");
	const style = op.style ?? {};
	const fill = Math.min(1, Math.max(0.2, finite(style.fill) ? style.fill : 0.7));
	const maxZoom = Math.max(1, finite(style.maxZoom) ? style.maxZoom : 4);
	const move = Math.max(0, finite(style.move) ? style.move : 0.6);
	const draw = Math.max(0.05, finite(style.draw) ? style.draw : 0.35);
	const zoom = style.zoom !== false;
	// The image as fitted on the canvas at scale 1.
	const fit = Math.min(canvas.width / media.width, canvas.height / media.height);
	const shownWidth = media.width * fit, shownHeight = media.height * fit;

	const keyframes: AgentKeyframe[] = [];
	const key = (time: number, z: number, x: number, y: number, interpolation: AgentKeyframe["interpolation"]) => {
		keyframes.push({ path: "scale", time: round(time), value: round(z), interpolation },
			{ path: "transform.positionX", time: round(time), value: round(x), interpolation },
			{ path: "transform.positionY", time: round(time), value: round(y), interpolation });
	};
	const highlights: { track: AgentTrackRef; element: AgentElement }[] = [];
	let state = { z: 1, x: 0, y: 0 };
	if (zoom) key(0, 1, 0, 0, "linear");
	boxes.forEach((box, index) => {
		const z = zoom ? Math.min(maxZoom, Math.max(1, Math.min((fill * canvas.width) / (box.w * shownWidth), (fill * canvas.height) / (box.h * shownHeight)))) : 1;
		// The box's centre from the image's centre, on the canvas at that zoom.
		const offsetX = (box.x + box.w / 2 - 0.5) * shownWidth * z;
		const offsetY = (box.y + box.h / 2 - 0.5) * shownHeight * z;
		const arrive = zoom ? Math.min(op.duration, box.at + move) : box.at;
		// The pan that centres the box, kept where the zoomed image still covers the canvas on that axis.
		const limitX = Math.max(0, (shownWidth * z - canvas.width) / 2);
		const limitY = Math.max(0, (shownHeight * z - canvas.height) / 2);
		const panX = zoom ? Math.min(limitX, Math.max(-limitX, -offsetX)) : 0;
		const panY = zoom ? Math.min(limitY, Math.max(-limitY, -offsetY)) : 0;
		if (zoom) {
			// Hold where it was until the box's moment, then ease to the box.
			key(box.at, state.z, state.x, state.y, "bezier");
			state = { z, x: panX, y: panY };
			key(arrive, state.z, state.x, state.y, "linear");
		}
		if (style.highlight === false) return;
		const until = Math.min(op.duration, box.hold !== undefined ? arrive + box.hold : boxes[index + 1]?.at ?? op.duration);
		if (until - arrive < 0.1) return;
		const height = box.h * shownHeight * z, width = box.w * shownWidth * z;
		const centreX = offsetX + panX, centreY = offsetY + panY;
		// A graphic at scale 1 is as wide as the canvas's shorter side.
		const scaleX = width / Math.min(canvas.width, canvas.height);
		const drawn = round(Math.min(draw, until - arrive));
		highlights.push({
			track: { name: style.highlightTrack ?? "Highlights", type: "graphic" },
			element: {
				...(op.agent_id ? { agent_id: `${op.agent_id}-mark-${index + 1}` } : {}),
				name: `${op.name ?? "Evidence"} highlight ${index + 1}`,
				start: round(op.start + arrive), duration: round(until - arrive),
				// A filled box exactly over the marked part (a stroke's width is capped well below a zoomed line of text).
				graphic: { definitionId: "rectangle", params: { fill: style.color ?? "#ffe14d", strokeWidth: 0, cornerRadius: 0 } },
				size: [round(width), round(height)],
				params: {
					"transform.positionX": round(centreX), "transform.positionY": round(centreY),
					opacity: Math.min(1, Math.max(0.05, finite(style.opacity) ? style.opacity : 0.5)), blendMode: "multiply",
				},
				// Drawn left to right: it widens from 1% while its centre moves right, both linearly, so its left edge stays put.
				keyframes: [
					{ path: "transform.scaleX", time: 0, value: round4(scaleX * 0.01), interpolation: "linear" },
					{ path: "transform.scaleX", time: drawn, value: round4(scaleX), interpolation: "linear" },
					{ path: "transform.positionX", time: 0, value: round(centreX - width * 0.495), interpolation: "linear" },
					{ path: "transform.positionX", time: drawn, value: round(centreX), interpolation: "linear" },
				],
			},
		});
	});
	return { keyframes, highlights };
}
