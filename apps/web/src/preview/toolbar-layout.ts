/**
 * Below this preview width the three-column toolbar has no room: the play button lands on the
 * timecode. The compact layout wraps its groups instead.
 */
export const COMPACT_TOOLBAR_WIDTH = 520;

/** Premiere Pro's and Filmora's controls stand in two rows, which fit in less. */
export const STACKED_TOOLBAR_WIDTH = 460;

export const isNarrowPreview = (width: number, limit = COMPACT_TOOLBAR_WIDTH) => width > 0 && width < limit;
