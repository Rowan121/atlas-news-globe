// Keep country identity stable across editions, stories, and local regions.
const warm: Record<string, string> = {
  RUS: '#a73843', CAN: '#d35c39', CHN: '#bf4531', USA: '#cd3f4f',
  BRA: '#b65a24', AUS: '#b04754', IND: '#bd532e', ARG: '#bd6350',
  KAZ: '#a7415c', DZA: '#a85236',
};

export function countryColor(countryId: string): string {
  if (warm[countryId]) return warm[countryId];
  let hash = 0;
  for (const letter of countryId) hash = (hash * 31 + letter.charCodeAt(0)) >>> 0;
  const hue = 112 + ((hash * 137) % 16200) / 100;
  const saturation = 47 + hash % 19;
  const lightness = 31 + hash % 10;
  return `hsl(${hue.toFixed(2)}, ${saturation}%, ${lightness}%)`;
}
