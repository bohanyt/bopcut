// An export in a page nobody sees: another tab lies over it, as when people go on with something else while a long film is
// written. The browser holds the timers of such a page back, to one a second and after a while to one a minute; the export
// must not wait for them. Once as fast as it goes, and once so that the computer stays usable, each seen and unseen.
//
//   SCRATCH=<a folder outside the repository, with media/ from make-media.sh and core.wasm> xvfb-run -a node unseen-run.mjs
//   CHROME=google-chrome
//
// It speaks with the browser itself: the driver of the other checks tells it that every page is seen. And it needs a screen,
// as without one all tabs are seen.

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { any } from "./hour-film.mjs";
import { port, scratch, serve, tally } from "./lib.mjs";
import { project, video } from "./projects.mjs";

const SECONDS = 20;
// 20 cuts, each to another place of its file.
const main = Array.from({ length: SECONDS }, (_, i) => video(`a${i}`, i, 1, any(i, 3)));
const film = project({ seconds: SECONDS, main, words: null });
const files = [{ id: "steady.mp4", width: 320, height: 180, silent: true }, { id: "long.wav" }];

const t = tally();
const { server } = await serve();
const profile = path.join(scratch, "profile");
fs.rmSync(profile, { recursive: true, force: true });
// What is held back after five minutes on a person's computer is held back after a second here.
const features = "--enable-features=Vulkan,IntensiveWakeUpThrottling:grace_period_seconds/1";
const chrome = spawn(process.env.CHROME ?? "google-chrome", ["--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--no-sandbox", "--enable-unsafe-webgpu", features, "--use-angle=swiftshader", "--use-webgpu-adapter=swiftshader", "--ignore-gpu-blocklist", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });

/** Calls the browser, or with a `session` a page of it. */
async function wire() {
	const address = await new Promise((done, fail) => {
		let said = "";
		chrome.stderr.on("data", (part) => {
			said += part;
			const found = /DevTools listening on (ws:\S+)/.exec(said);
			if (found) done(found[1]);
		});
		chrome.once("exit", () => fail(Error(`the browser ended: ${said.slice(-500)}`)));
	});
	const socket = new WebSocket(address);
	await new Promise((done, fail) => ((socket.onopen = done), (socket.onerror = () => fail(Error("no way to the browser")))));
	const waits = new Map();
	let count = 0;
	socket.onmessage = ({ data }) => {
		const { id, result, error } = JSON.parse(data);
		const wait = waits.get(id);
		if (!wait) return;
		waits.delete(id);
		if (error) wait.fail(Error(error.message));
		else wait.done(result);
	};
	return (method, params = {}, sessionId = undefined) =>
		new Promise((done, fail) => {
			waits.set((count += 1), { done, fail });
			socket.send(JSON.stringify({ id: count, method, params, sessionId }));
		});
}

try {
	const send = await wire();
	const { targetId } = await send("Target.createTarget", { url: `http://127.0.0.1:${port}/check/sources/long.html` });
	const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
	const ask = async (work, x) => {
		const { result, exceptionDetails } = await send("Runtime.evaluate", { expression: `(${work})(${JSON.stringify(x) ?? ""})`, awaitPromise: true, returnByValue: true }, sessionId);
		if (exceptionDetails) throw Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
		return result.value;
	};
	for (let i = 0; i < 100 && !(await ask("() => !!window.check?.ready")); i++) await new Promise((done) => setTimeout(done, 200));
	const secondsOf = async (name, gently) => {
		const { made, ms } = await ask("(x) => window.check.write(x)", { text: film, files, name, gently, most: 200 });
		return { frames: made.frames, seconds: ms / 1000, breaks: (made.times.breaks ?? 0) / 1000 };
	};
	/** How long the page waits when it asks for a hundredth of a second, in the end. */
	const waits = () =>
		ask(`async () => {
			let took = 0;
			for (let i = 0; i < 8; i++) {
				const began = performance.now();
				await new Promise((done) => setTimeout(done, 10));
				took = performance.now() - began;
			}
			return took;
		}`);
	await secondsOf("warm.mp4", false);
	const seen = { plain: await secondsOf("a.mp4", false), gently: await secondsOf("b.mp4", true) };
	const { targetId: other } = await send("Target.createTarget", { url: "about:blank" });
	await send("Target.activateTarget", { targetId: other });
	await new Promise((done) => setTimeout(done, 3000));
	t.check(await ask("() => document.hidden"), "the page is not seen");
	const took = await waits();
	t.check(took > 200, "and its timers are held back, or this check says nothing", `a wait of 10 ms takes ${Math.round(took)} ms there`);
	const unseen = { plain: await secondsOf("c.mp4", false), gently: await secondsOf("d.mp4", true) };
	const told = ({ seconds, breaks }) => `${seconds.toFixed(1)} s${breaks ? `, ${breaks.toFixed(1)} of them breaks` : ""}`;
	for (const [how, name] of [["plain", "as fast as it goes"], ["gently", "with the computer left usable"]])
		t.check(unseen[how].frames === SECONDS * 30 && unseen[how].seconds < 1.5 * seen[how].seconds + 2, `a film of ${SECONDS} s with ${SECONDS - 1} cuts is written as quickly when nobody sees the page, ${name}`, `${told(unseen[how])}; seen ${told(seen[how])}`);
} catch (e) {
	t.fail(String(e?.stack ?? e).slice(0, 2000));
} finally {
	chrome.kill();
	server.close();
}
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
