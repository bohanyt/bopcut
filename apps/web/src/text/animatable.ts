/**
 * The settings of a text that can have keyframes, next to those every clip has (its place, its color, its
 * background): the timeline shows theirs too.
 */
export const TEXT_KEYFRAME_KEYS: ReadonlySet<string> = new Set([
	"fontSize", "letterSpacing", "lineHeight", "background.borderColor",
	"stroke.outer.color", "stroke.outer.width", "stroke.outer.widthPx", "stroke.inner.color", "stroke.inner.width", "stroke.inner.widthPx",
	"shadow.color", "shadow.opacity", "shadow.offsetX", "shadow.offsetY", "shadow.blur",
	"caption.maxWidth", "caption.wordSpacing", "caption.highlightColor", "caption.highlightScale", "caption.activeColor", "caption.activeScale", "caption.revealFade", "caption.revealPop",
]);
