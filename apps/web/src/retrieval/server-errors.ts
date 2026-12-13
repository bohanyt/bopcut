/** A retrieval failure with a message meant for the user or agent (missing tool, refused link, tool error). */
export class RetrievalError extends Error {}

/** A configured tool (yt-dlp, FFmpeg) is not installed where the settings say: the setup's fault, not the input's. */
export class ToolNotFound extends RetrievalError {}

/** A tool that is found but cannot start on this computer, or lacks what the job needs (an encoder): the setup's fault too. */
export class ToolCannotRun extends ToolNotFound {}
