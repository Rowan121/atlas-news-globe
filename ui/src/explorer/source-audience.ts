import audienceBases from './audience-bases.json';
import type { MarketPublisher } from './market-reach';
import type { CoverageArticle } from './news-coverage';

interface AudienceBase {
  people: number;
  sourceUrl: string;
  populationSource?: string;
  method: string;
}

const bases: Readonly<Record<string, AudienceBase>> = audienceBases;

export function publisherAudience(countryId: string, publisher: MarketPublisher, surveyYear?: number) {
  const base = bases[countryId];
  const percent = publisher.weeklyReachPct;
  if (surveyYear !== 2026 || !base || percent === undefined || !(percent > 0 && percent <= 100)) return null;
  return {
    people: Math.round(base.people * percent / 100),
    sourceUrl: base.sourceUrl,
    populationSource: base.populationSource,
    method: `2026 Reuters Institute weekly online brand reach (${percent}%) applied to the estimated adult online audience. ${base.method}`,
  };
}

interface SourceArticle {
  article: CoverageArticle;
  rank?: number;
  rankLabel?: string;
  rankSourceUrl?: string;
  reportedViews?: CoverageArticle['reportedViews'];
}

export function rankedSourceArticles(publisher: MarketPublisher, countryId: string): SourceArticle[] {
  const picked = publisher.articles.map((article): SourceArticle => {
    const entry: SourceArticle = { article };
    const chart = article.chartRanks?.[countryId];
    if (chart && Number.isSafeInteger(chart.rank) && chart.rank > 0 && /^https?:\/\//i.test(chart.sourceUrl)) {
      entry.rank = chart.rank;
      entry.rankLabel = chart.label;
      entry.rankSourceUrl = chart.sourceUrl;
    }
    const counter = article.reportedViews;
    if (counter && Number.isSafeInteger(counter.views) && counter.views >= 0 && typeof counter.observedAt === 'string' && /^https?:\/\//i.test(counter.sourceUrl)) {
      entry.reportedViews = counter;
    }
    return entry;
  });
  return picked.sort((a, b) =>
    (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER) ||
    (b.reportedViews?.views ?? -1) - (a.reportedViews?.views ?? -1) ||
    (Date.parse(b.article.publishedAt ?? '') || 0) - (Date.parse(a.article.publishedAt ?? '') || 0) ||
    a.article.title.localeCompare(b.article.title) || a.article.url.localeCompare(b.article.url));
}
