// An export in a page nobody sees: another window lies over it, or it is made small, as people do while a long film is
// written. The browser holds the timers of such a page back, to one a second and after a while to one a minute; the export
// must not wait for them. Once as fast as it goes, and once so that the computer stays usable, each seen and unseen.
//
//   SCRATCH=<a folder outside the repository, with media/ from make-media.sh and core.wasm> node unseen-run.mjs

import { any } from "./hour-film.mjs";
import { open, serve, tally } from "./lib.mjs";
import { project, video } from "./projects.mjs";

const SECONDS = 20;
// 20 cuts, each to another place of its file.
const main = Array.from({ length: SECONDS }, (_, i) => video(`a${i}`, i, 1, any(i, 3)));
const film = project({ seconds: SECONDS, main, words: null });
const files = [{ id: "steady.mp4", width: 320, height: 180, silent: true }, { id: "long.wav" }];

const t = tally();
const { server } = await serve();
// The driver tells the browser to leave such pages alone. Here it may do as it does on a person's computer, only sooner.
// A browser without a screen shows every page, so this one needs a screen, such as that of xvfb-run.
const launch = { headless: false, ignoreDefaultArgs: ["--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"] };
process.env.CHROME_ARGS = "--enable-features=Vulkan,IntensiveWakeUpThrottling:grace_period_seconds/1 --use-angle=swiftshader --use-webgpu-adapter=swiftshader --ignore-gpu-blocklist";
const { chrome, tab, said } = await open("long.html", { gpu: true, launch });
const secondsOf = async (name, gently) => {
	const { made, ms } = await tab.evaluate((x) => window.check.write(x), { text: film, files, name, gently, most: 200 });
	return { frames: made.frames, seconds: ms / 1000, breaks: (made.times.breaks ?? 0) / 1000 };
};
/** How long the page waits when it asks for a hundredth of a second, in the end. */
const waits = () => tab.evaluate(async () => {
	let took = 0;
	for (let i = 0; i < 8; i++) {
		const began = performance.now();
		await new Promise((done) => setTimeout(done, 10));
		took = performance.now() - began;
	}
	return took;
});
try {
	await secondsOf("warm.mp4", false);
	const seen = { plain: await secondsOf("a.mp4", false), gently: await secondsOf("b.mp4", true) };
	const wire = await tab.context().newCDPSession(tab);
	await wire.send("Emulation.setFocusEmulationEnabled", { enabled: false });
	// Another tab comes before it; where that hides nothing, the window is made small.
	const whole = await chrome.newBrowserCDPSession();
	const { targetInfo } = await wire.send("Target.getTargetInfo");
	const { targetId } = await whole.send("Target.createTarget", { url: "about:blank", browserContextId: targetInfo.browserContextId, newWindow: false });
	await whole.send("Target.activateTarget", { targetId });
	await new Promise((done) => setTimeout(done, 1000));
	const isHidden = () => tab.evaluate(() => document.hidden);
	if (!(await isHidden())) {
		const { windowId } = await wire.send("Browser.getWindowForTarget");
		await wire.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "minimized" } });
		await new Promise((done) => setTimeout(done, 1000));
	}
	t.check(await isHidden(), "the page is not seen");
	console.log(`       a wait of 10 ms takes ${Math.round(await waits())} ms there`);
	const unseen = { plain: await secondsOf("c.mp4", false), gently: await secondsOf("d.mp4", true) };
	const told = ({ seconds, breaks }) => `${seconds.toFixed(1)} s${breaks ? `, ${breaks.toFixed(1)} of them breaks` : ""}`;
	for (const [how, name] of [["plain", "as fast as it goes"], ["gently", "with the computer left usable"]])
		t.check(unseen[how].frames === SECONDS * 30 && unseen[how].seconds < 1.5 * seen[how].seconds + 2, `a film of ${SECONDS} s with ${SECONDS - 1} cuts is written as quickly when nobody sees the page, ${name}`, `${told(unseen[how])}; seen ${told(seen[how])}`);
} catch (e) {
	t.fail(String(e?.stack ?? e).slice(0, 2000));
	console.log(said.slice(-20).join("\n"));
} finally {
	await chrome.close();
	server.close();
}
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
