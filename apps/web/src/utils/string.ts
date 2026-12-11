export function capitalizeFirstLetter({ string }: { string: string }) {
	return string.charAt(0).toUpperCase() + string.slice(1);
}

export function uppercase({ string }: { string: string }) {
	return string.toUpperCase();
}

/** Names in the order a person expects: "Clip 2" before "Clip 10", capitals and accents not apart. */
export const nameOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
