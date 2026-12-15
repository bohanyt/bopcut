import Image from "next/image";

/**
 * A project's first frame. `contain` (the default) shows it whole, so a vertical project's frame is not cut
 * to the card's 16:9; `cover` fills a small square, such as the list's icon.
 */
export function ProjectThumbnail({ src, fit = "contain" }: { src: string; fit?: "contain" | "cover" }) {
	return (
		<Image
			src={src}
			alt=""
			fill
			data-fit={fit}
			className={fit === "contain" ? "object-contain" : "object-cover"}
			// Disk thumbnails are already sized and revalidated by the storage route.
			unoptimized={/^\/api\/storage\/projects\/[\w-]+\/thumbnail(?:\?|$)/.test(src)}
		/>
	);
}
