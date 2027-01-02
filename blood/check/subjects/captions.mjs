// The text tools by hand: templates, styles of captions, animation, important words, writing systems, and Keep and Reject.
import { equal } from "../lib/checks.mjs";
import { FILM } from "../lib/page.mjs";
import { SAMPLE, TEXT, clip, simple, sound, track, video } from "../lib/project.mjs";

export const seconds = 360;

const TICKS = 120;
const TALK = simple(
	[clip("c1", "Talk", video("m1"), 0, 6000)],
	[
		track("t1", "Captions", "text", [
			clip("k1", "Hello friends.", TEXT, 0, 2000, {
				captionOf: "c1",
				params: { content: "Hello friends." },
				caption: { words: [{ text: "Hello", start: 0, end: 0.5 }, { text: "friends.", start: 0.5, end: 1 }] },
			}),
		]),
		track("t2", "Texts", "text", [clip("x1", "Line", TEXT, 3000, 2000, { params: { content: "Line" } })]),
	],
);

/** The same caption, whose words show from the first on. */
const SAID = structuredClone(TALK);
Object.assign(SAID.scenes[0].tracks.overlay[0].elements[0], { trimStart: 0, trimEnd: 0 });

/** Two recordings that take turns, and captions of both on one track. */
const said = (id, name, of, start) => clip(id, name, TEXT, start, 1000, { captionOf: of, trimStart: 0, trimEnd: 0, caption: { words: name.split(" ").map((text, i) => ({ text, start: i * 0.5, end: i * 0.5 + 0.5 })), approximate: false }, params: { content: name } });
const DIALOG = simple(
	[clip("c", "opening.webm", video("v1"), 0, 8000)],
	[track("t", "Captions", "text", [said("d1", "Satu dua", "n1", 0), said("d2", "Tiga empat", "n2", 1500), said("d3", "Lima enam", "n1", 3000)])],
	[track("a1", "First", "audio", [clip("n1", "one.wav", sound("a1"), 0, 8000)]), track("a2", "Second", "audio", [clip("n2", "two.wav", sound("a2"), 0, 8000)])],
);

const STYLES = [
	["Bold", (p) => p["caption.activeEnabled"] === true || p.fontWeight === "bold"],
	["Outline", (p) => p.fontFamily === "Anton" && p["stroke.inner.width"] > 0 && p["stroke.outer.width"] > p["stroke.inner.width"]],
	["Box", (p) => p.fontFamily === "Poppins" && p["background.enabled"] === true],
	["Keyword", (p) => typeof p["caption.highlightColor"] === "string"],
	["Pop", (p) => p.fontFamily === "Luckiest Guy" && p["caption.reveal"] === true],
	["Title", (p) => p.fontFamily === "Bebas Neue" && p.textCase === "upper"],
];

export default async function (page, check, { steps }) {
	const { tab } = page;
	const note = () => tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
	const project = () => tab.evaluate(() => JSON.parse(editor.projectText()));
	const texts = async () => (await project()).scenes[0].tracks.overlay.flatMap((row) => row.elements);
	const caption = async (id) => (await texts()).find((one) => one.id === id);
	const textClip = async (id) => (await texts()).find((one) => one.id === id);
	const select = async (name) => {
		const box = await page.clip(name);
		await page.click(box.x + box.width / 2, box.y + box.height / 2);
	};
	const unfoldBin = async () => {
		const more = tab.locator('#bin button[data-key="more"]');
		if (await more.count()) {
			if ((await more.getAttribute("aria-expanded")) !== "true") await more.click();
			await page.wait(150);
		}
	};
	const innerLine = async (compoundId, field) =>
		tab.evaluate(
			([compoundId, field]) => {
				const p = JSON.parse(editor.projectText());
				const outer = [...p.scenes[0].tracks.overlay, p.scenes[0].tracks.main]
					.flatMap((row) => row.elements)
					.find((c) => c.id === compoundId);
				const scene = p.scenes.find((s) => s.id === outer?.sceneId);
				const inner = scene?.tracks?.overlay?.flatMap((row) => row.elements).find((c) => c.id === `${compoundId}.${field}`);
				return inner?.params?.content ?? "";
			},
			[compoundId, field],
		);
	await check("a template is put in from its tile, and its words are changed", async () => {
		await page.openProject(SAMPLE);
		await page.seek(1000);
		await page.press("Text", "#tabs");
		await unfoldBin();
		await tab.locator('#bin button[data-key="template:margin-name"]').click();
		await page.wait(400);
		const placed = (await texts()).find((one) => one.type === "compound");
		if (!placed) throw Error(`no compound (${await note()})`);
		const { id, name, startTime } = placed;
		equal(startTime, 1000 * TICKS, "where it starts");
		const before = await innerLine(id, "title");
		equal(before, "Full name", "its words before");
		const box = await page.clip(name);
		await tab.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
		await page.settle();
		equal((await page.report()).path, 2, "inside the template");
		await select("title");
		await tab.locator("#settings textarea").fill("Rina Wijaya");
		await page.click(600, FILM);
		await page.press("Back to Main scene");
		await page.settle();
		equal(await innerLine(id, "title"), "Rina Wijaya", `the words (${await note()})`);
		await page.key("Control+z");
		equal(await innerLine(id, "title"), before, "the words after undo");
	});

	await check("typewriter, fade and slide animate a text in and out, with length and none", async () => {
		await page.openProject(TALK);
		await page.seek(4000);
		await page.press("Text", "#tabs");
		await select("Line");
		const pick = async (which, value) => {
			await tab.locator(`#settings select[aria-label="${which}"]`).evaluate((sel, value) => {
				sel.value = value;
				sel.dispatchEvent(new Event("change", { bubbles: true }));
			}, value);
			await page.wait();
		};
		await pick("In", "typewriter");
		await pick("Out", "fade");
		equal((await textClip("x1")).params["animation.in"], "typewriter", "in");
		equal((await textClip("x1")).params["animation.out"], "fade", "out");
		// A bar after the last letter while it is typed.
		await page.seek(3500);
		await page.press("Animation", "#title");
		const cursor = tab.getByRole("switch", { name: "Typing cursor" });
		await cursor.click();
		await page.wait();
		equal((await textClip("x1")).params.typewriterCaret, true, `the typing cursor (${await note()})`);
		await cursor.scrollIntoViewIfNeeded();
		await page.look("typing-cursor");
		await page.key("Control+z");
		equal((await textClip("x1")).params.typewriterCaret, undefined, "the typing cursor after undo");
		const slide = (await tab.locator('#settings select[aria-label="In"] option[value="push"]').count()) ? "push" : "letters";
		await pick("In", slide);
		await pick("Out", "letters");
		await page.press("Animation", "#title");
		const duration = tab.locator('#settings input[role="spinbutton"][aria-label="In duration"]');
		await duration.waitFor({ state: "visible", timeout: 8000 });
		await duration.fill("1.2");
		await tab.keyboard.press("Enter");
		await page.wait();
		const dur = (await textClip("x1")).params["animation.inDuration"];
		if (!(dur > 1.1 && dur < 1.3)) throw Error(`in duration is ${dur}`);
		await page.press("Text", "#tabs");
		await pick("In", "none");
		await pick("Out", "none");
		equal((await textClip("x1")).params["animation.in"] ?? "none", "none", "in off");
		await page.key("Control+z");
	});

	await check("each caption style changes how every caption looks", async () => {
		await page.openProject(TALK);
		await select("Hello friends.");
		for (const [name, ok] of STYLES) {
			await tab.locator(`#settings .sample[data-key="style:${name}"]`).click();
			await page.wait();
			const params = (await caption("k1")).params;
			if (!ok(params)) throw Error(`${name} did not apply (${JSON.stringify(params).slice(0, 120)}) (${await note()})`);
			await page.key("Control+z");
		}
		await page.look("caption-styles");
	});

	if (!steps) {
		await check("Keep and Reject need the server of the steps", () => {
			throw Error("CORE_WASM is not set");
		});
	} else {
		const id = `cards-${Date.now().toString(36)}`;
		const words = () =>
			tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.overlay[0].elements.find(({ id }) => id === "c7").params.content ?? "");
		const heard = (text) =>
			page.until((text) => (document.querySelector('#head [data-key="waiting"]')?.textContent ?? "") === text, `the header to say "${text}"`, 8000, text);
		const card = tab.locator("#waiting");
		// The page shows an answer before the server has it: until then the clip still waits for the person.
		const propose = async (text, note) => {
			const until = Date.now() + 8000;
			for (;;) {
				try {
					return await steps.edit(id, [
						{ do: "text", clip: "c7", text },
						{ do: "review.note", text: note, clip: "c7", review: true },
					]);
				} catch (wrong) {
					if (!/is staged/.test(wrong.message) || Date.now() > until) throw wrong;
					await new Promise((done) => setTimeout(done, 100));
				}
			}
		};
		await check("Keep and Reject in the list of notes undo once each", async () => {
			await steps.make(id, JSON.stringify(SAMPLE));
			equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
			await page.settle();
			const before = await words();
			await propose("KEEP ME", "Keep this sticker");
			await heard("1 edit to check");
			await page.press("1 edit to check", "#head");
			await card.locator("li").getByText("Keep", { exact: true }).click();
			await heard("");
			equal(await words(), "KEEP ME", "after Keep");
			await page.key("Control+z");
			await heard("1 edit to check");
			equal(await words(), "KEEP ME", "the words after undo of Keep");
			await page.press("1 edit to check", "#head");
			await card.locator("li").getByText("Reject", { exact: true }).click();
			await heard("");
			equal(await words(), before, "after Reject clears the kept try");
			await propose("DROP ME", "Drop this sticker");
			await heard("1 edit to check");
			await page.press("1 edit to check", "#head");
			await card.locator("li").getByText("Reject", { exact: true }).click();
			await heard("");
			equal(await words(), before, "after Reject");
			await page.key("Control+z");
			equal(await words(), "DROP ME", "after undo of Reject");
		});
	}

	await check("a caption word is marked, coloured, sized, and unmarked", async () => {
		await page.openProject(TALK);
		await page.seek(500);
		await page.press("Text", "#tabs");
		await select("Hello friends.");
		await page.press("friends.", "#settings");
		let words = (await caption("k1")).caption.words;
		equal(words[1].highlight, true, "marked");
		await page.press("More settings", "#settings");
		const colours = tab.locator('#settings input[type="color"]');
		await colours.nth(1).evaluate((el) => {
			el.value = "#ff0088";
			el.dispatchEvent(new Event("input", { bubbles: true }));
			el.dispatchEvent(new Event("change", { bubbles: true }));
		});
		await tab.locator('#settings input[role="spinbutton"][aria-label="Size of important words"]').first().evaluate((el) => {
			el.value = "150";
			el.dispatchEvent(new Event("focusout", { bubbles: true }));
		});
		await page.wait();
		equal((await caption("k1")).params["caption.highlightColor"], "#ff0088", "colour");
		const scale = (await caption("k1")).params["caption.highlightScale"];
		if (!(scale > 1.4 && scale < 1.6)) throw Error(`size is ${scale}`);
		await page.press("friends.", "#settings");
		equal(!!(await caption("k1")).caption.words[1].highlight, false, "unmarked");
		await page.key("Control+z");
	});

	await check("Cutting a caption alone gives each half of a caption its own words, and one step back joins them", async () => {
		await page.openProject(SAID);
		await page.seek(500);
		await select("Hello friends.");
		await page.key("w");
		const halves = async () => (await texts()).filter(({ caption }) => caption).map(({ startTime, duration, params, caption }) => `${startTime / TICKS}+${duration / TICKS} ${params.content} (${caption.words.map(({ text }) => text).join()})`).join(" | ");
		equal(await halves(), "0+500 Hello (Hello) | 500+1500 friends. (friends.)", `the halves (${await note()})`);
		await page.key("Control+z");
		equal(await halves(), "0+2000 Hello friends. (Hello,friends.)", "after undo");
	});

	await check("one of two speakers gets an own look by a press, for all that they say, and a step back takes it away", async () => {
		await page.openProject(DIALOG);
		await select("Satu dua");
		const own = tab.locator('#settings button[data-key="apart"]');
		equal((await own.textContent()).trim(), "Give this speaker an own look", "the button");
		await own.click();
		await page.wait();
		const rows = async () => (await project()).scenes[0].tracks.overlay.map(({ elements }) => elements.map(({ id, params }) => `${id}${params["background.enabled"] ? " in a box" : ""}`).join(", ")).join(" | ");
		equal(await rows(), "d1, d3 | d2", `the tracks (${await note()})`);
		await tab.locator('#settings .sample[data-key="style:Box"]').click();
		await page.wait();
		equal(await rows(), "d1 in a box, d3 in a box | d2", "with a style on it");
		await page.key("Control+z");
		await page.key("Control+z");
		equal(await rows(), "d1, d2, d3", "after two steps back");
	});

	await check("a style that is saved from a caption is the one the captions wear", async () => {
		await page.openProject(TALK);
		await select("Hello friends.");
		await tab.locator('#settings .sample[data-key="style:Box"]').click();
		await page.wait();
		const field = tab.locator('#settings input[aria-label="Save style as"]').first();
		await field.fill("Punyaku");
		await field.press("Enter");
		await page.wait();
		equal((await caption("k1")).params["text.style"], "Punyaku", `its style (${await note()})`);
		await page.key("Control+z");
		equal((await caption("k1")).params["text.style"], "Box", "its style after undo");
	});

	await check("Hindi, Arabic and emoji show as typed after the project opens again", async () => {
		const lines = ["नमस्ते दुनिया", "مرحبا بالعالم", "Hello 👋🎬"];
		const clips = lines.map((name, i) => clip(`t${i}`, name.slice(0, 12), TEXT, i * 2500, 2000, { params: { content: name } }));
		await page.openProject(simple([], [track("tx", "Scripts", "text", clips)]));
		for (const words of lines) {
			const box = await page.clip(words.slice(0, 12));
			await page.click(box.x + box.width / 2, box.y + box.height / 2);
			const area = tab.locator("#settings textarea");
			equal(await area.inputValue(), words, "in the field");
		}
		const saved = await tab.evaluate(() => editor.projectText());
		await tab.reload();
		await page.until(() => window.editor?.stats.drawn > 0 && editor.report(), "the first frame", 20000);
		await page.prepare();
		await tab.evaluate((text) => editor.openProject(text), saved);
		await page.settle();
		for (let i = 0; i < lines.length; i++) {
			const one = await textClip(`t${i}`);
			equal(one.params.content, lines[i], `line ${i}`);
		}
		await page.look("scripts");
	});
}
