import unittest
from article_charts import annotate_charts

BBC_HTML = r'''<h2>Other</h2><ol><li><a href="/news/articles/other"></a></li></ol>
<h2 id="mostRead-label">Most read</h2><ol>
<li><a href="/news/articles/top">One</a></li><li><a href="/news/articles/matched">Two</a></li></ol>
<script>"edition":"uk","promoType":"rank","sectionHeader":"Most read"</script>'''


class ArticleChartsTest(unittest.TestCase):
    def test_only_exact_url_on_confirmed_market_chart_matches(self):
        bbc = {'url': 'https://www.bbc.com/news/articles/matched?ref=feed'}
        other = {'url': 'https://www.bbc.co.uk/news/articles/other'}
        guard = {'url': 'https://theguardian.com/world/a'}
        edition = {'stories': [{'articles': [bbc, other, guard]}]}
        chart = '{"country":"US","trails":[{"url":"https://www.theguardian.com/world/a"}]}'
        annotate_charts(edition, lambda url: BBC_HTML if 'bbc' in url else chart)
        self.assertEqual(bbc['chartRanks']['GBR']['rank'], 2)
        self.assertNotIn('chartRanks', other)
        self.assertEqual(list(guard['chartRanks']), ['USA'])
        self.assertEqual(guard['chartRanks']['USA']['rank'], 1)
        annotate_charts(edition, lambda url: BBC_HTML.replace('/matched', '/new') if 'bbc' in url else chart)
        self.assertNotIn('chartRanks', bbc)

    def test_unidentified_editions_and_fetch_failures_leave_articles_intact(self):
        articles = [{'url': 'https://www.bbc.co.uk/news/articles/top'}, {'url': 'https://theguardian.com/world/a'}]
        edition = {'stories': [{'articles': articles}]}
        annotate_charts(edition, lambda url: BBC_HTML.replace('"uk"', '"world"') if 'bbc' in url else
                        '{"trails":[{"url":"https://www.theguardian.com/world/a"}]}')
        annotate_charts(edition, lambda _: (_ for _ in ()).throw(TimeoutError()))
        self.assertTrue(all('chartRanks' not in article for article in articles))
