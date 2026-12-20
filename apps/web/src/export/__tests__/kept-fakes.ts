import { fakeDisk } from "./fake-disk";
import type { KeptLocks } from "../kept-frames";

/** Web Locks that say at once whether a name is free, shared by the tabs of one test. */
export function fakeKeptLocks() {
	const held = new Set<string>();
	const locks: KeptLocks = {
		// eslint-disable-next-line opencut/prefer-object-params -- the browser's API takes (name, options, callback).
		request: async (name, _options, callback) => {
			if (held.has(name)) return await callback(null);
			held.add(name);
			try {
				return await callback({ name });
			} finally {
				held.delete(name);
			}
		},
		query: async () => ({ held: [...held].map((name) => ({ name })) }),
	};
	return { locks, held };
}

export const keptFakes = () => ({ ...fakeDisk(), ...fakeKeptLocks() });
