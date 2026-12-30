// Which version of the editor starts, which is offered and which may go: rules without a disk and without a clock, the
// same for the starter (starter.js) and the editor (updates.js). shelf.js reads and writes what they speak of.
//
// `versions/current.json` is what they go by:
//   now, before   the version that starts, and the one to go back to, or null
//   good          false until the version came up once after a change: the starter watches it then
//   older         the one before `before`, until the version came up: it is `before` again when that does not
//   failed        how often a version did not come up, by its name: after two times it is not offered again
//   left          the number of a version the person went back from: nothing up to it is offered again
//   stopping      it was told to end, so that who watches it does not take that for a fall

/** Goes up when a version needs another starter than the one before had: only a setup brings one. */
export const STARTER = 1;
/** A version's name: the number that only grows, and the first of the sum of its files. Nothing else is ever a folder of ours. */
export const ID = /^(?:0|[1-9]\d{0,8})-[0-9a-f]{12}$/;
export const isId = (name) => typeof name === "string" && ID.test(name);
export const numberOf = (id) => Number(id.slice(0, id.indexOf("-")));
/** So often may a version not come up. */
const TRIES = 2;

/** What the text of `current.json` says, or null when it says nothing that can be used. */
export function readCurrent(text) {
	let said;
	try {
		said = JSON.parse(text);
	} catch {
		return null;
	}
	if (!said || !isId(said.now)) return null;
	const failed = Object.fromEntries(Object.entries(said.failed ?? {}).filter(([id, count]) => isId(id) && Number.isInteger(count) && count > 0));
	return tidied({
		now: said.now,
		before: isId(said.before) && said.before !== said.now ? said.before : null,
		good: said.good !== false,
		older: isId(said.older) ? said.older : null,
		failed,
		left: Number.isInteger(said.left) ? said.left : undefined,
		stopping: said.stopping === true,
	});
}

/** Without what says nothing any more: a version that is older than this one is not offered anyway. */
function tidied({ now, before, good, older, failed = {}, left, stopping }) {
	const still = Object.entries(failed).filter(([id, count]) => count > 0 && (numberOf(id) > numberOf(now) || id === now));
	return {
		now,
		before,
		good,
		...(!good && older && older !== now && older !== before && { older }),
		...(still.length > 0 && { failed: Object.fromEntries(still) }),
		...(left > numberOf(now) && { left }),
		...(stopping && { stopping }),
	};
}

const newestOf = (ids) => ids.toSorted((a, b) => numberOf(b) - numberOf(a) || (a < b ? 1 : -1))[0];

/**
 * What starts, of the versions that are `whole`: `{ id, watch, current }`, or null when there is none. `watch`: it has to
 * come up, else the one before starts. `current` is what the file has to say from now on.
 */
export function choose(current, whole) {
	if (current && whole.includes(current.now)) {
		const before = whole.includes(current.before) ? current.before : null;
		const watch = !current.good && before !== null;
		return { id: current.now, watch, current: tidied({ ...current, before, good: !watch, stopping: false }) };
	}
	const id = whole.includes(current?.before) ? current.before : newestOf(whole);
	return id ? { id, watch: false, current: tidied({ ...current, now: id, before: null, good: true, stopping: false }) } : null;
}

/** After a change to `id`, a newer version or the one before. It is not good until it came up. */
export const changedTo = (current, id) =>
	tidied({ ...current, now: id, before: current.now, older: current.before, good: false, left: numberOf(id) < numberOf(current.now) ? numberOf(current.now) : undefined, stopping: false });

/** The version came up. */
export const cameUp = (current) => tidied({ ...current, failed: { ...current.failed, [current.now]: 0 }, good: true });

/** The version did not come up: the one before it is back. */
export const fellBack = (current) =>
	tidied({ ...current, now: current.before, before: current.older ?? null, good: true, failed: { ...current.failed, [current.now]: (current.failed?.[current.now] ?? 0) + 1 } });

/** Whether a version is one to offer in the place of the one that runs. */
export const isWanted = (id, current) => numberOf(id) > Math.max(numberOf(current.now), current.left ?? 0) && (current.failed?.[id] ?? 0) < TRIES;

/** The version that waits to be taken, of those that are `whole`, or null. */
export const waiting = (current, whole) => newestOf(whole.filter((id) => isWanted(id, current))) ?? null;

/** Which of the versions that are there may go. `offers`: whether this editor looks for newer ones at all. */
export function mayGo(current, whole, { offers = true, running = [] } = {}) {
	// While a version has yet to come up, nothing goes.
	if (!current?.good || !whole.includes(current.now)) return [];
	const stay = [current.now, current.before, offers ? waiting(current, whole) : null, ...running];
	return whole.filter((id) => !stay.includes(id));
}
