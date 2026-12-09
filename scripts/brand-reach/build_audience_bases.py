"""Build reviewed adult-online population bases for the 2026 brand reach survey."""
import argparse
import csv
import gzip
import io
import json
import urllib.request
from pathlib import Path

DEST = Path(__file__).resolve().parents[2] / 'ui/src/explorer/audience-bases.json'
OFCOM = 'https://www.ofcom.org.uk/siteassets/resources/documents/research-and-data/online-research/online-nation/2025/online-nations-report-2025.pdf#page=12'
IPSOS = 'https://iris-au.ipsos.com/ipsos-iris-moving-to-18-measurement/'
PEW_US = 'https://www.pewresearch.org/fact-sheet/internet-broadband/'
CENSUS = 'https://www2.census.gov/programs-surveys/popest/tables/2020-2025/state/detail/SCPRC-EST2025-18%2BPOP.xlsx'
PEW_EU = 'https://www.pewresearch.org/wp-content/uploads/sites/20/2025/09/SR_25.09_global-internet-usage_topline.pdf#page=2'
EUROSTAT = 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/demo_pjan?lang=en&time=2025&sex=T&unit=NR&geo='
WPP = ('https://population.un.org/wpp/assets/Excel%20Files/1_Indicator%20(Standard)/'
       'CSV_FILES/WPP2024_PopulationBySingleAgeSex_Medium_2024-2100.csv.gz')
# The same Pew adult internet use item is also available in these DNR markets.
WPP_MARKETS = {'JPN':86, 'KOR':93, 'ARG':92, 'BRA':92, 'MEX':83, 'IDN':82, 'TUR':88}
CSO = 'https://ws.cso.ie/public/api.restful/PxStat.Data.Cube_API.ReadDataset/'
# Pew Spring 2025 Q105: 100 minus the published non-use and DK/refused shares.
MARKETS = {'FRA': ('FR',91), 'DEU': ('DE',93), 'GRC': ('EL',92),
           'HUN': ('HU',88), 'ITA': ('IT',89), 'NLD': ('NL',96),
           'POL': ('PL',91), 'ESP': ('ES',92), 'SWE': ('SE',96)}


def fetch(url):
    with urllib.request.urlopen(url, timeout=25) as response:
        return json.load(response)


def value(table, keys):
    index = 0
    for dim, size, key in zip(table['id'], table['size'], keys):
        index = index * size + table['dimension'][dim]['category']['index'].index(key)
    return table['value'][index]


def ireland():
    usage = fetch(CSO + 'ICA76/JSON-stat/2.0/en')
    population = fetch(CSO + 'PEA11/JSON-stat/2.0/en')
    online_adults = 0
    for low, high, group in [(18,29,'3352'), (30,44,'450'), (45,59,'503'), (60,74,'557'), (75,99,'605')]:
        people = sum(value(population, ['PEA11', '2025', f'{age:03}' if age < 99 else '646', '-'])
                     for age in range(low, high+1))
        share = value(usage, ['ICA76', '2025', '01', group])
        online_adults += people * share / 100
    return dict(people=round(online_adults), sourceUrl='https://data.cso.ie/table/ICA76',
                populationSource='https://data.cso.ie/table/PEA11',
                method='2025 CSO internet use in the last three months by age, applied to April 2025 adult population counts. Ages 18–29 use the 16–29 rate.')


def wpp_bases(local_path):
    adults = {iso: 0.0 for iso in WPP_MARKETS}
    included_ages = {iso: set() for iso in WPP_MARKETS}
    source = local_path.open('rb') if local_path else urllib.request.urlopen(WPP, timeout=90)
    with source, gzip.GzipFile(fileobj=source) as compressed, io.TextIOWrapper(compressed, encoding='utf-8-sig') as text:
        header = next(csv.reader([text.readline()]))
        # A full-table parse is unnecessary for the single review year.
        for row in csv.DictReader((line for line in text if ',2025,2025,' in line), fieldnames=header):
            iso = row['ISO3_code']
            age = int(row['AgeGrpStart'])
            if iso in adults and row['Time'] == '2025' and row['Variant'] == 'Medium' and age >= 18:
                if age in included_ages[iso]:
                    raise ValueError(f'Duplicate age record for {iso}')
                included_ages[iso].add(age)
                adults[iso] += float(row['PopTotal']) * 1000
    if not all(ages == set(range(18,101)) for ages in included_ages.values()):
        raise ValueError('Incomplete adult population coverage')
    return {
        iso: dict(people=round(adults[iso] * pct / 100), sourceUrl=PEW_EU, populationSource=WPP,
                  method=f'{pct}% estimated online (Pew Spring 2025 Q105), applied to {adults[iso]:,.0f} adults in the UN World Population Prospects 2024 medium projection for 2025, ages 18 through 100+.')
        for iso, pct in WPP_MARKETS.items()
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--wpp', type=Path, help='Existing WPP 2024 single-age medium CSV gzip')
    args = parser.parse_args()
    bases = {
        'GBR': dict(people=49_100_000, sourceUrl=OFCOM, method='49.1 million UK adults online in May 2025, measured by Ofcom/Ipsos iris.'),
        'USA': dict(people=round(269_763_509*.97), sourceUrl=PEW_US, populationSource=CENSUS,
                    method='97% of US adults online (Pew, 2026), applied to the Census Bureau’s July 2025 count of 269,763,509 residents aged 18+.'),
        'AUS': dict(people=21_272_000, sourceUrl=IPSOS, method='21.272 million Australian adults in the July 2026 Ipsos iris digital audience universe.'),
        'IRL': ireland(),
    }
    for iso, (geo, pct) in MARKETS.items():
        table = fetch(EUROSTAT + geo)
        ages = table['dimension']['age']['category']['index']
        counts = table['value']
        under18 = sum(counts[str(ages[age])] for age in ['Y_LT1', *[f'Y{n}' for n in range(1,18)]])
        adults = counts[str(ages['TOTAL'])] - under18 - counts.get(str(ages.get('UNK')), 0)
        bases[iso] = dict(people=round(adults*pct/100), sourceUrl=PEW_EU, populationSource=EUROSTAT+geo,
                          method=f'{pct}% estimated online (Pew Spring 2025 Q105), applied to {adults:,} residents aged 18+ (Eurostat, January 2025).')
    bases.update(wpp_bases(args.wpp))
    DEST.write_text(json.dumps(bases, ensure_ascii=False, indent=2) + '\n')


if __name__ == '__main__':
    main()
