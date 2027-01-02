// What the folder of a project is called once it was thrown away (removed.js): when that was, and its id.

export const REMOVED = /^\.removed-(\d{13})-([A-Za-z0-9][A-Za-z0-9_-]{0,79})$/;

export const removedName = (id, at = Date.now()) => `.removed-${at}-${id}`;

/** The id in such a name, or undefined. */
export const idOfRemoved = (name) => REMOVED.exec(name)?.[2];
