import { describe, expect, it } from "vitest";
import {
  balanceTopics,
  mergeSourceHits,
  ogImageFromHtml,
  parseBaiduHot,
  parseNewsRss,
  parseRedditArchive,
  parseRedditListing,
  parseWeiboHot,
  parseXTrends,
  parseZhihuHot,
  type MergedTopic,
  type SourceHit,
} from "./trend-sources";

describe("parseNewsRss", () => {
  it("reads a headline and drops the publisher suffix", () => {
    const xml = `<?xml version="1.0"?><rss><channel><item><title><![CDATA[Senate sets a vote - Reuters]]></title><link>https://news.example/senate</link></item></channel></rss>`;
    expect(parseNewsRss(xml)).toEqual([
      {
        title: "Senate sets a vote",
        url: "https://news.example/senate",
        detail: "Reuters",
      },
    ]);
  });
});

describe("parseRedditArchive", () => {
  it("keeps a preview image and permalink", () => {
    const posts = parseRedditArchive({
      data: [
        {
          title: "Airport outage grounds flights",
          score: 900,
          permalink: "/r/news/comments/abc/airport",
          created_utc: 1_700_000_000,
          preview: {
            images: [{ source: { url: "https://preview.redd.it/a.jpg?width=640&amp;auto=webp" } }],
          },
        },
      ],
    });
    expect(posts[0]).toMatchObject({
      title: "Airport outage grounds flights",
      score: 900,
      url: "https://www.reddit.com/r/news/comments/abc/airport",
      imageUrl: "https://preview.redd.it/a.jpg?width=640&auto=webp",
    });
  });
});

describe("ogImageFromHtml", () => {
  it("reads an open graph image", () => {
    expect(
      ogImageFromHtml(
        '<meta property="og:image" content="https://cdn.example/photo.jpg" />',
      ),
    ).toBe("https://cdn.example/photo.jpg");
  });
});

describe("parseRedditListing", () => {
  it("skips stickied posts", () => {
    const posts = parseRedditListing({
      data: {
        children: [
          { data: { title: "pinned", stickied: true, score: 1, permalink: "/r/news/a" } },
          { data: { title: "airport outage", score: 1200, permalink: "/r/news/b" } },
        ],
      },
    });
    expect(posts).toEqual([
      {
        title: "airport outage",
        score: 1200,
        url: "https://www.reddit.com/r/news/b",
      },
    ]);
  });
});

describe("parseXTrends", () => {
  it("reads trend_name rows", () => {
    expect(
      parseXTrends({
        data: [{ trend_name: "senate vote", tweet_count: 40000 }],
      }),
    ).toEqual([{ title: "senate vote", volume: 40000 }]);
  });
});

describe("Chinese hot lists", () => {
  it("reads Weibo words", () => {
    expect(
      parseWeiboHot({ data: { realtime: [{ word: "台风", num: 900000 }] } }),
    ).toEqual([{ title: "台风", volume: 900000 }]);
  });

  it("reads Baidu card content", () => {
    expect(
      parseBaiduHot({
        data: {
          cards: [
            {
              content: [
                {
                  word: "航天",
                  url: "https://baidu.com/s",
                  desc: "火箭发射",
                  img: "https://img.example/rocket.jpg",
                },
              ],
            },
          ],
        },
      }),
    ).toEqual([
      {
        title: "航天",
        url: "https://baidu.com/s",
        detail: "火箭发射",
        imageUrl: "https://img.example/rocket.jpg",
      },
    ]);
  });

  it("reads Zhihu question titles", () => {
    expect(
      parseZhihuHot({
        data: [{ target: { title: "如何看这次发布会", id: 12 } }],
      }),
    ).toEqual([
      {
        title: "如何看这次发布会",
        url: "https://www.zhihu.com/question/12",
      },
    ]);
  });

  it("reads the current hot-list card title", () => {
    expect(
      parseZhihuHot({
        data: [
          {
            target: {
              title_area: { text: "雷军谈具身智能" },
              link: { url: "https://www.zhihu.com/question/99" },
            },
          },
        ],
      }),
    ).toEqual([
      { title: "雷军谈具身智能", url: "https://www.zhihu.com/question/99" },
    ]);
  });
});

describe("mergeSourceHits", () => {
  it("ranks a topic seen on two lists above a single list", () => {
    const news: SourceHit = {
      title: "Senate vote",
      kind: "news",
      label: "News",
      rank: 1,
      countryCode: "US",
      countryName: "United States",
    };
    const reddit: SourceHit = {
      title: "senate vote",
      kind: "reddit",
      label: "Reddit",
      rank: 3,
      countryCode: "WW",
      countryName: "Worldwide",
    };
    const only: SourceHit = {
      title: "local fair",
      kind: "google",
      label: "Google",
      rank: 1,
      countryCode: "US",
      countryName: "United States",
    };
    const merged = mergeSourceHits([news, reddit, only]);
    expect(merged.map((topic) => topic.query)).toEqual([
      "Senate vote",
      "local fair",
    ]);
    expect(merged[0]?.sources.map((source) => source.kind)).toEqual([
      "news",
      "reddit",
    ]);
    expect(merged[0]?.countryCode).toBe("US");
    expect(merged[0]!.heat).toBeGreaterThan(merged[1]!.heat);
  });

  it("interleaves platforms instead of filling the cap from one list", () => {
    const topics: MergedTopic[] = ["alpha", "beta", "gamma"].map((query, index) => ({
      query,
      category: null,
      countryCode: "US",
      countryName: "United States",
      volume: 0,
      heat: 100 - index,
      breakdown: [],
      sources: [{ kind: "google" as const, label: "Google" }],
    }));
    topics.push({
      query: "weibo topic",
      category: null,
      countryCode: "CN",
      countryName: "China",
      volume: 0,
      heat: 90,
      breakdown: [],
      sources: [{ kind: "weibo" as const, label: "Weibo" }],
    });
    const balanced = balanceTopics(topics, 3);
    expect(balanced.map((topic) => topic.query)).toEqual([
      "alpha",
      "weibo topic",
      "beta",
    ]);
  });
});
