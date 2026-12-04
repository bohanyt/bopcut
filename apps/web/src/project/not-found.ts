/**
 * A project that is not there: no saved record, or deleted here. The editor shows it as gone and makes
 * nothing in its place (#1169); other failures to open stay "Failed to load project".
 */
export class ProjectNotFoundError extends Error {
	constructor(readonly projectId: string) {
		super(`Project with id ${projectId} not found`);
		this.name = "ProjectNotFoundError";
	}
}
