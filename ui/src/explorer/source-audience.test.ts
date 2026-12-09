import { describe, expect, it } from 'vitest';
import { publisherAudience, rankedSourceArticles } from './source-audience';
import type { MarketPublisher } from './market-reach';
import type { CoverageArticle } from './news-coverage';

const record = (title: string, extra: Partial<CoverageArticle> = {}): CoverageArticle => ({
  title, publisher: 'Publisher', url: `https://example.org/${title}`, countryIds: ['GBR'], ...extra,
});
const outlet = (articles: CoverageArticle[] = []): MarketPublisher => ({
  name: 'Publisher', weeklyReachPct: 20, articleCount: articles.length, articles,
});

describe('source audience evidence', () => {
  it('scales a brand percentage against its reviewed adult online audience for the survey year', () => {
    expect(publisherAudience('GBR', outlet(), 2026)?.people).toBe(9_820_000);
    expect(publisherAudience('IRL', outlet(), 2026)?.people).toBe(797_354);
    expect(publisherAudience('IND', outlet(), 2026)).toBeNull();
    expect(publisherAudience('GBR', outlet(), 2027)).toBeNull();
    expect(publisherAudience('GBR', { ...outlet(), weeklyReachPct: undefined }, 2026)).toBeNull();
  });
  it('keeps ranked markets distinct and uses observed views, then newest, for the other articles', () => {
    const date = '2026-12-06T00:35:00Z';
    const chart = { rank: 2, label: 'BBC UK edition', sourceUrl: 'https://www.bbc.co.uk/news', observedAt: date };
    const views = { views: 8260, sourceUrl: 'https://example.org/count', observedAt: date };
    const articles = [record('latest', { publishedAt: date }), record('ranked', { chartRanks: {GBR: chart} }),
      record('zero', {reportedViews: {...views, views: 0}}), record('viewed', {reportedViews: views}), record('undated')];
    const local = rankedSourceArticles(outlet(articles), 'GBR');
    expect(local.map(row=>row.article.title)).toEqual(['ranked','viewed','zero','latest','undated']);
    expect(local[0].rankLabel).toBe('BBC UK edition');
    expect(local[1]).not.toHaveProperty('estimatedReaders');
    const other = rankedSourceArticles(outlet(articles), 'IRL');
    expect(other[0].article.title).toBe('viewed');
    expect(other.every(row=>row.rank===undefined)).toBe(true);
    expect(articles[0].title).toBe('latest');
  });
});
