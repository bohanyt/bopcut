// Two servers that are processes of their own, on one folder, and one of them killed.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readdir } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { makeProject, rename } from "../../web/host/tests/made-up.mjs";
import { directLink, httpLink } from "../link.js";
import { thisProcess } from "../lock.js";
import { allSettled, BUILD, fileText, makeRooms, makeSeat, newProject, soon, tempRoot, textOf } from "./setup.mjs";

/** Starts the other server. `url` comes when it listens, `gone` when its process has ended. */
function startOther(root) {
	const child = spawn(process.execPath, [fileURLToPath(new URL("./child-server.mjs", import.meta.url)), root], {
		stdio: ["ignore", "pipe", "inherit"],
	});
	const gone = new Promise((resolve) => child.once("exit", resolve));
	const url = new Promise((resolve, reject) => {
		let said = "";
		child.stdout.on("data", (part) => {
			said += part;
			if (said.includes("\n")) resolve(said.slice(0, said.indexOf("\n")).trim());
		});
		child.once("error", reject);
		child.once("exit", (code) => reject(Error(`the other server ended by itself (${code})`)));
	});
	return { child, url, gone };
}

const locksOf = async (root, id) => (await readdir(`${root}/${id}`)).filter((name) => name.startsWith("lock")).sort();

test("two servers in processes of their own: the second is refused, and has every answered step when the first is killed", { timeout: 300000 }, async (t) => {
	const root = await tempRoot(t);
	const text = makeProject(3);
	await newProject(root, "p", text);
	const other = startOther(root);
	t.after(() => other.child.kill("SIGKILL"));
	const url = await soon(other.url, "the other server to start", 120000);
	const mine = makeRooms(root, { owner: thisProcess });
	t.after(() => mine.close());

	// A tab works at the other server.
	let link = httpLink(url, "p", { build: BUILD });
	const through = {
		get build() {
			return link.build;
		},
		load: () => link.load(),
		post: (step) => link.post(step),
		listen: (ask, onEvent) => link.listen(ask, onEvent),
	};
	const tab = makeSeat(mine, "p", "tab-1", { link: through });
	await soon(tab.join(), "the tab to join the other server");
	for (let i = 0; i < 5; i += 1) tab.run(`Rename ${i}`, [rename(`c${i % 3}`, `at the other server ${i}`)]);
	await soon(tab.settled(), "the other server to take the steps");
	assert.equal(tab.host.seen, 5);

	// This process is a second server on the same folder.
	await assert.rejects(
		mine.open("p"),
		(error) => error.kind === "elsewhere" && error.message.includes(`(process ${other.child.pid} on this computer, since `),
	);
	assert.deepEqual(await locksOf(root, "p"), ["lock-1"]);

	// The other server is killed while a step is on its way. The tab goes on at this one.
	tab.run("Last there", [rename("c0", "sent while it died")]);
	other.child.kill("SIGKILL");
	await other.gone;
	link = directLink(mine, "p");
	tab.run("First here", [rename("c1", "made while nobody served")]);
	const room = await mine.open("p");
	assert.ok(room.delivered >= 5, `the five answered steps are here: ${room.delivered}`);
	await allSettled(room, [tab], "the tab to find this server");
	assert.equal(room.delivered, 7, "each step of the tab is there once");
	const want = textOf(room.host);
	assert.equal(textOf(tab.host), want);
	assert.match(want, /sent while it died/);
	assert.match(want, /made while nobody served/);
	assert.equal((await room.flush()).ok, true);
	assert.equal(await fileText(root, "p"), want);
	assert.deepEqual(await locksOf(root, "p"), ["lock-2"]);
	t.diagnostic(`the other server was process ${other.child.pid}; this one took its lock over as lock-2`);
	tab.leave();
});
