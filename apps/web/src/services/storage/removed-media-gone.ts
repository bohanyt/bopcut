/**
 * Undo of a media removal found its file no longer on the server: the removal is more than a day old
 * (see purgeRemovedMedia) or was for good, or the file was deleted outside bopcut. The file was read
 * from the server, so there is nothing to upload either.
 */
export class RemovedMediaGone extends Error {
	constructor(readonly mediaName: string) {
		super(`Media ${mediaName} is no longer on the server`);
		this.name = "RemovedMediaGone";
	}
}
