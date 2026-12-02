/** A retrieval failure with a message meant for the user or agent (missing tool, refused link, tool error). */
export class RetrievalError extends Error {}

/** A configured tool (yt-dlp, FFmpeg) is not installed where the settings say: the setup's fault, not the input's. */
export class ToolNotFound extends RetrievalError {}
