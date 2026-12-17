import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { GlobeView } from './GlobeView';
import { CountryRankings, CoverageRow } from './CoverageRow';
import { EnglishTitles, Headline } from './Headline';
import {
  prepareStories,
  type CoverageArticle,
  type MappedStory,
  type NewsSnapshot,
} from './news-coverage';
import { buildMarketCoverage, type ReachSurvey } from './market-reach';
import type { FeedLocation, PublisherCount } from './types';
import { getUsCoverage } from './us-coverage';
import { rankLocationFeeds } from './location-rankings';
import { countryDisplayName, placeNameInSentence, storyRankLabel } from './country-display';
import { flagTheme } from './flag-theme';

const noHoverAction = () => {};
const emptyArticles: CoverageArticle[] = [];
const emptyStories: MappedStory[] = [];
const emptyPublishers: Record<string, PublisherCount[]> = {};
const canAnimate = () => typeof Element.prototype.animate === 'function'
  && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function ExplorerApp() {
  const [data, setData] = useState<{
    snapshot: NewsSnapshot;
    stories: MappedStory[];
    survey?: ReachSurvey;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [englishTitles, setEnglishTitles] = useState<Record<string, string>>({});
  useEffect(() => {
    const controller = new AbortController();
    void fetch(`${import.meta.env.BASE_URL}data/editions/headlines-en.json`, {
      signal: controller.signal, cache: 'no-cache',
    }).then(async response => {
      if (!response.ok) return;
      const titles = await response.json();
      if (!controller.signal.aborted && titles && typeof titles === 'object' && !Array.isArray(titles)) {
        setEnglishTitles(titles);
      }
    }).catch(() => { /* Original headlines are available with the edition. */ });
    async function load() {
      try {
        const [response, survey] = await Promise.all([
          fetch(`${import.meta.env.BASE_URL}data/coverage.json`, {
            signal: controller.signal,
            cache: 'no-cache',
          }),
          fetch(`${import.meta.env.BASE_URL}data/brand-reach.json`, {
            signal: controller.signal,
            cache: 'no-cache',
          })
            .then(async (r) =>
              r.ok ? ((await r.json()) as ReachSurvey) : undefined,
            )
            .catch(() => undefined),
        ]);
        if (!response.ok) throw new Error('Snapshot unavailable');
        const snapshot: NewsSnapshot = await response.json();
        if (
          !Number.isFinite(Date.parse(snapshot.windowEnd)) ||
          !Number.isFinite(Date.parse(snapshot.windowStart))
        )
          throw new Error('Missing observation window');
        const stories = prepareStories(snapshot);
        if (!stories.length) throw new Error('No usable stories');
        if (!controller.signal.aborted)
          setData({
            snapshot,
            stories,
            survey: survey?.markets ? survey : undefined,
          });
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt]);
  if (data)
    return (
      <EnglishTitles.Provider value={englishTitles}>
        <NewsExplorer snapshot={data.snapshot} stories={data.stories} survey={data.survey} />
      </EnglishTitles.Provider>
    );
  return (
    <main className="edition-status" aria-live="polite">
      <p>
        {failed
          ? 'The news edition could not be loaded.'
          : 'Loading the latest coverage…'}
      </p>
      {failed && (
        <button
          onClick={() => {
            setFailed(false);
            setAttempt((value) => value + 1);
          }}
        >
          Try again
        </button>
      )}
    </main>
  );
}

export function NewsExplorer({
  snapshot,
  stories,
  survey,
}: {
  snapshot: NewsSnapshot;
  stories: MappedStory[];
  survey?: ReachSurvey;
}) {
  const [country, setCountry] = useState<FeedLocation | null>(null);
  const [storyId, setStoryId] = useState<string | null>(null);
  const [storyExpanded, setStoryExpanded] = useState(false);
  const [countryListVersion, setCountryListVersion] = useState(0);
  const [highlightedCountryId, setHighlightedCountryId] = useState<string | null>(null);
  const placeName = country && (country.state?.name ?? countryDisplayName(country.id, country.name));
  const marketCoverage = useMemo(() => buildMarketCoverage(stories, survey), [stories, survey]);
  const multiCountryStories = useMemo(() => stories.filter(item =>
    Object.keys(marketCoverage.get(item.id)!).length >= 2), [stories, marketCoverage]);
  const worldStories = useMemo(() => multiCountryStories.filter(item => !item.localOnly), [multiCountryStories]);
  const countryNames = useMemo(() => ({
    ...Object.fromEntries(Object.entries(survey?.markets ?? {}).map(([id, market]) => [id, market.name])),
    ...snapshot.countries,
  }), [snapshot.countries, survey]);
  const countryRankings = useMemo(() => rankLocationFeeds(multiCountryStories, item =>
    Object.entries(marketCoverage.get(item.id)!).map(([id, market]) => ({
      id, reach: market.weightedArticles, articles: market.articleCount, outlets: market.publishers.length,
    }))), [multiCountryStories, marketCoverage]);
  const hasStateData = snapshot.geography === 'publisher-country' && Boolean(snapshot.provenance?.usPublisherStates);
  const usCoverage = useMemo(() => hasStateData
    ? new Map(multiCountryStories.map(item => [item.id, getUsCoverage(item)])) : undefined, [hasStateData, multiCountryStories]);
  const stateRankings = useMemo(() => usCoverage && rankLocationFeeds(multiCountryStories, item =>
    usCoverage.get(item.id)!.states.map(state => ({
      id: state.code, articles: state.articleCount, outlets: state.outlets.length,
    }))), [multiCountryStories, usCoverage]);
  const visibleStories = country?.state ? stateRankings?.feeds.get(country.state.code) ?? emptyStories
    : country ? countryRankings.feeds.get(country.id) ?? emptyStories : worldStories;
  const story = visibleStories.find(item => item.id === storyId) ?? visibleStories[0];
  const storyMarkets = story && marketCoverage.get(story.id);
  const globePublishers = useMemo(() => Object.fromEntries(
    Object.entries(storyMarkets ?? {}).map(([id, market]) => [
      id,
      market.publishers.map(({ name, articleCount, weeklyReachPct }) => ({ name, articleCount, weeklyReachPct })),
    ]),
  ), [storyMarkets]);
  const hasReach = Object.values(storyMarkets ?? {}).some(market => market.weightedArticles > 0);
  const worldRanks = useMemo(() => new Map(
    worldStories.map((item, index) => [item.id, index + 1]),
  ), [worldStories]);
  const feedRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const previousCountry = useRef(country);
  const headlineAnchor = useRef<number | null>(null);
  const lift = useRef<Animation | null>(null);
  const cancelLift = useCallback(() => {
    lift.current?.cancel();
    lift.current = null;
  }, []);
  useEffect(() => cancelLift, [cancelLift]);

  useLayoutEffect(() => {
    if (previousCountry.current === country) return;
    previousCountry.current = country;
    const feed = feedRef.current;
    if (!feed) return;
    const anchor = headlineAnchor.current;
    headlineAnchor.current = null;
    const row = feed.querySelector<HTMLButtonElement>('.news-story[aria-current="true"]');
    (row ?? headingRef.current)?.focus({ preventScroll: true });
    if (row) {
      const bounds = feed.getBoundingClientRect();
      const headline = row.getBoundingClientRect();
      // The same headline can have a different rank and a different height in the new feed.
      const top = Math.max(bounds.top, Math.min(anchor ?? bounds.top, bounds.bottom - headline.height - 44));
      feed.scrollTop += headline.top - top;
      if (anchor !== null && canAnimate()) {
        const timing = { duration: 190, easing: 'ease-out' };
        headingRef.current?.closest('.feed-heading')?.animate([{ opacity: 0.45 }, { opacity: 1 }], timing);
        feed.querySelector('.nested-countries')?.animate([
          { clipPath: 'inset(0 0 100% 0)', opacity: 0.4 },
          { clipPath: 'inset(0)', opacity: 1 },
        ], timing);
      }
    } else {
      feed.scrollTo({ top: 0 });
    }
  }, [country]);

  useLayoutEffect(() => {
    if (!storyExpanded) return;
    const feed = feedRef.current;
    const row = feed?.querySelector<HTMLButtonElement>('.news-story[aria-expanded="true"]');
    if (!feed || !row || !feed.clientHeight) return;
    const bounds = feed.getBoundingClientRect();
    const headline = row.getBoundingClientRect();
    // Only move the story pane. Leave the globe visible when the list changes.
    if (headline.top < bounds.top || headline.bottom + 44 > bounds.bottom) {
      feed.scrollTop += headline.top - bounds.top;
    }
  }, [story?.id, storyExpanded, country]);

  const selectCountry = useCallback((next: FeedLocation, nextStoryId: string | null = null, anchor: number | null = null) => {
    cancelLift();
    headlineAnchor.current = anchor;
    setHighlightedCountryId(null);
    setCountry({ ...next, name: countryNames[next.id] ?? next.name });
    setStoryId(nextStoryId);
    setStoryExpanded(anchor !== null);
    // A fresh country list closes any publisher panels left open in the previous feed.
    if (anchor !== null) setCountryListVersion(version => version + 1);
  }, [cancelLift, countryNames]);
  const followRank = (next: FeedLocation, id: string, link: HTMLButtonElement) => {
    cancelLift();
    const feed = feedRef.current!;
    const headline = feed.querySelector('.news-story[aria-expanded="true"]')!;
    const target = Math.max(feed.getBoundingClientRect().top, headline.getBoundingClientRect().top);
    const offset = target - link.getBoundingClientRect().top;
    const open = () => selectCountry(next, id, target);
    if (offset >= -1 || !canAnimate()) {
      open();
      return;
    }
    link.classList.add('is-lifting');
    const motion = link.animate([
      { transform: 'translateY(0)' }, { transform: `translateY(${offset}px)` },
    ], { duration: 180, easing: 'cubic-bezier(.2,.75,.25,1)', fill: 'forwards' });
    lift.current = motion;
    motion.oncancel = () => link.classList.remove('is-lifting');
    motion.onfinish = () => {
      if (lift.current === motion) open();
    };
  };
  const showWorldwide = (item?: MappedStory) => {
    cancelLift();
    setHighlightedCountryId(null);
    setCountry(null);
    setStoryId(item?.id ?? null);
    setStoryExpanded(Boolean(item));
  };
  const toggleStory = (next: MappedStory) => {
    cancelLift();
    setHighlightedCountryId(null);
    setStoryExpanded(next.id !== story?.id || !storyExpanded);
    setStoryId(next.id);
  };
  return (
    <div className="atlas-app">
      <a className="atlas-skip" href="#atlas-feed">
        Skip to stories
      </a>
      <main className="atlas-workspace">
        <aside className="news-sidebar" aria-label="Browse stories" style={country ? flagTheme(country.id) : undefined}>
          <div className={country ? 'feed-heading country-heading' : 'feed-heading'}>
            <div className="feed-title-row">
              <h1 ref={headingRef} tabIndex={-1} aria-live="polite"
                title={country?.state ? 'Ranked by articles from local outlets.'
                  : country ? 'Ranked by coverage and available weekly publisher reach in this country.'
                    : 'Estimated from the number of countries and outlets covering each story.'}>
                {placeName ?? <>Most read globally <span className="global-globe" aria-hidden="true">🌍</span></>}
              </h1>
              {country && (
                <button className="global-home" type="button" aria-label="Show global stories" title="Show global stories"
                  onClick={() => showWorldwide()}><span aria-hidden="true">🌍</span></button>
              )}
            </div>
          </div>
          <div
            className="story-feed"
            id="atlas-feed"
            ref={feedRef}
            tabIndex={-1}
          >
            {!visibleStories.length && <p className="state-empty">No multi-country stories in this feed.</p>}
            {visibleStories.map((item, index) => {
              const selected = story?.id === item.id;
              const worldRank = worldRanks.get(item.id);
              const markets = marketCoverage.get(item.id)!;
              return (
                <CoverageRow
                  key={item.id}
                  className={`news-story${selected ? ' is-selected' : ''}`}
                  current={selected}
                  expanded={selected && storyExpanded}
                  onToggle={() => toggleStory(item)}
                  heading={<>
                    <strong><Headline title={item.title} /></strong>{' '}
                    <span className="story-rank">{storyRankLabel(index + 1, placeName)}</span>
                  </>}
                  rankAction={country && worldRank !== undefined && (
                    <button type="button" className="world-rank" onClick={() => showWorldwide(item)}>
                      {storyRankLabel(worldRank)} <span aria-hidden="true">🌐</span>
                    </button>
                  )}
                >
                  <CountryRankings key={countryListVersion} markets={markets} names={countryNames}
                    ranks={countryRankings.ranks.get(item.id)!}
                    feedSizes={countryRankings.feedSizes} tiedLocations={countryRankings.tiedLocations.get(item.id)}
                    currentCountryId={country?.state ? undefined : country?.id}
                    surveyYear={survey?.year}
                    onCountryPreview={setHighlightedCountryId}
                    onCountrySelect={(next, link) => followRank(next, item.id, link)} />
                </CoverageRow>
              );
            })}
          </div>
        </aside>
        <section className="globe-panel" aria-labelledby="globe-heading">
          <h2 className="globe-heading" id="globe-heading">
            What are people reading in {placeName ? placeNameInSentence(placeName) : 'different places'}?
          </h2>
          <div className="globe-stage">
            <GlobeView
              mode={country || storyExpanded ? 'story' : 'world'}
              geography={hasReach ? 'brand-reach' : snapshot.geography}
              reachYear={survey?.year}
              publishersByCountry={globePublishers}
              usStatePublishers={usCoverage && (story ? usCoverage.get(story.id)!.publishers : emptyPublishers)}
              storyArticles={story?.articles ?? emptyArticles}
              highlightedCountryId={highlightedCountryId}
              selectedCountry={country}
              onCountrySelect={next => selectCountry(next, storyExpanded ? story?.id : null)}
              onCountryHover={noHoverAction}
            />
          </div>
        </section>
      </main>
    </div>
  );
}
