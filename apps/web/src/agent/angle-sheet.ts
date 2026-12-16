// One picture with every angle of a multicam clip at a time (#1816), numbered as the `angles` op numbers them: an
// agent compares the cameras in one image in place of one each. An angle is drawn as the timeline would show it if
// it were chosen there, with the titles and the framing it has.
import { angleOf, angleTracks, isMulticamScene } from "@/multicam/angles";
import { hasPictureAt } from "@/multicam/switch";
import { fitSurfaceSize } from "@/services/renderer/scale";
import type { CompoundElement, SceneTracks, TimelineElement, TimelineTrack, TScene } from "@/timeline";
import { angleColor } from "@/timeline/components/theme";

/** `scenes`: the project with this angle chosen; null where the camera recorded nothing. `shows`: it is the one that shows now. */
export type AngleView = { number: number; name: string; shows: boolean; scenes: TScene[] | null };

/** The angles of the multicam clip that shows at `time` (ticks) on this timeline, the topmost one; none without one. */
export function angleViews({ scenes, rootSceneId, time }: { scenes: TScene[]; rootSceneId: string; time: number }): AngleView[] {
	const root = scenes.find(({ id }) => id === rootSceneId);
	if (!root) return [];
	const contentOf = (element: TimelineElement) => (element.type === "compound" ? scenes.find((scene) => scene.id === element.sceneId && isMulticamScene(scene)) : undefined);
	const piece = [...root.tracks.overlay, root.tracks.main]
		.flatMap((track): TimelineElement[] => ("hidden" in track && track.hidden ? [] : track.elements))
		.find((element): element is CompoundElement => element.startTime <= time && time < element.startTime + element.duration && !("hidden" in element && element.hidden) && !!contentOf(element));
	const content = piece && contentOf(piece);
	if (!content) return [];
	const choose = (angle: string) => {
		const chosen = <TTrack extends TimelineTrack>(track: TTrack): TTrack => ({ ...track, elements: track.elements.map((element) => (element.id === piece.id ? { ...element, angle } : element)) }) as TTrack;
		const tracks: SceneTracks = { ...root.tracks, overlay: root.tracks.overlay.map(chosen), main: chosen(root.tracks.main) };
		return scenes.map((scene) => (scene === root ? { ...root, tracks } : scene));
	};
	return angleTracks(content).map(({ id, name }, index) => ({
		number: index + 1, name, shows: angleOf(content, piece)?.number === index + 1, scenes: hasPictureAt(content, piece, index + 1, time) ? choose(id) : null,
	}));
}

const GAP = 4;

/** `count` pictures of this shape in rows, `width` wide together: about as wide for its height as a screen. */
export function sheetLayout({ count, frame, width }: { count: number; frame: { width: number; height: number }; width: number }) {
	const aspect = frame.width / frame.height;
	const columns = Math.min(count, Math.max(1, Math.ceil(Math.sqrt((count * 16) / 9 / aspect) - 1e-9)));
	const rows = Math.ceil(count / columns);
	const tile = { width: Math.max(1, Math.floor((width - GAP * (columns - 1)) / columns)), height: 0 };
	tile.height = Math.max(1, Math.round(tile.width / aspect));
	return { columns, tile, width, height: rows * tile.height + GAP * (rows - 1) };
}

/** Draws the angles on `canvas`, each with its number and name, and the one that shows now with a border. */
export async function drawAngleSheet({ canvas, views, frame, width, limit, capture }: {
	canvas: HTMLCanvasElement; views: readonly AngleView[]; frame: { width: number; height: number }; width: number; limit: number;
	capture: (scenes: TScene[]) => Promise<ImageBitmap>;
}): Promise<void> {
	const wanted = sheetLayout({ count: views.length, frame, width });
	const { columns, tile, ...size } = sheetLayout({ count: views.length, frame, width: fitSurfaceSize(width, wanted.height, limit).width });
	canvas.width = size.width;
	canvas.height = size.height;
	const context = canvas.getContext("2d");
	if (!context) throw new Error("Canvas unavailable");
	const text = Math.min(28, Math.max(11, Math.round(tile.width / 20)));
	context.fillStyle = "#111";
	context.fillRect(0, 0, size.width, size.height);
	context.textBaseline = "middle";
	for (const [index, { number, name, shows, scenes }] of views.entries()) {
		const x = (index % columns) * (tile.width + GAP), y = Math.floor(index / columns) * (tile.height + GAP);
		if (scenes) {
			const image = await capture(scenes);
			try {
				context.drawImage(image, x, y, tile.width, tile.height);
			} finally {
				image.close();
			}
		} else {
			context.fillStyle = "#333";
			context.fillRect(x, y, tile.width, tile.height);
			context.font = `${text}px sans-serif`;
			context.fillStyle = "#bbb";
			context.textAlign = "center";
			context.fillText("not recorded here", x + tile.width / 2, y + tile.height / 2, tile.width);
		}
		const color = angleColor(number);
		if (shows) {
			const line = Math.max(3, Math.round(tile.width / 100));
			context.strokeStyle = color;
			context.lineWidth = line;
			context.strokeRect(x + line / 2, y + line / 2, tile.width - line, tile.height - line);
		}
		const label = `${number} ${name.length > 28 ? `${name.slice(0, 27)}…` : name}`;
		const pad = Math.round(text / 2);
		context.font = `bold ${text}px sans-serif`;
		context.textAlign = "left";
		const wide = Math.min(tile.width - 2 * pad, context.measureText(label).width);
		context.fillStyle = color;
		context.fillRect(x, y, wide + 2 * pad, text + pad);
		context.fillStyle = "#000";
		context.fillText(label, x + pad, y + (text + pad) / 2, wide);
	}
}
