import { pageMetadata } from "@/app/metadata";
import { getServerI18n } from "@/i18n/server";
import type { Metadata } from "next";
import Link from "next/link";
import { BasePage } from "@/app/base-page";
import { Separator } from "@/components/ui/separator";
import { getPosts } from "@/blog/query";
import type { Post } from "@/blog/types";

const metadata: Metadata = {
	title: "Blog - OpenCut",
	description:
		"Read the latest news and updates about OpenCut, the free and open-source video editor.",
	openGraph: {
		title: "Blog - OpenCut",
		description:
			"Read the latest news and updates about OpenCut, the free and open-source video editor.",
		type: "website",
	},
};

export async function generateMetadata(): Promise<Metadata> {
	const { t } = await getServerI18n();
	return pageMetadata(metadata, {
		title: t("site.pageTitle", { title: t("header.blog") }),
		description: t("blog.description"),
	});
}

export default async function BlogPage() {
	const { t } = await getServerI18n();
	const data = await getPosts().catch(() => null);

	return (
		<BasePage
			title={t("header.blog")}
			description={t("blog.description")}
		>
			<div className="flex flex-col">
				{data?.posts?.length ? data.posts.map((post) => (
					<div key={post.id} className="flex flex-col">
						<BlogPostItem post={post} />
						<Separator />
					</div>
				)) : <p>{t("blog.empty")}</p>}
			</div>
		</BasePage>
	);
}

function BlogPostItem({ post }: { post: Post }) {
	return (
		<Link href={`/blog/${post.slug}`}>
			<div className="flex h-auto w-full items-center justify-between py-6 opacity-100 hover:opacity-75">
				<div className="flex flex-col gap-2">
					<h2 className="text-xl font-semibold">{post.title}</h2>
					<p className="text-muted-foreground">{post.description}</p>
				</div>
			</div>
		</Link>
	);
}
