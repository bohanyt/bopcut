"use client";

// A clip's picture in a dialog, with a box that the person drags over it.
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { EditorCore } from "@/core";
import { wholeMediaFile } from "@/media/media-file";
import { pictureWidth, type SourceRect } from "@/reframe/split-layout";
import { sourceSecondsAt } from "@/timeline/freeze-frame";
import { readFrameImage } from "@/timeline/freeze-frame-action";
import type { ElementRef } from "@/timeline/types";
import { cn } from "@/utils/ui";

/** A picture of a clip, and the second of its file that it shows (0 for a picture). */
export type ClipPicture = { picture: ImageBitmap; at: number };

const clamp = (value: number, most: number) => Math.min(most, Math.max(0, value));

/** The clip's picture: the frame at the playhead when it is on the clip, else the clip's first; a picture whole. */
export async function readClipPicture(editor: EditorCore, clip: ElementRef): Promise<ClipPicture | null> {
	const element = editor.timeline.getElementsWithTracks({ elements: [clip] })[0]?.element;
	if (element?.type !== "video" && element?.type !== "image") return null;
	const file = editor.media.getAssets().find(({ id }) => id === element.mediaId)?.file;
	if (!file) return null;
	if (element.type === "image") return { picture: await createImageBitmap(await wholeMediaFile(file)), at: 0 };
	const playhead = editor.playback.getCurrentTime();
	const time = playhead >= element.startTime && playhead < element.startTime + element.duration ? playhead : element.startTime, at = sourceSecondsAt(element, time);
	return { picture: await createImageBitmap(await readFrameImage({ file, time: at })), at };
}

/** The picture of `clip` while there is one; `failed` when it cannot be read. */
export function useClipPicture({ editor, clip, read, failed }: { editor: EditorCore; clip: ElementRef | null; read: typeof readClipPicture; failed: () => void }): ClipPicture | null {
	const [shown, setShown] = useState<ClipPicture | null>(null);
	const onFail = useRef(failed);
	onFail.current = failed;
	useEffect(() => {
		if (!clip) return;
		let current = true;
		let opened: ClipPicture | null = null;
		read(editor, clip).then((found) => {
			if (!current) found?.picture.close();
			else if (!found) onFail.current();
			else setShown(opened = found);
		}, () => { if (current) onFail.current(); });
		return () => {
			current = false;
			setShown(null);
			opened?.picture.close();
		};
	}, [clip, editor, read]);
	return shown;
}

/** The canvas of a PictureBox. `draw` runs once it is there, which in a dialog is after the dialog's own first effects, and for every new `draw`. */
export function PictureCanvas({ width, height, draw }: { width: number; height: number; draw: (canvas: HTMLCanvasElement) => void }) {
	const canvas = useRef<HTMLCanvasElement>(null);
	useEffect(() => { if (canvas.current) draw(canvas.current); }, [draw]);
	return <canvas ref={canvas} width={width} height={height} className="pointer-events-none absolute inset-0 size-full" />;
}

/** A box is drawn by dragging over the picture, and moved by dragging inside it. `children` draw the picture. */
export function PictureBox({ label, width, height, box, onBox, usable, onDragging, children }: {
	label: string; width: number; height: number;
	/** In fractions of the picture. */
	box: SourceRect | null; onBox: (box: SourceRect) => void;
	/** Whether the box can be used as it is; one that cannot is not moved, but drawn again. */
	usable: boolean; onDragging?: (dragging: boolean) => void; children: ReactNode;
}) {
	const drag = useRef<{ id: number; from: { x: number; y: number }; moving: SourceRect | null } | null>(null);
	const point = (event: React.PointerEvent) => {
		const rect = event.currentTarget.getBoundingClientRect();
		return { x: clamp((event.clientX - rect.left) / rect.width, 1), y: clamp((event.clientY - rect.top) / rect.height, 1) };
	};
	const follow = (event: React.PointerEvent) => {
		const held = drag.current;
		if (held?.id !== event.pointerId) return;
		const { from, moving } = held;
		const to = point(event);
		onBox(moving
			? { ...moving, x: clamp(moving.x + to.x - from.x, 1 - moving.width), y: clamp(moving.y + to.y - from.y, 1 - moving.height) }
			: { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y) });
	};
	const letGo = (event: React.PointerEvent) => {
		if (drag.current?.id !== event.pointerId) return;
		drag.current = null;
		onDragging?.(false);
	};
	return (
		<div
			role="application"
			aria-label={label}
			className="bg-muted relative mx-auto shrink-0 cursor-crosshair touch-none overflow-hidden rounded-md select-none"
			style={{ aspectRatio: `${width} / ${height}`, width: pictureWidth(width / height) }}
			onPointerDown={(event) => {
				if (event.button !== 0 || !event.isPrimary) return;
				event.preventDefault();
				const from = point(event);
				const inside = box && usable && from.x >= box.x && from.x <= box.x + box.width && from.y >= box.y && from.y <= box.y + box.height;
				drag.current = { id: event.pointerId, from, moving: inside ? box : null };
				onDragging?.(true);
				event.currentTarget.setPointerCapture?.(event.pointerId);
				follow(event);
			}}
			onPointerMove={follow}
			onPointerUp={(event) => {
				follow(event);
				letGo(event);
			}}
			onPointerCancel={letGo}
		>
			{children}
			{box && (
				<div
					data-picture-box
					className={cn("absolute outline-2 outline-cyan-300 shadow-[0_0_0_3px_#1118]", usable ? "cursor-move" : "pointer-events-none")}
					style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%` }}
				/>
			)}
		</div>
	);
}
