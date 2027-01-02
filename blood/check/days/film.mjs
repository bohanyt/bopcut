// Whether an exported film is the one of the timeline: as long, the pictures of the preview at the same moments, and sound
// and picture from the same second of the recording.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { apart, clipsOf, S, sceneOf } from "./person.mjs";
import { colourAt, speaksAt, strength, toneAt, tones } from "./signs.mjs";

const run = (program, args) => execFileSync(program, args, { maxBuffer: 1 << 30, stdio: ["ignore", "pipe", "pipe"] });

/** `seen` are the pictures of the preview at `moments`. Fails with all that is wrong, and answers what was measured. */
export function filmIs({ file, project, long, moments, seen, pictures, number }) {
	const wrong = [];
	const { format, streams } = JSON.parse(run("ffprobe", ["-v", "error", "-show_format", "-show_streams", "-of", "json", file]).toString());
	const video = streams.find(({ codec_type: type }) => type === "video");
	const audio = streams.find(({ codec_type: type }) => type === "audio");
	if (!video || !audio) throw Error(`the film has ${streams.map(({ codec_type: type }) => type).join(" and ")}`);
	if (Math.abs(Number(format.duration) - long) > 0.1) wrong.push(`it is ${format.duration} s long, the timeline ${long.toFixed(3)}`);
	const { width, height } = seen[0];
	let worst = 0;
	for (const [i, second] of moments.entries()) {
		const data = run("ffmpeg", ["-v", "error", "-nostdin", "-ss", String(Math.max(0, second - 1)), "-i", file, "-ss", String(Math.min(second, 1) - 0.016), "-frames:v", "1", "-vf", `scale=${width}:${height}:flags=area`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
		const by = apart(seen[i], { width, height, data });
		worst = Math.max(worst, by.average);
		if (by.average > 4 || by.off > 6) {
			writeFileSync(`${pictures}/day-${number}-film-${i}.ppm`, Buffer.concat([Buffer.from(`P6 ${width} ${height} 255\n`), data]));
			wrong.push(`at ${second.toFixed(2)} s it is off from the preview by ${by.average.toFixed(1)} and ${by.off.toFixed(1)} %`);
		}
	}
	// Each piece of the recording that nothing covers, in its middle: the colour and the tone of its second.
	const rate = 16000;
	const bytes = run("ffmpeg", ["-v", "error", "-nostdin", "-i", file, "-vn", "-ac", "1", "-ar", String(rate), "-f", "f32le", "-"]);
	const sound = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length - (bytes.length % 4)));
	const scene = sceneOf(project);
	const all = clipsOf(scene);
	let [heard, silent] = [0, 0];
	for (const clip of scene.tracks.main.elements) {
		if (clip.name !== "recording.mp4" || clip.params.muted || clip.retime) continue;
		// One that plays backwards counts its time from the end of its file.
		const back = clip.params["place.back"];
		const [first, last] = [clip.trimStart / S, (clip.trimStart + clip.duration) / S];
		const second = Math.floor(back ? back / S - (first + last) / 2 : (first + last) / 2);
		const begins = back ? back / S - second - 0.4 : second + 0.15;
		const at = clip.startTime / S + begins - first;
		if (begins - 0.05 < first || begins + 0.3 > last || !speaksAt(second + 0.15) || !speaksAt(second + 0.4)) continue;
		// What has a voice of its own may lie over it.
		if (all.some((one) => one.type === "audio" && one.name !== "song.mp3" && one.startTime < (at + 0.3) * S && one.startTime + one.duration > at * S)) continue;
		const piece = sound.subarray(Math.round(at * rate), Math.round((at + 0.25) * rate));
		const found = tones.map((hertz) => [hertz, strength(piece, rate, hertz)]).sort((a, b) => b[1] - a[1]);
		if (found[0][1] < 0.002) silent++;
		if (found[0][0] !== toneAt(second)) wrong.push(`at ${at.toFixed(2)} s one hears ${found[0][0]} Hz, and second ${second} of the recording has ${toneAt(second)}`);
		else heard++;
		if (all.some((one) => one.id !== clip.id && one.type !== "audio" && !one.caption && one.startTime < (at + 0.3) * S && one.startTime + one.duration > at * S)) continue;
		if (clip.effects?.length || clip.animations?.["transform.positionX"] || (clip.params.opacity ?? 1) < 1) continue;
		const [r, g, b] = run("ffmpeg", ["-v", "error", "-nostdin", "-ss", String(at), "-i", file, "-frames:v", "1", "-vf", "crop=8:8,scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
		const wanted = colourAt(second);
		if (Math.max(...[r, g, b].map((part, k) => Math.abs(part - wanted[k]))) > 60) wrong.push(`at ${at.toFixed(2)} s one sees ${[r, g, b]}, and second ${second} of the recording is ${wanted}`);
	}
	if (silent) wrong.push(`${silent} pieces are silent`);
	if (wrong.length) throw Error(`the film ${wrong.slice(0, 6).join("; ")}${wrong.length > 6 ? ` and ${wrong.length - 6} more` : ""}`);
	return `${Number(format.duration).toFixed(2)} s, ${video.width} x ${video.height}, ${video.codec_name} and ${audio.codec_name}, off by ${worst.toFixed(1)} % at most, ${heard} pieces sound as they look`;
}
