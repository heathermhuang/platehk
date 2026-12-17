"""Bounded HTTPS source reads with the same host policy on every redirect."""
from __future__ import annotations

import urllib.request
from urllib.parse import urlsplit

if __package__:
    from .verified_auction_rounds import eauction_reference
else:
    from verified_auction_rounds import eauction_reference

TD_HOSTS = frozenset({'www.td.gov.hk'})
EVENT_HOSTS = TD_HOSTS | {'www.gov.hk', 'e-auction.td.gov.hk'}
MARKET_HOSTS = frozenset({'m.28car.com'})


# TD retired this handout at its original URL. The filename year disagrees
# with the bilingual header and the exact-date workbook.
JANUARY_HANDOUT_URL = (
    'https://www.td.gov.hk/filemanager/tc/content_4804/'
    'E-Auction%20Result%20Handout%208-12%20January%202025.Chin.pdf'
)
JANUARY_HANDOUT_DATE = '2026-01-08'


def eauction_pdf_url(url: str) -> str | None:
    if url == JANUARY_HANDOUT_URL:
        return f"https://plate.hk/auction-sources/eauction/{JANUARY_HANDOUT_DATE}.pdf"
    reference=eauction_reference(url)
    return f"https://plate.hk/auction-sources/eauction/{reference['id']}.pdf" if reference else None


def trusted_url(url: str, hosts=TD_HOSTS) -> str:
    parts = urlsplit(url)
    if (parts.scheme != 'https' or parts.hostname not in hosts or parts.port
            or parts.username or parts.password or parts.fragment):
        raise ValueError('Untrusted source URL')
    return url


class SourceRedirectHandler(urllib.request.HTTPRedirectHandler):
    def __init__(self, hosts):
        self.hosts = hosts

    def redirect_request(self, request, fp, code, msg, headers, newurl):
        trusted_url(newurl, self.hosts)
        return super().redirect_request(request, fp, code, msg, headers, newurl)


def read_source(url: str, *, hosts=TD_HOSTS, headers=None, timeout=60, max_bytes=32 * 1024 * 1024) -> bytes:
    trusted_url(url, hosts)
    opener = urllib.request.build_opener(SourceRedirectHandler(hosts))
    request = urllib.request.Request(url, headers=headers or {})
    with opener.open(request, timeout=timeout) as response:
        trusted_url(response.url, hosts)
        body = response.read(max_bytes + 1)
        if len(body) > max_bytes:
            raise ValueError('Source response too large')
        return body
