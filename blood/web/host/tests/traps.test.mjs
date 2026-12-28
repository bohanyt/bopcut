// A trap forced at a random call, 10,000 times: no step the log answered is lost, nothing that was
// left out comes back, and every side ends with the same text.
//   TRAPS=500 node --test blood/web/host/tests/traps.test.mjs          fewer, for a quick run
//   SEED=37 TRAPS=100 node --test blood/web/host/tests/traps.test.mjs  the session with seed 37 alone
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeProject, random, rename } from "./made-up.mjs";
import { audit, loadAgain, makeRoom, passOn, textOf, trapNext } from "./setup.mjs";

const TRAPS = Number(process.env.TRAPS ?? 10000);
/** The first session's seed. A failure names its seed: SEED=that TRAPS=100 runs it alone. */
const FIRST = Number(process.env.SEED ?? 1);
const PER_SESSION = 100;
const CLIPS = 6;

/** One session: two writers and a log, random work, and a trap at about every fourth call. */
function session(seed) {
	const pick = random(seed);
	const room = makeRoom(makeProject(CLIPS), ["tab", "agent"], { checkpointAfter: 16 });
	const modes = ["forced", "strict"];
	/** Steps that were made and not given to the log yet, for each writer. */
	const out = [[], []];
	const count = { traps: 0, leftOut: 0, lost: 0, bad: 0, calls: 0, refused: 0 };
	const traps = () => room.log.traps + room.writers.reduce((sum, w) => sum + w.traps, 0);
	const maybeTrap = (host) => {
		count.calls += 1;
		if (traps() < PER_SESSION && pick() < 0.25) trapNext(host, pick.below(2));
	};
	const edit = () => [rename(`c${pick.below(CLIPS)}`, `name ${pick.below(1000)}`)];
	/** What a writer's call answered: steps to send, or a step that was left out. */
	const took = (i, answer) => {
		if (answer.kind === "trap") {
			assert.equal(answer.leftOut, true);
			count.leftOut += 1;
			return;
		}
		assert.notEqual(answer.kind, "lost");
		assert.notEqual(answer.kind, "broken", answer.why);
		out[i].push(...(answer.send ?? []));
	};
	/** A writer lost its text: it loads the log's, and what waits is sent again later. */
	const again = (i) => {
		count.lost += 1;
		const writer = room.writers[i];
		const save = room.log.save();
		const mine = save.answered.find(([name]) => name === writer.writer)?.[1] ?? 0;
		const loaded = writer.reload(save.text, save.last, mine);
		assert.equal(loaded.ok, true, loaded.why);
		out[i] = [...loaded.send];
	};
	const deliver = (i) => {
		const step = out[i].shift();
		if (!step) return;
		maybeTrap(room.log);
		const answer = room.log.propose(step);
		assert.equal(answer.ok, true, answer.why);
		const { seq } = JSON.parse(new TextDecoder().decode(step));
		if (answer.answer === "accepted") {
			assert.equal(answer.number, room.taken.length + 1);
			room.taken.push(answer.step);
			room.writers.forEach((writer, at) => {
				maybeTrap(writer);
				const got = writer.receive(answer.number, answer.step);
				if (got.kind === "lost") again(at);
				else assert.equal(got.ok, true, `${got.kind} ${got.why}`);
			});
		} else if (answer.answer === "refused" || answer.answer === "bad") {
			if (answer.answer === "bad") count.bad += 1;
			else count.refused += 1;
			maybeTrap(room.writers[i]);
			const got = room.writers[i].refused(seq, answer.why);
			if (got.kind === "lost") again(i);
			else assert.equal(got.ok, true, `${got.kind} ${got.why}`);
		} else assert.equal(answer.answer, "known", `the log answered ${answer.answer} ${answer.want ?? ""}`);
	};
	for (let turn = 0; traps() < PER_SESSION || turn < 50; turn++) {
		assert.ok(turn < 20000, "the session doesn't end");
		const i = pick.below(2);
		const writer = room.writers[i];
		const what = pick.below(20);
		if (what < 8) {
			maybeTrap(writer);
			took(i, writer.run(`Step ${turn}`, edit(), modes[i]));
		} else if (what < 10) {
			maybeTrap(writer);
			took(i, writer.undo(modes[i]));
		} else if (what < 11) {
			maybeTrap(writer);
			took(i, writer.redo(modes[i]));
		} else if (what < 13) {
			// A drag: three moves, then the end.
			took(i, writer.begin(`Drag ${turn}`, modes[i]));
			for (let move = 0; move < 3; move++) {
				maybeTrap(writer);
				took(i, writer.again(edit()));
			}
			maybeTrap(writer);
			took(i, writer.end());
		} else if (what < 14) {
			// The server stores a save, with steps coming in while it does.
			maybeTrap(room.log);
			const save = room.log.save();
			deliver(i);
			if (save.ok) assert.equal(room.log.saved(save).ok, true);
		} else if (what < 15) {
			maybeTrap(writer);
			writer.checkpoint();
		} else deliver(pick.below(2));
	}
	// Everything that still waits goes to the log, without traps.
	for (let i = 0; i < 2; i++) {
		const ended = room.writers[i].end();
		out[i].push(...(ended.send ?? []));
	}
	for (let i = 0; i < 2; i++) while (out[i].length) passOn(room, room.writers[i], out[i].shift());
	count.traps = traps();
	count.taken = room.taken.length;
	audit(room);
	for (const host of [room.log, ...room.writers]) host.dispose();
	return count;
}

test(`a trap forced at a random call, ${TRAPS} times, loses no answered step`, { timeout: 900000 }, () => {
	const sum = { traps: 0, leftOut: 0, lost: 0, bad: 0, calls: 0, refused: 0, taken: 0 };
	for (let seed = FIRST; sum.traps < TRAPS; seed++) {
		let count;
		try {
			count = session(seed);
		} catch (error) {
			error.message = `session with seed ${seed}: ${error.message}`;
			throw error;
		}
		for (const key of Object.keys(sum)) sum[key] += count[key];
	}
	console.log(
		`${sum.traps} traps in ${sum.calls} calls: ${sum.leftOut} own steps left out, ${sum.bad} steps the log answered bad, ` +
			`${sum.lost} times a writer loaded the log's text; ${sum.taken} steps taken and all of them in every text`,
	);
	assert.ok(sum.traps >= TRAPS);
	assert.ok(sum.leftOut > 0 && sum.lost > 0 && sum.bad > 0);
});
