// How much of the frame text takes while nobody has sized or placed it: new text, captions, subtitles.
// In a tall frame a phone app lays its buttons over the right edge and its own caption over the bottom, so
// text stays clear of both there (the limits the review and the check before an export use: REVIEW_LIMITS).
type Frame = { width: number; height: number };

const isTall = ({ width, height }: Frame) => height > width;

/** The most of the frame's width a new text or a caption's line takes, centred. */
export const textWidthShare = (frame: Frame) => (isTall(frame) ? 0.75 : 0.8);

/** How far a subtitle's lines stay from the frame's top or bottom edge, as a share of its height. */
export const subtitleEdgeShare = (frame: Frame, edge: "top" | "bottom") => (isTall(frame) ? { top: 0.1, bottom: 0.2 }[edge] : 0.05);
