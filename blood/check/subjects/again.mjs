// Files that are gone and newer versions of files, by hand: "Relink…" on a tile and "Newer versions…" of a folder. All of
// the files are really there, on the disk of the server of the steps.
import { equal } from "../lib/checks.mjs";
import { project, scene, track } from "../lib/project.mjs";
import { tone, wav } from "../lib/sounds.mjs";

export const seconds = 120;

const S = 120_000;
/** A project whose clips play all of these files, one after the other: `{ id: seconds }`. */
function playing(files) {
	let at = 0;
	const clips = Object.entries(files).map(([id, long]) => {
		const clip = { id: `c-${id}`, name: id, type: "audio", sourceType: "upload", mediaId: id, startTime: at * S, duration: long * S, sourceDuration: long * S, trimStart: 0, trimEnd: 0, params: {} };
		at += long;
		return clip;
	});
	return JSON.stringify(project("Again", [scene("s", "Main scene", [], track("t1", "Video", "video", []), [track("t2", "Sound", "audio", clips)], { isMain: true })]));
}
/** At a rate of its own: a sound of another subject that is as large would be taken for one that got another name. */
const sound = (long, hertz = 440) => wav(long, tone(0.3, hertz), 11025);

export default async function (first, check, { steps }) {
	if (!steps) {
		await check("the server of the steps runs", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	const page = await first.another({ project: null });
	const { tab } = page;
	const window = tab.locator("#again");
	/** Opens a project whose clips play files of these lengths, with this bin. */
	const open = async (name, lengths, files) => {
		const id = `${name}-${Date.now().toString(36)}`;
		await steps.make(id, playing(lengths));
		steps.fill(id, files);
		equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
		await page.settle();
	};
	const tile = (name) => tab.locator("#bin .tile", { has: tab.locator(".label", { hasText: name }) }).first();
	const bin = () => tab.locator("#bin .tile[data-key]").evaluateAll((all) => all.filter((one) => !/^(at|into):/.test(one.dataset.key)).map((one) => one.ariaLabel).join("; "));
	const news = (text) => page.until((text) => document.querySelector("#note")?.textContent.includes(text), `"${text}"`, 10000, text);
	/** The lines of the window: the name of each file, and what is said of it. */
	const lines = (parts) => window.locator("li, label").evaluateAll((all, parts) => all.map((one) => parts.map((part) => one.querySelector(part)?.textContent ?? "").join(", ")), parts);
	/** The browser writes down each time the server says no. */
	const expected = () => (page.errors = page.errors.filter((text) => !text.includes("422")));

	await check("a file that is nowhere: its folder is opened from there, it is found, and the others of the folder with it", async () => {
		const [hum, beep, call] = [sound(4), sound(3, 300), sound(3, 500)];
		await open("moved", { hum: 4, beep: 3, call: 3 }, [
			{ id: "hum", name: "hum.wav", kind: "audio", duration: 4, kept: { path: "D:/shoot/hum.wav", bytes: hum.length } },
			{ id: "beep", name: "beep.wav", kind: "audio", duration: 3, kept: { path: "D:/shoot/day 2/beep.wav", bytes: beep.length } },
			{ id: "call", name: "call.wav", kind: "audio", duration: 3, kept: { path: "D:/shoot/call.wav", bytes: call.length } },
		]);
		equal(await bin(), "hum.wav, Missing; beep.wav, Missing; call.wav, Missing", "the bin before");
		steps.away("Moved", { "hum.wav": hum, "day 2/beep.wav": beep, "call.wav": sound(5, 500) });
		await tile("hum.wav").click();
		await window.waitFor();
		equal(await window.locator("p").textContent(), "It is in none of the opened folders. Choose the file, or open its folder.", "what it says");
		await page.look("nowhere");
		await window.locator("button", { hasText: "Open folder" }).click();
		await window.locator("li").waitFor();
		await news("hum.wav is back, and 1 more from its folder");
		equal(await bin(), "call.wav, Missing; hum.wav, 0:04; beep.wav, 0:03", "the bin after it was found");
		equal((await lines([".name", ".side", ".differs"])).join("; "), "call.wav, 5 s, 2 s longer", "the one that is not the same");
		await page.look("others");
		await window.locator("button", { hasText: "Use this one" }).click();
		await window.waitFor({ state: "detached" });
		equal(await bin(), "hum.wav, 0:04; beep.wav, 0:03; call.wav, 0:05", "the bin at the end");
		expected();
	});

	await check("a file of which nobody kept how large it was is found by its name in the folder that was opened", async () => {
		await open("bare", { murmur: 4 }, [{ id: "murmur", name: "murmur.wav", kind: "audio", duration: 4 }]);
		steps.away("Bare", { "murmur.wav": sound(4) });
		await page.press("Open folder", "#bin");
		await tab.locator("#bin .more", { hasText: "Bare" }).waitFor();
		equal(await bin(), "murmur.wav, Missing", "the bin before");
		await tile("murmur.wav").click({ button: "right" });
		await tab.locator("#tile-menu button", { hasText: "Relink…" }).click();
		await news("murmur.wav is back");
		equal(await bin(), "murmur.wav, 0:04", "the bin after");
		equal(await window.count(), 0, "windows");
	});

	await check("two files have its name: the window says what differs, and the person picks", async () => {
		const files = [{ id: "whistle", name: "whistle.wav", kind: "audio", duration: 4, kept: { path: "D:/old/whistle.wav", bytes: 7 } }];
		await open("which", { whistle: 4 }, files);
		steps.away("Which", { "first/whistle.wav": sound(4), "second/whistle.wav": sound(9) });
		await page.press("Open folder", "#bin");
		await tab.locator("#bin .more", { hasText: "Which" }).waitFor();
		await tile("whistle.wav").click();
		await window.waitFor();
		equal(await window.locator("h2").textContent(), "Which one is whistle.wav?", "its title");
		equal((await lines([".side", ".differs"])).sort().join("; "), "4 s, As long, but not the very same file; 9 s, 5 s longer", "the two");
		await page.look("which");
		await page.key("Escape");
		equal(await window.count(), 0, "windows after Escape");
		equal(await bin(), "whistle.wav, Missing", "the bin after Escape");
		await page.pictures("which", "#again", async (say) => {
			await tile("whistle.wav").click();
			await window.waitFor();
			equal(await window.locator("h2").textContent(), say("Which one is whistle.wav?", "Yang mana whistle.wav?"), "its title");
		});
		await tile("whistle.wav").focus();
		await page.key("Enter");
		await window.locator("li", { hasText: "9 s" }).locator("button").click();
		await news("whistle.wav is back");
		equal(await bin(), "whistle.wav, 0:09", "the bin after");
		expected();
	});

	await check("newer versions of a folder: first what would change, then only what is ticked", async () => {
		await open("newer", { take: 4, brief: 4, same: 2 }, [
			{ id: "take", name: "take.wav", kind: "audio", duration: 4, bytes: sound(4), kept: { bytes: sound(4).length } },
			{ id: "brief", name: "brief.wav", kind: "audio", duration: 4, bytes: sound(4), kept: { bytes: sound(4).length } },
			{ id: "same", name: "same.wav", kind: "audio", duration: 2, bytes: sound(2), kept: { bytes: sound(2).length } },
		]);
		steps.away("Renders", { "take.wav": sound(6), "brief.wav": sound(2.5), "same.wav": sound(2), "extra.wav": sound(1) });
		await page.press("Open folder", "#bin");
		const heading = tab.locator("#bin .more", { hasText: "Renders" });
		await heading.waitFor();
		const ask = async (say = (english) => english) => {
			await heading.click({ button: "right" });
			await tab.locator("#tile-menu button", { hasText: say("Newer versions…", "Versi baru…") }).click();
			await window.waitFor();
		};
		await ask();
		equal((await lines([".name", ".side"])).sort().join("; "), "brief.wav, 1.5 s too short for a clip; take.wav, 1 clip, 4 s → 6 s", "what would change");
		equal((await window.locator("label", { has: tab.locator("input:checked") }).allTextContents()).join(), "take.wav1 clip, 4 s → 6 s", "what is ticked");
		equal(await bin(), "take.wav, 0:04; brief.wav, 0:04; same.wav, 0:02", "the bin while it is only looked at");
		await page.look("newer");
		await page.key("Escape");
		await page.pictures("newer", "#again", ask);
		await ask();
		await window.locator("button", { hasText: "Use the newer ones" }).click();
		await news("1 file is the newer one now");
		equal(await bin(), "take.wav, 0:06; brief.wav, 0:04; same.wav, 0:02", "the bin after");
		// The page reads the newer one, and not what it had of the old.
		equal(
			await tab.evaluate(async () => {
				const { media } = await import("./media.js");
				const answer = await fetch(media.get("take").url);
				return (await answer.arrayBuffer()).byteLength;
			}),
			sound(6).length,
			"the bytes behind the address of the file",
		);
		await ask();
		const box = window.locator("label", { hasText: "brief.wav" }).locator("input");
		equal(await window.locator("button.go").isDisabled(), true, "nothing is ticked, so nothing can be taken");
		await box.check();
		await window.locator("button.go").click();
		await page.until(() => [...document.querySelectorAll("#bin .tile")].some((one) => /^brief\.wav, 0:0[23]$/.test(one.ariaLabel)), "the short one", 10000);
		await ask();
		equal(await window.locator("p").textContent(), "The project has all of them as they are here.", "when nothing is newer");
		await page.key("Escape");
	});

	page.noErrors();
	await page.close();
}
