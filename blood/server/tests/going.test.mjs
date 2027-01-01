// What the page asks before its window closes: whether something goes on behind it (app/app.js, web/before-close.js).
import assert from "node:assert/strict";
import { test } from "node:test";

test("what goes on behind the page is said when the page itself does nothing, and an editor that is gone does nothing", async () => {
	let answer;
	globalThis.window = {};
	globalThis.XMLHttpRequest = class {
		open(how, where, later) {
			assert.deepEqual([how, where.pathname.endsWith("/going"), later], ["GET", true, false]);
		}
		send() {
			if (!answer) throw Error("nobody is there");
			this.responseText = JSON.stringify({ going: answer });
		}
	};
	const { holdClose } = await import("../../web/before-close.js");
	assert.equal(window.beforeClose(), "");
	answer = [];
	assert.equal(window.beforeClose(), "");
	answer = ["work", "export"];
	assert.equal(window.beforeClose(), "export");
	answer = ["cutout"];
	assert.equal(window.beforeClose(true), "cutout");
	let isOn = true;
	holdClose("recording", () => isOn, () => (isOn = false));
	assert.equal(window.beforeClose(true), "recording");
	assert.equal(window.beforeClose(), "cutout");
});
