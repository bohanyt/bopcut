// The words of a voice that was just recorded, in the background, when the person has a key of a service that hears
// (speech/service.js): captions of it are there at once then, and cuts stick to its words. Without one nothing happens.
import { projectHost, send } from "./bridge.js";
import { serviceHere, speechHere } from "./captions.js";
import { media, SECOND } from "./media.js";
import { givenBy, isShared, openId, sharedSeat } from "./projects.js";
import { say } from "./words.js";

const waiting = [];
let isBusy = false;

/** One after the other: somebody records line after line. */
export async function wordsOfTake(id, name) {
	if (!isShared()) return;
	waiting.push({ id, name, of: openId() });
	if (isBusy) return;
	isBusy = true;
	try {
		for (let one = waiting.shift(); one; one = waiting.shift()) {
			const { name, of } = one;
			if (of !== openId()) continue;
			await hear(one).catch((error) => {
				console.info(`The words of ${name}: ${error.message}`);
				if (of === openId()) send({ kind: "note", text: `${say(`The words of ${name} could not be had`, `Kata-kata ${name} tidak bisa diambil`)}: ${error.message}` });
			});
		}
	} finally {
		isBusy = false;
	}
}

async function hear({ id, of }) {
	if (!(await serviceHere())) return;
	const speech = await speechHere();
	// The card listens to something else.
	while (speech.now) await speech.now.done.catch(() => {});
	const file = media.get(id);
	if (!file || of !== openId()) return;
	const { fields, after } = await givenBy("text.hear", { file: id, from: 0, to: file.info.len / SECOND });
	const answer = (sharedSeat() ?? projectHost()).message("text.hear", fields, after);
	if (!answer.ok) throw Error(answer.why);
	const { hear: rows = [], language, names } = answer.got ?? {};
	if (!rows.length) return;
	while (speech.now) await speech.now.done.catch(() => {});
	if (of !== openId()) return;
	const run = speech.listen({ hear: rows, language, names, model: "service", isQuiet: true, told: () => of !== openId() && run?.stop() });
	const { failed } = await run.done;
	if (failed.length) throw Error(failed[0].why);
}
