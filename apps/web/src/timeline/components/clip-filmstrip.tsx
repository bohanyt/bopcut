"use client";

import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { useCommittedRef } from "@/hooks/use-committed-ref";
import type { Filmstrips, Stretch } from "@/media/filmstrip";
import { getSourceTimeAtClipTime } from "@/retime";
import type { VideoElement } from "@/timeline";
import { findScrollParent } from "@/utils/browser";
import { TICKS_PER_SECOND } from "@/wasm/ticks";
import { useDrawInView, visiblePart } from "./visible-part";

/** How wide a clip's repeated picture is for its height. */
export const TILE_ASPECT_RATIO = 16 / 9;

/** The same for media of a known size: as wide as the media, but a tall one gets a square, or it would be a sliver. */
export const tileAspectRatio = ({ width, height }: { width?: number; height?: number }): number =>
	width && height ? Math.min(TILE_ASPECT_RATIO, Math.max(1, width / height)) : TILE_ASPECT_RATIO;

/** Pictures are asked for once the timeline has stood still this long: not for every place scrolled past. */
const SETTLE_MS = 150;
/** A tall picture is cut to its tile a little above its middle, where faces are. */
const CROP_FROM_TOP = 0.3;

/** The recording's stretch under tile `index`, counted from the clip's left edge. */
export function tileStretch({ element, index, tileWidth, boxWidth, pixelsPerSecond }: {
	element: Pick<VideoElement, "trimStart" | "retime">;
	index: number;
	tileWidth: number;
	boxWidth: number;
	pixelsPerSecond: number;
}): Stretch {
	const { trimStart, retime } = element;
	const at = (x: number) => (trimStart + getSourceTimeAtClipTime({ clipTime: Math.min(x, boxWidth) / pixelsPerSecond * TICKS_PER_SECOND, trimStart, retime })) / TICKS_PER_SECOND;
	return { from: at(index * tileWidth), to: at((index + 1) * tileWidth) };
}

const keyOf = ({ from, to }: Stretch) => `${from}:${to}`;

function drawTile(context: CanvasRenderingContext2D, image: ImageBitmap, x: number, width: number, height: number): void {
	const scale = Math.max(width / image.width, height / image.height);
	const [shownWidth, shownHeight] = [width / scale, height / scale];
	context.drawImage(image, (image.width - shownWidth) / 2, (image.height - shownHeight) * CROP_FROM_TOP, shownWidth, shownHeight, x, 0, width, height);
}

/** The pictures of a video clip, each from its own moment, over the one picture its box repeats until they are read. */
export function ClipFilmstrip({ element, file, strips, request, tileWidth, height, pixelsPerSecond }: {
	element: VideoElement;
	file: object;
	strips: Filmstrips;
	/** Reads the pictures of these stretches into `strips` when the editor is at rest. The answer calls it off. */
	request: (stretches: Stretch[]) => () => void;
	tileWidth: number;
	height: number;
	pixelsPerSecond: number;
}) {
	const containerRef = useRef<HTMLDivElement>(null);
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const scrollParentRef = useRef<HTMLElement | null>(null);
	const propsRef = useCommittedRef({ element, file, strips, request, tileWidth, height, pixelsPerSecond });
	/** What the canvas shows: it is drawn again only when that changes. */
	const drawn = useRef<{ box: string; images: (ImageBitmap | null)[] } | null>(null);
	/** The stretches being read, or about to be. */
	const reading = useRef<{ keys: Set<string>; stop: () => void } | null>(null);

	const read = useCallback((missing: Stretch[]) => {
		if (missing.length && missing.every((stretch) => reading.current?.keys.has(keyOf(stretch)))) return;
		reading.current?.stop();
		reading.current = null;
		if (!missing.length) return;
		const timer = setTimeout(() => {
			if (reading.current) reading.current.stop = propsRef.current.request(missing);
		}, SETTLE_MS);
		reading.current = { keys: new Set(missing.map(keyOf)), stop: () => clearTimeout(timer) };
	}, [propsRef]);

	const draw = useCallback(() => {
		const canvas = canvasRef.current;
		const container = containerRef.current;
		if (!canvas || !container) return;
		const { element, file, strips, tileWidth, height, pixelsPerSecond } = propsRef.current;
		scrollParentRef.current ??= findScrollParent({ element: container });
		const part = visiblePart({ container, scrollParent: scrollParentRef.current });
		if (!part) {
			read([]);
			return;
		}

		const { boxWidth, left, right } = part;
		const first = Math.floor(left / tileWidth);
		const missing: Stretch[] = [];
		const images: (ImageBitmap | null)[] = [];
		for (let index = first; index * tileWidth < right; index++) {
			const stretch = tileStretch({ element, index, tileWidth, boxWidth, pixelsPerSecond });
			const own = strips.find(file, stretch);
			if (!own && stretch.to > stretch.from) missing.push(stretch);
			images.push(own?.image ?? strips.near(file, stretch));
		}
		read(missing);

		const dense = window.devicePixelRatio || 1;
		const box = [left, right, boxWidth, tileWidth, height, dense].join();
		const before = drawn.current;
		if (before?.box === box && before.images.length === images.length && images.every((image, index) => image === before.images[index])) return;
		drawn.current = { box, images };
		canvas.style.left = `${left}px`;
		canvas.style.width = `${right - left}px`;
		// Setting its size empties it.
		canvas.width = Math.ceil((right - left) * dense);
		canvas.height = Math.round(height * dense);
		const context = canvas.getContext("2d");
		if (!context) return;
		images.forEach((image, index) => {
			if (!image) return;
			// On whole pixels, so no line of what is behind shows between two tiles.
			const from = Math.round(((first + index) * tileWidth - left) * dense);
			const to = Math.round(((first + index + 1) * tileWidth - left) * dense);
			context.fillStyle = "black";
			context.fillRect(from, 0, to - from, canvas.height);
			drawTile(context, image, from, to - from, canvas.height);
		});
	}, [propsRef, read]);

	useLayoutEffect(draw, [draw, element, file, tileWidth, height, pixelsPerSecond]);
	useDrawInView({ containerRef, scrollParentRef, draw });

	useEffect(() => {
		let frame: number | null = null;
		const unwatch = strips.watch(file, () => {
			frame ??= requestAnimationFrame(() => {
				frame = null;
				draw();
			});
		});
		return () => {
			unwatch();
			if (frame !== null) cancelAnimationFrame(frame);
			reading.current?.stop();
			reading.current = null;
		};
	}, [draw, file, strips]);

	return (
		<div ref={containerRef} className="pointer-events-none absolute inset-0" data-filmstrip="">
			<canvas ref={canvasRef} width={1} height={1} className="absolute top-0 h-full" />
		</div>
	);
}
