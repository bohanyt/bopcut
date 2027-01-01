// A voice that nobody has a word of: the page hears where it rests. Its pauses are counted and cut on one press, and music
// makes way for it. Nobody who speaks softly, seldom, on another audio track or into a second microphone is cut off.
import { equal } from "../lib/checks.mjs";
import { project, scene, TEXT, track } from "../lib/project.mjs";
import { wav } from "../lib/sounds.mjs";

export const seconds = 150;

const S = 120_000;
/** When somebody is heard in the voice, in seconds: it rests for 1, for 0.5 and for 1.5. */
const HEARD = [[0, 2], [3, 4], [4.5, 6], [7.5, 9]];
const voice = (t) => (HEARD.some(([from, to]) => t >= from && t < to) ? 0.3 * Math.sin(t * 300 * 2 * Math.PI) : 0.0004 * Math.sin(t * 900));
const song = (t) => 0.2 * Math.sin(t * 220 * 2 * Math.PI);
const clip = (id, name, what, at, seconds) => ({ id, name, ...what, startTime: at * S, duration: seconds * S, trimStart: 0, trimEnd: 0, params: {}, ...(what.mediaId && { sourceDuration: seconds * S }) });
const sound = (mediaId) => ({ type: "audio", sourceType: "upload", mediaId });
// The title stands in the last rest.
const MADE = project("Rests", [
	scene("s", "Main scene", [track("t0", "Words", "text", [clip("title", "Title", TEXT, 6.3, 0.9)])], track("t1", "Video", "video", []), [track("t2", "Voice", "audio", [clip("voice", "Voice", sound("a1"), 0, 9)]), track("t3", "Song", "audio", [clip("song", "Song", sound("a2"), 0, 12)])], { isMain: true }),
]);

export default async function (first, check) {
	const sounds = [["a1", "voice.wav", 9, voice], ["a2", "song.wav", 12, song]].map(([id, name, seconds, hears]) => ({ id, name, what: "sound", seconds, bytes: wav(seconds, hears).toString("base64") }));
	/** Files with `bytes` are WAV, `make` names one that is made in the page. */
	const open = (page, made = MADE, files = sounds) =>
		page.tab.evaluate(
			async ([made, files]) => {
				const list = madeUpFiles(files.map(({ bytes, make, ...file }) => file));
				for (const [i, { bytes, make }] of files.entries()) {
					if (bytes || make) list[i].url = URL.createObjectURL(make ? await window[make]() : await (await fetch(`data:audio/wav;base64,${bytes}`)).blob());
				}
				await editor.openProject(made, list);
			},
			[JSON.stringify(made), files],
		);
	const heard = (id, seconds, hears) => ({ id, name: `${id}.wav`, what: "sound", seconds, bytes: wav(seconds, hears).toString("base64") });
	const clipsOf = async (page) => {
		const { overlay, audio } = JSON.parse(await page.tab.evaluate(() => editor.projectText())).scenes[0].tracks;
		const all = [...overlay, ...audio].flatMap((row) => row.elements);
		return { voice: all.filter((one) => one.mediaId === "a1").sort((a, b) => a.startTime - b.startTime), song: all.filter((one) => one.mediaId === "a2"), title: all.filter((one) => one.type === "text") };
	};
	const { tab } = first;
	const ready = (page) => page.until(() => !!document.querySelector("#pauses .go:not(:disabled)"), "the count of the pauses", 20000);
	const line = (page) => page.tab.evaluate(() => document.querySelector("#pauses [role=status]").textContent);
	const note = () => tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
	const tool = async (name, key) => {
		const box = await first.clip(name);
		await first.click(box.x + box.width / 2, box.y + 8);
		await first.wait(300);
		const fold = tab.locator('#settings [data-key="moments"]');
		if ((await fold.getAttribute("aria-expanded")) === "false") await fold.click();
		await tab.locator(`#settings [data-key="moments tool:${key}"]`).click({ timeout: 5000 });
	};
	await first.setStyle("plain", "id");
	await open(first);
	await first.settle();

	await check("the pauses of a voice without words are counted first, and nothing is cut yet", async () => {
		const before = JSON.stringify(await clipsOf(first));
		await tool("Voice", "tighten");
		await ready(first);
		await first.look("counted");
		const said = await line(first);
		if (!/^3 jeda, hemat 2,[0-5] dtk$/.test(said)) throw Error(`it says "${said}"`);
		equal(await tab.textContent("#pauses .also"), "Ikut hilang: 1 klip di dalam jeda", "what goes with them");
		await tab.locator("#pauses-shortest").fill("1.2");
		const fewer = await line(first);
		if (!/^1 jeda, hemat 1,[1-4] dtk$/.test(fewer)) throw Error(`longer than 1.2 s it says "${fewer}"`);
		await tab.locator("#pauses-shortest").fill("2");
		equal(await line(first), "Tidak ada jeda sepanjang itu.", "longer than 2 s");
		equal(await tab.locator("#pauses .go").isDisabled(), true, "nothing to press then");
		await tab.locator("#pauses-shortest").fill("0.4");
		equal(JSON.stringify(await clipsOf(first)), before, "the clips");
		return said;
	});
	await check("one press cuts them, the song plays on, and it says what it did", async () => {
		await tab.locator("#pauses .go").click();
		await first.until(() => !document.querySelector("#pauses"), "the card to go");
		await first.settle();
		const said = await note();
		if (!/^3 jeda dipotong, 2,[0-5] dtk lebih pendek$/.test(said)) throw Error(`it says "${said}"`);
		await first.look("cut");
		const now = await clipsOf(first);
		equal([now.voice.length, now.song.length, now.title.length].join(), "4,1,0", "parts of the voice, of the song, and titles");
		equal(now.song[0].duration, 12 * S, "how long the song is");
		for (let i = 1; i < 4; i++) equal(now.voice[i].startTime, now.voice[i - 1].startTime + now.voice[i - 1].duration, `where part ${i + 1} begins`);
		await first.key("Control+z");
		const back = await clipsOf(first);
		equal([back.voice.length, back.title.length].join(), "1,1", "after one undo");
		return said;
	});
	await check("the keys change it, and Escape leaves everything as it was", async () => {
		await tool("Voice", "tighten");
		await ready(first);
		await tab.keyboard.press("ArrowRight");
		equal(await tab.textContent("#pauses output"), "0,5 dtk", "after an arrow key");
		await tab.keyboard.press("ArrowLeft");
		await tab.keyboard.press("Escape");
		await first.until(() => !document.querySelector("#pauses"), "the card to go");
		equal((await clipsOf(first)).voice.length, 1, "parts of the voice");
	});
	await check("a song gets quieter while the voice is heard, and it says so", async () => {
		await tool("Song", "duck");
		await first.until(() => /-duck-/.test(editor.projectText()), "the keys of the volume", 20000);
		await first.settle();
		equal(await note(), "Sekarang lebih pelan saat ada yang bicara. Dianggap suara orang: Voice", "what it says");
		const { keys } = (await clipsOf(first)).song[0].animations.volume;
		const at = (second) => {
			const [before, after] = [keys.findLast(({ time }) => time <= second * S), keys.find(({ time }) => time >= second * S)];
			return before && after && Math.abs(before.value - after.value) < 0.01 ? before.value : NaN;
		};
		// Half a second between two words is too short to come back.
		equal([1, 3.5, 5, 8].map(at).join(), "-12,-12,-12,-12", "dB while the voice is heard");
		equal(keys.at(-1).value, 0, "dB after it");
		if (!keys.some(({ time, value }) => value === 0 && time > 6 * S && time < 7.5 * S)) throw Error(`it stays down in the long rest: ${JSON.stringify(keys.map(({ time, value }) => [time / S, value]))}`);
		await first.look("quieter");
		await first.key("Control+z");
		equal((await clipsOf(first)).song[0].animations?.volume, undefined, "the keys after undo");
		return `${keys.length} keys`;
	});
	await check("where nobody speaks it says that in the language of the page", async () => {
		await tool("Voice", "duck");
		await first.until(() => document.querySelector("#note")?.textContent.startsWith("Tidak ada yang bicara"), "the reason", 20000);
		equal(await note(), "Tidak ada yang bicara di sini, jadi tidak ada yang berubah.", "what it says");
	});
	/** One voice by itself, with `more` beside it. */
	const alone = (one, more = [], main = []) => project("Alone", [scene("s", "Main scene", [], track("t1", "Video", "video", main), [one, ...more].map((clip, i) => track(`a${i}`, clip.name, "audio", [clip])), { isMain: true })]);
	const rowOf = async (media) => JSON.parse(await tab.evaluate(() => editor.projectText())).scenes[0].tracks.audio.flatMap((row) => row.elements).filter((one) => one.mediaId === media).sort((a, b) => a.startTime - b.startTime);
	/** Presses, cuts, and answers what the card said and which seconds of the file are left. */
	const cut = async (name, media) => {
		await tool(name, "tighten");
		await ready(first);
		const said = await line(first);
		await tab.locator("#pauses .go").click();
		await first.until(() => !document.querySelector("#pauses"), "the card to go");
		await first.settle();
		return { said, left: (await rowOf(media)).map(({ trimStart, duration }) => [trimStart / S, (trimStart + duration) / S]) };
	};
	const keeps = (left, parts) => {
		for (const [from, to] of parts) if (!left.some(([a, b]) => a <= from + 0.01 && b >= to - 0.01)) throw Error(`what is said from ${from} to ${to} s is cut: ${JSON.stringify(left)} is left`);
	};
	/** The noise of a room, and who speaks when and how loud, `[from, to, level]`. */
	const room = (high, parts) => (t) => {
		const part = parts.find(([from, to]) => t >= from && t < to);
		const noise = Math.sin(t * 91234.567) * 43758.5453;
		return high * 2 * (noise - Math.floor(noise) - 0.5) + (part ? part[2] * Math.sin(t * 300 * 2 * Math.PI) * (0.7 + 0.3 * Math.sin(t * 25)) : 0);
	};
	await check("a second person who is 20 dB softer, over the noise of a room, is not cut", async () => {
		const said = [[0, 2, 0.45], [3, 4.5, 0.045], [5.5, 7, 0.45], [8, 9, 0.045]];
		await open(first, alone(clip("both", "Both", sound("b1"), 0, 9)), [heard("b1", 9, room(0.017, said))]);
		const got = await cut("Both", "b1");
		keeps(got.left, said);
		equal(got.left.length, 4, "parts");
		return got.said;
	});
	await check("nor is somebody who says two words in half a minute", async () => {
		const said = [[10, 10.6, 0.06], [20, 21, 0.1]];
		await open(first, alone(clip("rare", "Rare", sound("r1"), 0, 30)), [heard("r1", 30, room(0.001, said))]);
		const got = await cut("Rare", "r1");
		keeps(got.left, said);
		const long = got.left.reduce((sum, [from, to]) => sum + to - from, 0);
		if (long > 13) throw Error(`${long} s are left`);
		return got.said;
	});
	await check("a clip that plays the second audio track of its file goes by that one", async () => {
		await tab.evaluate(
			([bytes, other]) => {
				window.twoTracks = async () => {
					const { AudioBufferSource, BufferTarget, Mp4OutputFormat, Output } = await import("mediabunny");
					const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
					const sources = [bytes, other].map(() => new AudioBufferSource({ codec: "pcm-s16" }));
					for (const source of sources) output.addAudioTrack(source);
					await output.start();
					const context = new OfflineAudioContext(1, 1, 16000);
					for (const [i, one] of [bytes, other].entries()) await sources[i].add(await context.decodeAudioData(await (await fetch(`data:audio/wav;base64,${one}`)).arrayBuffer()));
					await output.finalize();
					return new Blob([output.target.buffer], { type: "audio/mp4" });
				};
			},
			[wav(9, song).toString("base64"), sounds[0].bytes],
		);
		const made = alone({ ...clip("mic", "Mic", sound("m1"), 0, 9), params: { "sound.track": 1 } }, [clip("song", "Song", sound("a2"), 0, 12)]);
		const files = [{ id: "m1", name: "stream.mp4", what: "sound", seconds: 9, make: "twoTracks" }, sounds[1]];
		await open(first, made, files);
		const got = await cut("Mic", "m1");
		if (!got.said.startsWith("3 jeda")) throw Error(`it says "${got.said}"`);
		keeps(got.left, HEARD);
		await open(first, made, files);
		await tool("Song", "duck");
		await first.until(() => /-duck-/.test(editor.projectText()), "the keys of the volume", 20000);
		return got.said;
	});
	await check("a sound that can't be read to its end is not taken for silence", async () => {
		await open(first);
		await tab.evaluate(async () => {
			const { AudioSampleSink } = await import("mediabunny");
			const samples = AudioSampleSink.prototype.samples;
			window.readAgain = () => (AudioSampleSink.prototype.samples = samples);
			AudioSampleSink.prototype.samples = async function* () {
				throw new TypeError("Failed to fetch");
			};
		});
		try {
			await tool("Voice", "tighten");
			await first.until(() => document.querySelector("#pauses [role=status]")?.textContent === "Sebagian suara ini tidak terbaca. Coba lagi.", "why nothing is cut", 20000);
			equal(await tab.locator("#pauses .go").isDisabled(), true, "nothing to press then");
			await tab.keyboard.press("Escape");
			await first.until(() => !document.querySelector("#pauses"), "the card to go");
			equal((await clipsOf(first)).voice.length, 1, "parts of the voice");
		} finally {
			await tab.evaluate(() => window.readAgain());
		}
	});
	await check("a video without a sound holds neither of the two back", async () => {
		await tab.evaluate(() => {
			window.silentFilm = async () => {
				const canvas = Object.assign(document.createElement("canvas"), { width: 64, height: 36 });
				const ink = canvas.getContext("2d");
				const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: "video/webm;codecs=vp8" });
				const parts = [];
				recorder.ondataavailable = ({ data }) => parts.push(data);
				const stopped = new Promise((done) => (recorder.onstop = done));
				recorder.start();
				for (let i = 0; i < 40; i++) {
					ink.fillStyle = `hsl(${i * 9} 60% 40%)`;
					ink.fillRect(0, 0, 64, 36);
					await new Promise((done) => setTimeout(done, 33));
				}
				recorder.stop();
				await stopped;
				return new Blob(parts, { type: "video/webm" });
			};
		});
		const made = alone(clip("voice", "Voice", sound("a1"), 0, 9), [clip("song", "Song", sound("a2"), 0, 12)], [clip("cam", "Cam", { type: "video", mediaId: "v1" }, 0, 1)]);
		const files = [...sounds, { id: "v1", name: "cam.webm", what: "video", seconds: 1.2, hue: 90, make: "silentFilm" }];
		await open(first, made, files);
		await tool("Song", "duck");
		await first.until(() => /-duck-/.test(editor.projectText()), "the keys of the volume", 20000);
		const got = await cut("Voice", "a1");
		if (!got.said.startsWith("3 jeda")) throw Error(`it says "${got.said}"`);
		return got.said;
	});
	await check("a second microphone is cut along, unless the person says no, and the song plays on", async () => {
		// The guest speaks in the last rest of the host.
		const said = [[0.2, 1.8, 0.1], [3.1, 4, 0.1], [6.4, 7.1, 0.1], [7.6, 8.8, 0.1]];
		const made = alone(clip("voice", "Voice", sound("a1"), 0, 9), [clip("guest", "Guest", sound("g1"), 0, 9), clip("song", "Song", sound("a2"), 0, 12)]);
		await open(first, made, [...sounds, heard("g1", 9, room(0.0005, said))]);
		await tool("Voice", "tighten");
		await ready(first);
		await first.look("two-microphones");
		const boxes = () => tab.evaluate(() => [...document.querySelectorAll("#pauses fieldset label")].map((one) => `${one.textContent} ${one.querySelector("input").checked}`).join(", "));
		equal(await boxes(), "Guest true, Song false", "what is cut too");
		equal(await tab.textContent("#pauses .uncut"), "1 suara lain tidak ikut dipotong", "what is not");
		const both = await line(first);
		await tab.locator("#pauses fieldset label", { hasText: "Guest" }).click();
		equal(await tab.textContent("#pauses .uncut"), "2 suara lain tidak ikut dipotong", "what is not then");
		const one = await line(first);
		if (both === one) throw Error(`with and without the guest it says "${one}"`);
		await tab.locator("#pauses fieldset label", { hasText: "Guest" }).click();
		await tab.locator("#pauses .go").click();
		await first.until(() => !document.querySelector("#pauses"), "the card to go");
		await first.settle();
		const [host, guest, tune] = [await rowOf("a1"), await rowOf("g1"), await rowOf("a2")];
		const places = (row) => row.map(({ startTime, trimStart, duration }) => [startTime, trimStart, duration].join()).join(" ");
		equal(places(guest), places(host), "where the two are");
		equal([tune.length, tune[0].duration / S].join(), "1,12", "the song");
		keeps(guest.map(({ trimStart, duration }) => [trimStart / S, (trimStart + duration) / S]), said);
		return both;
	});
	await open(first);
	await first.settle();
	await check("on a phone, in English", async () => {
		const phone = await first.another({ project: null, hand: [390, 844], sharpness: 2 });
		try {
			await open(phone);
			await phone.settle();
			const box = await phone.clip("Voice");
			await phone.tab.touchscreen.tap(box.x + 40, box.y + box.height / 2);
			await phone.settle();
			await phone.tab.evaluate(() => editor.send({ kind: "panel", place: "settings", feature: "moments", does: "press", key: "tool:tighten", text: "", held: false }));
			await ready(phone);
			await phone.look("phone");
			const said = await line(phone);
			if (!/^3 pauses, 2\.[0-5] s shorter$/.test(said)) throw Error(`it says "${said}"`);
			const go = await phone.tab.locator("#pauses .go").boundingBox();
			if (go.height < 44 || go.x < 0 || go.x + go.width > 390) throw Error(`the button is ${JSON.stringify(go)}`);
			await phone.tab.touchscreen.tap(go.x + go.width / 2, go.y + go.height / 2);
			await phone.until(() => !document.querySelector("#pauses"), "the card to go");
			equal((await clipsOf(phone)).voice.length, 4, "parts of the voice");
			await phone.noErrors();
		} finally {
			await phone.close();
		}
	});
	await check("no errors in the tab", () => first.noErrors());
}
