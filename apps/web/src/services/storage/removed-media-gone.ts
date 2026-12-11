/**
 * Undo of a media removal found nothing kept on the server: the removal is more than a day old (see
 * purgeRemovedMedia) or was for good, and the file was read from the server, so there is nothing to
 * upload either.
 */
export class RemovedMediaGone extends Error {
	constructor(readonly mediaName: string) {
		super(`Media ${mediaName} is no longer stored: it was removed more than a day ago`);
		this.name = "RemovedMediaGone";
	}
}
