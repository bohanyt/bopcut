import { missingWebEnv, webEnv } from "@/env/web";
import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit } from "@/auth/rate-limit";
import { parseSoundSearchParams } from "@/sounds/search-params";


const freesoundResultSchema = z.object({
	id: z.number(),
	name: z.string(),
	description: z.string(),
	url: z.string().url(),
	previews: z
		.object({
			"preview-hq-mp3": z.string().url(),
			"preview-lq-mp3": z.string().url(),
			"preview-hq-ogg": z.string().url(),
			"preview-lq-ogg": z.string().url(),
		})
		.optional(),
	download: z.string().url().optional(),
	duration: z.number(),
	filesize: z.number(),
	type: z.string(),
	channels: z.number(),
	bitrate: z.number(),
	bitdepth: z.number(),
	samplerate: z.number(),
	username: z.string(),
	tags: z.array(z.string()),
	license: z.string(),
	created: z.string(),
	num_downloads: z.number().optional(),
	avg_rating: z.number().optional(),
	num_ratings: z.number().optional(),
});

const freesoundResponseSchema = z.object({
	count: z.number(),
	next: z.string().url().nullable(),
	previous: z.string().url().nullable(),
	results: z.array(freesoundResultSchema),
});

const transformedResultSchema = z.object({
	id: z.number(),
	name: z.string(),
	description: z.string(),
	url: z.string(),
	previewUrl: z.string().optional(),
	downloadUrl: z.string().optional(),
	duration: z.number(),
	filesize: z.number(),
	type: z.string(),
	channels: z.number(),
	bitrate: z.number(),
	bitdepth: z.number(),
	samplerate: z.number(),
	username: z.string(),
	tags: z.array(z.string()),
	license: z.string(),
	created: z.string(),
	downloads: z.number().optional(),
	rating: z.number().optional(),
	ratingCount: z.number().optional(),
});

const apiResponseSchema = z.object({
	count: z.number(),
	next: z.string().nullable(),
	previous: z.string().nullable(),
	results: z.array(transformedResultSchema),
	query: z.string().optional(),
	type: z.string(),
	page: z.number(),
	pageSize: z.number(),
	sort: z.string(),
	minRating: z.number().optional(),
});

const FREESOUND_SEARCH = "https://freesound.org/apiv2/search/text/";
/** The settings a search needs: Redis for the rate limit, and the Freesound key. */
const SEARCH_SETTINGS = ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "FREESOUND_API_KEY"] as const;

/** The Freesound search request. The key goes in a header: a URL holding it could come back in Freesound's page links. */
export function freesoundSearchRequest({ params, key }: { params: URLSearchParams; key: string }): { url: string; init: RequestInit } {
	return { url: `${FREESOUND_SEARCH}?${params.toString()}`, init: { headers: { Authorization: `Token ${key}` } } };
}

/** This route's own link to `page` of the same search. Freesound's page links are never passed on. */
export function searchPageLink({ requestUrl, page }: { requestUrl: string; page: number }): string {
	const url = new URL(requestUrl);
	url.searchParams.set("page", String(page));
	return `${url.pathname}?${url.searchParams.toString()}`;
}

function buildSortParameter({ query, sort }: { query?: string; sort: string }) {
	if (!query) return `${sort}_desc`;
	return sort === "score" ? "score" : `${sort}_desc`;
}

function applyEffectsFilters({
	params,
	min_rating,
	commercial_only,
}: {
	params: URLSearchParams;
	min_rating: number;
	commercial_only: boolean;
}) {
	// One filter: of several `filter` parameters Freesound reads only the last.
	params.set(
		"filter",
		[
			"duration:[* TO 30.0]",
			`avg_rating:[${min_rating} TO *]`,
			...(commercial_only ? ['license:("Attribution" OR "Creative Commons 0")'] : []),
			"tag:(sound-effect OR sfx OR foley OR ambient OR nature OR mechanical OR electronic OR impact OR whoosh OR explosion)",
		].join(" "),
	);
}

/** Whether a sound's licence (its Creative Commons address) allows use in work that earns money. */
const allowsCommercialUse = (license: string) => !/by-nc|noncommercial|sampling/i.test(license);

function transformFreesoundResult(
	result: z.infer<typeof freesoundResultSchema>,
) {
	return {
		id: result.id,
		name: result.name,
		description: result.description,
		url: result.url,
		previewUrl:
			result.previews?.["preview-hq-mp3"] ||
			result.previews?.["preview-lq-mp3"],
		downloadUrl: result.download,
		duration: result.duration,
		filesize: result.filesize,
		type: result.type,
		channels: result.channels,
		bitrate: result.bitrate,
		bitdepth: result.bitdepth,
		samplerate: result.samplerate,
		username: result.username,
		tags: result.tags,
		license: result.license,
		created: result.created,
		downloads: result.num_downloads || 0,
		rating: result.avg_rating || 0,
		ratingCount: result.num_ratings || 0,
	};
}

export async function GET(request: NextRequest) {
	try {
		const missing = missingWebEnv(SEARCH_SETTINGS);
		if (missing.length) {
			return NextResponse.json(
				{ error: `Sound search is not set up on this server: set ${missing.join(", ")} in apps/web/.env.local`, missing },
				{ status: 503 },
			);
		}
		const { limited } = await checkRateLimit({ request });
		if (limited) {
			return NextResponse.json({ error: "Too many requests" }, { status: 429 });
		}

		const { searchParams } = new URL(request.url);

		const validationResult = parseSoundSearchParams(searchParams);

		if (!validationResult.success) {
			return NextResponse.json(
				{
					error: "Invalid parameters",
					details: validationResult.error.flatten().fieldErrors,
				},
				{ status: 400 },
			);
		}

		const {
			q: query,
			type,
			page,
			page_size: pageSize,
			sort,
			min_rating,
			commercial_only,
		} = validationResult.data;

		if (type === "songs") {
			return NextResponse.json(
				{
					error: "Songs are not available yet",
					message:
						"Song search functionality is coming soon. Try searching for sound effects instead.",
				},
				{ status: 501 },
			);
		}

		const sortParam = buildSortParameter({ query, sort });

		const params = new URLSearchParams({
			query: query || "",
			page: page.toString(),
			page_size: pageSize.toString(),
			sort: sortParam,
			fields:
				"id,name,description,url,previews,download,duration,filesize,type,channels,bitrate,bitdepth,samplerate,username,tags,license,created,num_downloads,avg_rating,num_ratings",
		});

		const isEffectsSearch = type === "effects" || !type;
		if (isEffectsSearch) {
			applyEffectsFilters({ params, min_rating, commercial_only });
		}

		const search = freesoundSearchRequest({ params, key: webEnv.FREESOUND_API_KEY });
		const response = await fetch(search.url, search.init);

		if (!response.ok) {
			const errorText = await response.text();
			console.error("Freesound API error:", response.status, errorText);
			return NextResponse.json(
				{ error: "Failed to search sounds" },
				{ status: response.status },
			);
		}

		const rawData = await response.json();

		const freesoundValidation = freesoundResponseSchema.safeParse(rawData);
		if (!freesoundValidation.success) {
			console.error(
				"Invalid Freesound API response:",
				freesoundValidation.error,
			);
			return NextResponse.json(
				{ error: "Invalid response from Freesound API" },
				{ status: 502 },
			);
		}

		const data = freesoundValidation.data;

		const transformedResults = data.results
			.filter(({ license }) => !commercial_only || allowsCommercialUse(license))
			.map(transformFreesoundResult);

		const responseData = {
			count: data.count,
			next: data.next ? searchPageLink({ requestUrl: request.url, page: page + 1 }) : null,
			previous: data.previous && page > 1 ? searchPageLink({ requestUrl: request.url, page: page - 1 }) : null,
			results: transformedResults,
			query: query || "",
			type: type || "effects",
			page,
			pageSize,
			sort,
			minRating: min_rating,
		};

		const responseValidation = apiResponseSchema.safeParse(responseData);
		if (!responseValidation.success) {
			console.error(
				"Invalid API response structure:",
				responseValidation.error,
			);
			return NextResponse.json(
				{ error: "Internal response formatting error" },
				{ status: 500 },
			);
		}

		return NextResponse.json(responseValidation.data);
	} catch (error) {
		console.error("Error searching sounds:", error);
		return NextResponse.json(
			{ error: "Internal server error" },
			{ status: 500 },
		);
	}
}
