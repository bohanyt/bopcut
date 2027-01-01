// A short with one's own voice, from the first line to the finished file, as one evening of a person: a script of
// thirteen lines goes into its card and is recorded with the keys, one line misread, one said twice, two said again at
// the end, longer and shorter than before, and the page loaded again in the middle; then a clip for each line, an AI that helps with captions, music and a cut, playing,
// and the export. Part of run.mjs (STORY=1), which has the hands.
//   Whoever speaks here hums: each line has a tone of its own, and what was misread other ones. So the finished file
// tells which take it has, where it begins and ends, and that no two sound at once.
import { execFileSync } from "node:child_process";

const S = 120_000;
/** What is said, and for how long, in milliseconds. */
const LINES = [
	["Semua orang di sini pernah ketemu dia.", 1300],
	["Waktu itu hujan, dan jalanan kosong sama sekali.", 2600],
	["Nggak ada yang nanya.", 900],
	["Padahal dia nunggu dari pagi.", 1800],
	["Jadi aku ikut duduk, tanpa bilang apa-apa, sampai hujannya berhenti.", 3200],
	["Terus dia ketawa.", 1100],
	["Katanya baru kali ini ada yang mau nemenin.", 2100],
	["Aku bingung.", 900],
	["Soalnya dari tadi aku cuma numpang berteduh.", 2400],
	["Tapi ya sudah, kita ngobrol.", 1700],
	["Soal kucing.", 1000],
	["Soal kenapa langit di sini warnanya begitu kalau sore.", 2500],
	["Besoknya aku balik lagi.", 1600],
];
const toneOf = (line) => 600 + 70 * line;
const [MISREAD, FIRST_TRY, OLD, LATE] = [2000, 2200, 2400, 2600];
const code = (line) => `A${String(line + 1).padStart(2, "0")}`;
/** The lines with something that goes wrong, and the line before which the page is loaded again. */
const [WRONG, TWICE, RELOADED] = [3, 6, 5];
/** Said again when all are done: the line, for how long now, and the tone it had before. */
const [LONGER, SHORTER] = [[8, 3400, OLD], [1, 1200, LATE]];

/** Runs in the page before anything else: a microphone that hums as high as `hums(hertz)` says. */
function hummer() {
	let now = 600;
	const all = [];
	window.hums = (hertz) => {
		now = hertz;
		for (const one of all) one.frequency.value = hertz;
	};
	const open = async () => {
		const context = new AudioContext();
		await context.resume();
		const voice = new OscillatorNode(context, { frequency: now });
		all.push(voice);
		const out = context.createMediaStreamDestination();
		voice.connect(new GainNode(context, { gain: 0.3 })).connect(out);
		voice.start();
		return out.stream;
	};
	Object.defineProperty(navigator.mediaDevices, "getUserMedia", { value: open });
}
export const prepare = (context) => context.addInitScript(hummer);

/** How strong a tone is in a piece of sound. */
function strength(sound, rate, hertz) {
	const turn = 2 * Math.cos((2 * Math.PI * hertz) / rate);
	let [a, b] = [0, 0];
	for (const one of sound) [a, b] = [one + turn * a - b, a];
	return Math.sqrt(Math.max(0, a * a + b * b - turn * a * b)) / sound.length;
}

export default async function ({ page, at, media, pictures, t, tongue, isOwn, step, press, key, until, becomes, dropFiles, tile, inView, onClip, drag, goTo, secondAt, whole, still, allClips, mainClips, report, span, openTab, exportFilm, split }) {
	let id = "";
	// One script is numbered by the person, and the other one is only sentences: its lines get these numbers by themselves.
	const isNumbered = tongue === "en";
	const script = LINES.map(([text], line) => (isNumbered ? `${code(line)}. ${text}` : text)).join("\n\n");
	const lines = "#script li:not([aria-hidden])";
	const hums = (hertz) => page.evaluate((hertz) => window.hums(hertz), hertz);
	const wait = (long) => page.waitForTimeout(long);
	const is = (phase) =>
		page.locator(`#voice-during[data-phase="${phase}"]:not([hidden])`).waitFor({ timeout: 12000 }).catch(async () => {
			const now = await page.evaluate(() => [document.querySelector("#voice-during")?.dataset.phase, document.querySelector("#voice-during")?.hidden, document.querySelector("#script .record")?.textContent, document.activeElement?.outerHTML.slice(0, 90)].join(" | "));
			throw Error(`the recorder is not at "${phase}": ${now}`);
		});
	const idle = () => until(() => document.querySelector("#voice-during").hidden, null, 12000);
	const due = (line) =>
		until(([lines, line]) => document.querySelectorAll(lines)[line]?.hasAttribute("aria-current"), [lines, line], 8000).catch(async () => {
			throw Error(`line ${code(line)} is not the one that is due but "${await page.locator(`${lines}[aria-current]`).textContent()}"`);
		});
	/** The clips with a voice, in the order of the film. */
	const spoken = async () => (await allClips()).filter(({ params }) => params?.["voice.takes"]).sort((a, b) => a.startTime - b.startTime);
	const button = (en, id) => page.locator("#script, #voice-during").getByRole("button", { name: t(en, id), exact: true }).first();
	/** They follow each other on one track, each under the name of its line: no hole, and no two at once. */
	async function inOrder(count) {
		const all = await spoken();
		const names = all.map(({ name }) => name.split(" · ")[1]);
		if (all.length !== count) throw Error(`${all.length} lines on the timeline, not ${count}: ${all.map(({ name }) => name).join(", ")}`);
		const wanted = LINES.slice(0, count).map((_, line) => code(line));
		if (names.join() !== wanted.join()) throw Error(`the lines on the timeline: ${names.join(" ")}`);
		const tracks = new Set(all.map(({ track }) => track));
		if (tracks.size !== 1) throw Error(`they are on ${tracks.size} tracks: ${all.map(({ name, track }) => `${name} ${track}`).join(", ")}`);
		for (let i = 1; i < all.length; i++) {
			const gap = (all[i].startTime - all[i - 1].startTime - all[i - 1].duration) / S;
			if (gap < -0.001 || gap > 0.1) throw Error(`${gap.toFixed(3)} s between ${names[i - 1]} and ${names[i]}`);
		}
		return all;
	}

	await step("a new project", async () => {
		await page.goto(`${at}/`);
		await page.locator("#new").waitFor();
		await press(t("New project", "Proyek baru"));
		await press(t("Start without a mode", "Mulai tanpa mode"), "dialog.asks");
		await until(() => window.editor?.seat()?.online && window.editor.report(), null, 60000);
		id = new URL(page.url()).searchParams.get("shared");
		return id;
	});
	if (!isOwn) await step("the CapCut style", async () => {
		await page.locator("#head [data-key=gear]").click();
		await press(t("Editor style", "Gaya editor"), "#menu");
		await press("CapCut", "#menu");
		await until(() => JSON.parse(localStorage.getItem("editor.settings") ?? "{}").style === "capcut" && document.querySelector("#menu").hidden);
	});

	await step("the script goes into its card", async () => {
		await page.locator('#bar [data-key="script"]').click();
		const typed = page.locator("#script textarea");
		await page.locator("#script").waitFor({ timeout: 5000 });
		if (!(await typed.isVisible())) await page.locator("#script .edit").first().click();
		await typed.click();
		// As a paste does it: all at once.
		await typed.fill(script);
		await page.locator("#script .go").click();
		await page.locator("#script .record").waitFor({ timeout: 5000 });
		const count = await page.locator(lines).count();
		if (count !== LINES.length) throw Error(`${count} lines in the card`);
	});

	const long = async (line, lasts = LINES[line][1]) => {
		await is("recording");
		await wait(lasts);
		await key("Enter");
		await is("review");
	};
	for (const [line, [text]] of LINES.entries())
		await step(`line ${code(line)}`, async () => {
			if (line === RELOADED) {
				// The rest of it after a break: the page was closed, and the film stands at its beginning.
				await page.evaluate(() => window.editor.seat().settled());
				await page.reload();
				await until(() => window.editor?.seat()?.online && window.editor.report()?.clips > 0, null, 60000);
				if (!(await page.locator("#script").isVisible())) await page.locator('#bar [data-key="script"]').click();
				await page.locator(lines).nth(line).locator("button").first().click();
			}
			await due(line);
			const own = toneOf(line);
			const again = [LONGER, SHORTER].find(([of]) => of === line);
			await hums(line === WRONG ? MISREAD : line === TWICE ? FIRST_TRY : again ? again[2] : own);
			// The button once, and from then on nothing but keys.
			if (line && line !== RELOADED) await key("Enter");
			else await page.locator("#script .record").click();
			if (line === WRONG) {
				await is("recording");
				await wait(900);
				await hums(own);
				await key("Backspace");
				await wait(400);
			}
			await long(line);
			if (line === TWICE) {
				// Listened to, and not good.
				await key("Space");
				await wait(700);
				await hums(own);
				await button("Retake", "Rekam ulang").click();
				await long(line);
			}
			await key("Enter");
			await idle();
			await inOrder(line + 1);
			return `"${text}"`;
		}, { limit: 60000 });

	for (const [how, [line, lasts]] of Object.entries({ longer: LONGER, shorter: SHORTER }))
		await step(`one line said again when all are done, ${how} than before`, async () => {
			const before = await spoken();
			await page.locator(lines).nth(line).locator("button").first().click();
			await due(line);
			await hums(toneOf(line));
			await page.locator("#script .record").click();
			await long(line, lasts);
			await key("Enter");
			await idle();
			const after = await inOrder(LINES.length);
			if (after[line].mediaId === before[line].mediaId) throw Error("the old take still plays");
			if (Math.abs(after[line].duration / S - lasts / 1000) > 0.6) throw Error(`it is ${(after[line].duration / S).toFixed(2)} s long`);
			return after.map(span).join(" ");
		});
	await step("the script is put away", async () => {
		await page.locator('#bar [data-key="script"]').click();
		await page.locator("#script").waitFor({ state: "hidden", timeout: 5000 });
	});
	await step("all of it is there after the page was loaded again", async () => {
		await page.evaluate(() => window.editor.seat().settled());
		await page.reload();
		await until(() => window.editor?.seat()?.online && window.editor.report()?.clips > 0, null, 60000);
		await inOrder(LINES.length);
	});

	const lineAt = async (line) => {
		const one = (await spoken())[line];
		return { from: one.startTime / S, to: (one.startTime + one.duration) / S };
	};
	const end = async () => (await lineAt(LINES.length - 1)).to;
	await step("the footage dropped into the bin", async () => {
		await openTab("Media");
		const { x, y, width, height } = await page.locator("#bin").boundingBox();
		await dropFiles(["street.mp4", "photo.jpg", "song.mp3"].map((name) => `${media}/${name}`), [x + width / 2, y + height * 0.7]);
		await until(() => ["street.mp4", "photo.jpg", "song.mp3"].every((name) => [...document.querySelectorAll("#bin .tile .label")].some(({ textContent }) => textContent === name)), null, 60000);
		await wait(1000);
	}, { limit: 120000 });
	await step("the street goes under the voice, from the first line", async () => {
		await key("Shift+z");
		await wait(500);
		const { x, y } = await tile("street.mp4");
		const voice = await page.evaluate(() => [...document.querySelectorAll("#access button")].map((one) => ({ says: one.ariaLabel, ...one.getBoundingClientRect().toJSON() })).find(({ says }) => / · A01, /.test(says)));
		const to = await secondAt(0.05);
		// The main track lies above the sound.
		await drag([x, y], [to.x + 3, voice.y - 30], { steps: 20 });
		await becomes("the street on the main track", (scene) => scene.tracks.main.elements.length === 1);
		const [street] = await mainClips();
		if (street.startTime > S / 10) throw Error(`it begins at ${span(street)}`);
		await inOrder(LINES.length);
	});
	await step("cut where each line begins", async () => {
		await key("Shift+z");
		await wait(400);
		// Only the street: what was said stays whole.
		await page.mouse.click(...(await onClip("street.mp4")));
		for (let line = 1; line < LINES.length; line++) {
			await goTo((await lineAt(line)).from + 0.02);
			await key(split);
			await becomes(`${line + 1} pieces`, (scene, _, count) => scene.tracks.main.elements.length === count, line + 1);
		}
		await goTo((await end()) - 0.02);
		await key(split);
		const pieces = await mainClips();
		await page.mouse.click(...(await onClip("street.mp4", -1)));
		await key("Delete");
		await becomes("the rest away", (scene, _, count) => scene.tracks.main.elements.length === count, pieces.length - 1);
		await inOrder(LINES.length);
		return `${pieces.length - 1} pieces`;
	});
	await step("a photo over one line", async () => {
		await key("Shift+z");
		await wait(400);
		const { from } = await lineAt(4);
		await goTo(from + 0.02);
		const { x, y } = await tile("photo.jpg");
		const [street] = await inView("street.mp4");
		const to = await secondAt(from);
		await drag([x, y], [to.x + 2, street.y - 14], { steps: 20 });
		await becomes("a photo over the street", (scene) => scene.tracks.overlay.some(({ elements }) => elements.some(({ name }) => name.startsWith("photo"))));
		await goTo(from + 0.5);
		await whole();
		await still("story-photo");
	});

	await step("one line said again under the pictures, and they go along", async () => {
		const [line, lasts] = [2, 2300];
		/** How far each piece of the street begins from its line, and the photo from the line it is for. */
		const apart = async () => {
			const lines = await spoken();
			const photo = (await allClips()).find(({ name }) => name.startsWith("photo"));
			return [...(await mainClips()).map((piece, i) => piece.startTime - lines[i].startTime), photo.startTime - lines[4].startTime].map((ticks) => ticks / S);
		};
		const before = await apart();
		const was = await lineAt(line);
		await page.locator('#bar [data-key="script"]').click();
		await page.locator(lines).nth(line).locator("button").first().click();
		await due(line);
		await hums(toneOf(line));
		await page.locator("#script .record").click();
		await long(line, lasts);
		await key("Enter");
		await idle();
		await inOrder(LINES.length);
		const now = await lineAt(line);
		if (now.to - now.from < was.to - was.from + 0.8) throw Error(`it is not longer: ${(now.to - now.from).toFixed(2)} s`);
		const after = await apart();
		const off = after.map((gap, i) => Math.abs(gap - before[i]));
		if (after.length !== before.length || Math.max(...off) > 0.07) throw Error(`the pictures are off by ${off.map((one) => one.toFixed(2)).join(" ")} s`);
		const pieces = await mainClips();
		const holes = pieces.slice(1).map((piece, i) => (piece.startTime - pieces[i].startTime - pieces[i].duration) / S);
		if (Math.max(...holes.map(Math.abs)) > 0.07) throw Error(`holes between the pictures: ${holes.map((one) => one.toFixed(2)).join(" ")}`);
		await page.locator('#bar [data-key="script"]').click();
		return `${(now.to - now.from - was.to + was.from).toFixed(2)} s longer`;
	});

	// The AI, as a program that got the sentence of "Connect your AI": by the address in it, and the protocol it names.
	let address = "";
	let session = "";
	let calls = 0;
	const ask = async (method, params) => {
		const answer = await fetch(address, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(session && { "mcp-session-id": session }) }, body: JSON.stringify({ jsonrpc: "2.0", ...(method.startsWith("notifications/") ? {} : { id: ++calls }), method, params }) });
		session ||= answer.headers.get("mcp-session-id") ?? "";
		if (answer.status === 202) return null;
		const { result, error } = await answer.json();
		if (error) throw Error(`${method}: ${error.message}`);
		return result;
	};
	const does = async (ops) => {
		const result = await ask("tools/call", { name: "do", arguments: { project: id, ops, one: true } });
		const text = result.content.map((one) => one.text ?? "").join("\n");
		if (result.isError) throw Error(`the AI is refused: ${text.slice(0, 500)}`);
		return text;
	};
	await step("an AI is connected with what the window says", async () => {
		await page.locator("#head").getByRole("button", { name: new RegExp(t("Connect your AI", "Hubungkan AI kamu")) }).click();
		const card = page.locator("dialog[open]").filter({ hasText: "/agent" });
		await card.waitFor({ timeout: 5000 });
		const words = await card.innerText();
		const guide = /http:\/\/127\.0\.0\.1:\d+\/agent(?=\s|$|\.)/m.exec(words)?.[0];
		if (!guide) throw Error(`no address in it: ${words.slice(0, 300)}`);
		await key("Escape");
		const told = await (await fetch(guide)).json();
		if (!told.ok) throw Error(`the guide says ${JSON.stringify(told).slice(0, 200)}`);
		address = `${guide}/mcp`;
		await ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "helper", version: "1" } });
		await ask("notifications/initialized", {});
		const { tools } = await ask("tools/list", {});
		await until(() => /helper/.test(document.querySelector("#head").innerText + [...document.querySelectorAll("#head button")].map((one) => one.ariaLabel).join(" ")), null, 8000);
		return `${tools.length} tools`;
	});
	await step("the AI writes the captions", async () => {
		const words = (await spoken()).flatMap((clip, line) => {
			const all = LINES[line][0].split(" ");
			const each = clip.duration / S / all.length;
			return all.map((word, i) => [word, Number((clip.startTime / S + i * each).toFixed(3)), Number((clip.startTime / S + (i + 1) * each - 0.01).toFixed(3))]);
		});
		const said = await does([{ do: "text.caption", timeline: true, words, count: 4 }]);
		await becomes("captions in the page", (_, clips) => clips.filter(({ caption }) => caption).length > 13);
		const text = (await allClips()).filter(({ caption }) => caption).sort((a, b) => a.startTime - b.startTime).map(({ params }) => params.content).join(" ");
		const wanted = LINES.map(([text]) => text).join(" ");
		if (text.replace(/\s+/g, " ") !== wanted) throw Error(`the captions say: ${text.slice(0, 400)}`);
		return said.split("\n")[0].slice(0, 200);
	});
	await step("the AI puts music under it, lower where somebody speaks", async () => {
		const all = await spoken();
		const { files } = await (await fetch(`${at}/media/${id}`)).json();
		const { id: song } = files.find(({ name }) => name === "song.mp3");
		const last = Number((await end()).toFixed(3));
		await does([
			{ do: "place", media: song, start: 0, duration: last, id: "song", track: "new" },
			{ do: "sound.set", clip: "song", volume: -20, fadeOut: 1 },
			{ do: "sound.duck", clip: "song", speech: all.map((one) => [Number((one.startTime / S).toFixed(3)), Number(((one.startTime + one.duration) / S).toFixed(3))]), amount: -12 },
		]);
		await becomes("music in the page", (_, clips, song) => clips.some(({ mediaId }) => mediaId === song), song);
	});
	await step("the AI cuts a piece of the street in two and comes closer", async () => {
		const piece = (await mainClips())[1];
		const middle = Number(((piece.startTime + piece.duration / 2) / S).toFixed(3));
		await does([{ do: "split", clip: piece.id, at: middle }, { do: "animation.zoom", clip: piece.id, slow: true, amount: 120 }]);
		await becomes("one more piece", (scene, _, count) => scene.tracks.main.elements.length === count, LINES.length + 1);
		await inOrder(LINES.length);
	});
	await step("one undo takes the last thing of the AI back, and it is done again", async () => {
		await page.mouse.click(...(await onClip("street.mp4")));
		await key("Control+z");
		await becomes("the cut away", (scene, _, count) => scene.tracks.main.elements.length === count, LINES.length);
		await key("Control+Shift+z");
		await becomes("the cut again", (scene, _, count) => scene.tracks.main.elements.length === count, LINES.length + 1);
	});

	await step("it plays from the beginning", async () => {
		await key("Shift+z");
		await wait(400);
		await goTo(0);
		await whole();
		await key("Space");
		await until(() => window.editor.report().playing && window.editor.report().playhead > 60_000);
		const { playhead } = await report();
		const began = Date.now();
		await wait(6000);
		const speed = ((await report()).playhead - playhead) / S / ((Date.now() - began) / 1000);
		await key("Space");
		await until(() => !window.editor.report().playing);
		await whole();
		await still("story-plays");
		// A program draws here in place of a graphics card, and the clock waits for it, as it does in the first hour.
		if (speed < 0.7 || speed > 1.05) throw Error(`at ${speed.toFixed(2)} of its speed`);
		return `at ${speed.toFixed(2)} of its speed`;
	});

	// There is no graphics card here: all of it small, and a few seconds as large as it is meant to be.
	const small = await exportFilm("540p");
	await step("the file has each line in its place, as it was said last", async () => {
		if (!small) throw Error("there is no file");
		const rate = 16000;
		const bytes = execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-i", small, "-vn", "-ac", "1", "-ar", String(rate), "-f", "f32le", "-"], { maxBuffer: 1 << 28 });
		const sound = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length - (bytes.length % 4)));
		const tones = [...LINES.map((_, line) => toneOf(line)), MISREAD, FIRST_TRY, OLD, LATE];
		const wrong = [];
		for (const [line, clip] of (await spoken()).entries()) {
			const [from, to] = [clip.startTime / S, (clip.startTime + clip.duration) / S];
			// At its beginning, in its middle and at its end.
			for (const second of [from + 0.2, (from + to) / 2, to - 0.2]) {
				const piece = sound.subarray(Math.round((second - 0.06) * rate), Math.round((second + 0.06) * rate));
				const all = tones.map((hertz) => [hertz, strength(piece, rate, hertz)]).sort((a, b) => b[1] - a[1]);
				if (all[0][0] !== toneOf(line)) wrong.push(`${code(line)} at ${second.toFixed(2)} s has ${all[0][0]} Hz, not ${toneOf(line)}`);
				else if (all[1][1] > all[0][1] / 4) wrong.push(`${code(line)} at ${second.toFixed(2)} s has ${all[1][0]} Hz in it too`);
			}
		}
		if (wrong.length) throw Error(wrong.join("; "));
	});
	await step("a part is marked for the large one", async () => {
		await goTo(1);
		await key("i");
		await goTo(4);
		await key("o");
		await wait(300);
		return tongue;
	});
	const large = await exportFilm("1080p", "marks");
	await step("1080 lines, and as long as the part", async () => {
		if (!large) throw Error("there is no file");
		const { format, streams } = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_format", "-show_streams", "-of", "json", large], { encoding: "utf8" }));
		const video = streams.find(({ codec_type: type }) => type === "video");
		if (Math.min(video.width, video.height) !== 1080) throw Error(`${video.width} x ${video.height}`);
		if (Math.abs(Number(format.duration) - 3) > 0.5) throw Error(`${format.duration} s`);
		execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-y", "-i", large, "-vf", "fps=2,scale=480:-2,tile=3x2", "-frames:v", "1", `${pictures}/story-large.jpg`]);
		return `${video.width} x ${video.height}, ${Number(format.duration).toFixed(2)} s, ${video.codec_name}`;
	});
}
