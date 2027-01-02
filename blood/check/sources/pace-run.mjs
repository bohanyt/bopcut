// Plays the cutouts of a project in one tree and says how far each picture is from its frame. Only for measuring.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { open, scratch, serve } from "./lib.mjs";
import { project, T, video } from "./projects.mjs";
const make = (args) => process.env.MAKE && execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);
const media = (name) => path.join(scratch, "media", name);
const bars = (count) => `format=gray,geq=lum='255*mod(floor(${count}/pow(2,floor(X*12/W))),2)'`;
const h264 = ["-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-bf", "2"];
const vp9 = ["-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8", "-b:v", "0", "-crf", "20", "-pix_fmt", "yuv420p", "-an"];
{
	const FPS = 30;
	const cutAt = 4.5;
	const BEHIND = 1234;
	make(["-f", "lavfi", "-i", "color=white:s=640x360:r=30:d=10", ...h264, "-g", "60", media("white.mp4")]);
	make(["-f", "lavfi", "-i", `color=black:s=640x360:r=30:d=${cutAt},${bars("N")}`, ...vp9, "-g", "30", media("mask-1.webm")]);
	make(["-f", "lavfi", "-i", `color=black:s=640x360:r=30:d=${cutAt},${bars(`(N+${cutAt * FPS})`)}`, ...vp9, "-g", "30", media("mask-2.webm")]);
	const clip = (id, start, seconds, trim, more = {}, params = {}) => {
		const made = video(id, start, seconds, trim, { mediaId: "white.mp4", sourceDuration: 10 * T, ...more });
		return { ...made, params: { ...made.params, "cutout.media": "white.mp4", "cutout.masks": `mask-1.webm 0 ${cutAt};mask-2.webm ${cutAt} 9`, ...params } };
	};
	// As it is, twice as fast, and with the background shown again.
	const main = [clip("a", 0, 8, 1), clip("b", 8, 2, 2, { retime: { rate: 2, maintainPitch: false } }), clip("c", 10, 1, 0, {}, { "cutout.off": true })];
	// A box over the whole picture that shows what is behind it: another picture, with a number of its own.
	make(["-f", "lavfi", "-i", `color=black:s=640x360:r=30:d=1,${bars(BEHIND)}`, "-frames:v", "1", "-pix_fmt", "gray", media("plate.png")]);
	const box = { x: 0.5, y: 0.5, width: 1, height: 1, fill: "behind", amount: 1, plate: "plate.png", plateOf: "white.mp4", plateFrom: 0, plateTo: 1 };
	main.push(video("d", 11, 1, 0, { mediaId: "white.mp4", sourceDuration: 10 * T, effects: [{ id: "box", type: "erase", enabled: true, params: box }] }));
	const textOf = (main) => project({ seconds: 12, main, words: null, audio: [] }).replace('"#000000"', '"#00ff00"');
	const text = textOf(main);
	const wanted = (frame) => (frame < 240 ? 30 + frame : frame < 300 ? 60 + 2 * (frame - 240) : frame < 330 ? 4095 : BEHIND);
	const at = (frame) => ({ seconds: (frame + 0.5) / FPS, n: wanted(frame), words: frame < 300 });
	if (process.env.MAKE) process.exit(0);
	const { server } = await serve();
	const { chrome, tab, said } = await open("hour.html", { gpu: true });
	const ask = (call, x) => tab.evaluate(([call, x]) => window.check[call](x), [call, x]);
	const name = process.env.NAME;
	try {
		await ask("open", { text, files: [{ id: "white.mp4", width: 640, height: 360, silent: true }, ...[1, 2].map((i) => ({ id: `mask-${i}.webm`, width: 640, height: 360, silent: true })), { id: "plate.png", width: 640, height: 360 }], first: at(20) });
		await ask("stills", [0, 1, 50, 103, 104, 105, 106, 239, 240, 241, 276, 277, 278, 299, 300, 320, 330, 345].map((frame) => at(frame).seconds));
		await ask("jumps", [104, 105, 10, 200, 276, 310, 340, 50].map(at));
		for (const nth of [1, 2, 3]) {
			const { all, gaps } = await ask("numbers", { from: 2.5, seconds: 3 });
			const off = all.map(({ at, n }) => n - wanted(Math.floor(at * FPS + 1e-3)));
			const late = off.slice(10);
			let [stood, longest, since] = [0, 0, 0];
			for (let i = 1; i < all.length; i++) {
				if (all[i].n !== all[i - 1].n) since = i;
				stood = all[i].ms - all[since].ms;
				if (i > 10 && stood > longest) longest = stood;
			}
			const mean = (list) => (list.reduce((a, b) => a + b, 0) / list.length).toFixed(1);
			const card = all.map((one) => one.read);
			console.log(`RESULT ${name} play ${nth}: ${all.length} pictures, ${off.filter((n) => !n).length} exact, worst ${Math.max(...late.map(Math.abs))}, mean ${mean(late.map(Math.abs))}, ${Math.max(...late.map(Math.abs)) <= 5 ? "ok" : "RED"}; same number for ${Math.round(longest)} ms; the card answers after ${mean(card)} ms, at most ${Math.round(Math.max(...card))}; page held ${mean(gaps)} ms, at most ${Math.round(Math.max(...gaps))}`);
			console.log(`OFF ${name} ${nth}: ${off.join(" ")}`);
			if (nth === 1 && process.env.TELL) for (const one of all) console.log(`AT ${name} ${Math.round(one.ms)} ms, frame ${Math.floor(one.at * FPS + 1e-3)}, shows ${one.n} for ${wanted(Math.floor(one.at * FPS + 1e-3))}, read ${Math.round(one.read)}: ${one.state}`);
			await ask("jumps", [at(50)]);
		}
		const bad = said.filter((line) => /Uncaught|Unhandled|invalid|error/i.test(line));
		if (bad.length) console.log(`SAID ${name}: ${bad.slice(0, 4).join(" | ")}`);
	} finally {
		await chrome.close();
		server.close();
	}
}
process.exit(0);
