import type { CoverageGeography, PublisherCount } from './types';

export interface CoverageArticle {
  title: string;
  url: string;
  publisher: string;
  publishedAt?: string | null;
  countryIds: string[];
  publisherState?: string;
  chartRanks?: Record<string, { rank: number; label: string; sourceUrl: string; observedAt: string }>;
  reportedViews?: { views: number; sourceUrl: string; observedAt: string };
}

interface RawStory {
  localOnly?: boolean;
  id: string;
  title: string;
  articles: CoverageArticle[];
}
export interface NewsSnapshot {
  generatedAt: string;
  windowStart: string;
  windowEnd: string;
  geography: CoverageGeography;
  countries: Record<string, string>;
  stories: RawStory[];
  provenance?: { usPublisherStates?: { matchedArticles: number; representedStates: number } };
}
export interface MappedStory extends RawStory {
  publishers: PublisherCount[];
  publishersByCountry: Record<string, PublisherCount[]>;
  publisherCount: number;
  countryCount: number;
}

export function rankPublishers(publishers: PublisherCount[]): PublisherCount[] {
  return [...publishers].sort(
    (a, b) =>
      b.articleCount - a.articleCount || a.name.localeCompare(b.name, 'en'),
  );
}

function publishersFromCounts(counts: Map<string, number>) {
  return rankPublishers(
    Array.from(counts, ([name, articleCount]) => ({ name, articleCount })),
  );
}

export function prepareStories(snapshot: NewsSnapshot): MappedStory[] {
  return snapshot.stories
    .flatMap((story) => {
      const articles = new Map<string, CoverageArticle>();
      for (const article of story.articles) {
        if (
          !URL.canParse(article.url) ||
          !/^https?:\/\//i.test(article.url) ||
          !article.publisher.trim() ||
          !article.title.trim()
        )
          continue;
        const prior = articles.get(article.url);
        const countryIds = [
          ...new Set([...(prior?.countryIds ?? []), ...article.countryIds]),
        ].filter((id) => Object.hasOwn(snapshot.countries, id));
        articles.set(article.url, { ...(prior ?? article), countryIds });
      }
      const worldwideCounts = new Map<string, number>();
      const groups = new Map<string, Map<string, number>>();
      for (const article of articles.values()) {
        worldwideCounts.set(article.publisher, (worldwideCounts.get(article.publisher) ?? 0) + 1);
        for (const id of article.countryIds) {
          const counts = groups.get(id) ?? new Map<string, number>();
          counts.set(
            article.publisher,
            (counts.get(article.publisher) ?? 0) + 1,
          );
          groups.set(id, counts);
        }
      }
      const publishersByCountry = Object.fromEntries(
        Array.from(groups, ([id, counts]) => [id, publishersFromCounts(counts)] as const),
      );
      return groups.size
        ? [
            {
              ...story,
              articles: [...articles.values()],
              publishers: publishersFromCounts(worldwideCounts),
              publishersByCountry,
              publisherCount: worldwideCounts.size,
              countryCount: groups.size,
            },
          ]
        : [];
    })
    .sort(
      (a, b) =>
        Number(Boolean(a.localOnly)) - Number(Boolean(b.localOnly)) ||
        b.countryCount - a.countryCount ||
        b.publisherCount - a.publisherCount ||
        b.articles.length - a.articles.length ||
        a.title.localeCompare(b.title),
    );
}

export function snapshotIsRecent(windowEnd: string, now = Date.now()) {
  const age = now - Date.parse(windowEnd);
  return age >= -300_000 && age <= 24 * 3600_000;
}

export function countLabel(
  n: number,
  singular: string,
  plural = `${singular}s`,
) {
  return `${n.toLocaleString()} ${n === 1 ? singular : plural}`;
}
