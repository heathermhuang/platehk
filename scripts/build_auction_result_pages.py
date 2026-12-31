#!/usr/bin/env python3
"""Render a curated set of source-verified auction rounds, without expanding it."""
from __future__ import annotations

import html
import json
import re
import xml.etree.ElementTree as ET
from collections import Counter
from datetime import date
from pathlib import Path
from urllib.parse import urlencode

if __package__:
    from .auction_statistics import figures, periods, summary, title_for
    from .auction_page_format import SITE, choose, link, money
    from .auction_outcomes import LABELS as OUTCOME_LABELS, archived_pdf_url, load_auction_record_repairs
    from .trusted_sources import eauction_pdf_url
    from .verified_auction_rounds import HANDOUT_STATUSES, load_verified_rounds
else:
    from auction_statistics import figures, periods, summary, title_for
    from auction_page_format import SITE, choose, link, money
    from auction_outcomes import LABELS as OUTCOME_LABELS, archived_pdf_url, load_auction_record_repairs
    from trusted_sources import eauction_pdf_url
    from verified_auction_rounds import HANDOUT_STATUSES, load_verified_rounds

ROOT = Path(__file__).resolve().parents[1]
GUIDE_REVISION = '2026-12-31'
ATOM = 'http://www.w3.org/2005/Atom'
LABELS = {
    'pvrm': ('自訂車牌', 'Personalized marks'),
    'tvrm_physical': ('傳統車牌實體拍賣', 'Traditional physical auction'),
    'tvrm_eauction': ('拍牌易網上拍賣', 'Online auction'),
}
STATUS = {key: OUTCOME_LABELS['assigned_special_fee' if key == 'special_fee' else key] for key in HANDOUT_STATUSES}


def public_path(r: dict | None = None, lang: str = 'zh') -> str:
    return f"/auction-results/{'en/' if lang == 'en' else ''}{r['id'] if r else 'index'}.html"


def guide_modified(rounds):
    return max(GUIDE_REVISION, max(r['verified_on'] for r in rounds))


def sitemap_entries(rounds: list[dict]) -> list[dict[str, str]]:
    entries = []
    for lang in ('zh', 'en'):
        entries.append({'href': public_path(lang=lang), 'lastmod': guide_modified(rounds)})
        entries.extend({'href': public_path(r, lang), 'lastmod': r['verified_on']} for r in rounds)
        for key in GUIDES:
            verified = [r['verified_on'] for r in rounds if r['dataset'] == key]
            if verified:
                entries.append({'href': guide_path(key, lang), 'lastmod': max(GUIDE_REVISION, *verified)})
        entries.extend({'href': report_path(period, lang), 'lastmod': guide_modified(group)}
                       for period, group in periods(rounds).items())
    return entries


def date_label(r: dict, lang: str) -> str:
    start, end = date.fromisoformat(r['start_date']), date.fromisoformat(r['end_date'])
    if lang == 'en':
        first = f'{start.day} {start:%B %Y}'
        return first if start == end else f'{first} to {end.day} {end:%B %Y}'
    first = f'{start.year}年{start.month}月{start.day}日'
    return first if start == end else f'{first}至{end.year}年{end.month}月{end.day}日'


def title(r: dict, lang: str) -> str:
    label = LABELS[r['dataset']][lang == 'en']
    suffix = '拍賣結果' if r['dataset'] == 'pvrm' else '結果'
    return choose(f'{date_label(r, lang)} {label}{suffix}', f'{label} results: {date_label(r, lang)}', lang)


def anchor(row: dict) -> str:
    return 'mark-' + re.sub(r'\s+', '', row['mark'])


def feed_path(lang: str = 'zh') -> str:
    return f"/auction-results/{'en/' if lang == 'en' else ''}feed.xml"


def render_feed(lang: str, rounds: list[dict]) -> str:
    """Keep entry identities and verification dates stable across routine builds."""
    ET.register_namespace('', ATOM)
    root = ET.Element(f'{{{ATOM}}}feed', {'{http://www.w3.org/XML/1998/namespace}lang': 'en' if lang == 'en' else 'zh-HK'})
    def add(parent, name, value=None, **attrs):
        node = ET.SubElement(parent, f'{{{ATOM}}}{name}', attrs)
        if value is not None:
            node.text = value
        return node
    add(root, 'id', SITE + feed_path(lang))
    add(root, 'title', choose('Plate.hk 已核對拍賣結果', 'Plate.hk verified auction results', lang))
    add(root, 'updated', max(r['verified_on'] for r in rounds) + 'T00:00:00Z')
    add(root, 'link', href=SITE + feed_path(lang), rel='self', type='application/atom+xml')
    add(root, 'link', href=SITE + public_path(lang=lang), rel='alternate', type='text/html')
    author = add(root, 'author')
    add(author, 'name', 'Plate.hk')
    for r in rounds:
        entry = add(root, 'entry')
        add(entry, 'id', SITE + public_path(r, lang))
        add(entry, 'title', title(r, lang))
        add(entry, 'updated', r['verified_on'] + 'T00:00:00Z')
        add(entry, 'link', href=SITE + public_path(r, lang), rel='alternate', type='text/html')
        add(entry, 'link', href=r['source_url'], rel='related', type='application/pdf')
        counts = Counter(row['status'] for row in r['rows'])
        summary = choose(
            f"{len(r['rows'])} 個號碼：{counts['sold']} 個拍賣售出、{counts['special_fee']} 個特別費用分配、{counts['unsold']} 個未售出。官方公布款項 {money(r['official_proceeds_hkd'])}。日期為拍賣場次日期；不是現時估值或可用狀態。",
            f"{len(r['rows'])} marks: {counts['sold']} auction sales, {counts['special_fee']} special-fee allocations and {counts['unsold']} unsold. Official proceeds {money(r['official_proceeds_hkd'])}. Dates identify the auction round; results do not establish current value or availability.", lang)
        add(entry, 'summary', summary, type='text')
    ET.indent(root)
    return '<?xml version="1.0" encoding="utf-8"?>\n' + ET.tostring(root, encoding='unicode') + '\n'


def feed_controls(lang: str) -> str:
    url = SITE + feed_path(lang)
    return f'''<section id="updates" class="results-updates" aria-labelledby="updates-title">
<h2 id="updates-title">{choose('訂閱已核對的新結果', 'Follow newly verified results', lang)}</h2>
<p>{choose('把下列訂閱連結加入你的 RSS／Atom 閱讀器，收到本目錄新增的已核對場次。日曆提醒請到拍賣日程儲存。', 'Add this feed to your RSS or Atom reader for newly verified rounds added to this archive. Save upcoming-auction reminders from the calendar.', lang)}</p>
<div class="results-feed-actions"><label for="resultsFeedUrl">{choose('結果訂閱連結', 'Results feed URL', lang)}</label><input id="resultsFeedUrl" readonly value="{url}">
<button type="button" data-feed-copy="{url}">{choose('複製訂閱連結', 'Copy feed link', lang)}</button>
{link(feed_path(lang), choose('開啟結果訂閱', 'Open results feed', lang), data_results_feed='')}
{link('/auctions.html' + ('?lang=en' if lang == 'en' else ''), choose('儲存日曆提醒', 'Save calendar reminders', lang))}</div>
<p id="resultsFeedStatus" role="status" aria-live="polite"></p>
<p class="auction-source-note">{choose('訂閱由你的閱讀器管理；開啟或複製連結不代表已完成訂閱。此訂閱只涵蓋本目錄已核對的場次，更新日期為資料核對日。', 'Your reader manages the subscription; opening or copying the link does not complete it. The feed covers this curated archive, and entry update dates identify verification dates.', lang)}</p></section>'''


def shell(r: dict | None, lang: str, heading: str, description: str, body: str, schema: list[dict], modified: str, *, slug: str = '') -> str:
    route = {'id': slug} if slug else r
    canonical = SITE + public_path(route, lang)
    alternates = ''.join(f'<link rel="alternate" hreflang="{code}" href="{SITE}{public_path(route, language)}">' for code, language in [('zh-HK', 'zh'), ('en', 'en')])
    legacy = '?lang=en' if lang == 'en' else ''
    navigation = ' '.join([
        link('/' + legacy, choose('搜尋車牌', 'Search plates', lang)),
        link('/auctions.html' + legacy, choose('拍賣日程', 'Auction calendar', lang)),
        link(public_path(lang=lang), choose('拍賣結果目錄', 'Results archive', lang)),
        link(public_path(route, 'zh' if lang == 'en' else 'en'), '繁體中文' if lang == 'en' else 'English', hreflang='zh-HK' if lang == 'en' else 'en'),
    ])
    graph = [{'@type': 'WebPage' if r else 'CollectionPage', '@id': canonical + '#page', 'url': canonical,
              'name': heading, 'description': description, 'inLanguage': 'en' if lang == 'en' else 'zh-HK',
              'dateModified': modified,
              'isPartOf': {'@id': SITE + '/#website'}, **({'isBasedOn': r['source_url']} if r else {})},
             {'@type': 'BreadcrumbList', 'itemListElement': [
                 {'@type': 'ListItem', 'position': 1, 'name': 'Plate.hk', 'item': SITE + '/'},
                 {'@type': 'ListItem', 'position': 2, 'name': choose('拍賣結果目錄', 'Results archive', lang), 'item': SITE + public_path(lang=lang)},
                 *([{'@type': 'ListItem', 'position': 3, 'name': heading, 'item': canonical}] if route else []),
             ]}, *schema]
    structured = json.dumps({'@context': 'https://schema.org', '@graph': graph}, ensure_ascii=False).replace('<', '\\u003c')
    return f'''<!doctype html>
<html lang="{'en' if lang == 'en' else 'zh-HK'}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{html.escape(heading)} | Plate.hk</title>
<meta name="description" content="{html.escape(description, quote=True)}">
<meta name="robots" content="index,follow,max-image-preview:large">
<link rel="canonical" href="{canonical}">{alternates}
<link rel="alternate" type="application/atom+xml" title="{choose('已核對拍賣結果', 'Verified auction results', lang)}" href="{SITE + feed_path(lang)}">
<meta property="og:type" content="website"><meta property="og:title" content="{html.escape(heading, quote=True)} | Plate.hk">
<meta property="og:description" content="{html.escape(description, quote=True)}"><meta property="og:url" content="{canonical}">
<meta property="og:locale" content="{'en_HK' if lang == 'en' else 'zh_HK'}">
<link rel="stylesheet" href="/assets/ledger.css?v=20260915-01"><link rel="stylesheet" href="/assets/auction-results.css?v=20260926-01">
<link rel="stylesheet" href="/assets/growth.css?v=20260929-01">
<script type="application/ld+json">{structured}</script>
<script defer src="/assets/analytics.js?v=20260915-01"></script>
<link rel="stylesheet" href="/assets/ux.css?v=20261010-01"><script defer src="/assets/ux.js?v=20261010-01"></script>
</head><body class="auction-page" data-info-page="archive" data-auction-dataset="{r['dataset'] if r else ''}" data-auction-start="{r['start_date'] if r else ''}" data-auction-end="{r['end_date'] if r else ''}">
<div data-info-shell-header><noscript><header class="auction-header"><a class="auction-brand" href="/{legacy}">Plate.hk</a><nav>{navigation}</nav></header></noscript></div>
<main id="main-content"><p class="auction-kicker">{choose('運輸署結果・Plate.hk 整理', 'Transport Department results · Compiled by Plate.hk', lang)}</p><h1>{html.escape(heading)}</h1>{body}</main>
<div data-info-shell-footer><noscript><footer class="auction-footer">{link('/about.html' + legacy, choose('資料來源與限制', 'Sources and limitations', lang))} · {link('/terms.html' + legacy, choose('使用條款', 'Terms', lang))} · {link('https://github.com/heathermhuang/platehk', 'GitHub')}</footer></noscript></div>
<script src="/assets/info-shell.js?v=20261010-01"></script><script defer src="/assets/growth.js?v=20260929-01"></script></body></html>\n'''


def render_round(r: dict, lang: str, rounds: list[dict]) -> str:
    counts = Counter(row['status'] for row in r['rows'])
    sold = sorted((row for row in r['rows'] if row['status'] == 'sold'), key=lambda row: (-row['amount_hkd'], row['mark']))
    top = sold[0] if sold else None
    sale_total = sum(row['amount_hkd'] for row in sold)
    fee_total = sum(row['amount_hkd'] for row in r['rows'] if row['status'] == 'special_fee')
    summary = choose(
        f"共列 {len(r['rows'])} 個號碼：拍賣售出 {counts['sold']} 個、特別費用分配 {counts['special_fee']} 個、未售出 {counts['unsold']} 個。",
        f"The handout lists {len(r['rows'])} marks: {counts['sold']} auction sales, {counts['special_fee']} special-fee allocations and {counts['unsold']} unsold marks.", lang)
    highest = choose(f"最高拍賣成交為 {top['mark']}，{money(top['amount_hkd'])}。", f"The highest auction sale is {top['mark']} at {money(top['amount_hkd'])}.", lang) if top else choose('本場沒有拍賣售出紀錄。', 'There are no auction sales in this round.', lang)
    description = summary + ' ' + highest + choose('附完整官方來源表；不是現時估值。', ' Full source-linked table; not a current valuation.', lang)
    source = link(r['source_url'], choose('運輸署 PDF', 'Official PDF', lang))
    metrics = ''.join(f'<div><dt>{label}</dt><dd>{value}</dd></div>' for label, value in [
        (choose('拍賣售出', 'Auction sales', lang), counts['sold']),
        (choose('特別費用分配', 'Special-fee allocations', lang), counts['special_fee']),
        (choose('未售出', 'Unsold', lang), counts['unsold']),
        (choose('官方公布款項', 'Official proceeds', lang), money(r['official_proceeds_hkd'])),
    ])
    top_items = ''.join(f'<li>{link("#" + anchor(row), row["mark"])} <strong>{money(row["amount_hkd"])}</strong></li>' for row in sold[:5])
    rows_html = []
    for row in sorted(r['rows'], key=lambda row: re.sub(r'\s+', '', row['mark'])):
        query = urlencode({'d': r['dataset'], 'issue': r['start_date'], 'q': re.sub(r'\s+', '', row['mark']), **({'lang': 'en'} if lang == 'en' else {})})
        # Verified unsold rows are also preserved in the canonical search index.
        search = ' · ' + link('/?' + query, choose('搜尋紀錄', 'Search record', lang))
        footnote = ' *' if row['special_mark'] else ''
        source_link = link(r['source_url'] + f"#page={row['page']}", choose(f"官方 PDF 第 {row['page']} 頁", f"Official PDF p. {row['page']}", lang))
        rows_html.append(f'<tr id="{anchor(row)}" data-status="{row["status"]}"><th scope="row">{html.escape(row["mark"])}{footnote}</th><td>{STATUS[row["status"]][lang == "en"]}</td><td>{money(row["amount_hkd"])}</td><td>{source_link}{search}</td></tr>')
    interpretation = choose(
        '「@」表示無人競投後以特別費用分配予原申請人，不列為競投成交；U/S 表示本次未售出，價錢留空。官方公布款項可包含特別費用，不能據此推算售出數目。',
        'An @ amount means allocation to the original applicant at a special fee after no bidder; it is excluded from auction-sale counts and rankings. U/S means unsold in this auction, with no sale amount. Official proceeds may include special fees and do not establish a sold-lot count.', lang)
    if r['dataset'] == 'tvrm_physical':
        interpretation += choose(' 表內 * 為官方標示的特殊車輛登記號碼，手冊註明不得轉讓。', ' A * identifies a Special Vehicle Registration Mark; the handout states it is not transferable.', lang)
    if r['dataset'] == 'pvrm':
        interpretation += choose(' 本表列單行號碼；可用的雙行排列及 n/a 標示請核對完整手冊。', ' This table lists the one-row mark; consult the complete handout for two-row arrangements and n/a labels.', lang)
    online = ''
    if r['dataset'] == 'tvrm_eauction':
        online = '<p>' + choose(f'本場涵蓋 {date_label(r, lang)}。搜尋索引以 {r["start_date"]}（開始日）為期數鍵，不代表各號碼的成交日或付款日。', f'This round covers {date_label(r, lang)}. The search index uses {r["start_date"]}, the opening date, as its issue key; it is not an individual mark’s sale or payment date.', lang) + '</p>'
    limits = choose('這是歷史官方結果，不是現時估值、車主資料或可用／放售狀態。一般搜尋保留本目錄已核對的結果標示；其他歷史資料可能未核實或未收錄未售出號碼。請核對完整手冊。如有差異，以運輸署原始文件為準。', 'These are historical official results, not current valuations, owner records or availability/listing status. The general index preserves outcomes from these verified rounds. Other historical outcomes may be unverified and other unsold marks may be absent; check the complete handout. The original Transport Department document prevails if anything differs.', lang)
    reconciliation = choose(f"拍賣售出金額合計 {money(sale_total)} ＋ 特別費用 {money(fee_total)} ＝ 官方公布款項 {money(r['official_proceeds_hkd'])}。", f"Auction-sale subtotal {money(sale_total)} + special fees {money(fee_total)} = official published proceeds {money(r['official_proceeds_hkd'])}.", lang)
    siblings = ' '.join(link(public_path(other, lang), title(other, lang)) for other in rounds if other['id'] != r['id'])
    headings = [choose('號碼', 'Mark', lang), choose('本場結果', 'Round outcome', lang), choose('金額（港元）', 'Amount (HKD)', lang), choose('來源與查詢', 'Source and lookup', lang)]
    body = f'''<nav class="lookup-shortcuts round-navigation" aria-label="{choose('本場拍賣導覽', 'Round navigation', lang)}">{link('#complete-results', choose('完整結果', 'Complete results', lang))}{link('#round-summary', choose('本場摘要', 'Round summary', lang))}{source}</nav>
<p>{choose('拍賣日期', 'Auction dates', lang)}: <time datetime="{r['start_date']}">{date_label(r, lang)}</time> · {choose('來源核對日期', 'Source verified', lang)}: <time datetime="{r['verified_on']}">{r['verified_on']}</time></p>
<section aria-labelledby="complete-results"><h2 id="complete-results">{choose('完整結果', 'Complete results', lang)} ({len(r['rows'])})</h2><p>{choose('按號碼排序；下方「在本場找車牌」會搜尋本場全部號碼。金額破折號代表未售出，並非零元成交。', 'Sorted by mark. Find a plate in this round searches all marks, across every page. A dash means unsold, not a zero-price sale.', lang)}</p><noscript><p>{choose('未啟用 JavaScript 時，全部號碼會顯示於下方，可使用瀏覽器尋找功能。', 'With JavaScript disabled, all marks appear below and you can use your browser’s find function.', lang)}</p></noscript>
<div class="auction-table-wrap"><table><caption>{html.escape(title(r, lang))} — {choose('完整官方手冊紀錄', 'complete handout records', lang)}</caption><thead><tr>{''.join(f'<th scope="col">{h}</th>' for h in headings)}</tr></thead><tbody>{''.join(rows_html)}</tbody></table></div></section>
<section aria-labelledby="round-summary"><h2 id="round-summary">{choose('本場摘要', 'Round summary', lang)}</h2><p class="auction-summary">{summary} {highest}</p><dl class="auction-metrics">{metrics}</dl></section>
<section aria-labelledby="top-sales"><h2 id="top-sales">{choose('最高五筆拍賣成交', 'Five highest auction sales', lang)}</h2><ol class="auction-top">{top_items}</ol></section>
<section aria-labelledby="read-results"><h2 id="read-results">{choose('如何理解本場結果？', 'How to read this round', lang)}</h2><p>{interpretation}</p><p>{reconciliation}</p>{online}<p>{limits}</p></section>
<section><h2>{choose('其他已核對拍賣場次', 'Other verified rounds', lang)}</h2><div class="auction-related">{siblings}</div><p>{link(public_path(lang=lang), choose('返回結果目錄', 'Back to results archive', lang))}</p></section>'''
    return shell(r, lang, title(r, lang), description, body, [], r['verified_on'])


def archive_sales(lang: str, rounds: list[dict]) -> str:
    """Rank only confirmed sales, scoped to the handouts listed on this page."""
    sales = [(r, row) for r in rounds for row in r['rows'] if row['status'] == 'sold']
    if not sales:
        return ''
    sales.sort(key=lambda item: (-item[1]['amount_hkd'], item[1]['mark']))
    heading = choose(f'本目錄 {len(rounds)} 場拍賣中成交價最高的五筆紀錄',
                     f'Highest sales across these {len(rounds)} verified rounds', lang)
    items = []
    for r, row in sales[:5]:
        mark = link(public_path(r, lang) + '#' + anchor(row), row['mark'])
        items.append(f'<li>{mark} · <strong>{money(row["amount_hkd"])}</strong> · {date_label(r, lang)}</li>')
    return f'<section><h2>{heading}</h2><ol class="auction-top">{"".join(items)}</ol></section>'


def report_path(period, lang):
    return public_path({'id': 'report-' + period}, lang)


def report_links(rounds, lang, current=None):
    links = [link(report_path(period, lang), period)
             for period in periods(rounds)
             if period != current and (len(period) == 4 or not current or period[:4] == current[:4])]
    label = choose('按結束日期查看年報及月報', 'Annual and monthly reports by closing date', lang)
    return f'<nav id="reports" class="auction-related" aria-label="{label}"><strong>{label}</strong>{" ".join(links)}</nav>'


def render_report(period, events, rounds, lang):
    def t(zh, en):
        return choose(zh, en, lang)
    heading = title_for(period, lang)
    first, last = min(r['end_date'] for r in events), max(r['end_date'] for r in events)
    stats = summary(events)
    description = t(f"本報告涵蓋 {len(events)} 場已核對的拍賣。共 {stats['lots']:,} 個拍品，其中 {stats['sold']:,} 個拍賣售出。",
                    f"Across {len(events)} verified auctions, {stats['sold']:,} of {stats['lots']:,} lots sold at auction.")
    note = t('只統計以下已核對的運輸署結果，按拍賣結束日期歸期。這是已收錄場次的統計，可能未涵蓋整段期間。',
             'Coverage is limited to the handouts below, grouped by auction closing date. Some dates may be missing.')
    method = t('成交率以拍賣售出數量除以全部拍品。每次拍賣獨立計算，同一號碼可多次出現。中位數及成交總額只計拍賣售出，並無計入特別費用分配及未售出。沒有成交時以「—」表示中位數。',
               'The sale rate divides auction sales by all lots offered. Each appearance counts separately. The median and sales total use confirmed sales only. Special-fee allocations and unsold lots are excluded from prices. A dash means no sales.')
    body = [f'<p class="auction-summary">{description}</p><p>{first} – {last} · {note}</p>',
            figures(events, lang), report_links(rounds, lang, period), archive_sales(lang, events)]
    for key, labels in LABELS.items():
        selected = [event for event in events if event['dataset'] == key]
        if selected:
            body.append(f'<section><h2>{link(guide_path(key, lang), t(*labels))} · {len(selected)}</h2>'
                        f'{figures(selected, lang)}</section>')
    sources = []
    for event in events:
        path = public_path(event, lang)
        sources.append(f'<li>{link(path, title(event, lang))} · '
                       f'{link(event["source_url"], t("運輸署手冊", "TD handout"))}</li>')
    body.append(f'<section><h2>{t("統計方法及資料來源", "Method and sources")}</h2><p>{method}</p>'
                f'<ol class="auction-top">{"".join(sources)}</ol></section>')
    schema = [{'@type': 'Dataset', 'name': heading, 'description': description,
               'url': SITE + report_path(period, lang), 'temporalCoverage': first + '/' + last,
               'isBasedOn': [r['source_url'] for r in events],
               'creator': {'@type': 'Organization', 'name': 'Plate.hk', 'url': SITE + '/'},
               'variableMeasured': ['Lots offered', 'Auction sales', 'Unsold lots', 'Special-fee allocations',
                                    'Median sale price (HKD)', 'Auction sales total (HKD)']}]
    return shell(None, lang, heading, description, ''.join(body), schema,
                 guide_modified(events), slug='report-' + period)


GUIDES = {
    'tvrm_physical': ('traditional', '傳統車牌號碼查詢及實體拍賣結果', 'Traditional Hong Kong plates and physical auction results'),
    'tvrm_eauction': ('eauction', '拍牌易結果查詢、成交價及官方競投入口', 'Hong Kong E-Auction results and bidding guide'),
    'pvrm': ('personalized', '自訂車牌查詢、拍賣結果及申請', 'Personalized plate search, auction results and applications'),
}


def guide_path(dataset: str, lang: str) -> str:
    return public_path({'id': GUIDES[dataset][0]}, lang)


def guide_links(lang: str) -> str:
    return ' · '.join(link(guide_path(key, lang), choose(zh, en, lang))
                      for key, (_, zh, en) in GUIDES.items())


def application_guide(lang):
    def t(zh, en):
        return choose(zh, en, lang)
    locale = t('tc', 'en')
    notes = link(f'https://www.td.gov.hk/{locale}/public_services/vehicle_registration_mark_n/opvrmba/aanfa/index.html',
                 t('運輸署申請須知', 'Transport Department application notes'))
    form = link(f'https://www.td.gov.hk/{locale}/public_forms/td_forms/registration_mark/index.html',
                t('TD 569 表格', 'Form TD 569'))
    check = link(f'https://www.gov.hk/{locale}/residents/transport/vehicle/ospvrm.htm',
                 t('政府網上服務', 'GovHK online services'))
    steps = [
        (t('誰可以申請？', 'Who can apply?'),
         t('個人申請須年滿 18 歲。有限公司可用註冊名稱申請。先核對當期邀請公告及申請期限。每位申請人只可遞交一份申請。',
           'Individuals must be at least 18. Limited companies can apply under their registered name. Check the current invitation and deadline. Each applicant may submit one application.')),
        (t('如何檢查組合？', 'Can I use my chosen combination?'),
         t('最多八個英文字母或數字，不能使用字母 I、O 或 Q。先用政府網上服務檢查基本規定。通過初步檢查仍須接受審批。',
           'Use up to eight letters or digits, excluding the letters I, O and Q. Use the government checker for the full combination rules. The application still requires approval.')),
        (t('何時要交按金？', 'When is the deposit due?'),
         t('遞交 TD 569 時毋須付款。中籤並通過基本組合檢查後，按運輸署通知在指定期限內繳付 HK$5,000 按金。',
           'There is no payment when filing TD 569. If selected by lot and the mark passes the basic checks, pay the HK$5,000 deposit by the deadline in the Department’s notice.')),
        (t('交按金後便取得號碼嗎？', 'Does the deposit secure the mark?'),
         t('繳付按金後仍有審批程序。獲批的號碼會公開拍賣，其他人也可競投。申請前請核對當期條款、退款及分配安排。',
           'The Department vets the mark after payment. Approved marks go to public auction where others may bid. Check refund and allocation rules in the current notice before applying.')),
    ]
    items = ''.join(f'<h3>{q}</h3><p>{a}</p>' for q, a in steps)
    example = link('/plates/HK0K.html?lang=' + lang, 'HK0K')
    items += '<p>' + t(f'{example} 中間是數字 0。這是已收錄的自訂車牌，不能只憑開頭兩個字母判斷車牌類別。',
                       f'The third character in {example} is the digit zero. Its auction record identifies a personalized mark. The first two letters alone cannot tell you the category.') + '</p>'
    return (f'<section id="application"><h2>{t("自訂車牌申請步驟及按金", "Applying for a personalized plate")}</h2>'
            f'{items}<p class="auction-related">{check} {form} {notes}</p>'
            f'<p class="auction-kicker">{t("資料核對日期", "Guidance checked")} · 2026-12-31</p></section>')


def render_guide(lang: str, dataset: str, rounds: list[dict]) -> str:
    slug, zh, en = GUIDES[dataset]
    heading = choose(zh, en, lang)
    online = dataset == 'tvrm_eauction'
    locale = choose('tc', 'en', lang)
    if dataset == 'tvrm_physical':
        description = choose(
            '輸入完整傳統車牌號碼，查閱香港實體拍賣日期、金額和運輸署原始結果。HK、XX 字首及特殊車牌在實體拍賣場競投。',
            'Enter a full mark to check physical auction dates, amounts and original Hong Kong records. HK and XX prefixes and special marks are auctioned in person.', lang)
        official = link(f'https://www.td.gov.hk/{locale}/public_services/vehicle_registration_mark_n/otvrmba/index.html',
                        choose('運輸署傳統車牌拍賣指引', 'Official traditional plate guide', lang))
        note = choose('如要查普通車牌的網上競投紀錄，請到', 'For ordinary marks sold online, see', lang)
        note += ' ' + link(guide_path('tvrm_eauction', lang), choose('拍牌易結果', 'E-Auction results', lang))
    elif online:
        description = choose(
            '拍牌易是運輸署競投普通車牌的網上平台。在這裡可查閱已完結場次的成交價及原始結果。登記及出價請到運輸署網站。',
            'Use the Transport Department’s E-Auction platform to register and bid for ordinary marks. Search completed auctions here for historical prices and original result sheets.', lang)
        official = link(f'https://e-auction.td.gov.hk/{locale}', choose('前往運輸署拍牌易', 'Open the official E-Auction portal', lang))
        official += ' ' + link(f'https://www.td.gov.hk/{locale}/public_services/vehicle_registration_mark_n/otvrmba/index.html',
                               choose('運輸署競投指引', 'Official bidding guidance', lang))
        note = choose('按拍賣開始及結束日期選擇場次，再查閱號碼和官方結果。舊成交價不能用來判斷現時底價或是否仍可競投。',
                      'Choose the auction by its start and end dates, then check the mark against the handout. A past sale price does not establish the current opening bid or availability.', lang)
    else:
        description = choose(
            '輸入完整自訂車牌組合，查閱過往拍賣結果及成交價。申請前請向運輸署核對組合規定及最新一期申請日期。',
            'Search a personalized mark for its auction history and sale price. Check the Transport Department’s combination rules and current invitation dates before applying.', lang)
        official = link(f'https://www.td.gov.hk/{locale}/public_services/vehicle_registration_mark_n/opvrmba/index.html',
                        choose('運輸署自訂車牌申請及組合規定', 'Official application dates and combination rules', lang))
        note = choose('申請自訂車牌與競投普通車牌的程序不同。找不到拍賣紀錄不代表組合可用或申請一定獲批。',
                      'A personalized mark has a separate application process from ordinary online bidding. An empty search does not establish availability or approval.', lang)
    calendar = link('/auctions.html' + ('?lang=en' if lang == 'en' else ''), choose('拍賣及申請日程', 'Auction and application calendar', lang))
    latest = max(rounds, key=lambda r: r['end_date'])
    sales = [row for row in latest['rows'] if row['status'] == 'sold']
    intro = choose('最近已核對場次', 'Latest verified round', lang)
    result = link(public_path(latest, lang), date_label(latest, lang))
    summary = choose(f'共 {len(sales)} 個號碼拍賣售出。', f'{len(sales)} marks sold at auction.', lang)
    if sales:
        top = max(sales, key=lambda row: row['amount_hkd'])
        mark = link(public_path(latest, lang) + '#' + anchor(top), top['mark'])
        summary += choose(' 最高成交為 ', ' Highest sale · ', lang) + mark + ' · ' + money(top['amount_hkd'])
    guidance = ''
    if online:
        guidance = (
            '<section><h2>' + choose('如何核對拍牌易成交價？', 'How do I check an E-Auction price?', lang)
            + '</h2><p>' + choose(
                '先按開始及結束日核對場次，再輸入完整號碼。搜尋結果以開始日標示場次。手冊內的 @ 金額屬無人競投後的特別費用分配，不能當作競投成交價。',
                'Match the opening and closing dates, then search the full mark. The search index uses the opening date. An @ amount in the handout is a special-fee allocation after no bid. Exclude it when comparing auction sales.', lang)
            + '</p><p>' + link(guide_path('tvrm_physical', lang), choose('查詢 HK、XX 及特殊車牌實體拍賣', 'Find in-person results for HK, XX and special marks', lang)) + '</p></section>')
    schema = []
    if dataset == 'pvrm':
        # Use only confirmed sales in this handout. A positive allocation fee is not a bid.
        if sales:
            low = min(sales, key=lambda row: row['amount_hkd'])
            summary += choose('。最低成交為 ', '. Lowest sale · ', lang)
            summary += link(public_path(latest, lang) + '#' + anchor(low), low['mark']) + ' · ' + money(low['amount_hkd'])
        suffix = '?lang=en' if lang == 'en' else ''
        prices = link('/prices.html' + suffix, choose('比較歷史成交價', 'Compare historical prices', lang))
        availability = link('/availability.html' + suffix, choose('核對申請途徑', 'Check how to apply', lang))
        guidance = (
            '<section><h2>' + choose('自訂車牌拍賣結果怎樣看？', 'How do I read a personalized plate result?', lang)
            + '</h2><p>' + choose(
                '先核對完整組合及拍賣日期。只有「拍賣售出」才計入上列最高及最低成交價。「特別費用分配」表示無人競投，「U/S」表示未售出。兩者均不計入成交價範圍。',
                'Match the full mark and auction date. The high and low above include auction sales only. A special-fee allocation means there was no bidder. U/S means unsold. Both are excluded from the price range.', lang)
            + '</p><p class="auction-related">' + prices + ' ' + availability + '</p></section>')
        guidance += application_guide(lang)
    schema.append({'@type': 'ItemList', 'name': heading, 'numberOfItems': len(rounds),
                   'itemListElement': [
                       {'@type': 'ListItem', 'position': i, 'name': title(r, lang), 'url': SITE + public_path(r, lang)}
                       for i, r in enumerate(rounds, 1)]})
    report = link(report_path(latest['end_date'][:7], lang), choose('查看該月成交統計', 'View the monthly report', lang))
    if dataset == 'pvrm':
        calendar += ' ' + link('#application', choose('申請步驟及按金', 'Application steps and deposit', lang))
    query = choose('完整車牌號碼', 'Exact plate number', lang)
    search = choose(*{'tvrm_physical': ('查詢實體拍賣', 'Search physical auctions'),
                      'tvrm_eauction': ('查詢拍牌易結果', 'Search online auctions'),
                      'pvrm': ('查詢自訂車牌', 'Search personalized marks')}[dataset], lang)
    evidence = choose('以下只列出已核對完整手冊的場次。特別費用分配與拍賣售出分開計算。',
                      'These rounds have complete, verified handouts. Special-fee allocations are counted separately from auction sales.', lang)
    body = f'''<p class="auction-summary">{description}</p>
<p class="auction-related">{official} {calendar}</p>
<form action="/search" method="get" class="results-feed-actions">
<label for="mark">{query}</label>
<input id="mark" name="q" required maxlength="32" autocomplete="off" type="search">
<input type="hidden" name="dataset" value="{dataset}">
<input type="hidden" name="mode" value="exact">
<input type="hidden" name="lang" value="{choose('zh-HK', 'en', lang)}">
<button type="submit">{search}</button>
</form>
<p>{note}</p>
<section id="verified-round"><h2>{intro} · {result}</h2><p>{summary}</p>{figures([latest], lang)}<p>{evidence} {report}</p></section>
{guidance}
<div class="auction-rounds" data-series="{dataset}">{round_cards(lang, rounds)}</div>'''
    return shell(None, lang, heading, description, body, schema, guide_modified(rounds), slug=slug)


def round_cards(lang: str, rounds: list[dict]) -> str:
    cards = []
    for r in rounds:
        count = Counter(row['status'] for row in r['rows'])
        summary = choose(
            f"{len(r['rows'])} 個號碼 · {count['sold']} 個拍賣售出 · {count['special_fee']} 個特別費用分配 · {count['unsold']} 個未售出",
            f"{len(r['rows'])} marks · {count['sold']} auction sales · {count['special_fee']} special-fee allocations · {count['unsold']} unsold", lang)
        cards.append(f'<article><h2>{link(public_path(r, lang), title(r, lang))}</h2><p>{summary}</p><p>{choose("官方公布款項", "Official proceeds", lang)}: <strong>{money(r["official_proceeds_hkd"])}</strong></p><p>{link(r["source_url"], choose("完整官方 PDF", "Complete official PDF", lang))}</p></article>')
    return "".join(cards)


def render_index(lang: str, rounds: list[dict]) -> str:
    heading = choose('香港車牌拍賣結果目錄', 'Hong Kong plate auction results archive', lang)
    description = choose('已核對官方手冊的香港車牌拍賣結果：完整號碼、成交金額、特別費用分配及未售出標示。', 'Source-verified Hong Kong plate auction results with complete mark tables, sale amounts, special-fee allocations and unsold labels.', lang)
    scope = choose(f'本目錄收錄 {len(rounds)} 個已核對完整手冊的場次，並非所有歷年拍賣。其他歷史已收錄金額可回到搜尋工具查詢。', f'This archive contains {len(rounds)} rounds verified against their complete handouts; it is not the entire historical auction archive. Use the search tool for other indexed historical amounts.', lang)
    limits = choose('拍賣售出、無人競投後的特別費用分配、以及 U/S 未售出，是不同結果。款項不能當作現時估價或可用狀態；運輸署是最終來源。', 'Auction sales, allocations at special fees after no bidder, and U/S unsold marks are distinct outcomes. Amounts do not establish current value or availability; the Transport Department is the final source authority.', lang)
    newest = link('/?sort=date_desc&lang=' + lang, choose('查看最新已收錄成交', 'View newest indexed records', lang))
    body = f'<p class="auction-summary">{description}</p><p>{scope}</p><p>{guide_links(lang)}</p>{report_links(rounds, lang)}<p>{newest} · {link("#updates", choose("訂閱新結果", "Follow new results", lang))}</p>{archive_sales(lang, rounds)}<div class="auction-rounds">{round_cards(lang, rounds)}</div>{feed_controls(lang)}<section><h2>{choose("結果與價錢的限制", "Result and price limitations", lang)}</h2><p>{limits}</p>{link("/prices.html" + ("?lang=en" if lang == "en" else ""), choose("查詢車牌歷史價格", "Look up a plate’s price history", lang))}</section>'
    schema = [{'@type': 'ItemList', 'numberOfItems': len(rounds), 'itemListElement': [
        {'@type': 'ListItem', 'position': i, 'name': title(r, lang), 'url': SITE + public_path(r, lang)} for i, r in enumerate(rounds, 1)]}]
    return shell(None, lang, heading, description, body, schema, guide_modified(rounds))


def homepage_results(rounds: list[dict]) -> str:
    """Show the latest verified handout in each series by closing date."""
    latest = {}
    for r in sorted(rounds, key=lambda r: r['end_date'], reverse=True):
        latest.setdefault(r['dataset'], r)

    def both(zh, en):
        return f'<span data-growth-lang="zh" lang="zh-HK">{zh}</span><span data-growth-lang="en" lang="en">{en}</span>'

    def summary(r, lang):
        count = Counter(row['status'] for row in r['rows'])
        sold, fees, unsold = count['sold'], count['special_fee'], count['unsold']
        outcome = choose(f'{sold} 個售出，{fees} 個以特別費用分配，{unsold} 個未售出',
                         f'{sold} sold, {fees} allocated at a special fee, {unsold} unsold', lang)
        winner = max((row for row in r['rows'] if row['status'] == 'sold'),
                     key=lambda row: row['amount_hkd'], default=None)
        path = public_path(r, lang)
        top = ''
        if winner:
            mark = link(path + '#' + anchor(winner), winner['mark'])
            top = choose('最高成交 ', 'Highest sale ', lang) + mark + ' · ' + money(winner['amount_hkd']) + ' · '
        source = link(r['source_url'], choose('運輸署 PDF', 'TD handout', lang))
        return f'<strong>{link(path, title(r, lang))}</strong><br>{outcome}<br>{top}{source}'

    heading = both('最新已核對車牌拍賣結果', 'Latest verified plate auction results')
    count = len(rounds)
    coverage = both(link(public_path(), f'查看全部 {count} 場已核對結果'),
                    link(public_path(lang='en'), f'Browse all {count} verified rounds'))
    cards = ''.join('<li>' + both(summary(r, 'zh'), summary(r, 'en')) + '</li>' for r in latest.values())
    month = max(r['end_date'] for r in rounds)[:7]
    tools = both(guide_links('zh') + ' · ' + link(report_path(month, 'zh'), month + ' 拍賣月報'),
                 guide_links('en') + ' · ' + link(report_path(month, 'en'), month + ' auction report'))
    checked = max(r['verified_on'] for r in rounds)
    note = both('最近核對日期', 'Last verified')
    return (f'<section class="verified-results" aria-labelledby="verified-heading">'
            f'<div class="verified-results-heading"><h2 id="verified-heading">{heading}</h2>{coverage}</div>'
            f'<ul>{cards}</ul><p>{tools}</p><p>{note} <time datetime="{checked}">{checked}</time></p></section>')


def build(target: Path = ROOT, *, homepage: Path | None = None) -> list[dict[str, str]]:
    rounds = load_verified_rounds()
    archives = load_auction_record_repairs()["archived_pdfs"]
    for auction in rounds:
        if pdf_url := eauction_pdf_url(auction["source_url"]):
            auction["source_url"] = pdf_url
        elif archive := archives.get(auction["source_url"]):
            if archive["sha256"] != auction["source_sha256"]:
                raise ValueError(f"Archive does not match verified auction: {auction['id']}")
            auction["source_url"] = archived_pdf_url(archive)
    if homepage is not None:
        template = homepage.read_text(encoding='utf-8')
        marker = '<!-- verified-home-results -->'
        if template.count(marker) != 1:
            raise ValueError('Expected one homepage auction summary slot')
        homepage.write_text(template.replace(marker, homepage_results(rounds)), encoding='utf-8')
    for lang in ('zh', 'en'):
        pages = [(None, render_index(lang, rounds)), *((r, render_round(r, lang, rounds)) for r in rounds)]
        for r, page in pages:
            path = target / public_path(r, lang).lstrip('/')
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(page, encoding='utf-8')
        for key in GUIDES:
            matching = [r for r in rounds if r['dataset'] == key]
            if matching:
                path = target / guide_path(key, lang).lstrip('/')
                path.write_text(render_guide(lang, key, matching), encoding='utf-8')
        for period, events in periods(rounds).items():
            path = target / report_path(period, lang).lstrip('/')
            path.write_text(render_report(period, events, rounds, lang), encoding='utf-8')
        (target / feed_path(lang).lstrip('/')).write_text(render_feed(lang, rounds), encoding='utf-8')
    return sitemap_entries(rounds)


if __name__ == '__main__':
    build()
