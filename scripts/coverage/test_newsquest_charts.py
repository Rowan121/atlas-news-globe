import json
import unittest
from newsquest_charts import annotate_newsquest


class LocalPublisherChart(unittest.TestCase):
    def test_matches_only_the_same_outlet_and_uses_the_most_read_list(self):
        base = 'https://www.theargus.co.uk'
        article = {'url': base + '/news/123.sussex/?ref=feed', 'countryIds':['GBR']}
        other = {'url':'https://paper.example/news/123.sussex/', 'countryIds':['GBR']}
        snapshot = {'stories':[{'articles':[article,other]}]}
        chart = json.dumps({'panelName':'MostPopularDataPanel','html': {
            'Most read':{'id':'mostread','data':[{'uri':base + '/other/'}, {'uri':base + '/news/123.sussex/'}]},
            'Commented':{'id':'commented','data':[{'uri':article['url']}]},
        }})
        annotate_newsquest(snapshot, lambda _: chart)
        self.assertEqual(article['chartRanks']['GBR']['rank'], 2)
        self.assertNotIn('chartRanks', other)

    def test_provider_failure_preserves_the_edition(self):
        article = {'url':'https://www.theargus.co.uk/a', 'countryIds':['GBR']}
        annotate_newsquest({'stories':[{'articles':[article]}]}, lambda _: '<html>Unavailable</html>')
        self.assertNotIn('chartRanks', article)
