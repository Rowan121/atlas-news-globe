import { useId, useRef, useState, type ReactNode } from 'react';
import { CountrySources } from './CountrySources';
import { countryDisplayName, countryFlag, placeNameInSentence, storyRankLabel } from './country-display';
import { flagTheme } from './flag-theme';
import type { Country } from './types';
import type { StoryMarkets } from './market-reach';

interface CoverageRowProps {
  expanded: boolean;
  onToggle: () => void;
  className: string;
  heading: ReactNode;
  rankAction?: ReactNode;
  label?: string;
  current?: boolean;
  children: ReactNode;
}

export function CoverageRow({
  expanded, onToggle, className, heading, rankAction, label, current, children,
}: CoverageRowProps) {
  const panelId = useId();
  return (
    <div className="outlet-row">
      <div className={rankAction ? 'story-controls with-world-rank' : 'story-controls'}>
        <button
          type="button"
          className={className}
          aria-label={label}
          aria-current={current || undefined}
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={onToggle}
        >
          {heading}
        </button>
        {rankAction}
      </div>
      <div id={panelId} hidden={!expanded}>
        {expanded && children}
      </div>
    </div>
  );
}

const COUNTRIES_PER_PAGE = 10;

export function CountryRankings({ markets, names, ranks, feedSizes, tiedLocations, currentCountryId, surveyYear, onCountryPreview, onCountrySelect }: {
  markets: StoryMarkets;
  names: Record<string, string>;
  ranks: Readonly<Record<string, number>>;
  feedSizes: Readonly<Record<string, number>>;
  tiedLocations?: ReadonlySet<string>;
  currentCountryId?: string;
  surveyYear?: number;
  onCountryPreview: (id: string) => void;
  onCountrySelect: (country: Pick<Country, 'id' | 'name'>, link: HTMLButtonElement) => void;
}) {
  const [limit, setLimit] = useState(COUNTRIES_PER_PAGE);
  const listRef = useRef<HTMLElement>(null);
  // A new feed can put an unrelated row beneath a stationary pointer. Wait for
  // intentional movement before letting that row take over the globe.
  const [canHover, setCanHover] = useState(!currentCountryId);
  const startHover = (id: string) => {
    setCanHover(true);
    onCountryPreview(id);
  };
  const ranked = Object.entries(markets).sort(([a, first], [b, second]) =>
    ranks[a] - ranks[b] || second.articleCount - first.articleCount || second.publishers.length - first.publishers.length ||
    (names[a] ?? a).localeCompare(names[b] ?? b, 'en'));
  const visibleIds = ranked.slice(0, limit).map(([id]) => id);
  // Keep sources reachable when the current country falls beyond the first ten.
  if (currentCountryId && markets[currentCountryId] && !visibleIds.includes(currentCountryId)) {
    visibleIds.push(currentCountryId);
  }
  const showMore = () => {
    setLimit(limit + COUNTRIES_PER_PAGE);
    requestAnimationFrame(() => {
      listRef.current?.querySelectorAll<HTMLButtonElement>('.country-toggle')[limit]?.focus({ preventScroll: true });
    });
  };
  return (
    <section className="nested-countries" aria-label="Countries by story rank" ref={listRef}>
      {visibleIds.map(id => {
        const name = countryDisplayName(id, names[id] ?? id);
        const label = storyRankLabel(ranks[id], name);
        const count = feedSizes[id];
        const rankDetail = `#${ranks[id]} of ${count} tracked ${count === 1 ? 'story' : 'stories'} in ${placeNameInSentence(name)}.`
          + (tiedLocations?.has(id) ? ' Coverage scores are tied. Edition order breaks the tie.' : '');
        return (
          <div key={id} className={`outlet-row country-sources-row${canHover ? ' can-hover' : ''}`} style={flagTheme(id)}
            onPointerEnter={event => { if (canHover && event.pointerType !== 'touch') onCountryPreview(id); }}
            onPointerMove={canHover ? undefined : event => { if (event.pointerType !== 'touch') startHover(id); }}
            onWheel={canHover ? undefined : () => startHover(id)}
            onFocus={event => {
              if (!event.currentTarget.contains(event.relatedTarget)) onCountryPreview(id);
            }}>
            <button type="button" className="country-toggle" aria-label={label}
              title={rankDetail} aria-description={rankDetail}
              aria-current={currentCountryId === id ? 'location' : undefined}
              onClick={event => onCountrySelect({ id, name }, event.currentTarget)}>
              <span className="country-flag" aria-hidden="true">{countryFlag(id)}</span>
              <span>{label}</span>
            </button>
            <CountrySources countryId={id} countryName={name} surveyYear={surveyYear}
              publishers={markets[id].publishers} />
          </div>
        );
      })}
      {limit < ranked.length && (
        <button type="button" className="countries-see-more" onClick={showMore}>See more</button>
      )}
    </section>
  );
}
