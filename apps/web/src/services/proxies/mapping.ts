export type ProxyInfo = {
	key: string;
	width: number;
	height: number;
	source: number[];
	proxy: number[];
};

export type ProxyUpdate = {
	state: "preparing" | "ready" | "empty" | "missing" | "failed" | "disk" | "off" | "software" | "readonly";
	/** Why tools failed, for `failed`. */
	error?: string;
	done: number;
	total: number;
	bytes: number;
	media?: { id: string; info: ProxyInfo };
	evicted?: string;
};

/** The proxy's frame for a moment of the recording: where to read it in the proxy, and from when to when the recording shows it. */
export function proxySpan(info: ProxyInfo, time: number): { time: number; from: number; to: number } | undefined {
	if (!info.source.length || info.source.length !== info.proxy.length) return;
	let first = 0;
	let last = info.source.length;
	while (first < last) {
		const mid = (first + last) >>> 1;
		if (info.source[mid] <= time) first = mid + 1;
		else last = mid;
	}
	const index = Math.max(0, first - 1);
	const start = info.proxy[index];
	const end = info.proxy[index + 1];
	return {
		// Seek inside the presentation interval so container tick rounding cannot choose its neighbor.
		time: end === undefined ? start + 0.000001 : start + (end - start) / 2,
		from: info.source[index],
		to: info.source[index + 1] ?? info.source[index],
	};
}

export const proxyTime = (info: ProxyInfo, time: number): number | undefined => proxySpan(info, time)?.time;
