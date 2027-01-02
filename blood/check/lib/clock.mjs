// How long something of this program takes, for the checks that have a limit for it.

/**
 * Begins to count, and answers a function that says the milliseconds since then: those that the processor worked on it
 * when the clock says more. Other programs that run beside this one do not make it longer.
 */
export function clock() {
	const [from, before] = [performance.now(), process.cpuUsage()];
	return () => {
		const { user, system } = process.cpuUsage(before);
		return Math.min(performance.now() - from, (user + system) / 1000);
	};
}
