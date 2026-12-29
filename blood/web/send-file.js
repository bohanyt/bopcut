import { refusedFor } from "./refusals.js";

/** Sends a file to the server, and answers what it says. `far` hears which part is there. */
export function sendFile(address, file, { far = () => {}, away = "the server can't be reached" } = {}) {
	return new Promise((resolve, reject) => {
		const request = new XMLHttpRequest();
		request.upload.onprogress = ({ loaded, total }) => far(loaded / total);
		request.onerror = () => reject(Error(away));
		request.onload = () => {
			const answer = request.response;
			if (answer?.ok) resolve(answer);
			else reject(refusedFor(answer?.why ?? `the server answered ${request.status}`));
		};
		request.open("PUT", address);
		request.responseType = "json";
		request.send(file);
	});
}
