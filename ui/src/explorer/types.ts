import type { CoverageArticle } from './news-coverage';

export interface Country {
  id: string;
  name: string;
  coordinates: [number, number];
}

export interface StoryVersion {
  id: string;
  countryId: string;
  publisher: string;
  title: string;
  language: string;
  prominence: number;
  excerpt: string;
}

export interface Story {
  id: string;
  title: string;
  summary: string;
  category: string;
  globalRank: number;
  coverage: Record<string, number>;
  versions: StoryVersion[];
  accent: string;
}

export type CoverageGeography = 'news-edition' | 'publisher-country';

export interface PublisherCount {
  name: string;
  articleCount: number;
  weeklyReachPct?: number;
}

export type FeedLocation = Pick<Country, 'id' | 'name'> & {
  state?: { code: string; name: string; coordinates: [number, number] };
};

export interface GlobeViewProps {
  mode: 'world' | 'story';
  publishersByCountry: Record<string, PublisherCount[]>;
  usStatePublishers?: Record<string, PublisherCount[]>;
  storyArticles: CoverageArticle[];
  storyCountryRanks: Readonly<Record<string, number>>;
  storyStateRanks?: Readonly<Record<string, number>>;
  geography: CoverageGeography | 'brand-reach';
  reachYear?: number;
  selectedCountry: FeedLocation | null;
  highlightedCountryId?: string | null;
  onCountrySelect: (country: FeedLocation) => void;
  onCountryHover: (country: Country | null) => void;
}
