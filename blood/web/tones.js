// The colors of one frame of a file, very small, for the messages that ask for them with `"needs":["colors"]`
// (looks/README.md, "One small picture"). The frame is as the file has it, without the effects of a clip.
import { projectHost, report } from "./bridge.js";
import { withFrame } from "./frames.js";
import { media, SECOND } from "./media.js";
import { sharedSeat } from "./projects.js";
import { refusedFor } from "./refusals.js";
import { say } from "./words.js";

export async function colorsIn({ media: id, time, size }) {
	const file = media.get(id);
	if (!file) throw Error(say("This file is gone. Import it again in Media.", "File ini sudah tidak ada. Import lagi di Media."));
	const { colorsOf } = await import("./measure/colors.js");
	// A project from a folder may not say how large its files are.
	const { width = 640, height = 360 } = file;
	return withFrame(file, time, (paint) => colorsOf(paint, width, height, size));
}

const ask = (name, fields) => (sharedSeat() ?? projectHost()).message(name, fields);

/** The frame that was read last, with its bars. */
let last = { of: "", got: null };

/** What `message` answers about the frame under the playhead, or null when the clip shows none there. */
export async function tonesOf({ v: _, do: name, mode: __, ...fields }) {
	const { ok, got } = ask(name, { ...fields, at: report().playhead / SECOND });
	if (!ok || !got?.needs?.includes("colors")) return null;
	const of = `${got.media} ${got.time}`;
	if (last.of !== of) {
		const { v: ___, do: again, mode: ____, ...rest } = got.send;
		const answer = ask(again, { ...rest, colors: await colorsIn(got) });
		if (!answer.ok) throw refusedFor(answer.why);
		last = { of, got: answer.got };
	}
	return last.got;
}
