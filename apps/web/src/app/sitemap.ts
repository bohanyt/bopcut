import { SITE_URL } from "@/site/brand";
import type { MetadataRoute } from "next";

export default function sitemap(): MetadataRoute.Sitemap {
	return [
		{ url: SITE_URL, lastModified: new Date(), changeFrequency: "weekly", priority: 1 },
		{ url: `${SITE_URL}/brand`, lastModified: new Date(), changeFrequency: "yearly", priority: 0.3 },
	];
}
