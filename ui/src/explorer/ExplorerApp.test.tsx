import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { NewsExplorer, ExplorerApp } from './ExplorerApp';
import { placeNameInSentence } from './country-display';
import { EnglishTitles } from './Headline';
import {
  prepareStories,
  snapshotIsRecent,
  type NewsSnapshot,
} from './news-coverage';
import { buildMarketCoverage, type ReachSurvey } from './market-reach';
import type { Country, GlobeViewProps } from './types';

vi.mock('./GlobeView', () => ({
  GlobeView: ({ mode, publishersByCountry, onCountrySelect, geography, usStatePublishers, selectedCountry, highlightedCountryId }: GlobeViewProps) => (
    <div
      data-testid="map"
      data-mode={mode}
      data-countries={Object.keys(publishersByCountry).join(',')}
      data-selected-country={selectedCountry?.id}
      data-highlighted-country={highlightedCountryId ?? undefined}
      data-geography={geography}
      data-publishers={JSON.stringify(publishersByCountry)}
      data-states={JSON.stringify(usStatePublishers)}
    >
      {([
        { id: 'CAN', name: 'Canada', coordinates: [-106, 56] },
        { id: 'JPN', name: 'Japan', coordinates: [138, 36] },
        { id: 'MNG', name: 'Mongolia', coordinates: [103, 46] },
        { id: 'USA', name: 'United States', coordinates: [-98, 38] },
      ] satisfies Country[]).map((country) => (
        <button key={country.id} onClick={() => onCountrySelect(country)}>
          Pick {country.name}
        </button>
      ))}
      {selectedCountry?.id === 'USA' && (
        <button onClick={() => onCountrySelect({ ...selectedCountry, state: {
          code: 'HI', name: 'Hawaii', coordinates: [-157, 21],
        } })}>Pick Hawaii</button>
      )}
    </div>
  ),
}));
const article = (n: number, publisher: string, countryIds: string[]) => ({
  url: `https://example.com/${n}`,
  title: `Report ${n}`,
  publisher,
  countryIds,
});
function fixture(): NewsSnapshot {
  return {
    generatedAt: new Date().toISOString(),
    windowStart: new Date(Date.now() - 86400000).toISOString(),
    windowEnd: new Date().toISOString(),
    countries: { USA: 'United States of America', CAN: 'Canada', JPN: 'Japan' },
    geography: 'publisher-country',
    stories: [
      {
        id: 'one',
        title: 'Energy agreement',
        articles: [
          article(1, 'Post', ['USA']),
          article(1, 'Post', ['USA']),
          article(2, 'Star', ['CAN']),
          article(3, 'World', ['CAN']),
        ],
      },
      {
        id: 'two',
        title: 'Rail link',
        articles: [article(4, 'Star', ['CAN']), article(5, 'Daily', ['JPN'])],
      },
    ],
  };
}
function mount(snapshot = fixture()) {
  return render(
    <NewsExplorer snapshot={snapshot} stories={prepareStories(snapshot)} />,
  );
}
const feed = () => within(document.getElementById('atlas-feed')!);
const sidebar = () => within(screen.getByRole('complementary'));
function openPanel(buttonName: string | RegExp) {
  const button = sidebar().getByRole('button', { name: buttonName });
  if (button.getAttribute('aria-expanded') !== 'true') fireEvent.click(button);
  return expandedPanel(buttonName);
}
function expandedPanel(buttonName: string | RegExp) {
  const button = sidebar().getByRole('button', { name: buttonName });
  expect(button).toHaveAttribute('aria-expanded', 'true');
  const panel = document.getElementById(button.getAttribute('aria-controls')!);
  expect(panel).toBeVisible();
  return panel!;
}
const selectedStory = () => feed().getByRole('button', { current: true });
const countryButton = (rank: number, country: string) =>
  feed().getByRole('button', { name: `#${rank} story in ${placeNameInSentence(country)}` });
const countryButtons = () => within(feed().getByRole('region', { name: 'Countries by story rank' }))
  .getAllByRole('button', { name: /^#\d+ story in / });
const showGlobalButton = () => sidebar().getByRole('button', { name: 'Show global stories' });
const worldwideButton = (rank: number) => feed().getByRole('button', { name: `#${rank} story globally` });
const storyTitles = () => Array.from(document.querySelectorAll('.news-story strong'), el => el.textContent);
function fixtureWithRankedCountries() {
  const snapshot = fixture();
  snapshot.countries.AUS = 'Australia';
  const reports = [
    ...Array.from({ length: 14 }, (_, i) => article(100 + i, 'US Wire', ['USA'])),
    ...Array.from({ length: 12 }, (_, i) => article(200 + i, 'Japan Daily', ['JPN'])),
    ...Array.from({ length: 12 }, (_, i) => article(300 + i, 'Australia Times', ['AUS'])),
    ...Array.from({ length: 11 }, (_, i) =>
      article(400 + i, `Canada ${String(i + 1).padStart(2, '0')}`, ['CAN']),
    ),
    article(411, 'Canada 01', ['CAN']),
  ];
  snapshot.stories[0].articles = [...reports, reports[0]];
  return snapshot;
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
beforeAll(() => {
  for (const method of ['scrollTo', 'scrollIntoView']) {
    Object.defineProperty(HTMLElement.prototype, method, { configurable: true, value: vi.fn() });
  }
});

describe('News coverage', () => {
  it('counts a duplicate article once and assigns its observed countries only once', () => {
    const data = fixture();
    data.stories[0].articles.push(article(1, 'Post', ['USA', 'JPN']));
    const story = prepareStories(data)[0];
    expect(story.articles).toHaveLength(3);
    expect(story.publisherCount).toBe(3);
    expect(story.publishersByCountry.USA).toEqual([
      { name: 'Post', articleCount: 1 },
    ]);
    expect(story.publishersByCountry.JPN).toEqual(
      story.publishersByCountry.USA,
    );
  });
  it('omits single-country stories before ranking the global, country and state feeds', () => {
    const snapshot = fixture();
    snapshot.provenance = { usPublisherStates: { matchedArticles: 4, representedStates: 2 } };
    snapshot.stories[0].articles[0].publisherState = 'HI';
    snapshot.stories.push({
      id: 'domestic-only', title: 'Domestic bulletin',
      articles: [
        { ...article(20, 'Island News', ['USA', 'USA']), publisherState: 'HI' },
        { ...article(21, 'Honolulu Daily', ['USA']), publisherState: 'HI' },
        { ...article(22, 'Mainland Wire', ['USA']), publisherState: 'OH' },
      ],
    });
    mount(snapshot);
    expect(storyTitles()).toEqual(['Energy agreement', 'Rail link']);
    openPanel(/^Energy agreement/);
    expect(countryButton(1, 'United States')).toHaveAccessibleDescription(/#1 of 1 tracked story/);
    fireEvent.click(countryButton(1, 'United States'));
    expect(storyTitles()).toEqual(['Energy agreement']);
    expect(selectedStory()).toHaveAccessibleName('Energy agreement #1 story in the United States');
    expect(worldwideButton(1)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Pick Hawaii' }));
    expect(storyTitles()).toEqual(['Energy agreement']);
    expect(selectedStory()).toHaveAccessibleName('Energy agreement #1 story in Hawaii');
  });

  it('loads an empty feed when the entire edition contains only single-country stories', async () => {
    const snapshot = fixture();
    snapshot.stories = snapshot.stories.map((story, index) => ({
      ...story, localOnly: true, articles: [article(index, 'Wire', [index === 0 ? 'CAN' : 'JPN'])],
    }));
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/coverage.json')
      ? { ok: true, json: async () => snapshot } : { ok: false }));
    render(<ExplorerApp />);
    expect(await screen.findByText('No multi-country stories in this feed.')).toBeVisible();
    expect(storyTitles()).toEqual([]);
    expect(screen.getByTestId('map')).toHaveAttribute('data-countries', '');
    fireEvent.click(screen.getByRole('button', { name: 'Pick Canada' }));
    expect(storyTitles()).toEqual([]);
    expect(feed().queryByRole('button', { name: /^See sources/ })).toBeNull();
  });

  it('opens on the widest reported story and labels its globe without duplicating the headline', () => {
    mount();
    expect(sidebar().getByRole('heading', { name: 'Most read globally' })).toBeVisible();
    expect(selectedStory()).toHaveAccessibleName('Energy agreement #1 story globally');
    expect(selectedStory()).not.toHaveTextContent(/outlets|articles/);
    const globe = within(screen.getByRole('region', { name: 'What are people reading in different places?' }));
    expect(globe.getByText('What are people reading in different places?')).toBeVisible();
    expect(globe.queryByText('Energy agreement')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('names the selected place in the globe question, including a state with an empty feed', () => {
    mount();
    const globeHeading = () => screen.getByRole('heading', { level: 2 });
    const globalQuestion = 'What are people reading in different places?';
    expect(globeHeading()).toHaveAccessibleName(globalQuestion);

    fireEvent.click(screen.getByRole('button', { name: 'Pick Canada' }));
    expect(globeHeading()).toHaveAccessibleName('What are people reading in Canada?');
    openPanel(/^Energy agreement/);
    const unitedStates = countryButton(1, 'United States');
    fireEvent.pointerEnter(unitedStates, { pointerType: 'mouse' });
    expect(globeHeading()).toHaveAccessibleName('What are people reading in Canada?');
    fireEvent.click(unitedStates);
    expect(globeHeading()).toHaveAccessibleName('What are people reading in the United States?');

    fireEvent.click(screen.getByRole('button', { name: 'Pick Hawaii' }));
    expect(storyTitles()).toEqual([]);
    expect(globeHeading()).toHaveAccessibleName('What are people reading in Hawaii?');
    fireEvent.click(showGlobalButton());
    expect(globeHeading()).toHaveAccessibleName(globalQuestion);
  });

  it('opens one country list at a time and keeps the globe on a story after its list is collapsed', () => {
    mount();
    const globe = screen.getByTestId('map');
    expect(globe).toHaveAttribute('data-mode', 'world');
    openPanel(/^Energy agreement/);
    expect(globe).toHaveAttribute('data-mode', 'story');
    const railPanel = openPanel(/^Rail link/);
    expect(feed().getByRole('button', { name: /^Energy agreement/ })).toHaveAttribute('aria-expanded', 'false');
    expect(selectedStory()).toHaveTextContent('Rail link');
    expect(within(railPanel).getAllByRole('button', { name: /^#/ })).toHaveLength(2);
    expect(within(railPanel).getAllByRole('button', { name: /^See sources in/ })).toHaveLength(2);
    expect(countryButton(2, 'Canada')).toHaveTextContent('#2 story in Canada');
    expect(countryButton(1, 'Japan')).toHaveTextContent('#1 story in Japan');
    expect(screen.getByTestId('map')).toHaveAttribute('data-countries', 'CAN,JPN');
    fireEvent.click(selectedStory());
    expect(selectedStory()).toHaveAttribute('aria-expanded', 'false');
    expect(globe).toHaveAttribute('data-mode', 'world');
    expect(screen.getByTestId('map')).toHaveAttribute('data-countries', 'CAN,JPN');
  });

  it('keeps the last country highlighted until another preview or the story closes', () => {
    mount();
    openPanel(/^Rail link/);
    const canada = countryButton(2, 'Canada');
    const japan = countryButton(1, 'Japan');
    const map = screen.getByTestId('map');
    fireEvent.pointerEnter(canada, { pointerType: 'mouse' });
    expect(map).toHaveAttribute('data-highlighted-country', 'CAN');
    fireEvent.pointerLeave(canada, { pointerType: 'mouse' });
    expect(map).toHaveAttribute('data-highlighted-country', 'CAN');
    fireEvent.focus(japan);
    expect(map).toHaveAttribute('data-highlighted-country', 'JPN');
    fireEvent.blur(japan);
    expect(map).toHaveAttribute('data-highlighted-country', 'JPN');
    expect(map).not.toHaveAttribute('data-selected-country');
    expect(selectedStory()).toHaveTextContent('Rail link');
    fireEvent.click(selectedStory());
    expect(map).not.toHaveAttribute('data-highlighted-country');
  });

  it('keeps the same story open and focused at its local rank across country links', () => {
    const snapshot = fixture();
    snapshot.stories.push({
      id: 'japan-lead', title: 'Tokyo update', localOnly: true,
      articles: [article(20, 'Tokyo News', ['JPN']), article(21, 'Tokyo News', ['JPN']), article(22, 'Pacific News', ['USA'])],
    });
    mount(snapshot);
    openPanel(/^Rail link/);
    const map = screen.getByTestId('map');
    const bars = map.dataset.publishers;
    for (const [name, id, flag, titles] of [
      ['Canada', 'CAN', '🇨🇦', ['Energy agreement', 'Rail link']],
      ['Japan', 'JPN', '🇯🇵', ['Tokyo update', 'Rail link']],
    ] as const) {
      expect(countryButton(2, name)).toHaveTextContent(flag);
      fireEvent.click(countryButton(2, name));
      expect(sidebar().getByRole('heading', { name: name })).toBeVisible();
      expect(storyTitles()).toEqual(titles);
      expect(selectedStory()).toHaveTextContent('Rail link');
      expect(selectedStory()).toHaveTextContent(`#2 story in ${name}`);
      expect(worldwideButton(2)).toBeVisible();
      expect(selectedStory()).toHaveAttribute('aria-expanded', 'true');
      expect(feed().getByRole('region', { name: 'Countries by story rank' })).toBeVisible();
      expect(selectedStory()).toHaveFocus();
      expect(map.dataset.selectedCountry).toBe(id);
      expect(map.dataset.publishers).toBe(bars);
      expect(countryButton(2, 'Canada')).toBeVisible();
      expect(countryButton(2, 'Japan')).toBeVisible();
      expect(countryButton(2, name)).toHaveAttribute('aria-current', 'location');
      expect(countryButtons().filter(row => row.hasAttribute('aria-current'))).toHaveLength(1);
    }
  });

  it('ignores a country that slides under the pointer until the visitor moves or scrolls', () => {
    mount();
    openPanel(/^Rail link/);
    const map = screen.getByTestId('map');
    fireEvent.click(countryButton(2, 'Canada'));
    const japan = countryButton(1, 'Japan');
    fireEvent.pointerEnter(japan, { pointerType: 'mouse' });
    expect(map).not.toHaveAttribute('data-highlighted-country');
    fireEvent.pointerMove(japan, { pointerType: 'mouse' });
    expect(map).toHaveAttribute('data-highlighted-country', 'JPN');
    fireEvent.click(japan);
    const canada = countryButton(2, 'Canada');
    fireEvent.pointerEnter(canada, { pointerType: 'mouse' });
    expect(map).not.toHaveAttribute('data-highlighted-country');
    fireEvent.wheel(canada, { deltaY: 25 });
    expect(map).toHaveAttribute('data-highlighted-country', 'CAN');
  });

  it('resets open sources on country navigation and on collapse', () => {
    mount();
    openPanel(/^Energy agreement/);
    const usSources = () => feed().getByRole('button', { name: 'See sources in the United States' });
    fireEvent.click(usSources());
    expect(feed().getByRole('heading', { name: 'Most read publishers in the United States' })).toBeVisible();
    expect(sidebar().getByRole('heading', { name: 'Most read globally' })).toBeVisible();
    fireEvent.click(countryButton(1, 'Canada'));
    expect(selectedStory()).toHaveAttribute('aria-expanded', 'true');
    expect(countryButton(1, 'Canada')).toHaveAttribute('aria-current', 'location');
    expect(usSources()).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(usSources());
    expect(feed().getByRole('heading', { name: 'Most read publishers in the United States' })).toBeVisible();
    expect(sidebar().getByRole('heading', { name: 'Canada' })).toBeVisible();
    fireEvent.click(feed().getByRole('button', { name: 'See sources in Canada' }));
    expect(feed().getByRole('heading', { name: 'Most read publishers in Canada' })).toBeVisible();
    fireEvent.click(feed().getByRole('button', { name: /Star.*1 article/i }));
    expect(feed().getByRole('link', { name: 'Report 2' })).toHaveAttribute('href', 'https://example.com/2');
    fireEvent.click(selectedStory());
    expect(selectedStory()).toHaveAttribute('aria-expanded', 'false');
    expect(feed().queryByRole('region', { name: 'Countries by story rank' })).toBeNull();
    expect(feed().queryByRole('button', { current: 'location' })).toBeNull();
    expect(feed().queryByRole('button', { name: /^See sources/ })).toBeNull();
    expect(feed().queryByRole('link', { name: 'Report 2' })).toBeNull();
    openPanel(/^Energy agreement/);
    expect(feed().getByRole('button', { name: 'See sources in Canada' })).toHaveAttribute('aria-expanded', 'false');
    openPanel(/^Rail link/);
    expect(feed().getByRole('button', { name: 'See sources in Canada' })).toHaveAttribute('aria-expanded', 'false');
    expect(feed().queryByRole('link', { name: 'Report 2' })).toBeNull();
    fireEvent.click(feed().getByRole('button', { name: 'See sources in Canada' }));
    fireEvent.click(feed().getByRole('button', { name: /Star.*1 article/i }));
    expect(feed().getByRole('link', { name: 'Report 4' })).toBeVisible();
    fireEvent.click(worldwideButton(2));
    expect(feed().getByRole('button', { name: 'See sources in Japan' })).toHaveAttribute('aria-expanded', 'false');
    expect(feed().getByRole('button', { name: 'See sources in Canada' })).toHaveAttribute('aria-expanded', 'true');
    expect(feed().getByRole('link', { name: 'Report 4' })).toBeVisible();
  });

  it('aligns the expanded local story with its previous headline, not the lower country link', () => {
    mount();
    openPanel(/^Rail link/);
    const list = document.getElementById('atlas-feed')!;
    const canada = countryButton(2, 'Canada');
    const heading = selectedStory();
    // The same article moves from 180px to 500px in the new feed, before scrolling.
    const rect = (top: number, height: number) => new DOMRect(0, top, 300, height);
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(rect(100, 500));
    vi.spyOn(canada, 'getBoundingClientRect').mockReturnValue(rect(360, 44));
    vi.spyOn(heading, 'getBoundingClientRect').mockReturnValueOnce(rect(180, 80)).mockReturnValue(rect(500, 80));
    list.scrollTop = 50;
    fireEvent.click(canada);
    expect(selectedStory()).toHaveAttribute('aria-expanded', 'true');
    expect(list.scrollTop).toBe(370);
  });

  it('opens a local leader at its own global rank and keeps its country list expanded', () => {
    mount();
    openPanel(/^Rail link/);
    fireEvent.click(countryButton(1, 'Japan'));
    expect(sidebar().getByRole('heading', { name: 'Japan' })).toBeVisible();
    expect(selectedStory()).toHaveTextContent('#1 story in Japan');
    const worldwide = worldwideButton(2);
    expect(worldwide).toHaveTextContent('🌐');
    expect(selectedStory()).not.toContainElement(worldwide);
    fireEvent.click(worldwide);
    expect(sidebar().getByRole('heading', { name: 'Most read globally' })).toBeVisible();
    expect(storyTitles()).toEqual(['Energy agreement', 'Rail link']);
    expect(selectedStory()).toHaveTextContent('Rail link');
    expect(selectedStory()).toHaveTextContent('#2 story globally');
    expect(selectedStory()).toHaveFocus();
    expect(selectedStory()).toHaveAttribute('aria-expanded', 'true');
    expect(countryButton(1, 'Japan')).toBeVisible();
    expect(screen.getByTestId('map')).not.toHaveAttribute('data-selected-country');
  });

  it('follows an open story to its local rank and starts at the leader when browsing', () => {
    mount();
    openPanel(/^Rail link/);
    fireEvent.click(screen.getByRole('button', { name: 'Pick Canada' }));
    expect(storyTitles()).toEqual(['Energy agreement', 'Rail link']);
    expect(selectedStory()).toHaveAccessibleName('Rail link #2 story in Canada');
    expect(selectedStory()).toHaveAttribute('aria-expanded', 'false');
    expect(selectedStory()).toHaveFocus();
    expect(feed().queryByRole('button', { name: /^See sources/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Pick Canada' }));
    expect(selectedStory()).toHaveAccessibleName('Energy agreement #1 story in Canada');
    expect(selectedStory()).toHaveAttribute('aria-expanded', 'false');
    // Japan only has the rail story, so an unranked selection falls back to its leader.
    openPanel(/^Energy agreement/);
    fireEvent.click(screen.getByRole('button', { name: 'Pick Japan' }));
    expect(selectedStory()).toHaveAccessibleName('Rail link #1 story in Japan');
  });

  it('identifies a tie only in markets where other stories have the same local evidence', () => {
    const snapshot = fixture();
    snapshot.stories.push({
      id: 'domestic', title: 'Local report', localOnly: true,
      articles: [article(55, 'Canadian Wire', ['CAN']), article(56, 'US Wire', ['USA'])],
    });
    mount(snapshot);
    openPanel(/^Rail link/);
    const tied = countryButton(2, 'Canada');
    const sole = countryButton(1, 'Japan');
    const tieDisclosure = /tied|tie\b|equal|same score/i;
    expect(tied).toHaveAccessibleDescription(/#2 of 3 tracked stories in Canada/);
    expect(sole).toHaveAccessibleDescription(/#1 of 1 tracked story in Japan/);
    expect(tied.getAttribute('title')).toMatch(tieDisclosure);
    expect(tied.getAttribute('aria-description')).toMatch(tieDisclosure);
    expect(sole.getAttribute('title')).not.toMatch(tieDisclosure);
    expect(sole.getAttribute('aria-description')).not.toMatch(tieDisclosure);
    openPanel(/^Energy agreement/);
    expect(countryButton(1, 'Canada').getAttribute('aria-description')).not.toMatch(tieDisclosure);
  });

  it('appends ten country links at a time and starts over after collapsing or switching stories', () => {
    const snapshot = fixture();
    const names = Array.from({ length: 23 }, (_, i) => `Market ${String(i + 1).padStart(2, '0')}`);
    snapshot.stories[0].articles = names.map((name, i) => {
      const id = `M${i}`;
      snapshot.countries[id] = name;
      return article(100 + i, 'Post', [id]);
    }).reverse();
    mount(snapshot);
    const more = () => feed().getByRole('button', { name: /See more/i });
    const expectPage = (size: number) => {
      const rows = countryButtons();
      expect(rows).toHaveLength(size);
      rows.forEach((row, i) => expect(row).toHaveTextContent(`#1 story in ${names[i]}`));
    };
    openPanel(/^Energy agreement/);
    expectPage(10);
    fireEvent.click(more());
    expectPage(20);
    fireEvent.click(more());
    expectPage(23);
    expect(feed().queryByRole('button', { name: /See more/i })).not.toBeInTheDocument();
    fireEvent.click(selectedStory());
    openPanel(/^Energy agreement/);
    expectPage(10);
    fireEvent.click(more());
    openPanel(/^Rail link/);
    expect(countryButtons()).toHaveLength(2);
    openPanel(/^Energy agreement/);
    expectPage(10);
  });

  it('sorts countries by the local story rank, then article count, outlet count, and country name', () => {
    const snapshot = fixtureWithRankedCountries();
    snapshot.countries.FRA = 'France';
    snapshot.stories[0].articles.push(article(600, 'Paris Daily', ['FRA']));
    snapshot.stories.push({
      id: 'us-lead', title: 'US update', localOnly: true,
      articles: [...Array.from({ length: 15 }, (_, i) => article(700 + i, 'US Wire', ['USA'])), article(715, 'Paris Daily', ['FRA'])],
    });
    mount(snapshot);
    openPanel(/^Energy agreement/);
    const countries = countryButtons();
    expect(countries).toHaveLength(5);
    ['#1 story in Canada', '#1 story in Australia', '#1 story in Japan', '#1 story in France', '#2 story in the United States'].forEach((label, index) => {
      expect(countries[index]).toHaveTextContent(label);
    });
    expect(feed().queryByRole('button', { name: /article|publisher/i })).not.toBeInTheDocument();
    expect(feed().queryByRole('link')).not.toBeInTheDocument();
    expect(feed().queryByText(/Most read publishers|Canada 01/)).not.toBeInTheDocument();
    openPanel(/^Rail link/);
    expect(countryButton(2, 'Canada')).toBeVisible();
    expect(countryButton(2, 'Japan')).toBeVisible();
  });
  it.each([
    { country: 'Mongolia', storyCount: 0 },
    { country: 'Japan', storyCount: 1 },
  ])('returns from $country to the global feed using the globe shortcut', ({
    country,
    storyCount,
  }) => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: `Pick ${country}` }));
    expect(sidebar().getByRole('heading', { name: country })).toBeVisible();
    const globe = showGlobalButton();
    expect(globe).toBeVisible();
    expect(sidebar().queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
    expect(feed().queryAllByRole('button', { name: /^(Energy agreement|Rail link)/ })).toHaveLength(storyCount);
    if (storyCount) {
      expect(selectedStory()).toHaveTextContent('Rail link');
      expect(selectedStory()).toHaveAttribute('aria-expanded', 'false');
    } else {
      expect(feed().queryByRole('button', { current: true })).toBeNull();
      expect(screen.getByTestId('map')).toHaveAttribute('data-countries', '');
    }
    expect(sidebar().queryByText('No coverage in this snapshot')).not.toBeInTheDocument();
    expect(sidebar().queryByText('Browse world stories')).not.toBeInTheDocument();
    fireEvent.click(globe);
    expect(sidebar().getByRole('heading', { name: 'Most read globally' })).toBeVisible();
    expect(feed().getByRole('button', { name: /^Energy agreement/ })).toBeVisible();
    expect(feed().getByRole('button', { name: /^Rail link/ })).toBeVisible();
  });
  it('does not present a stale coverage window as today even if rebuilt now', () => {
    const snapshot = fixture();
    snapshot.windowEnd = '2020-02-11T12:00:00Z';
    mount(snapshot);
    expect(screen.queryByRole('heading', { name: /today/i })).toBeNull();
    expect(
      screen.getByRole('heading', { name: 'Most read globally' }),
    ).toBeInTheDocument();
    expect(snapshotIsRecent('invalid')).toBe(false);
  });
  it('offers retry when the snapshot cannot be loaded and opens the recovered edition', async () => {
    let requests = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.endsWith('/coverage.json') && ++requests > 1
          ? { ok: true, json: async () => fixture() }
          : { ok: false },
      ),
    );
    render(<ExplorerApp />);
    fireEvent.click(await screen.findByText('Try again'));
    expect(
      await screen.findByRole('button', { name: /^Energy agreement/ }),
    ).toBeInTheDocument();
  });
});

const survey: ReachSurvey = {
  year: 2026,
  source: 'https://example.org/survey',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  markets: {
    JPN: {
      name: 'Japan',
      source: 'https://example.org/jp',
      brands: [
        { name: 'The Post', domains: ['example.com'], weeklyReachPct: 12 },
        { name: 'The Star', domains: ['star.example.org'], weeklyReachPct: 25 },
      ],
    },
    CAN: {
      name: 'Canada',
      source: 'https://example.org/ca',
      brands: [
        { name: 'The Star', domains: ['star.example.org'], weeklyReachPct: 31 },
      ],
    },
    GBR: {
      name: 'United Kingdom',
      source: 'https://example.org/uk',
      brands: [
        { name: 'The Post', domains: ['example.com'], weeklyReachPct: 5 },
      ],
    },
  },
};
function fixtureWithSurveyCoverage() {
  const snapshot = fixture();
  snapshot.stories[0].articles[2].url = 'https://star.example.org/2';
  for (const article of snapshot.stories[1].articles) {
    article.url = article.url.replace('example.com', 'unmatched.example.org');
  }
  return snapshot;
}
it('merges direct local and cross-border evidence and counts a URL matched by both routes once', () => {
  const snapshot = fixtureWithSurveyCoverage();
  const coverage = buildMarketCoverage(prepareStories(snapshot), survey);
  const local = coverage.get('one')!.CAN;
  expect(local.articleCount).toBe(2);
  expect(local.weightedArticles).toBeCloseTo(.31);
  expect(local.publishers.map(p => [p.name, p.articleCount, p.weeklyReachPct])).toEqual([
    ['The Star', 1, 31], ['World', 1, undefined],
  ]);
  expect(coverage.get('one')!.USA.publishers[0].name).toBe('Post');
  expect(coverage.get('one')!.GBR.publishers[0].articleCount).toBe(2);
  render(<NewsExplorer snapshot={snapshot} stories={prepareStories(snapshot)} survey={survey} />);
  const map = screen.getByTestId('map');
  expect(Object.keys(JSON.parse(map.dataset.publishers!)).sort()).toEqual(['CAN', 'GBR', 'JPN', 'USA']);
  fireEvent.click(screen.getByRole('button', { name: 'Pick Canada' }));
  expect(feed().getByRole('button', { name: /^Rail link/ })).toBeVisible();
  openPanel(/^Energy agreement/);
  expect(countryButton(1, 'United Kingdom')).toBeVisible();
  expect(feed().queryByText('The Star')).not.toBeInTheDocument();
});

it('orders country stories by reach times article volume, then falls back to actual local coverage', () => {
  const snapshot = fixtureWithSurveyCoverage();
  const reports = [5, 6, 7].map(n => ({ ...article(n, 'Star', ['CAN']), url: 'https://star.example.org/' + n }));
  snapshot.stories[1].articles = reports;
  snapshot.stories.push({ id: 'regional', title: 'Regional wire report', localOnly: true, articles: [
    article(8, 'Canadian Wire', ['CAN']), article(9, 'US Wire', ['USA']),
  ] });
  render(<NewsExplorer snapshot={snapshot} stories={prepareStories(snapshot)} survey={survey} />);
  // The Canadian publisher's surveyed readership in Japan supplies the second market.
  expect(feed().getByRole('button', { name: /^Rail link/ })).toBeVisible();
  expect(feed().queryByRole('button', { name: /^Regional wire report/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Pick Canada' }));
  expect(storyTitles()).toEqual(['Rail link', 'Energy agreement', 'Regional wire report']);
  const domestic = within(openPanel(/^Regional wire report/));
  expect(domestic.getByRole('button', { name: 'See sources in Canada' })).toHaveAttribute('aria-expanded', 'false');
  expect(countryButton(3, 'Canada')).toBeVisible();
  expect(domestic.queryByText('Canadian Wire')).not.toBeInTheDocument();
  expect(feed().getAllByRole('button', { name: /story globally/i })).toEqual([
    worldwideButton(2), worldwideButton(1),
  ]);
  expect(selectedStory().closest('.story-controls')?.querySelector('.world-rank')).toBeNull();
  fireEvent.click(worldwideButton(2));
  expect(selectedStory()).toHaveAccessibleName('Rail link #2 story globally');
  expect(selectedStory()).toHaveAttribute('aria-expanded', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Pick Japan' }));
  expect(feed().queryByRole('button', { name: /^Regional wire report/ })).not.toBeInTheDocument();
  expect(selectedStory()).toHaveTextContent('Rail link');
  expect(selectedStory()).toHaveAttribute('aria-expanded', 'false');
});

it('does not count a lookalike or an ambiguous brand domain as audience evidence', () => {
  const snapshot = fixture();
  snapshot.stories[0].articles.forEach(a => { a.url = a.url.replace('example.com', 'notexample.com'); });
  const unknown = buildMarketCoverage(prepareStories(snapshot), survey).get('one')!;
  expect(unknown.GBR).toBeUndefined();
  expect(unknown.CAN.weightedArticles).toEqual(0);
  const conflicting = { ...survey, markets: { CAN: { ...survey.markets.CAN, brands: [
    ...survey.markets.CAN.brands, { name: 'Another outlet', domains: ['star.example.org'], weeklyReachPct: 24 },
  ] } } };
  const local = buildMarketCoverage(prepareStories(fixtureWithSurveyCoverage()), conflicting).get('one')!.CAN;
  expect(local.weightedArticles).toEqual(0);
  expect(local.publishers.map(p => p.name)).toEqual(['Star', 'World']);
});

it('preserves state heat while hiding publisher and article controls', () => {
  const snapshot = fixtureWithSurveyCoverage();
  snapshot.provenance = { usPublisherStates: { matchedArticles: 3, representedStates: 2 } };
  snapshot.stories[0].articles.push(
    { ...article(551, 'Local station', ['USA']), publisherState: 'HI' },
    { ...article(552, 'Local station', ['USA']), publisherState: 'HI' },
    { ...article(553, 'Town daily', ['USA']), publisherState: 'OH' },
  );
  render(<NewsExplorer snapshot={snapshot} stories={prepareStories(snapshot)} survey={survey} />);
  expect(JSON.parse(screen.getByTestId('map').dataset.states!)).toEqual({
    HI: [{ name: 'Local station', articleCount: 2 }], OH: [{ name: 'Town daily', articleCount: 1 }],
  });
  openPanel(/^Energy agreement/);
  fireEvent.click(countryButton(1, 'United States'));
  expect(selectedStory()).toHaveTextContent('Energy agreement');
  expect(feed().queryByText('Local station')).not.toBeInTheDocument();
  expect(feed().queryByText('Town daily')).not.toBeInTheDocument();
  expect(feed().queryByRole('link')).not.toBeInTheDocument();
});

it('uses reporting from state-based outlets for the state feed and returns globally from a state', () => {
  const snapshot = fixture();
  snapshot.provenance = { usPublisherStates: { matchedArticles: 1, representedStates: 1 } };
  snapshot.stories[1].articles.push({ ...article(45, 'Honolulu Daily', ['USA']), publisherState: 'HI' });
  snapshot.stories[0].articles.push(article(46, 'Kyoto News', ['JPN']), article(47, 'Tokyo News', ['JPN']));
  mount(snapshot);
  fireEvent.click(screen.getByRole('button', { name: 'Pick United States' }));
  fireEvent.click(screen.getByRole('button', { name: 'Pick Hawaii' }));
  expect(sidebar().getByRole('heading', { name: 'Hawaii' })).toBeVisible();
  expect(selectedStory()).toHaveAccessibleName('Rail link #1 story in Hawaii');
  expect(selectedStory()).toHaveAttribute('aria-expanded', 'false');
  expect(feed().queryByRole('button', { name: /^Energy agreement/ })).toBeNull();
  fireEvent.click(showGlobalButton());
  expect(sidebar().getByRole('heading', { name: 'Most read globally' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Pick United States' }));
  fireEvent.click(screen.getByRole('button', { name: 'Pick Hawaii' }));
  fireEvent.click(worldwideButton(2));
  expect(sidebar().getByRole('heading', { name: 'Most read globally' })).toBeVisible();
  expect(selectedStory()).toHaveTextContent('Rail link');
  expect(selectedStory()).toHaveTextContent('#2 story globally');
  expect(selectedStory()).toHaveAttribute('aria-expanded', 'true');
});

it('marks an English translation wherever that headline appears and keeps originals unmarked', () => {
  const snapshot = fixture();
  const original = 'Acuerdo de energía';
  snapshot.stories[0].title = original;
  snapshot.stories[0].articles[0].title = original;
  render(<EnglishTitles.Provider value={{ [original]: 'Energy deal' }}>
    <NewsExplorer snapshot={snapshot} stories={prepareStories(snapshot)} />
  </EnglishTitles.Provider>);
  expect(selectedStory()).toHaveTextContent('Energy deal (translated)');
  expect(within(selectedStory()).getByText('(translated)')).toHaveAttribute('title', original);
  expect(feed().getByRole('button', { name: /^Rail link/ })).not.toHaveTextContent('(translated)');
  openPanel(/^Energy deal/);
  fireEvent.click(countryButton(1, 'United States'));
  expect(within(selectedStory()).getByText('(translated)')).toHaveAttribute('title', original);
});
