// A same-color soft edge around a rendered model: every face looks a little larger and its corners
// round off, as when each face is also stroked with its own color. The picture is drawn again under
// itself at offsets on rings out to `radius` pixels, so the edge takes the color of the face beside it.

/** Rings and steps around each ring: about one draw per 1.5 px of circumference, at least 8 per ring. */
export function edgeOffsets(radius: number): [number, number][] {
	if (!(radius >= 0.5)) return [];
	const rings = Math.max(1, Math.ceil(radius / 1.5));
	const offsets: [number, number][] = [];
	for (let ring = rings; ring >= 1; ring--) {
		const r = (radius * ring) / rings;
		const steps = Math.max(8, Math.ceil((2 * Math.PI * r) / 1.5));
		for (let step = 0; step < steps; step++) {
			const angle = (2 * Math.PI * step) / steps;
			offsets.push([r * Math.cos(angle), r * Math.sin(angle)]);
		}
	}
	return offsets;
}

/** The picture with an edge `radius` pixels wide in its own colors; the picture itself when the radius is under half a pixel. */
export function softenEdges(source: OffscreenCanvas, radius: number): OffscreenCanvas {
	const offsets = edgeOffsets(radius);
	if (!offsets.length) return source;
	const out = new OffscreenCanvas(source.width, source.height);
	const ctx = out.getContext("2d");
	if (!ctx) return source;
	for (const [x, y] of offsets) ctx.drawImage(source, x, y);
	ctx.drawImage(source, 0, 0);
	return out;
}
