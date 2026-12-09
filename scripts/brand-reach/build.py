#!/usr/bin/env python3
"""Extract aggregate online brand reach from the Oxford-published CC BY 4.0 report.
Requires Python 3 and Poppler pdftotext. Only reviewed domain aliases are served.
"""
import argparse
import hashlib
import html
import json
import re
import subprocess
import tempfile
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPORT = 'https://ora.ox.ac.uk/objects/uuid%3Abdec3e82-9aee-4301-9556-9d908881c74a'
PDF = REPORT + '/files/s8910jx26n'
SHA256 = 'a57cc9dcd5ca499d2245d7797cd4835bc19509ed9cec85e64ca1831a9429bffe'
# Right-hand weekly ONLINE chart. Canada, Switzerland and Belgium report language
# groups separately, so they are excluded from national estimates.
PAGES = {
    'GBR':(74,'United Kingdom'),'AUT':(76,'Austria'),'BGR':(80,'Bulgaria'),
    'HRV':(82,'Croatia'),'CZE':(84,'Czech Republic'),'DNK':(86,'Denmark'),
    'FIN':(88,'Finland'),'FRA':(90,'France'),'DEU':(92,'Germany'),'GRC':(94,'Greece'),
    'HUN':(96,'Hungary'),'IRL':(98,'Ireland'),'ITA':(100,'Italy'),'NLD':(102,'Netherlands'),
    'NOR':(104,'Norway'),'POL':(106,'Poland'),'PRT':(108,'Portugal'),'ROU':(110,'Romania'),
    'SRB':(112,'Serbia'),'SVK':(114,'Slovakia'),'ESP':(116,'Spain'),'SWE':(118,'Sweden'),
    'TUR':(122,'Turkey'),'USA':(126,'United States'),'ARG':(128,'Argentina'),'BRA':(130,'Brazil'),
    'CHL':(134,'Chile'),'COL':(136,'Colombia'),'MEX':(138,'Mexico'),'PER':(140,'Peru'),
    'AUS':(144,'Australia'),'HKG':(146,'Hong Kong'),'IND':(148,'India'),'IDN':(150,'Indonesia'),
    'JPN':(152,'Japan'),'MYS':(154,'Malaysia'),'PHL':(156,'Philippines'),'SGP':(158,'Singapore'),
    'KOR':(160,'South Korea'),'TWN':(162,'Taiwan'),'THA':(164,'Thailand'),'KEN':(168,'Kenya'),
    'MAR':(170,'Morocco'),'NGA':(172,'Nigeria'),'ZAF':(174,'South Africa'),
}
WORDS = re.compile(r'<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="[\d.]+">(.*?)</word>')

def extract(page):
    words = [(float(x),float(y),float(right),html.unescape(text)) for x,y,right,text in WORDS.findall(page)]
    rows=[]
    for x,y,_,value in sorted(words,key=lambda w:w[1]):
        if not (440<=x<=580 and 54<=y<=221 and re.fullmatch(r'\d{1,2}',value)):
            continue
        # Chart labels are right-aligned next to each bar. Reconstruct only
        # contiguous words terminating at the chart's documented label edge.
        candidates=sorted([w for w in words if 300<w[0]<440 and abs(w[1]-(y+0.8))<1.2 and w[2]<441],reverse=True)
        edge=439.4; label=[]
        for left,_,right,text in candidates:
            if -0.9<=edge-right<3.5:
                label.insert(0,text);edge=left
        if label:
            rows.append((' '.join(label),int(value)))
    return rows


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--pdf',type=Path,help='Existing copy of the original PDF')
    parser.add_argument('--pdftotext',default='pdftotext')
    parser.add_argument('--output',type=Path,default=HERE.parents[1]/'ui/public/data/brand-reach.json')
    args=parser.parse_args()
    aliases=json.loads((HERE/'domains.json').read_text())
    aliases.update(json.loads((HERE/'regional-domains.json').read_text()))
    with tempfile.TemporaryDirectory() as directory:
        pdf=args.pdf or Path(directory)/'report.pdf'
        if not args.pdf:
            with urllib.request.urlopen(PDF,timeout=90) as response: pdf.write_bytes(response.read())
        if hashlib.sha256(pdf.read_bytes()).hexdigest()!=SHA256: raise ValueError('Source report differs from reviewed edition')
        result=subprocess.run([args.pdftotext,'-f','74','-l','174','-bbox',str(pdf),'-'],capture_output=True,check=True)
        pages=result.stdout.decode().split('<page ')[1:]
    markets={}
    for iso,(page,name) in PAGES.items():
        rows=extract(pages[page-74]);brands=[];used=set()
        if len(rows) != 16 or any(a[1] < b[1] for a,b in zip(rows, rows[1:])):
            raise ValueError(f'Invalid online chart rows for {name}')
        for label,percent in rows:
            domains=aliases.get(f'{name.upper()}:{label}',aliases.get(label))
            if not domains: continue
            if not (0<percent<=100) or set(domains)&used: raise ValueError((iso,label,percent,domains))
            brands.append(dict(name=label,domains=domains,weeklyReachPct=percent));used.update(domains)
        if brands: markets[iso]=dict(name=name,source=f'{PDF}#page={page}',brands=brands)
    data=dict(year=2026,source=REPORT,attribution='Reuters Institute Digital News Report 2026, Reuters Institute for the Study of Journalism, University of Oxford. Online weekly brand reach figures extracted from published country charts; publisher-domain matches added by Atlas.',licenseUrl='https://creativecommons.org/licenses/by/4.0/',markets=markets)
    args.output.parent.mkdir(parents=True,exist_ok=True);args.output.write_text(json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n')
    print(f'{len(markets)} markets, {sum(len(m["brands"]) for m in markets.values())} brand–market pairs')

if __name__=='__main__': main()
