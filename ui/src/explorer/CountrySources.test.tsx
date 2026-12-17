import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CountrySources } from './CountrySources';
import type { MarketPublisher } from './market-reach';

vi.mock('./source-audience', () => ({
  publisherAudience: (_: string, publisher: MarketPublisher) => publisher.weeklyReachPct
    ? { people: 1500000, sourceUrl: 'https://example.org/survey', method: 'Survey-based weekly reach.' } : null,
  rankedSourceArticles: (publisher: MarketPublisher) => publisher.articles.map((article, i) =>
    publisher.name === 'Example Wire' ? { article, reportedViews: i === 0
      ? { views: 12345, sourceUrl: article.url, observedAt: '2026-12-06T01:00:00Z' } : undefined }
    : publisher.weeklyReachPct ? { article, rank: i === 0 ? 2 : undefined, rankSourceUrl: 'https://example.org/popular' } : { article }),
}));

const articles = ['Budget announced', 'Government statement'].map((title, i) => ({
  title, url: `https://example.org/${i}`, publisher: 'Example Times', countryIds: ['IRL'],
}));
const publisher = { name: 'Example Times', articleCount: 2, weeklyReachPct: 20, articles };
function openSources(sources: MarketPublisher[]) {
  render(<CountrySources countryId="IRL" countryName="Ireland" publishers={sources} />);
  const trigger = screen.getByRole('button', { name: 'See sources in Ireland' });
  expect(trigger).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(trigger);
  expect(screen.getByRole('heading', { name: 'Most read publishers in Ireland' })).toBeInTheDocument();
}
describe('country story sources', () => {
  it('keeps publisher weekly reach distinct from per-article popularity', () => {
    openSources([publisher]);
    const toggle = screen.getByRole('button', { name: /Example Times/ });
    expect(toggle).toHaveTextContent('2 articles · Est. 1.5M weekly readers');
    expect(screen.queryByRole('link')).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByRole('link', { name: 'Budget announced' })).toHaveAttribute('href', articles[0].url);
    expect(screen.getByRole('link', { name: '#2 on publisher chart' })).toHaveAttribute('href', 'https://example.org/popular');
    expect(screen.getByText(/Article readership unavailable/)).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(screen.queryByRole('link', { name: 'Government statement' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'See sources in Ireland' }));
    expect(screen.queryByRole('button', { name: /Example Times/ })).toBeNull();
  });
  it('labels publisher-reported views with their geography and links their source', () => {
    openSources([{ ...publisher, name: 'Example Wire', weeklyReachPct: undefined }]);
    fireEvent.click(screen.getByRole('button', { name: /Example Wire/ }));
    expect(screen.getByRole('link', { name: '12,345 publisher-reported views worldwide' })).toHaveAttribute('href', articles[0].url);
    expect(screen.getByText('Readership unavailable')).toBeInTheDocument();
    expect(screen.getByText('Worldwide views may include repeat visits. Ordered by worldwide views, then newest first.')).toBeInTheDocument();
  });
  it('labels unknown audiences and chronological fallback', () => {
    openSources([{ ...publisher, weeklyReachPct: undefined }]);
    const toggle = screen.getByRole('button', { name: /Example Times/ });
    expect(toggle).toHaveTextContent('Weekly audience unavailable');
    fireEvent.click(toggle);
    expect(screen.getByText('Article readership unavailable. Newest first.')).toBeInTheDocument();
    expect(screen.getAllByRole('link')).toHaveLength(2);
  });
});
