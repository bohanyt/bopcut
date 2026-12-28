// The package `habits` and the server together: what a person changes after an agent becomes a question, their yes a rule,
// and the next agent reads it at its first look, also after the server started again:
//   CORE_WASM=path/to/core-check.wasm node --test blood/server/tests/habits.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Agents } from "../agents.js";
import { makeHost, makeRooms, makeSeat, REAL, tempRoot } from "./setup.mjs";

const TIME = { timeout: 60000, skip: REAL ? false : "needs the real module: set CORE_WASM" };
const RULE = "text-fontSize-same";
const TOLD = /How this person likes their videos\. What they ask for now goes before it\.\n- The texts: letter size 9\n/;

test("what a person corrects again and again is asked about, and their rule reaches the next agent", TIME, async (t) => {
	const root = await tempRoot(t);
	/** A server on the folder. */
	const start = () => {
		const rooms = makeRooms(root);
		const agents = new Agents({ rooms, makeHost, idleAfter: 0 });
		let ended = false;
		const end = async () => {
			if (ended) return;
			ended = true;
			await agents.finish();
			agents.close();
			await rooms.close();
		};
		t.after(end);
		const ask = async (op, who) => {
			const got = await agents.tool("do", { project: "film", ops: [op] }, who);
			return got.text ?? got.why;
		};
		/** What an agent reads that has not been here before. */
		const look = async (who) => (await agents.tool("read", { project: "film" }, who)).text;
		return { rooms, agents, ask, look, end };
	};
	const book = () => JSON.parse(readFileSync(`${root}/.library/habits.json`, "utf8"));

	const first = start();
	const made = await first.agents.tool("do", {
		ops: [{ do: "new", name: "Film" }, { do: "place", media: "recording", duration: 20, length: 3600, id: "take" }, ...[1, 2, 3].map((n) => ({ do: "place", text: `Secret ${n}`, id: `hook${n}`, start: n * 3, duration: 2 }))],
	});
	assert.equal(made.ok, true, made.why ?? made.text);

	// The person makes the letters smaller, one text after another, as the panel does it.
	const tab = makeSeat(first.rooms, "film", "tab-1");
	await tab.join();
	const change = async (seat, clip, size = 9) => {
		const got = seat.message("text.style", { clip, size, person: true });
		assert.equal(got.ok, true, got.why);
		await seat.settled();
	};
	await change(tab, "hook1");
	await change(tab, "hook2");
	assert.match(await first.ask({ do: "habits.list" }), /There are no rules yet/, "two times is no habit");
	await change(tab, "hook3");
	const listed = await first.ask({ do: "habits.list" });
	assert.match(listed, new RegExp(`${RULE}: The texts: letter size 9 \\(3 times in 1 project\\)`));
	// Numbers only: nothing of what the texts say.
	assert.equal(book().seen.length, 3);
	assert.doesNotMatch(JSON.stringify(book()), /Secret|hook/);

	// Nobody agreed yet, so no agent hears of it. Only the person can agree.
	assert.doesNotMatch(await first.look("early"), /likes their videos/);
	assert.match(await first.ask({ do: "habits.accept", rule: RULE }), /Only the person decides/);
	assert.match(await first.ask({ do: "habits.accept", rule: "nothing", person: true }), new RegExp(`Send one of: ${RULE}\\.`));
	assert.match(await first.ask({ do: "habits.accept", rule: RULE, person: true }), new RegExp(`ok rule=${RULE}`));
	assert.match(await first.look("next"), TOLD);
	assert.doesNotMatch(await first.look("next"), /likes their videos/, "once for each agent");

	// What the person did last is learnt when the server ends, and the rule is there when it starts again.
	await change(tab, "hook1", 12);
	tab.leave();
	await first.end();
	assert.deepEqual([book().rules.map(({ id }) => id), book().seen.map(({ to }) => to)], [[RULE], ["12"]]);
	const second = start();
	assert.match(await second.look("next"), TOLD);

	// Forgotten, no agent hears it any more, also after another start.
	assert.match(await second.ask({ do: "habits.forget", rule: RULE, person: true }), /ok/);
	assert.doesNotMatch(await second.look("later"), /likes their videos/);
	await second.end();
	assert.deepEqual(book().rules, []);
	const third = start();
	assert.doesNotMatch(await third.look("last"), /likes their videos/);
	await third.end();
});
