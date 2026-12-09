import type { CoverageArticle, MappedStory } from './news-coverage';
import type { PublisherCount } from './types';

interface SurveyBrand {
  name: string;
  domains: string[];
  weeklyReachPct: number;
}

export interface ReachSurvey {
  year: number;
  source: string;
  licenseUrl: string;
  markets: Record<string, { name: string; source: string; brands: SurveyBrand[] }>;
}

export interface MarketPublisher extends PublisherCount {
  articles: CoverageArticle[];
}

export interface CountryStoryCoverage {
  publishers: MarketPublisher[];
  articleCount: number;
  weightedArticles: number;
}

export type StoryMarkets = Record<string, CountryStoryCoverage>;

// Weekly reach measures use of the outlet, so this is a ranking signal, not a reader count.
export function reachWeightedArticles(publishers: PublisherCount[]) {
  return publishers.reduce((sum, p) => sum + p.articleCount * (p.weeklyReachPct ?? 0), 0) / 100;
}

function normalizedHost(host: string) {
  return host.toLowerCase().replace(/^www\./, '');
}

function brandsByHost(survey?: ReachSurvey) {
  const hosts = new Map<string, Map<string, SurveyBrand | null>>();
  for (const [country, market] of Object.entries(survey?.markets ?? {})) {
    for (const brand of market.brands) {
      if (!(brand.weeklyReachPct > 0 && brand.weeklyReachPct <= 100)) continue;
      for (const domain of brand.domains) {
        const host = normalizedHost(domain);
        const markets = hosts.get(host) ?? new Map<string, SurveyBrand | null>();
        const prior = markets.get(country);
        // A shared domain cannot identify which of two outlets published an article.
        markets.set(country, prior === undefined || prior?.name === brand.name ? brand : null);
        hosts.set(host, markets);
      }
    }
  }
  return hosts;
}

export function buildMarketCoverage(stories: MappedStory[], survey?: ReachSurvey) {
  const hosts = brandsByHost(survey);
  const byStory = new Map<string, StoryMarkets>();
  for (const story of stories) {
    const markets = new Map<string, Map<string, MarketPublisher>>();
    for (const article of story.articles) {
      const host = normalizedHost(new URL(article.url).hostname);
      const matches = hosts.get(host);
      const countryIds = new Set(article.countryIds);
      for (const [id, brand] of matches ?? []) {
        if (brand && (!story.localOnly || story.publishersByCountry[id])) countryIds.add(id);
      }
      for (const id of countryIds) {
        const brand = matches?.get(id);
        const key = brand ? 'brand:' + brand.name : 'outlet:' + article.publisher;
        const outlets = markets.get(id) ?? new Map<string, MarketPublisher>();
        const publisher = outlets.get(key) ?? {
          name: brand?.name ?? article.publisher,
          weeklyReachPct: brand?.weeklyReachPct,
          articleCount: 0,
          articles: [],
        };
        publisher.articles.push(article);
        publisher.articleCount++;
        outlets.set(key, publisher);
        markets.set(id, outlets);
      }
    }
    const coverage: StoryMarkets = {};
    for (const [id, outlets] of markets) {
      const publishers = [...outlets.values()].sort((a, b) =>
        (b.weeklyReachPct ?? 0) - (a.weeklyReachPct ?? 0) ||
        b.articleCount - a.articleCount || a.name.localeCompare(b.name, 'en'));
      coverage[id] = {
        publishers,
        articleCount: publishers.reduce((sum, outlet) => sum + outlet.articleCount, 0),
        weightedArticles: reachWeightedArticles(publishers),
      };
    }
    byStory.set(story.id, coverage);
  }
  return byStory;
}
