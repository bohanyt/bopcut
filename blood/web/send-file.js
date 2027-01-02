import { holdClose } from "./before-close.js";
import { refusedFor } from "./refusals.js";
import { say } from "./words.js";

/** How many are on their way. */
let sending = 0;
holdClose("file", () => sending > 0);

/** Sends a file to the server, and answers what it says. `far` hears which part is there. */
export function sendFile(address, file, { far = () => {} } = {}) {
	return new Promise((resolve, reject) => {
		const request = new XMLHttpRequest();
		sending += 1;
		request.onloadend = () => void (sending -= 1);
		request.upload.onprogress = ({ loaded, total }) => far(loaded / total);
		request.onerror = () => reject(Error(say("bopcut doesn't answer", "bopcut tidak menjawab")));
		request.onload = () => {
			const answer = request.response;
			if (answer?.ok) resolve(answer);
			// What differs about a file that was to take the place of a missing one (again.js).
			else reject(Object.assign(refusedFor(answer?.why ?? `the server answered ${request.status}`), answer?.may && { may: answer.may, was: answer.was, unfit: answer.unfit }));
		};
		request.open("PUT", address);
		request.responseType = "json";
		request.send(file);
	});
}
