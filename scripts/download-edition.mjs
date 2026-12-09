import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const base = new URL('https://rowancooper.me/projects/atlas-news/data/');
const directory = fileURLToPath(new URL('../ui/public/data/', import.meta.url));
const files = [
  'countries.geojson', 'us-states.geojson', 'coverage-regions.json',
  'brand-reach.json', 'us-outlet-states.json', 'editions/headlines-en.json', 'coverage.json',
];

await mkdir(join(directory, 'editions'), { recursive: true });
const staging = await mkdtemp(join(directory, '.edition-'));
try {
  await mkdir(join(staging, 'editions'));
  const downloaded = [];
  for (const file of files) {
    const response = await fetch(new URL(file, base), { signal: AbortSignal.timeout(30000) });
    if (!response.ok) {
      if (response.status === 404 && file === 'editions/headlines-en.json') continue;
      throw new Error(`Could not download ${file} (HTTP ${response.status})`);
    }
    const body = await response.text();
    JSON.parse(body);
    await writeFile(join(staging, file), body);
    downloaded.push(file);
  }
  for (const file of downloaded) await rename(join(staging, file), join(directory, file));
  console.log('Atlas edition and map data are ready.');
} finally {
  await rm(staging, { recursive: true, force: true });
}
