// Who made a sound found online, and under which licence. Shared by the server, the agent bridge and the UI;
// a media item keeps it (MediaAssetData.credit), and the Export panel lists the lines the video needs.

/** The licence and credit of a sound with a known licence (from Openverse). */
export type SoundCredit = {
	/** Short licence name: "CC0 1.0", "Public Domain Mark 1.0", "CC BY 4.0" or "CC BY-SA 4.0". */
	license: string;
	licenseUrl?: string;
	creator?: string;
	/** CC BY and CC BY-SA ask for the creator and the licence wherever the video is published. */
	attributionRequired: boolean;
	/** CC BY-SA asks that a video using the sound be shared under the same licence. */
	shareAlike: boolean;
	/** A line to credit it with, ready to paste into a video description. */
	credit: string;
};

/** A saved sound's credit from its sidecar, or undefined when it has none or it is not one. */
export function readSoundCredit(value: unknown): SoundCredit | undefined {
	if (!value || typeof value !== "object") return undefined;
	const credit = value as Record<string, unknown>;
	if (typeof credit.license !== "string" || typeof credit.credit !== "string") return undefined;
	return {
		license: credit.license,
		...(typeof credit.licenseUrl === "string" && { licenseUrl: credit.licenseUrl }),
		...(typeof credit.creator === "string" && { creator: credit.creator }),
		attributionRequired: credit.attributionRequired === true,
		shareAlike: credit.shareAlike === true,
		credit: credit.credit,
	};
}

/** A media item's credit: its sound's licence and credit line, with the title and page it was published under. */
export type MediaCredit = SoundCredit & { title?: string; pageUrl?: string };

const MAX_TEXT = 2000;

/** A stored media item's credit, or undefined when it has none or it is not one. */
export function readMediaCredit(value: unknown): MediaCredit | undefined {
	const base = readSoundCredit(value);
	if (!base || [base.license, base.credit, base.creator ?? "", base.licenseUrl ?? ""].some((text) => text.length > MAX_TEXT)) return undefined;
	const { title, pageUrl } = value as Record<string, unknown>;
	return {
		...base,
		...(typeof title === "string" && title.trim() && { title: title.trim().slice(0, 200) }),
		...(typeof pageUrl === "string" && /^https?:\/\//i.test(pageUrl) && pageUrl.length <= MAX_TEXT && { pageUrl }),
	};
}

/**
 * The credit lines a video needs for the media it uses, in order: those whose licence asks for credit
 * (CC BY, CC BY-SA), each line once; and whether one asks that the video be shared under the same licence.
 */
export function creditsToGive(credits: Iterable<MediaCredit | undefined>): { lines: string[]; shareAlike: boolean } {
	const lines: string[] = [];
	let shareAlike = false;
	for (const credit of credits) {
		if (!credit?.attributionRequired) continue;
		if (!lines.includes(credit.credit)) lines.push(credit.credit);
		shareAlike ||= credit.shareAlike;
	}
	return { lines, shareAlike };
}
