/**
 * Keeps the screen on until the returned function is called, so a phone does not turn its screen off, or a
 * laptop dim and sleep on its idle timer, and pause the page during a long job such as an export. The
 * browser drops the lock while the page is hidden; it is asked for again when the page shows. Where the
 * browser has no wake lock, or refuses one, this does nothing.
 */
export function keepScreenAwake(): () => void {
	if (typeof navigator === "undefined" || typeof document === "undefined" || !("wakeLock" in navigator)) return () => {};
	const { wakeLock } = navigator;
	let lock: WakeLockSentinel | null = null;
	let requesting = false;
	let askAgain = false;
	let done = false;
	const request = () => {
		if (done || document.visibilityState !== "visible" || (lock && !lock.released)) return;
		if (requesting) {
			// The page hid and showed again while a request was pending: ask once more when it settles.
			askAgain = true;
			return;
		}
		requesting = true;
		wakeLock.request("screen").then((granted) => {
			if (done) {
				void granted.release().catch(() => {});
				return;
			}
			lock = granted;
			granted.addEventListener("release", () => {
				if (lock === granted) lock = null;
			});
		}, (error: unknown) => {
			// Refused (for example by a battery saver or a permissions policy): the job runs without it.
			console.debug("Screen wake lock refused:", error instanceof Error ? error.name : error);
		}).finally(() => {
			requesting = false;
			if (askAgain) {
				askAgain = false;
				request();
			}
		});
	};
	request();
	document.addEventListener("visibilitychange", request);
	return () => {
		if (done) return;
		done = true;
		document.removeEventListener("visibilitychange", request);
		void lock?.release().catch(() => {});
		lock = null;
	};
}
