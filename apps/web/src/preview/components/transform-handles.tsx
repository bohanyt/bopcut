"use client";

import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { usePreviewViewport } from "@/preview/components/preview-viewport";
import { useTransformHandles } from "@/preview/hooks/use-transform-handles";
import { isPlacedElement } from "@/preview/transform-gesture";
import {
	boundsLeaveCanvas,
	getCornerPosition,
	getEdgeHandlePosition,
	ROTATION_HANDLE_OFFSET,
	type Corner,
	type Edge,
} from "@/preview/element-bounds";
import type { OnSnapLinesChange } from "@/preview/hooks/use-preview-interaction";
import { isCoarsePointer } from "@/utils/platform";
import {
	BoundingBoxOutline,
	CornerHandle,
	EdgeHandle,
	IconHandle,
	getResizeCursor,
	pressAreaShift,
	turnHandlePlace,
} from "./handle-primitives";
import { Rotate01Icon } from "@hugeicons/core-free-icons";

const CORNERS: Corner[] = [
	"top-left",
	"top-right",
	"bottom-left",
	"bottom-right",
];
const EDGES: Edge[] = ["right", "left", "bottom"];
/** Each handle's side of the box, as its place is worked out in element-bounds.ts. */
const TOWARD: Record<Corner | Edge, { x: number; y: number }> = {
	"top-left": { x: -1, y: -1 },
	"top-right": { x: 1, y: -1 },
	"bottom-left": { x: -1, y: 1 },
	"bottom-right": { x: 1, y: 1 },
	right: { x: 1, y: 0 },
	left: { x: -1, y: 0 },
	bottom: { x: 0, y: 1 },
};

export function TransformHandles({
	onSnapLinesChange,
}: {
	onSnapLinesChange?: OnSnapLinesChange;
}) {
	const viewport = usePreviewViewport();
	const { t } = useI18n();
	const canvasSize = useEditor((editor) => editor.project.getCanvasSizeOrNull() ?? null);
	const {
		selectedWithBounds,
		hasVisualSelection,
		handleCornerPointerDown,
		handleEdgePointerDown,
		handleRotationPointerDown,
		handlePointerMove,
		handlePointerUp,
	} = useTransformHandles({ onSnapLinesChange });

	if (!hasVisualSelection || !selectedWithBounds) return null;

	const { bounds, element } = selectedWithBounds;
	if (!isPlacedElement(element)) return null;
	// A title does not wrap unless it has a maximum line width: mark one that runs off the canvas.
	const offCanvas = element.type === "text" && canvasSize !== null && boundsLeaveCanvas({ bounds, canvasSize });

	const displayScale = viewport.getDisplayScale();

	const toOverlay = ({
		canvasX,
		canvasY,
	}: {
		canvasX: number;
		canvasY: number;
	}) =>
		viewport.canvasToOverlay({
			canvasX,
			canvasY,
		});

	const center = toOverlay({ canvasX: bounds.cx, canvasY: bounds.cy });
	const outlineWidth = Math.abs(bounds.width) * displayScale.x;
	const outlineHeight = Math.abs(bounds.height) * displayScale.y;

	const rotationAngleRad = (bounds.rotation * Math.PI) / 180;
	const topCenterLocalY = -bounds.height / 2;
	const topCenterScreen = toOverlay({
		canvasX: bounds.cx - topCenterLocalY * Math.sin(rotationAngleRad),
		canvasY: bounds.cy + topCenterLocalY * Math.cos(rotationAngleRad),
	});
	const rotationHandleScreen = {
		x: topCenterScreen.x + Math.sin(rotationAngleRad) * ROTATION_HANDLE_OFFSET,
		y: topCenterScreen.y - Math.cos(rotationAngleRad) * ROTATION_HANDLE_OFFSET,
	};

	const coarse = isCoarsePointer();
	const shiftOf = (handle: Corner | Edge) =>
		pressAreaShift({
			// A mirrored clip's box has a negative side: its left handle is on the right.
			toward: { x: TOWARD[handle].x * Math.sign(bounds.width), y: TOWARD[handle].y * Math.sign(bounds.height) },
			box: { width: outlineWidth, height: outlineHeight },
			rotation: bounds.rotation,
			coarse,
		});

	const onPointerMove = (event: React.PointerEvent) =>
		handlePointerMove({ event });
	const onPointerUp = (event: React.PointerEvent) => handlePointerUp(event);

	return (
		<div
			className="pointer-events-none absolute inset-0 overflow-hidden"
			aria-hidden
		>
			<BoundingBoxOutline
				center={center}
				outlineWidth={outlineWidth}
				outlineHeight={outlineHeight}
				rotation={bounds.rotation}
				tone={offCanvas ? "warning" : undefined}
			/>
			{offCanvas && (
				<div className="absolute left-1/2 top-2 -translate-x-1/2 rounded bg-amber-500 px-2 py-0.5 text-xs font-medium text-black">
					{t("preview.textOffCanvas")}
				</div>
			)}
			{CORNERS.map((corner) => {
				const cornerPosition = getCornerPosition({ bounds, corner });
				const screen = toOverlay({
					canvasX: cornerPosition.x,
					canvasY: cornerPosition.y,
				});
				const angleDeg =
					Math.atan2(screen.y - center.y, screen.x - center.x) *
					(180 / Math.PI);
				return (
					<CornerHandle
						key={corner}
						cursor={getResizeCursor({ angleDeg })}
						screen={screen}
						shift={shiftOf(corner)}
						onPointerDown={(event) =>
							handleCornerPointerDown({ event, corner })
						}
						onPointerMove={onPointerMove}
						onPointerUp={onPointerUp}
					/>
				);
			})}
			{EDGES.map((edge) => {
				const edgePosition = getEdgeHandlePosition({ bounds, edge });
				const screen = toOverlay({
					canvasX: edgePosition.x,
					canvasY: edgePosition.y,
				});
				return (
					<EdgeHandle
						key={edge}
						edge={edge}
						screen={screen}
						shift={shiftOf(edge)}
						rotation={bounds.rotation}
						onPointerDown={(event) => handleEdgePointerDown({ event, edge })}
						onPointerMove={onPointerMove}
						onPointerUp={onPointerUp}
					/>
				);
			})}
			<IconHandle
				icon={Rotate01Icon}
				screen={turnHandlePlace({ screen: rotationHandleScreen, view: viewport.viewSize, coarse })}
				onPointerDown={(event) => handleRotationPointerDown({ event })}
				onPointerMove={onPointerMove}
				onPointerUp={onPointerUp}
			/>
		</div>
	);
}
