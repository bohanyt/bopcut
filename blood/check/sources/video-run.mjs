// Asks for frames of the made-up videos in Chrome and names each by the number it carries.
//
//   SCRATCH=<a folder outside the repository, with media/ from make-media.sh> PACKAGES=<node_modules> node video-run.mjs

import fs from "node:fs";
import path from "node:path";
import { LONG, numbered, open, scratch, serve, tally } from "./lib.mjs";

const media = path.join(scratch, "media");
// A file with a stretch of other bytes in its middle, and one that stops before the part a player needs.
const front = fs.readFileSync(path.join(media, "front.mp4"));
const damaged = Buffer.from(front);
let seed = 12345;
for (let i = Math.floor(front.length * 0.55); i < front.length * 0.62; i++) damaged[i] = (seed = (seed * 1103515245 + 12345) >>> 0) >>> 24;
fs.writeFileSync(path.join(media, "damaged.mp4"), damaged);
const whole = fs.readFileSync(path.join(media, "steady.mp4"));
fs.writeFileSync(path.join(media, "cut.mp4"), whole.subarray(0, Math.floor(whole.length * 0.4)));

const t = tally();
const { server, asked } = await serve();
const { chrome, tab, said } = await open("video.html");
const steadily = (time) => Math.min(89, Math.floor(time * 30 + 1e-4));
const unevenly = (time) => Math.min(50, time < 1 ? Math.floor(time * 30 + 1e-4) : 30 + Math.floor((time - 1) * 10 + 1e-4));
try {
	const exact = (what) => tab.evaluate((x) => window.check.exact(x), what);
	// One part that fails or hangs does not keep the others from being asked.
	const part = async (what, work) => {
		try {
			await work();
		} catch (e) {
			t.fail(`${what}: ${String(e?.stack ?? e).slice(0, 600)}`);
		}
	};
	/** What took long, and what a decoder held when a frame did not come. */
	const told = (out) => `${out.slow?.length ? ` slow: ${out.slow.join(", ")};` : ""}${out.stuck ? ` STUCK at ${out.stuck.time}: ${JSON.stringify(out.stuck)}` : ""}`;
	const jumps = [0, 0.01, 1 / 30, 0.5, 0.998, 1, 2.5, 2.9667, 2.99, 3.5, 0.2, 1.2334];
	for (const name of ["steady.mp4", "steady.webm"]) {
		await part(`${name}, jumps`, async () => {
			const out = await exact({ name, times: jumps });
			const want = jumps.map(steadily);
			t.check(out.numbers.join(" ") === want.join(" "), `${name}: the frame of each time, in any order`, `${out.numbers.join(" ")}${out.numbers.join(" ") === want.join(" ") ? "" : ` and not ${want.join(" ")}`}; ${JSON.stringify(out.info)} ${JSON.stringify(out.stats)} ${out.ms} ms ${out.notes.join(" ")}${told(out)}`);
		});
		await part(`${name}, in order`, async () => {
			const inOrder = Array.from({ length: 90 }, (_, i) => i / 30);
			const all = await exact({ name, times: inOrder });
			const wrong = all.numbers.filter((n, i) => n !== i).length;
			t.check(wrong === 0 && all.stats.lookups <= 1 && all.stats.decoded <= 100, `${name}: all 90 frames in order, each decoded once`, `${wrong} wrong, ${all.stats.lookups} look-ups, ${all.stats.decoded} frames decoded, ${all.ms} ms ${all.notes.join(" ")}${told(all)}`);
		});
		await part(`${name}, backwards`, async () => {
			const backTimes = Array.from({ length: 46 }, (_, i) => 2 - i / 30);
			const back = await exact({ name, times: backTimes });
			const wrongBack = back.numbers.filter((n, i) => n !== steadily(backTimes[i])).length;
			t.check(wrongBack === 0, `${name}: 46 frames backwards, each exactly`, `${wrongBack} wrong, ${back.stats.lookups} look-ups, ${back.stats.decoded} frames decoded, ${back.ms} ms ${back.notes.join(" ")}${told(back)}`);
		});
	}
	await part("uneven.mp4", async () => {
		const unevenTimes = [0, 0.5, 0.99, 1, 1.05, 1.1, 1.95, 2, 2.96, 3];
		const uneven = await exact({ name: "uneven.mp4", times: unevenTimes });
		t.check(uneven.numbers.join(" ") === unevenTimes.map(unevenly).join(" "), "frames that come unevenly: the last one that began", `${uneven.numbers.join(" ")} of ${unevenTimes.map(unevenly).join(" ")}; ${JSON.stringify(uneven.info)}${told(uneven)}`);
	});

	await part("past the end", async () => {
		const past = await exact({ name: "steady.mp4", times: [2.9, 10, 40] });
		t.check(past.numbers.join(" ") === "87 89 89" && past.stats.lookups <= 3, "long past its end a video shows its last frame, without looking for it again and again", `${past.numbers.join(" ")}, ${past.stats.lookups} look-ups, ${past.ms} ms${told(past)}`);
	});

	await part("two clips", async () => {
		const two = await tab.evaluate((x) => window.check.two(x), { name: "steady.mp4", steps: 24 });
		const wrongTwo = two.frames.filter(([ta, a, tb, b]) => a !== steadily(ta) || b !== steadily(tb)).length;
		t.check(wrongTwo === 0, "two clips of one file at once, one forward and one backward", `${wrongTwo} of 48 wrong, ${JSON.stringify(two.stats)} ${two.notes.join(" ")}`);
	});

	await part("clips that share", async () => {
		const steps = 12;
		const shared = await tab.evaluate((x) => window.check.shared(x), { name: "steady.mp4", steps });
		const wrong = shared.frames.filter(([time, n]) => n !== steadily(time)).length;
		const [together, apart] = [shared.open.slice(0, 2 * steps), shared.open.slice(2 * steps)];
		t.check(wrong === 0 && together.every((n) => n === 1) && apart.every((n) => n === 2) && shared.stats.lookups === 2, "clips at one moment of a file have one decoder, and the one that stays goes on with it", `${wrong} wrong of ${shared.frames.length}, open: ${shared.open.join("")}, ${JSON.stringify(shared.stats)} ${shared.notes.join(" ")}`);
	});

	// Playing by the clock: how far the picture is behind the time.
	for (const [rate, from, least, by] of [[1, 0.2, 0.9, 1], [2, 0.2, 0.85, 2], [-1, 2.6, 0.6, 3]]) {
		await part(`playing at ${rate} times`, async () => {
			const out = await tab.evaluate((x) => window.check.play(x), { name: "steady.mp4", from, seconds: rate === 2 ? 1.2 : 2.2, rate });
			const lates = out.series.map(([time, n]) => (n === null ? 99 : Math.abs(steadily(Math.max(0, time)) - n)));
			const close = lates.filter((late) => late <= by).length / lates.length;
			const worst = Math.max(...lates);
			t.check(close >= least && worst < 99, `playing at ${rate} times: the picture keeps up`, `${(close * 100).toFixed(0)} % of ${lates.length} looks within ${by} frames, the worst ${worst} off, ${JSON.stringify(out.stats)}, told of a new frame ${out.changes} times ${out.notes.join(" ")}`);
		});
	}

	// Many times as fast: the frames in between are decoded only where no key frame lies nearer. The same film with a
	// frame that stands alone every half second, every two, every ten.
	const gaps = [15, 60, 300];
	for (const gap of gaps) numbered(`gap-${gap}.mp4`, gap, { from: gap === gaps[0] ? null : `gap-${gaps[0]}.mp4` });
	for (const rate of [5, 20, 100])
		for (const gap of gaps)
			await part(`${rate} times as fast, a key frame every ${gap}`, async () => {
				const shown = Math.min(60, Math.floor((LONG - 1) / rate));
				const out = await exact({ name: `gap-${gap}.mp4`, times: Array.from({ length: shown }, (_, i) => (i * rate) / 30) });
				const wrong = out.numbers.filter((n, i) => n !== i * rate).length;
				const each = out.decoded / shown;
				// What decoding on costs, or going to the last key frame and from there; and what is on its way when a frame is there.
				const most = Math.min(rate, gap / 2) + 14;
				t.check(wrong === 0 && out.numbers.length === shown && each <= most, `an export at ${rate} times, a key frame every ${gap}: each frame is the right one`, `${wrong} of ${shown} wrong, ${each.toFixed(1)} frames decoded for each (at most ${most}), ${out.stats.lookups} look-ups, ${out.ms} ms${told(out)}`);
			});
	for (const rate of [20, 100])
		for (const gap of gaps)
			await part(`playing ${rate} times as fast, a key frame every ${gap}`, async () => {
				const out = await tab.evaluate((x) => window.check.play(x), { name: `gap-${gap}.mp4`, from: 0.2, seconds: Math.min(2, 125 / rate), rate, pace: "play" });
				const behind = out.series.map(([time, n]) => (n === null ? 99 : Math.abs(time * 30 - n) / rate)).sort((a, b) => a - b);
				const pictures = new Set(out.series.map(([, n]) => n)).size;
				const middle = behind[behind.length >> 1];
				t.check(middle <= 6 && pictures >= 8, `played at ${rate} times, a key frame every ${gap}: the picture keeps up`, `${pictures} pictures in ${out.series.length} looks, half of them within ${middle.toFixed(1)} frames of the timeline, the worst ${behind.at(-1).toFixed(1)}, ${out.decoded} frames decoded, ${out.stats.lookups} look-ups ${out.notes.join(" ")}`);
			});

	await part("side.mp4", async () => {
		const side = await tab.evaluate((x) => window.check.side(x), { name: "side.mp4" });
		const same = side.mine && side.mine.every((m, i) => m.width === side.own[i].width && m.height === side.own[i].height && m.colour.every((v, k) => Math.abs(v - side.own[i].colour[k]) < 50));
		t.check(same && side.mine[0].width === 180 && side.mine[0].height === 320 && side.info.turned, "a video that lies on its side stands as the browser's own player shows it", JSON.stringify(side));
	});

	await part("damaged.mp4", async () => {
		const bad = await exact({ name: "damaged.mp4", times: [0.2, 1.4, 1.7, 2, 2.9] });
		t.check(bad.numbers[0] === 6 && (bad.notes.length > 0 || bad.numbers[4] === 87), "a file with a damaged stretch: the start shows, nothing hangs, and what cannot show says so", `${bad.numbers.join(" ")} (whole it would be 6 42 51 60 87), ${bad.ms} ms; ${bad.notes.join(" ") || "no note: the decoder made pictures of the damage"}${told(bad)}`);
	});
	await part("a decoder that gives up", async () => {
		const once = await tab.evaluate((x) => window.check.givesUp(x), { name: "steady.mp4", from: 2.5, to: 0.2, count: 2, wanted: 6 });
		t.check(once.before.shown === 75 && once.after.shown === 6 && !once.after.notes.length, "a decoder that the browser takes back is no damaged file: the picture comes all the same", JSON.stringify(once));
		const long = await tab.evaluate((x) => window.check.givesUp(x), { name: "steady.mp4", from: 2.5, to: 0.2, count: 1000, wanted: 6 });
		t.check(long.during.shown === null && long.during.notes.length === 1 && long.after.shown === 6 && !long.after.notes.length, "while no decoder can be had, the picture of another place does not stay, and it comes by itself later", JSON.stringify(long));
	});
	await part("past the place where a decoder gave up", async () => {
		const out = await tab.evaluate((x) => window.check.passes(x), { name: "gap-300.mp4", at: 5, back: 2, seconds: 5 });
		t.check(out.shown !== null && Math.abs(out.time * 30 - out.shown) < 20 && !out.notes.length, "a film plays on over a place where a decoder gave up once", JSON.stringify(out));
	});
	await part("a slow computer", async () => {
		const out = await tab.evaluate((x) => window.check.plods(x), { name: "gap-300.mp4", to: 8.5, seconds: 8, each: 6 });
		const late = out.series.slice(-100).map(([time, n]) => (n === null ? 99 : time - n / 30));
		const pictures = new Set(out.series.map(([, n]) => n)).size;
		t.check(Math.max(...late) < 4 && pictures >= 5, "a slow computer that plays on from elsewhere shows pictures of there", `${pictures} pictures, at the end ${Math.max(...late).toFixed(1)} s late, ${JSON.stringify(out.stats)}`);
	});
	for (const name of ["cut.mp4", "missing.mp4"]) {
		await part(name, async () => {
			const out = await exact({ name, times: [0.5, 1] });
			t.check(out.numbers.every((n) => n === null) && out.notes.length === 1 && out.notes[0].startsWith("This video cannot be read"), `${name} is left out and says why`, out.notes.join(" "));
		});
	}
	await part("without WebCodecs", async () => {
		const plain = await exact({ name: "steady.mp4", times: [0.5, 1, 2.5, 0.2], without: true });
		const off = plain.numbers.map((n, i) => (n === null ? 99 : Math.abs(n - steadily([0.5, 1, 2.5, 0.2][i]))));
		t.check(Math.max(...off) <= 1 && plain.notes.some((n) => n.includes("cannot read the frames")), "without WebCodecs the browser's own player shows it, and it is said", `${plain.numbers.join(" ")} of 15 30 75 6; ${plain.notes.join(" ")}${told(plain)}`);
	});

	await part("a file that changes", async () => {
		fs.copyFileSync(path.join(media, "long.mp4"), path.join(media, "changing.mp4"));
		const came = await tab.evaluate((x) => window.check.before(x), { name: "changing.mp4", time: 1 });
		fs.copyFileSync(path.join(media, "steady.mp4"), path.join(media, "changing.mp4"));
		const then = await tab.evaluate((x) => window.check.after(x), { name: "changing.mp4", time: 30 });
		t.check(came && then.number === 89 && then.info?.seconds === 3 && then.notes.length === 1 && then.notes[0].includes("changed while it was open"), "a file that becomes another one while it is open is opened anew, and that is said", JSON.stringify(then));
	});

	await part("long.mp4", async () => {
		const before = asked.get("/scratch/media/long.mp4")?.bytes ?? 0;
		const far = await exact({ name: "long.mp4", times: [20] });
		const count = asked.get("/scratch/media/long.mp4") ?? { bytes: 0, requests: 0, size: 1 };
		t.check(far.numbers[0] !== null && count.bytes - before < count.size * 0.5, "one frame from the middle of a larger file fetches a part of it", `${((count.bytes - before) / 1e6).toFixed(2)} MB of ${(count.size / 1e6).toFixed(2)} MB in ${count.requests} requests, ${far.ms} ms${told(far)}`);
	});
} catch (e) {
	t.fail(String(e?.stack ?? e).slice(0, 2000));
	console.log(said.slice(-20).join("\n"));
} finally {
	await chrome.close();
	server.close();
}
console.log(t.failed ? `${t.failed} failed` : "all passed");
process.exit(t.failed ? 1 : 0);
