import { expect, test } from "bun:test";
import { createSnapshotWriter, type SaveState } from "./snapshot-writer";

function writer(state: SaveState & { id: number }, clock = { now: 0 }) {
	const sent: number[] = [];
	const snapshots = createSnapshotWriter({
		readiness: () => state,
		send: () => sent.push(state.id),
		delayMs: 5,
		saveWaitMs: 1000,
		now: () => clock.now,
	});
	return { sent, schedule: () => snapshots.schedule() };
}
const settle = () => Bun.sleep(20);

test("an edit sends one snapshot: the one after its save lands, not the one while it is pending", async () => {
	const state = { id: 1, pendingSave: true, saveError: null as string | null };
	const { sent, schedule } = writer(state);
	schedule(); // the edit
	schedule(); // its save starts: readiness changes
	await settle();
	expect(sent).toEqual([]);
	state.id = 2;
	state.pendingSave = false;
	schedule(); // the save landed: readiness changes
	await settle();
	expect(sent).toEqual([2]);
});

test("a failed save is reported, and edits that keep a save pending are not held back past the wait", async () => {
	const state = { id: 1, pendingSave: true, saveError: "Disk full" as string | null };
	const clock = { now: 0 };
	const { sent, schedule } = writer(state, clock);
	schedule();
	await settle();
	expect(sent).toEqual([1]);

	state.saveError = null;
	state.id = 2;
	schedule();
	await settle();
	clock.now = 600;
	state.id = 3;
	schedule();
	await settle();
	expect(sent).toEqual([1]);
	clock.now = 1000;
	state.id = 4;
	schedule();
	await settle();
	expect(sent).toEqual([1, 4]);
	// The wait starts again after a snapshot went out.
	clock.now = 1500;
	state.id = 5;
	schedule();
	await settle();
	expect(sent).toEqual([1, 4]);
});

test("a snapshot still waiting when its editor goes away is dropped, without reading readiness", async () => {
	let active = true;
	let reads = 0;
	const sent: number[] = [];
	const snapshots = createSnapshotWriter({
		readiness: () => { reads++; return { pendingSave: false, saveError: null }; },
		isActive: () => active,
		send: () => sent.push(1),
		delayMs: 5,
	});
	snapshots.schedule();
	active = false;
	await settle();
	expect([reads, sent]).toEqual([0, []]);
});
