// Long work that leaves the computer usable: after a stretch of it comes a break as long as the stretch was, so the
// other programs get their turn, and all of it takes up to twice as long.

import { after } from "./clock.js";

/** A stretch is no shorter than this, and a break no longer than that, in milliseconds. */
const [STRETCH, LONGEST] = [50, 1000];

/** `await rest()` between two pieces of work: most times it goes on at once. `rest.took` are the milliseconds of all breaks. */
export function breaks() {
	let from = performance.now();
	const rest = async () => {
		const worked = performance.now() - from;
		if (worked < STRETCH) return;
		const began = performance.now();
		await new Promise((done) => after(Math.min(worked, LONGEST), done));
		from = performance.now();
		rest.took += from - began;
	};
	rest.took = 0;
	return rest;
}
