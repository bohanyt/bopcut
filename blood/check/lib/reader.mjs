// Somebody who reads a script aloud in front of a made-up microphone: a project of its own, with the script saved, and
// what a hand on the keys does then.
import { equal } from "./checks.mjs";
import { project, scene, track } from "./project.mjs";
import { tone, wav } from "./sounds.mjs";

const S = 120_000;
const bed = { id: "c1", name: "Tone", type: "audio", sourceType: "upload", mediaId: "a1", startTime: 0, duration: 90 * S, sourceDuration: 90 * S, trimStart: 0, trimEnd: 0, params: {} };
const FILM = () => JSON.stringify(project("Script", [scene("s", "Main scene", [], track("t1", "Main", "video", []), [track("t2", "Tone", "audio", [bed])], { isMain: true })]));

/** Runs in the page before anything else: a microphone in which somebody speaks until `speaks(false)`, or as loud as `speaks(0.1)`. */
export function speaker() {
	// When the page ended, before anything of it does what it does then.
	addEventListener("pagehide", () => localStorage.setItem("left", String(Date.now())), true);
	let level = 0.3;
	/** How long the microphone needs to open, in milliseconds. */
	window.opensAfter = 0;
	const all = [];
	window.speaks = (on) => {
		level = on === true ? 0.3 : Number(on);
		for (const one of all) one.gain.value = level;
	};
	const open = async () => {
		await new Promise((done) => setTimeout(done, window.opensAfter));
		const context = new AudioContext();
		await context.resume();
		const voice = new OscillatorNode(context, { frequency: 220 });
		const gain = new GainNode(context, { gain: level });
		all.push(gain);
		const out = context.createMediaStreamDestination();
		voice.connect(gain).connect(out);
		voice.start();
		return out.stream;
	};
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", { value: open });
}

/** A project of its own, with its script saved. `first` is a page of the check, and `name` is for the project. */
export async function reader(first, steps, name, lang, text) {
	const id = `${name}-${lang}-${Date.now().toString(36)}`;
	await steps.make(id, FILM());
	steps.fill(id, [{ id: "a1", name: "tone.wav", kind: "audio", duration: 90, bytes: wav(90, tone(0.05), 8000) }]);
	const page = await first.another({ project: null, prepare: speaker, lang });
	const { tab } = page;
	equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
	await page.settle();
	await tab.setViewportSize({ width: 1440, height: 900 });
	await tab.evaluate((text) => editor.send({ kind: "settings", text }), JSON.stringify({ style: "bopcut", lang: lang.slice(0, 2), upper: 0, bin: 0, settings: 0, given: [], taken: [] }));
	await page.wait(400);
	const record = tab.locator("#script .record");
	const all = {
		id, page, tab, record,
		spoken: () => tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.audio.flatMap((row) => row.elements.map((one) => ({ ...one, track: row.id }))).filter(({ params }) => params?.["voice.takes"]).sort((a, b) => a.startTime - b.startTime)),
		/** What the recorder does, by the window of the takes. */
		async is(phase) {
			await tab.locator(`#voice-during[data-phase="${phase}"]:not([hidden])`).waitFor({ timeout: 9000 }).catch(async () => {
				await page.look(`not-${phase}`);
				throw Error(`not "${phase}". The button says "${await record.textContent()}", and ${await tab.evaluate(() => document.activeElement?.outerHTML.slice(0, 80))} has the focus`);
			});
		},
		async idle() {
			await page.until(() => document.querySelector("#voice-during").hidden, "the take to be kept", 9000);
		},
		enter: () => tab.keyboard.press("Enter"),
		async due(code) {
			await page.until((code) => document.querySelector("#script li[aria-current] small")?.textContent === code, `the line ${code}`, 6000, code);
		},
		/** From the window that opens with Shift+R: how many seconds are counted in. */
		async countIn(seconds) {
			await page.key("Shift+R");
			await tab.locator("#voice-before").waitFor({ timeout: 5000 });
			await tab.locator("#voice-before select").last().selectOption(String(seconds));
			await tab.keyboard.press("Escape");
			await tab.locator("#voice-before").waitFor({ state: "hidden", timeout: 3000 });
		},
	};
	all.say = async (long = 1300) => {
		await all.enter();
		await all.is("recording");
		await page.wait(long);
		await all.enter();
		await all.is("review");
	};
	await page.press(lang.startsWith("id") ? "Naskah" : "Script", "#bar");
	const typed = tab.locator("#script textarea");
	if (!(await typed.isVisible())) await tab.locator("#script .edit").first().click();
	await typed.fill(text);
	await tab.locator("#script .go").click();
	await record.waitFor({ timeout: 5000 });
	all.button = (where, name) => tab.locator(where).getByRole("button", { name, exact: true });
	/** Waits for so many clips with a voice. */
	all.lie = async (count) => {
		for (let i = 0; i < 50 && (await all.spoken()).length !== count; i++) await page.wait(100);
		const now = await all.spoken();
		equal(now.length, count, "clips with a voice");
		return now;
	};
	all.keep = async (next) => {
		await all.enter();
		await all.idle();
		await all.due(next);
	};
	all.pick = (code) => tab.locator("#script li button").filter({ hasText: code }).click();
	return all;
}

/** Fails when two of these overlap, lie on two tracks, or are more than `most` seconds apart. */
export function inOneRow(all, most = 0.1) {
	equal(new Set(all.map((one) => one.track)).size, 1, "how many tracks they are on");
	for (let i = 1; i < all.length; i++) {
		const gap = all[i].startTime - all[i - 1].startTime - all[i - 1].duration;
		if (gap < 0 || gap > most * S) throw Error(`${(gap / S).toFixed(3)} s before ${all[i].name}`);
	}
}
