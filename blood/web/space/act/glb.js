// The description in a .glb: where it is, and what its nodes are called on the timeline.

/** A node's name as three.js reads it: spaces become `_`; `.`, `:`, `/`, `[` and `]` are dropped. */
export const partName = (name) => name.replace(/\s/g, "_").replace(/[[\].:/]/g, "");

/** Where a GLB's JSON is, from its first 20 bytes. */
export function glbJsonRange(head) {
	return { from: 20, to: 20 + new DataView(head.buffer, head.byteOffset, head.byteLength).getUint32(12, true) };
}
