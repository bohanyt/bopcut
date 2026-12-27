// The FFmpeg filters that cover an area of a picture (see remove-area).
import { blurOf, type RemoveFill, squaresOf } from "@/editing/remove-area-fill";

/** The FFmpeg filters that remove `area` from a picture whose pixels are already square; its corner may be an expression of `t`. */
export function removeFilter(area: { x: number | string; y: number | string; width: number; height: number; enable?: string }, fill: Exclude<RemoveFill, "background">): string {
	const { width, height } = area, [x, y] = [area.x, area.y].map((side) => (typeof side === "string" ? `'${side}'` : side));
	const enable = area.enable ? `:enable='${area.enable}'` : "";
	if (fill === "delogo") return `delogo=x=${x}:y=${y}:w=${width}:h=${height}${enable}`;
	const crop = `crop=${width}:${height}:${x}:${y}`;
	const smaller = Math.min(width, height);
	const covered = fill === "blur"
		// Three steps: FFmpeg's single one is no real Gaussian, and leaves text readable.
		? `gblur=sigma=${blurOf(smaller)}:steps=3`
		: (() => {
			const block = squaresOf(smaller);
			return `scale=${Math.max(1, Math.round(width / block))}:${Math.max(1, Math.round(height / block))}:flags=area,scale=${width}:${height}:flags=neighbor`;
		})();
	return `split[whole][part];[part]${crop},${covered}[covered];[whole][covered]overlay=${x}:${y}${enable}`;
}
