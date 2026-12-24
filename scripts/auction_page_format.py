"""Formatting for the static auction pages."""

import html


SITE = "https://plate.hk"


def choose(zh: str, en: str, lang: str) -> str:
    return en if lang == 'en' else zh


def money(value: int | None) -> str:
    return '—' if value is None else f'HK${value:,}'


def link(href: str, label: str, **attrs) -> str:
    extra = ''.join(f' {key.replace("_", "-")}="{html.escape(str(value), quote=True)}"' for key, value in attrs.items())
    return f'<a href="{html.escape(href, quote=True)}"{extra}>{html.escape(label)}</a>'
