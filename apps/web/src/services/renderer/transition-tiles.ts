// Pictures of a stylised transition for the picker's tiles: two sample clips mixed by the kind's own
// shader, composited apart from the preview (renderPreviewFrame), so a tile shows what the preview and
// the export draw. Small, and drawn only when asked: a still as a tile shows, frames while it plays.
import { renderPreviewFrame } from "opencut-wasm";
import type { FrameDescriptor, LayerDescriptor } from "./compositor/types";
import { checkGraphicsContext, rendererDevice } from "./renderer-device";

export const TILE_WIDTH = 160;
export const TILE_HEIGHT = 90;

/** The tiles' handover, as the CSS stand-ins play it: clip A for the first 30 % of 1.6 s, the handover to 65 %, then clip B. */
const PERIOD_MS = 1600;
const HANDOVER = [0.3, 0.65] as const;

/** Where a tile rests, ms into its loop: the middle, where a play starts too (no jump). */
export const TILE_REST_MS = PERIOD_MS / 2;

/** The transition's progress `elapsed` ms into the tile's loop, eased in and out. */
export function tileProgress(elapsed: number): number {
	const phase = (((elapsed % PERIOD_MS) + PERIOD_MS) % PERIOD_MS) / PERIOD_MS;
	const x = Math.min(1, Math.max(0, (phase - HANDOVER[0]) / (HANDOVER[1] - HANDOVER[0])));
	return x * x * (3 - 2 * x);
}

type Sample = { id: string; source: OffscreenCanvas; width: number; height: number };
let samples: Sample[] | null = null;

/** A sample clip: the CSS stand-in's gradient, with its letter. */
function sampleClip(id: string, [from, to]: [string, string], letter: string): Sample {
	const source = new OffscreenCanvas(TILE_WIDTH, TILE_HEIGHT);
	const context = source.getContext("2d");
	if (context) {
		const gradient = context.createLinearGradient(0, 0, TILE_WIDTH, TILE_HEIGHT);
		gradient.addColorStop(0, from);
		gradient.addColorStop(1, to);
		context.fillStyle = gradient;
		context.fillRect(0, 0, TILE_WIDTH, TILE_HEIGHT);
		context.fillStyle = "rgba(255, 255, 255, 0.85)";
		context.font = "bold 44px sans-serif";
		context.textAlign = "center";
		context.textBaseline = "middle";
		context.fillText(letter, TILE_WIDTH / 2, TILE_HEIGHT / 2 + 2);
	}
	return { id, source, width: TILE_WIDTH, height: TILE_HEIGHT };
}

const fullTile = (textureId: string): LayerDescriptor => ({
	textureId,
	transform: { centerX: TILE_WIDTH / 2, centerY: TILE_HEIGHT / 2, width: TILE_WIDTH, height: TILE_HEIGHT, rotationDegrees: 0, flipX: false, flipY: false },
	opacity: 1,
	blendMode: "normal",
	effectPassGroups: [],
	mask: null,
});

/**
 * The kind `kind` at `progress` (0 to 1), with its shader params, drawn into `target`. False when it
 * could not be drawn (no GPU yet, a lost device): the caller keeps its stand-in.
 */
export function drawTransitionTile({ target, kind, progress, params }: {
	target: HTMLCanvasElement;
	kind: string;
	progress: number;
	params: number[];
}): boolean {
	if (rendererDevice.status.state !== "ready") return false;
	const context = target.getContext("2d");
	if (!context) return false;
	try {
		checkGraphicsContext();
		samples ??= [
			sampleClip("transition-tile-a", ["#0ea5e9", "#6366f1"], "A"),
			sampleClip("transition-tile-b", ["#fbbf24", "#f97316"], "B"),
		];
		const frame: FrameDescriptor = {
			width: TILE_WIDTH,
			height: TILE_HEIGHT,
			clear: { color: [0, 0, 0, 1] },
			items: [{ type: "transition", from: fullTile(samples[0].id), to: fullTile(samples[1].id), kind, progress, params }],
		};
		const picture = renderPreviewFrame({ frame, textures: samples });
		if (target.width !== TILE_WIDTH) target.width = TILE_WIDTH;
		if (target.height !== TILE_HEIGHT) target.height = TILE_HEIGHT;
		context.drawImage(picture, 0, 0);
		return true;
	} catch (error) {
		console.warn("Failed to draw a transition tile", { kind, error });
		return false;
	}
}
