// v5: a transparent VP9 source whose alpha tag reads ALPHA_MODE (copied from another file) got an H.264 proxy without its
// alpha before; v5 gives it a VP9 one (#1639). Older proxies stay counted in the budget until they are evicted.
export const proxyProfile = "p1-v5";
export const cachedProxyKey = /^[a-f0-9]{64}-p1-v[1-5]$/;

export function proxyFingerprintRegions(size: number) {
	const block = 64 * 1024;
	const endBlock = Math.min(size, 1024 * 1024);
	const lastStart = Math.max(0, size - block);
	const starts = Array.from({ length: 32 }, (_, index) => Math.floor(lastStart * index / 31));
	const regions = [{ start: 0, end: endBlock }, { start: size - endBlock, end: size },
		...starts.map(start => ({ start, end: Math.min(size, start + block) }))];
	const ordered: { start: number; end: number }[] = [];
	for (const region of regions.sort((a, b) => a.start - b.start)) {
		const previous = ordered.at(-1);
		if (previous && previous.end >= region.start) previous.end = Math.max(previous.end, region.end);
		else ordered.push(region);
	}
	return ordered;
}
