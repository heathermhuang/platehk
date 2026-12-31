import unittest

from scripts.build_number_comparisons import page_path, quartiles, render, select_sales


SOURCE = "https://www.td.gov.hk/filemanager/tc/example.pdf"


def sale(mark, amount=8000, **fields):
    return {
        "single_line": mark, "auction_date": "2026-01-10",
        "amount_hkd": amount, "result_status": "sold",
        "dataset_key": "tvrm_physical", "pdf_url": SOURCE, "page": 2,
        **fields,
    }


class NumberComparisonTests(unittest.TestCase):
    def test_keeps_only_latest_exact_sourced_sale_for_each_mark(self):
        rows = [
            sale("AB 8899", 9000, auction_date="2025-05-17"),
            sale("AB 8899", 11000, dataset_key="tvrm_eauction"),
            sale("AB 8899", auction_date="2026-11-27", result_status="unsold"),
            sale("XY 8899", auction_date="2026-12-20"),
            sale("YZ 8899", auction_date="2023-12-18"),
            sale("AC 8899", auction_date="2023-12-19"),
            sale("AA 8899"), sale("HK 8899"), sale("XX 8899"), sale("8899"),
            sale("HK 8800"), sale("TJ 8800", dataset_key="pvrm"),
            sale("HK 8888"), sale("EF 8888", result_status="assigned_special_fee"),
            sale("GH 8888", result_status="unknown"), sale("JK 8888", pdf_url="https://example.com/data.pdf"),
            sale("LM 8888", date_precision="year_range"), sale("NP 8888", date_precision=None, year_range="2000-2006"),
        ]
        groups = select_sales(rows, "2023-12-19", "2026-12-19")
        self.assertEqual(
            [(row["display_mark"], row["amount_hkd"]) for row in groups["8899"]],
            [("AB 8899", 11000), ("AC 8899", 8000)],
        )
        self.assertEqual(groups["8800"], [])
        self.assertEqual(groups["8888"], [])

    def test_prefix_series_is_separate_from_standard_number_series(self):
        rows = [sale('HK 88'), sale('XX 88'), sale('AB 88'), sale('AB 888'),
                sale('XX 68', result_status='assigned_special_fee'), sale('XX 08')]
        groups = select_sales(rows, '2024-01-01', '2026-12-31', ('HK', 'XX'))
        self.assertEqual([row['display_mark'] for group in groups.values() for row in group], ['HK 88', 'XX 88'])
        numbered = select_sales(rows, '2024-01-01', '2026-12-31', ('88','888','8888'))
        self.assertEqual([len(g) for g in numbered.values()], [1,1,0])
        self.assertIn('hk-xx.html', render('en', '2024-01-01', '2026-12-31', groups))

    def test_suppresses_sparse_statistics_and_renders_both_language_routes(self):
        rows = [sale(f"{prefix} 8899", price) for prefix, price in
                zip(("AB", "AC", "AD", "AE", "AF", "AG"), (7000, 8000, 8000, 9000, 11000, 13000))]
        rows.append(sale("RS 8800", 8000))
        groups = select_sales(rows, "2023-12-19", "2026-12-19")
        self.assertEqual(quartiles(groups["8899"]), [8000, 8500, 10500])
        self.assertIsNone(quartiles(groups["8800"]))
        for lang, code, alternate, sparse in (
            ("zh", "zh-HK", "en", "樣本不足"), ("en", "en", "zh", "Too few sales"),
        ):
            with self.subTest(lang=lang):
                page = render(lang, "2023-12-19", "2026-12-19", groups)
                self.assertIn(f'<html lang="{code}">', page)
                self.assertIn(f'rel="canonical" href="https://plate.hk{page_path(lang)}"', page)
                self.assertIn(f'href="{page_path(alternate)}"', page)
                self.assertIn(f'href="/listings.html?lang={lang}"', page)
                self.assertIn(f'href="/auctions.html?lang={lang}"', page)
                numeric = "/plates/8888.html?lang=en" if lang == "en" else "/plates/8888.html"
                self.assertIn(f'href="{numeric}"', page)
                self.assertIn(sparse, page)
                self.assertIn(f'href="{SOURCE}#page=2"', page)


if __name__ == "__main__":
    unittest.main()
