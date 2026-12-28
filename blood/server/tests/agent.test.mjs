// An agent makes a short from a recording through the server, with the operations of blood/agent:
//   CORE_WASM=path/to/core-check.wasm node --test blood/server/tests/agent.test.mjs
// The project it ends with is short.expected.json. With CHECK_OUT set, what the module made is put
// there as short.json, to look at when the two differ.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { allSettled, fileText, makeRooms, makeSeat, newProject, REAL, soon, tempRoot, textOf } from "./setup.mjs";

const TIME = { timeout: 300000, skip: REAL ? false : "needs the real module: set CORE_WASM" };

/** A tall project with nothing on it. Gaps on the main track close by themselves. */
const EMPTY = JSON.stringify({
	version: 31,
	metadata: { id: "short", name: "Short", duration: 0, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" },
	scenes: [
		{
			id: "s",
			name: "Main scene",
			isMain: true,
			tracks: {
				overlay: [],
				main: { id: "main", name: "Main", type: "video", elements: [], hidden: false, muted: false },
				audio: [],
			},
			bookmarks: [],
			createdAt: "2026-01-01T00:00:00.000Z",
			updatedAt: "2026-01-01T00:00:00.000Z",
		},
	],
	currentSceneId: "s",
	settings: {
		fps: { numerator: 30, denominator: 1 },
		canvasSize: { width: 1080, height: 1920 },
		background: { type: "color", color: "#000000" },
		ripplesMain: true,
	},
});

test("an agent makes a short from a recording through the server, and undoes it to the bytes of the start", TIME, async (t) => {
	const root = await tempRoot(t);
	await newProject(root, "short", EMPTY);
	const rooms = makeRooms(root);
	t.after(() => rooms.close());
	const room = await rooms.open("short");
	const agent = makeSeat(rooms, "short", "agent", { mode: "strict" });
	await soon(agent.join(), "the agent to join");
	const start = textOf(room.host);
	let steps = 0;
	const said = [];
	/** Sends a message that has to work, and answers its values. */
	const send = (name, fields = {}) => {
		const answer = agent.message(`agent.${name}`, fields);
		said.push(`${name} ${JSON.stringify(fields)} -> ${answer.ok ? JSON.stringify(answer.got ?? {}) : answer.why}`);
		assert.equal(answer.ok, true, `${name}: ${answer.why}`);
		if (answer.seq) steps += 1;
		return answer;
	};
	const refused = (name, fields) => {
		const answer = agent.message(`agent.${name}`, fields);
		assert.equal(answer.kind, "refused", `${name} was not refused`);
		assert.equal(answer.same, true);
		assert.doesNotMatch(answer.why, /\n/, "a refusal is one line");
		return answer.why;
	};

	// The recording, the dead air out of it, and one part of it gone.
	assert.deepEqual(send("place", { media: "recording", duration: 20, from: 95, length: 3600, id: "take" }).got, { clip: "take" });
	send("cut", { from: 6, to: 8.5 });
	const parts = send("read");
	t.diagnostic(`after the cut:\n${new TextDecoder().decode(parts.text)}`);
	const cut = send("split", { clip: "take", at: 3 });
	assert.equal(cut.got.left, "take");
	assert.match(cut.got.right, /^a\d+$/);
	assert.equal(refused("split", { clip: "take", at: 3 }), 'The clip "take" plays from 0 to 3 s. Send "at" between them, in seconds.');
	send("delete", { clip: cut.got.right, ripple: true });
	assert.match(refused("delete", { clip: cut.got.right }), /^There is no clip "a\d+"\. Send one of: /);
	// A title, and how the recording sounds and sits in the tall frame.
	send("place", { text: "NOBODY SAW IT COMING", duration: 2.5, id: "hook" });
	send("move", { clip: "hook", start: 0.5 });
	send("text", { clip: "hook", text: "WAIT FOR IT" });
	send("trim", { clip: "hook", end: 2 });
	send("volume", { clip: "take", db: -4.5 });
	send("transform", { clip: "take", scale: 1.4, y: -160 });
	// One step back, and another one in its place.
	const back = agent.undo();
	assert.equal(back.ok, true);
	steps += 1;
	send("transform", { clip: "take", scale: 1.2, y: -160 });
	const check = send("check");
	assert.equal(check.got.problems, 0, new TextDecoder().decode(check.text ?? new Uint8Array(0)));
	const read = send("read");
	const lines = new TextDecoder().decode(read.text);
	t.diagnostic(`the short:\n${lines}`);
	t.diagnostic(said.join("\n"));

	// The server has every step, and stores the same project the agent holds.
	await allSettled(room, [agent]);
	assert.equal(room.delivered, steps);
	assert.equal((await room.flush()).ok, true);
	const made = await fileText(root, "short");
	assert.equal(made, textOf(agent.host));
	// The stored file says how long the short is, though no edit wrote it: the server asks for it.
	assert.equal(JSON.parse(made).metadata.duration, 1740000);
	if (process.env.CHECK_OUT) {
		await mkdir(process.env.CHECK_OUT, { recursive: true });
		await writeFile(`${process.env.CHECK_OUT}/short.json`, made);
		await writeFile(`${process.env.CHECK_OUT}/short.txt`, `${lines}\n\n${said.join("\n")}\n`);
	}
	// Every step undone: the bytes of the start, at the agent and on the disk.
	for (let i = 0; i < steps + 2; i += 1) agent.undo();
	await allSettled(room, [agent]);
	assert.equal((await room.flush()).ok, true);
	assert.equal(textOf(agent.host), start);
	assert.equal(await fileText(root, "short"), start);
	agent.leave();

	const expected = await readFile(new URL("./short.expected.json", import.meta.url), "utf8");
	assert.equal(made, expected.trimEnd(), "the short is not short.expected.json");
});
