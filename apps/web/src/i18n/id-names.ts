/**
 * Indonesian names the app needs whatever the page's language: numbering of compound and multicam clips and voice
 * takes continues across both languages' names. The rest of the Indonesian texts load only when the
 * page is in Indonesian (see loadDictionary), so these live here; id.ts uses them, and the numbering
 * reads them directly.
 */
export const ID_NAMES = {
	"properties.compound": "Klip gabungan",
	"multicam.clip": "Klip multicam",
	"recording.assetName": "Rekaman {number}",
} as const;
