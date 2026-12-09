import { rankPublishers, type MappedStory } from './news-coverage';
import type { PublisherCount } from './types';

export const stateNames: Record<string, string> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California',
  CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia',
  FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois',
  IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana',
  ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota',
  MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada',
  NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York',
  NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon',
  PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota',
  TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia',
  WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
};

export function getUsCoverage(story: MappedStory) {
  const byState = new Map<string, Map<string, number>>();
  let matched = 0;
  let total = 0;
  for (const article of story.articles) {
    if (!article.countryIds.includes('USA')) continue;
    total++;
    const code = article.publisherState;
    if (!code || !Object.hasOwn(stateNames, code)) continue;
    matched++;
    const outlets = byState.get(code) ?? new Map<string, number>();
    outlets.set(article.publisher, (outlets.get(article.publisher) ?? 0) + 1);
    byState.set(code, outlets);
  }
  const publishers: Record<string, PublisherCount[]> = {};
  const states = Array.from(byState, ([code, counts]) => {
    const outlets = rankPublishers(Array.from(counts, ([name, articleCount]) => ({name, articleCount})));
    publishers[code] = outlets;
    return {
      code, name: stateNames[code], outlets,
      articleCount: outlets.reduce((sum, outlet) => sum + outlet.articleCount, 0),
    };
  }).sort((a, b) => b.articleCount - a.articleCount || a.name.localeCompare(b.name, 'en'));
  return { states, publishers, matched, total };
}
