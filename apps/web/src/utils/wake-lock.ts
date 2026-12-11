/**
 * Keeps the screen on until the returned function is called, so a phone or laptop does not dim, lock and
 * pause the page during a long job such as an export. The browser drops the lock while the page is hidden;
 * it is asked for again when the page shows. Where the browser has no wake lock this does nothing.
 */
export function keepScreenAwake(): () => void {
	if (typeof navigator === "undefined" || typeof document === "undefined" || !("wakeLock" in navigator)) return () => {};
	const { wakeLock } = navigator;
	let lock: WakeLockSentinel | null = null;
	let requesting = false;
	let done = false;
	const request = () => {
		if (done || requesting || document.visibilityState !== "visible" || (lock && !lock.released)) return;
		requesting = true;
		wakeLock.request("screen").then((granted) => {
			if (done) void granted.release().catch(() => {});
			else lock = granted;
		}, () => {
			// Refused (for example by a battery saver or a permissions policy): the job runs without it.
		}).finally(() => {
			requesting = false;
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
