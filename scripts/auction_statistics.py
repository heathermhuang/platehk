"""Aggregate only the reviewed handouts used to build the public archive."""
from collections import Counter, defaultdict
from statistics import median

if __package__:
    from .auction_page_format import choose, link, money
else:
    from auction_page_format import choose, link, money


def periods(rounds):
    groups = defaultdict(list)
    for event in rounds:
        for length in (4, 7):
            groups[event['end_date'][:length]].append(event)
    return dict(sorted(groups.items(), reverse=True))


def summary(rounds):
    rows = [row for event in rounds for row in event['rows']]
    counts = Counter(row['status'] for row in rows)
    prices = [row['amount_hkd'] for row in rows if row['status'] == 'sold']
    if set(counts) - {'sold', 'special_fee', 'unsold'} or not rows:
        raise ValueError("Incomplete auction outcomes")
    return dict(lots=len(rows), sold=counts['sold'], fees=counts['special_fee'],
                unsold=counts['unsold'], median=median(prices) if prices else None,
                proceeds=sum(prices))


def amount(value):
    if value is None:
        return '—'
    return money(int(value)) if int(value) == value else f'HK${value:,.2f}'


def title_for(period, lang):
    if len(period) == 4:
        return choose(f'{period} 年香港車牌拍賣統計', f'Hong Kong plate auctions in {period}', lang)
    year, month = period.split('-')
    name = 'January February March April May June July August September October November December'.split()[int(month)-1]
    return choose(f'{year} 年 {int(month)} 月香港車牌拍賣月報', f'Hong Kong plate auction report for {name} {year}', lang)


def figures(rounds, lang):
    stats = summary(rounds)
    def t(zh, en):
        return choose(zh, en, lang)
    values = [
        (t('拍賣售出 / 拍品', 'Sold / offered'), f"{stats['sold']:,} / {stats['lots']:,}"),
        (t('成交率', 'Sold at auction'), f"{stats['sold']/stats['lots']:.1%}"),
        (t('成交價中位數', 'Median sale'), amount(stats['median'])),
        (t('成交總額', 'Sales total'), amount(stats['proceeds'])),
    ]
    metrics = ''.join(f'<div><dt>{key}</dt><dd>{value}</dd></div>' for key, value in values)
    note = t(f"特別費用分配 {stats['fees']:,} 個，未售出 {stats['unsold']:,} 個（{stats['unsold']/stats['lots']:.1%}）。",
             f"Special-fee allocations accounted for {stats['fees']:,} lots. {stats['unsold']:,} were unsold ({stats['unsold']/stats['lots']:.1%}).")
    return f'<dl class="auction-metrics">{metrics}</dl><p>{note}</p>'
