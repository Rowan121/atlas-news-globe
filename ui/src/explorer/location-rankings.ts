import type { MappedStory } from './news-coverage';

interface LocationScore {
  id: string;
  reach?: number;
  articles: number;
  outlets: number;
}

function compareScores(a: LocationScore, b: LocationScore) {
  return (b.reach ?? 0) - (a.reach ?? 0) || b.articles - a.articles || b.outlets - a.outlets;
}

// The country links and globe use the exact positions from the destination feed.
export function rankLocationFeeds(stories: MappedStory[], scores: (story: MappedStory) => LocationScore[]) {
  const entries = new Map<string, { story: MappedStory; score: LocationScore }[]>();
  for (const story of stories) {
    for (const score of scores(story)) {
      let group = entries.get(score.id);
      if (!group) {
        group = [];
        entries.set(score.id, group);
      }
      group.push({ story, score });
    }
  }

  const feeds = new Map<string, MappedStory[]>();
  const ranks = new Map<string, Record<string, number>>();
  const tiedLocations = new Map<string, Set<string>>();
  const feedSizes: Record<string, number> = {};
  for (const [id, group] of entries) {
    group.sort((a, b) => compareScores(a.score, b.score));
    feedSizes[id] = group.length;
    feeds.set(id, group.map(({ story, score }, index) => {
      const previous = group[index - 1];
      const next = group[index + 1];
      if ((previous && !compareScores(previous.score, score)) || (next && !compareScores(next.score, score))) {
        const tied = tiedLocations.get(story.id) ?? new Set<string>();
        tied.add(id);
        tiedLocations.set(story.id, tied);
      }
      let places = ranks.get(story.id);
      if (!places) {
        places = {};
        ranks.set(story.id, places);
      }
      places[id] = index + 1;
      return story;
    }));
  }
  return { feeds, ranks, tiedLocations, feedSizes };
}
