"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { wholeMediaFile } from "@/media/media-file";
import { pictureWidth, type SourceRect } from "@/reframe/split-layout";
import { sourceSecondsAt } from "@/timeline/freeze-frame";
import { readFrameImage } from "@/timeline/freeze-frame-action";
import type { ElementRef } from "@/timeline/types";
import { cn } from "@/utils/ui";
import { findBackground, type FoundBackground, removeAreaFromClip } from "../remove-area";
import { drawWithoutArea, fitArea, REMOVE_FILLS, type RemoveArea, type RemoveFill } from "../remove-area-fill";

/** The clip something is being taken out of, or null. */
export const useRemoveAreaRequest = create<{ clip: ElementRef | null }>(() => ({ clip: null }));

const FILL_LABELS = { delogo: "removeArea.fromAround", background: "removeArea.background", blur: "removeArea.blur", pixelate: "removeArea.squares" } as const satisfies Record<RemoveFill, string>;
/** The longest side the picture is drawn at: enough for a small logo, quick to redraw while the box is drawn. */
const LONGEST = 1280;

/** How long the box stays as it is before its background is looked for. */
const SETTLED_MS = 250;

const clamp = (value: number, most: number) => Math.min(most, Math.max(0, value));

/** The clip's picture: the frame at the playhead when it is on the clip, else the clip's first; a picture whole. */
async function readPicture(editor: EditorCore, clip: ElementRef): Promise<ImageBitmap | null> {
	const element = editor.timeline.getElementsWithTracks({ elements: [clip] })[0]?.element;
	if (element?.type !== "video" && element?.type !== "image") return null;
	const file = editor.media.getAssets().find(({ id }) => id === element.mediaId)?.file;
	if (!file) return null;
	if (element.type === "image") return createImageBitmap(await wholeMediaFile(file));
	const playhead = editor.playback.getCurrentTime();
	const at = playhead >= element.startTime && playhead < element.startTime + element.duration ? playhead : element.startTime;
	return createImageBitmap(await readFrameImage({ file, time: sourceSecondsAt(element, at) }));
}

/** Asks what to take out of the clip and how to fill it, then runs it. Mounted once in the editor. */
export function RemoveAreaHost({ read = readPicture }: { read?: typeof readPicture }) {
	const clip = useRemoveAreaRequest((state) => state.clip);
	const editor = useEditor();
	const { t } = useI18n();
	const [picture, setPicture] = useState<ImageBitmap | null>(null);
	const find = useCallback((area: RemoveArea, signal: AbortSignal) => findBackground({ editor, clip: clip!, area, signal }), [editor, clip]);
	useEffect(() => {
		if (!clip) return;
		let current = true;
		let opened: ImageBitmap | null = null;
		const failed = () => {
			if (!current) return;
			useRemoveAreaRequest.setState({ clip: null });
			toast.error(t("removeArea.noPicture"));
		};
		read(editor, clip).then((bitmap) => {
			if (!current) bitmap?.close();
			else if (!bitmap) failed();
			else setPicture(opened = bitmap);
		}, failed);
		return () => {
			current = false;
			setPicture(null);
			opened?.close();
		};
	}, [clip, editor, read, t]);
	if (!clip || !picture) return null;
	const close = () => useRemoveAreaRequest.setState({ clip: null });
	return (
		<RemoveAreaDialog
			key={`${clip.trackId}:${clip.elementId}`}
			picture={picture}
			// A picture has no other moments.
			findBackground={editor.timeline.getElementsWithTracks({ elements: [clip] })[0]?.element.type === "video" ? find : undefined}
			onCancel={close}
			onConfirm={({ area, fill }) => {
				close();
				void removeAreaFromClip({ editor, clip, area, fill });
			}}
		/>
	);
}

/** A box is drawn by dragging over the picture, and moved by dragging inside it; the picture shows the result. */
export function RemoveAreaDialog({ picture, findBackground, onCancel, onConfirm }: {
	picture: ImageBitmap;
	/** Reads what is behind an area at other moments; without it that fill is not offered. */
	findBackground?: (area: RemoveArea, signal: AbortSignal) => Promise<FoundBackground>;
	onCancel: () => void;
	onConfirm: (choice: { area: RemoveArea; fill: RemoveFill }) => void;
}) {
	const { t } = useI18n();
	const canvas = useRef<HTMLCanvasElement>(null);
	const drag = useRef<{ id: number; from: { x: number; y: number }; moving: SourceRect | null } | null>(null);
	const [box, setBox] = useState<SourceRect | null>(null);
	const [fill, setFill] = useState<RemoveFill>("delogo");
	const [dragging, setDragging] = useState(false);
	const [found, setFound] = useState<FoundBackground | "failed" | null>(null);
	const { width, height } = picture;
	const scale = Math.min(1, LONGEST / Math.max(width, height));
	const area = useMemo(() => box && { x: box.x * width, y: box.y * height, width: box.width * width, height: box.height * height }, [box, width, height]);
	const usable = area && fitArea(area, width, height, fill) ? area : null;
	const wanted = fill === "background" && !dragging ? usable : null;

	useEffect(() => {
		if (!wanted || !findBackground) return;
		const cancel = new AbortController();
		let opened: ImageBitmap | null = null;
		const timer = setTimeout(() => findBackground(wanted, cancel.signal).then((background) => {
			opened = background.picture;
			if (cancel.signal.aborted) opened.close();
			else setFound(background);
		}, () => { if (!cancel.signal.aborted) setFound("failed"); }), SETTLED_MS);
		return () => {
			clearTimeout(timer);
			cancel.abort();
			setFound(null);
			opened?.close();
		};
	}, [wanted, findBackground]);

	const background = found !== "failed" && wanted ? found : null;
	useEffect(() => {
		if (canvas.current) drawWithoutArea({ canvas: canvas.current, picture, size: picture, area, fill, background: background?.picture });
	}, [picture, area, fill, background]);

	const point = (event: React.PointerEvent) => {
		const rect = event.currentTarget.getBoundingClientRect();
		return { x: clamp((event.clientX - rect.left) / rect.width, 1), y: clamp((event.clientY - rect.top) / rect.height, 1) };
	};
	const follow = (event: React.PointerEvent) => {
		const held = drag.current;
		if (held?.id !== event.pointerId) return;
		const { from, moving } = held;
		const to = point(event);
		setBox(moving
			? { ...moving, x: clamp(moving.x + to.x - from.x, 1 - moving.width), y: clamp(moving.y + to.y - from.y, 1 - moving.height) }
			: { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y) });
	};

	const letGo = (event: React.PointerEvent) => {
		if (drag.current?.id !== event.pointerId) return;
		drag.current = null;
		setDragging(false);
	};

	return (
		<Dialog open onOpenChange={(open) => { if (!open) onCancel(); }}>
			{/* A tall picture fits the window too: it is at most half its height, and the rest scrolls. */}
			<DialogContent className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-3xl">
				<DialogHeader>
					<DialogTitle>{t("removeArea.title")}</DialogTitle>
					<DialogDescription>{t("removeArea.draw")}</DialogDescription>
				</DialogHeader>
				<DialogBody className="min-h-0 gap-4 overflow-y-auto">
					<div
						role="application"
						aria-label={t("removeArea.area")}
						className="bg-muted relative mx-auto shrink-0 cursor-crosshair touch-none overflow-hidden rounded-md select-none"
						style={{ aspectRatio: `${width} / ${height}`, width: pictureWidth(width / height) }}
						onPointerDown={(event) => {
							if (event.button !== 0 || !event.isPrimary) return;
							event.preventDefault();
							const from = point(event);
							const inside = box && usable && from.x >= box.x && from.x <= box.x + box.width && from.y >= box.y && from.y <= box.y + box.height;
							drag.current = { id: event.pointerId, from, moving: inside ? box : null };
							setDragging(true);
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
						<canvas ref={canvas} width={Math.round(width * scale)} height={Math.round(height * scale)} className="pointer-events-none absolute inset-0 size-full" />
						{box && (
							<div
								data-remove-box
								className={cn("absolute outline-2 outline-cyan-300 shadow-[0_0_0_3px_#1118]", usable ? "cursor-move" : "pointer-events-none")}
								style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%` }}
							/>
						)}
					</div>
					<div role="group" aria-label={t("removeArea.fill")} className={cn("grid gap-1.5", findBackground ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3")}>
						{REMOVE_FILLS.filter((each) => each !== "background" || findBackground).map((each) => (
							<Button key={each} type="button" variant="outline" aria-pressed={fill === each} data-remove-fill={each} onClick={() => setFill(each)}
								className={cn("h-auto min-h-9 px-2 whitespace-normal", fill === each && "border-primary bg-primary/15 hover:bg-primary/20")}>
								{t(FILL_LABELS[each])}
							</Button>
						))}
					</div>
					<p className="text-muted-foreground text-xs">{t(fill === "background" ? "removeArea.backgroundNote" : "removeArea.note")}</p>
					{/* Its place is kept, so the picture does not move under a drag when the words come and go. */}
					{fill === "background" && (
						<p role="status" className={cn("min-h-8 text-xs sm:min-h-4", (found === "failed" || background?.steady === false) && "text-caution")}>
							{wanted && (!found ? t("removeArea.searching") : found === "failed" ? t("removeArea.notFound") : !found.steady && t("removeArea.moving"))}
						</p>
					)}
				</DialogBody>
				<DialogFooter>
					<Button variant="outline" onClick={onCancel}>{t("common.cancel")}</Button>
					<Button disabled={!usable} onClick={() => usable && onConfirm({ area: usable, fill })}>{t("removeArea.apply")}</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
