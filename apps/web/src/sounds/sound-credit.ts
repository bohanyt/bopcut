// Who made a sound found online, and under which licence. Shared by the server, the agent bridge and the UI.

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
