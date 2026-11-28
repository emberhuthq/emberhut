import rss from "@astrojs/rss";
import { authorList, posts } from "../../lib/research";

export async function GET(context) {
  const all = await posts();
  return rss({
    title: "Emberhut research",
    description: "Dated write-ups from the Emberhut project.",
    site: context.site,
    trailingSlash: true,
    items: all.map((p) => ({
      title: p.data.title,
      pubDate: p.data.date,
      description: p.data.abstract,
      link: `/research/${p.id}/`,
      author: authorList(p),
      categories: p.data.tags,
    })),
  });
}
