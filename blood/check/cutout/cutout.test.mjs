// What has to be fetched before something is cut out: node --test check/cutout
import assert from "node:assert/strict";
import { test } from "node:test";
import { Cutouts, Uncut } from "../../web/cutout/cutout.js";

const wanted = (said, what = "characters", status = 200) => new Cutouts({ keep: null, address: null, fetch: async () => new Response(typeof said === "string" ? said : JSON.stringify(said), { status }) }).wanted({ what });
const model = (id, bytes, here = 0) => ({ id, bytes, here, ready: here === bytes, site: "a.example" });

test("only what is not here yet is told", async () => {
	const said = { models: [model("library", 10, 10), model("characters", 100, 40), model("follow", 50)] };
	assert.deepEqual(await wanted(said), { lacks: [{ id: "characters", bytes: 60, site: "a.example" }], bytes: 60, ready: false, site: "a.example" });
	assert.equal((await wanted(said, "box")).bytes, 110);
	assert.equal((await wanted(said, "people")).ready, true);
});

test("a server that does not know the models is told in plain words", async () => {
	for (const said of [{}, "null", "no list", { models: {} }, { models: [] }, { models: [model("library", 10)] }]) {
		await assert.rejects(wanted(said), (error) => error instanceof Uncut && error.code === "model" && /start it again/.test(error.message));
	}
	await assert.rejects(wanted({ why: "Not here." }, "box", 503), (error) => error instanceof Uncut && error.code === "away" && error.message === "Not here.");
});
