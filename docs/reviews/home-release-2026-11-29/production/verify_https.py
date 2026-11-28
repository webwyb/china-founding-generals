import concurrent.futures
import hashlib
import json
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime
from html.parser import HTMLParser
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[4]
BASE = 'https://shanhe.binnwu.top'
COS = 'https://media-1301987491.cos.ap-beijing.myqcloud.com/shanhe/assets/'
EXPECTED = '743608bac66cd0e6a339be68b4a428b832294d88'
REVIEW = ROOT / 'docs/reviews/home-release-2026-11-29/production'
REVIEW.mkdir(parents=True, exist_ok=True)

def get(url, user_agent='ShanheReleaseQA/1.0', origin=False):
    assert url.startswith(BASE + '/') or url.startswith(COS), url
    headers = {'User-Agent': user_agent}
    if origin:
        headers['Origin'] = BASE
    request = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(request, timeout=30) as response:
        assert response.status == 200, url
        return response.read(), dict(response.headers)

version = json.loads(get(BASE + '/version.json')[0])
assert version['sha'] == EXPECTED, version

class HomeParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.current = None
        self.gallery = {}
        self.styles = []
        self.canonical = None
    def handle_starttag(self, tag, attributes):
        a = dict(attributes)
        if tag == 'a':
            self.current = a.get('data-person-id') if 'portrait-wall-person' in a.get('class', '').split() else None
        if tag == 'img' and self.current:
            url = urllib.parse.urljoin(BASE, a['src'])
            if self.current in self.gallery:
                assert self.gallery[self.current] == url
            self.gallery[self.current] = url
        if tag == 'link' and a.get('rel') == 'stylesheet':
            self.styles.append(urllib.parse.urljoin(BASE, a['href']))
        if tag == 'link' and a.get('rel') == 'canonical':
            self.canonical = a['href']
    def handle_endtag(self, tag):
        if tag == 'a':
            self.current = None

paths = ['/', '/generals/', '/people/', '/about/', '/card/?id=lizhen', '/people/zhude/', '/people/suyu/', '/people/p0262/', '/topics/']
paths += [f'/topics/{file.stem}/' for file in sorted((ROOT / 'data/topics').glob('*.json')) if file.name != 'sources.json']
paths += ['/robots.txt', '/sitemap.xml']
results = []
home = None
sitemap = None
for path in paths:
    body, headers = get(BASE + path)
    crawler_body, _ = get(BASE + path, user_agent='Googlebot')
    assert crawler_body == body, path
    if path == '/':
        home = body.decode()
        assert 'home-flow-title' in home and '名字留在山河' in home
        assert 'href="/atlas/"' not in home
    if path == '/sitemap.xml':
        sitemap = ET.fromstring(body)
    results.append({'path': path, 'status': 200, 'bytes': len(body), 'sha256': hashlib.sha256(body).hexdigest(), 'userAndCrawlerResponsesEqual': True})
assert len(paths) == 19
locations = [node.text for node in sitemap.findall('{http://www.sitemaps.org/schemas/sitemap/0.9}url/{http://www.sitemaps.org/schemas/sitemap/0.9}loc')]
assert len(locations) == 1627 and BASE + '/' in locations
for path in ['/people/not-a-person/', '/topics/not-a-topic/', '/atlas/']:
    try:
        get(BASE + path)
        raise AssertionError('Expected 404: ' + path)
    except urllib.error.HTTPError as error:
        assert error.code == 404, path

parser = HomeParser()
parser.feed(home)
assert parser.canonical == BASE + '/' and len(parser.gallery) == 30
catalogue = {p['id']: p for p in json.loads((ROOT / 'src/data/catalog.generated.json').read_text())}

def check_portrait(item):
    person_id, url = item
    assert url.startswith(COS), url
    local = ROOT / f'src/assets/portraits/{person_id}.jpg'
    if not local.exists():
        local = ROOT / 'public/portraits' / catalogue[person_id]['portraitFile']
    body, headers = get(url, origin=True)
    digest = hashlib.sha256(body).hexdigest()
    assert digest == hashlib.sha256(local.read_bytes()).hexdigest(), person_id
    assert urllib.parse.urlsplit(url).path.split('/')[-2] == digest
    return {'id': person_id, 'url': url, 'bytes': len(body), 'sha256': digest, 'matchesSource': True}

with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
    portraits = list(pool.map(check_portrait, parser.gallery.items()))
font_urls = set()
styles = []
for url in parser.styles:
    body, _ = get(url)
    styles.append({'url': url, 'bytes': len(body), 'sha256': hashlib.sha256(body).hexdigest()})
    for found in re.findall(r'url\([\"\']?([^\)\"\']+\.woff2(?:\?[^\)\"\']*)?)[\"\']?\)', body.decode()):
        font_urls.add(urllib.parse.urljoin(url, found))
assert font_urls
font_checks = []
for url in sorted(font_urls):
    assert url.startswith(COS), url
    body, headers = get(url, origin=True)
    assert hashlib.sha256(body).hexdigest() == hashlib.sha256((ROOT / 'src/assets/fonts/shanhe-serif.woff2').read_bytes()).hexdigest()
    allow_origin = next((value for key, value in headers.items() if key.lower() == 'access-control-allow-origin'), None)
    assert allow_origin in [BASE, '*'], headers
    font_checks.append({'url': url, 'bytes': len(body), 'sha256': hashlib.sha256(body).hexdigest(), 'accessControlAllowOrigin': allow_origin, 'matchesSource': True})
assert json.loads(get(BASE + '/version.json')[0]) == version
report = {'status': 'passed', 'checkedAt': datetime.now(ZoneInfo('Asia/Shanghai')).isoformat(), 'version': version, 'origin': BASE, 'pages': results, 'sitemapEntries': len(locations), 'unknownPersonTopicAndUnpublishedAtlas': 404, 'portraits': portraits, 'styles': styles, 'fonts': font_checks, 'method': 'Public HTTPS raw HTTP with normal TLS verification, reader/crawler-label response comparison, 30 immutable COS portrait byte hashes and the deployed font/CORS checked against release source. No browser execution, actual search crawler, phone, WeChat or reader study.'}
(REVIEW / 'http.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(f'正式HTTPS验收通过：{len(paths)}个入口、{len(locations)}条站点地图、30幅肖像及字体哈希／CORS、404与部署版本一致。')
