// Media object URLs are revoked only when no export is running: an export reads images by their URL
// and must not lose one halfway (for example when the user removes the image meanwhile).

let holds = 0;
const pending = new Set<string>();
const revokedListeners = new Set<(url: string) => void>();

/** Calls `listener` with each media URL as it is revoked, so caches keyed by URL can drop what they decoded from it. */
export function onMediaUrlRevoked(listener: (url: string) => void): () => void {
	revokedListeners.add(listener);
	return () => revokedListeners.delete(listener);
}

function revoke(url: string): void {
	URL.revokeObjectURL(url);
	for (const listener of revokedListeners) listener(url);
}

/** Keeps every media URL usable until the returned release is called (once per export). */
export function holdMediaUrls(): () => void {
	holds++;
	let released = false;
	return () => {
		if (released) return;
		released = true;
		holds--;
		if (holds > 0) return;
		const urls = [...pending];
		pending.clear();
		for (const url of urls) revoke(url);
	};
}

/** Revokes a media URL now, or when the running export ends. */
export function revokeMediaUrl(url: string): void {
	if (!url.startsWith("blob:")) return;
	if (holds > 0) pending.add(url);
	else revoke(url);
}

export function releaseMediaAssetUrls({ url, thumbnailUrl }: { url?: string; thumbnailUrl?: string }): void {
	if (url) revokeMediaUrl(url);
	if (thumbnailUrl && thumbnailUrl !== url) revokeMediaUrl(thumbnailUrl);
}
