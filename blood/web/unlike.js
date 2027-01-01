/**
 * Whether a file is surely another one than the missing one, by what is known of both: how many bytes they have, or else
 * the size of their picture.
 */
export const isUnlike = (was, now) => (was.bytes > 0 && now.bytes > 0 ? was.bytes !== now.bytes : ["width", "height"].some((side) => was[side] > 0 && now[side] > 0 && was[side] !== now[side]));
