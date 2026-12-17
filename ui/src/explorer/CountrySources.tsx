import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Headline } from './Headline';
import { placeNameInSentence } from './country-display';
import { countLabel } from './news-coverage';
import type { MarketPublisher } from './market-reach';
import { publisherAudience, rankedSourceArticles } from './source-audience';
import './CountrySources.css';

const people = new Intl.NumberFormat('en', { notation: 'compact', maximumSignificantDigits: 2 });

interface CountrySourcesProps {
  countryId: string;
  countryName: string;
  publishers: MarketPublisher[];
  surveyYear?: number;
}

// Keep the trigger and the beginning of newly expanded content in the scrolling feed.
function usePanelReveal<T extends HTMLElement>(open: boolean) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const panel = ref.current;
    const feed = panel?.closest<HTMLElement>('.story-feed');
    if (!open || !panel || !feed) return;
    const visible = feed.getBoundingClientRect();
    const bounds = panel.getBoundingClientRect();
    const preview = Math.min(100, bounds.height, visible.height / 3);
    if (bounds.top + preview > visible.bottom) feed.scrollTop += bounds.top + preview - visible.bottom;
  }, [open]);
  return ref;
}

function PublisherSources({ publisher, countryId, surveyYear }: {
  publisher: MarketPublisher;
  countryId: string;
  surveyYear?: number;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const panelRef = usePanelReveal<HTMLDivElement>(open);
  const audience = publisherAudience(countryId, publisher, surveyYear);
  const articles = useMemo(() => open ? rankedSourceArticles(publisher, countryId) : [], [open, publisher, countryId]);
  const hasChart = articles.some(entry => entry.rank !== undefined);
  const hasViews = articles.some(entry => entry.reportedViews !== undefined);
  const order = [];
  if (hasChart) order.push('publisher chart rank');
  if (articles.some(entry => entry.rank === undefined && entry.reportedViews)) order.push('worldwide views');
  if (articles.some(entry => entry.rank === undefined && !entry.reportedViews)) order.push('newest first');
  const orderLabel = order.length === 1 && order[0] === 'newest first' ? 'Newest first.' : `Ordered by ${order.join(', then ')}.`;
  const reach = audience ? `Est. ${people.format(audience.people)} weekly readers`
    : publisher.weeklyReachPct !== undefined ? `${publisher.weeklyReachPct}% weekly reach` : 'Weekly audience unavailable';

  return (
    <li className="source-publisher">
      <button type="button" className="source-publisher-toggle" aria-controls={id}
        aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="source-publisher-name">{publisher.name}</span>
        <span className="source-publisher-meta">
          {countLabel(publisher.articleCount, 'article')} · {reach}
        </span>
        <span className="source-publisher-sign" aria-hidden="true">{open ? '−' : '+'}</span>
      </button>
      <div id={id} ref={panelRef} hidden={!open}>
        {open && <>
          <p className="source-reading-note">
            {hasViews ? 'Worldwide views may include repeat visits. ' : 'Article readership unavailable. '}
            {articles.length > 1 && orderLabel}
            {audience && <> <a href={audience.sourceUrl} title={audience.method} target="_blank" rel="noopener noreferrer">Audience estimate</a></>}
          </p>
          <ol className="source-article-list" aria-label={`Articles from ${publisher.name}`}>
            {articles.map(({ article, rank, rankLabel, rankSourceUrl, reportedViews }) => {
              const chartPosition = `#${rank} on ${rankLabel ?? 'publisher chart'}`;
              return (
                <li key={article.url}>
                  <a href={article.url} target="_blank" rel="noopener noreferrer"><Headline title={article.title} /></a>
                  {rank !== undefined && <span className="source-article-meta">
                    {rankSourceUrl
                      ? <a href={rankSourceUrl} target="_blank" rel="noopener noreferrer">{chartPosition}</a>
                      : chartPosition}
                  </span>}
                  {reportedViews && <span className="source-article-meta">
                    <a href={reportedViews.sourceUrl} target="_blank" rel="noopener noreferrer"
                      title={`Publisher total observed ${reportedViews.observedAt.slice(0, 10)}`}>
                      {countLabel(reportedViews.views, 'publisher-reported view')} worldwide
                    </a>
                  </span>}
                  {!reportedViews && hasViews && (
                    <span className="source-article-meta">Readership unavailable</span>
                  )}
                </li>
              );
            })}
          </ol>
        </>}
      </div>
    </li>
  );
}

export function CountrySources({ countryId, countryName, publishers, surveyYear }: CountrySourcesProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const panelRef = usePanelReveal<HTMLElement>(open);
  const hasReach = publishers.some(publisher => publisher.weeklyReachPct !== undefined);
  return <>
    <button type="button" className="country-sources-trigger" aria-expanded={open}
      aria-label={`See sources in ${placeNameInSentence(countryName)}`}
      aria-controls={id} onClick={() => setOpen(!open)}>See sources</button>
    <section id={id} ref={panelRef} hidden={!open} className="country-sources-panel" aria-labelledby={`${id}-title`}>
      {open && <>
        <h3 id={`${id}-title`}>Most read publishers in {placeNameInSentence(countryName)}</h3>
        {publishers.length > 1 && !hasReach && <p className="source-reading-note">Ordered by article count.</p>}
        {publishers.length === 0 ? <p className="source-reading-note">No publishers in this edition.</p> : (
          <ol>
            {publishers.map(publisher => (
              <PublisherSources key={publisher.articles[0]?.url ?? publisher.name} publisher={publisher} countryId={countryId} surveyYear={surveyYear} />
            ))}
          </ol>
        )}
      </>}
    </section>
  </>;
}
