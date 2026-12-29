"""Offline sitemap tests. Run python3 -m unittest discover -s tests -p verify_sitemap_test.py."""

import sys
import unittest
from email.message import Message
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import verify_sitemap as v

U = v.BASE + "/article"


def reply(status=200, html="", **headers):
    h = Message()
    h["Content-Type"] = "text/html"
    for k, values in headers.items():
        for val in values if isinstance(values, list) else [values]:
            h[k.replace("_", "-")] = val
    return status, h, html.encode()


def canonical(url=U):
    return f"<html><head><link href='{url}' REL='canonical'></head><body></body></html>"


policy = v.Robots("User-agent: *\nAllow: /\nDisallow: /rust/")


class Verify(unittest.TestCase):
    def test_committed_sitemap_lists_public_hub_only(self):
        xml = (Path(__file__).resolve().parents[1] / "sitemap.xml").read_bytes()
        urls, issues = v.parse_map(xml)
        self.assertEqual(issues, [])
        self.assertIn(v.BASE + "/space-weather-hub.html", urls)
        self.assertNotIn(v.BASE + "/space-weather.html", urls)
        for source, destination in v.LEGACY.items():
            self.assertNotIn(v.BASE + source, urls)
            self.assertIn(v.BASE + destination, urls)

    def test_clean(self):
        row = v.check(U, "live", policy, get=lambda u: reply(html=canonical()))
        self.assertEqual(row["issues"], [])
        self.assertIsNone(row["error"])

    def test_live_path_policy_with_fixture(self):
        denied = v.Robots("User-agent: Googlebot\nDisallow: /article")
        row = v.check(U, "live", denied, get=lambda u: reply(html=canonical()))
        self.assertIn("Googlebot disallowed", row["issues"])

    def test_js_gate(self):
        doc = (
            canonical()
            + """<div id="sw-auth-gate"></div><script>
          if (!signedIn) location.replace('signin.html?next=' + location.pathname)
        </script>"""
        )
        row = v.check(U, "live", policy, get=lambda u, doc=doc: reply(html=doc))
        self.assertTrue(row["sign_in_gate"])
        self.assertEqual(len(row["issues"]), 1)
        self.assertFalse(
            v.check(
                U,
                "live",
                policy,
                get=lambda u: reply(html=canonical() + '<!-- location.replace("test") -->'),
            )["location_call"]
        )

    def test_chain(self):
        a, b = v.BASE + "/a", v.BASE + "/b"
        stubs = {U: reply(301, Location="a"), a: reply(307, Location="/b"), b: reply(html=canonical(b))}
        row = v.check(U, "live", policy, get=stubs.__getitem__)
        self.assertEqual([h["status"] for h in row["hops"]], [301, 307, 200])
        self.assertEqual(row["issues"], ["HTTP redirect"])
        self.assertEqual(row["final"], b)

    def test_expected_redirect(self):
        src = v.BASE + "/old"
        row = v.check(
            src,
            "legacy",
            policy,
            U,
            lambda u: reply(301, Location=U) if u == src else reply(html=canonical()),
        )
        self.assertFalse(row["issues"])

    def test_bad_redirects(self):
        for url, error in [(U, "loop"), ("https://example.org", "outside"), ("", "without")]:
            self.assertIn(error, v.chain(U, get=lambda u, url=url: reply(302, Location=url))[2])

    def test_fail_closed(self):
        def outage(u):
            raise OSError("connection unavailable")

        self.assertTrue(v.check(U, "live", policy, get=outage)["error"])
        self.assertIn("HTTP 404", v.check(U, "live", policy, get=lambda u: reply(404))["issues"])

    def test_directives(self):
        for head in [
            ["googlebot: noindex, follow"],
            ["bingbot: index", "none"],
            ["max-snippet:50, noindex"],
        ]:
            self.assertTrue(v.blocked_by_header(head))
        self.assertFalse(v.blocked_by_header(["bingbot: noindex", "noimageindex"]))
        html = (
            canonical()
            + '<meta name="GoOgLeBot" content="noindex, follow"><meta http-equiv=refresh content="0;url=/other">'
        )
        row = v.check(U, "live", policy, get=lambda u: reply(html=html))
        self.assertIn("noindex", row["issues"])
        self.assertIn("refresh directive", row["issues"])

    def test_preview_limit_allows_indexing(self):
        self.assertFalse(v.blocked_by_header(["max-image-preview:none"]))
        self.assertFalse(v.noindex("index, max-image-preview: none"))
        self.assertTrue(v.noindex("max-image-preview: none, noindex"))

    def test_robots(self):
        self.assertTrue(policy.match(v.BASE + "/rust.html")["allowed"])
        self.assertFalse(policy.match(v.BASE + "/rust/assets")["allowed"])
        p = v.Robots(
            "User-agent: *\nDisallow: /\nUser-agent: Other\nUser-agent: Googlebot\nDisallow: /a*\nAllow: /article$\nUser-agent: Googlebot\nDisallow: /b"
        )
        self.assertTrue(p.match(U)["allowed"])
        self.assertFalse(p.match(U + "?x=1")["allowed"])
        self.assertFalse(p.match(v.BASE + "/b")["allowed"])

    def test_noncanonical(self):
        for doc in [canonical("/other"), "<html></html>", '<body><link rel=canonical href="/article">']:
            row = v.check(U, "live", policy, get=lambda u, doc=doc: reply(html=doc))
            self.assertTrue(row["issues"])
        dup = canonical().replace("</head>", '<link rel=canonical href="/article"></head>')
        self.assertTrue(v.check(U, "live", policy, get=lambda u: reply(html=dup))["issues"])

    def test_link_header(self):
        row = v.check(
            U,
            "live",
            policy,
            get=lambda u: reply(Link='<foo>;rel="alternate", </article>; rel="canonical"'),
        )
        self.assertEqual(row["canonical"], [U])
        self.assertFalse(row["issues"])

    def test_asset_fallback(self):
        for response, reason in [
            (reply(html=canonical()), "asset returned HTML"),
            (reply(404), "HTTP 404"),
        ]:
            row = v.check(U, "asset", policy, get=lambda u, response=response: response)
            self.assertIn(reason, row["issues"])

    def test_xml(self):
        xml = (
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
            + "".join(
                "<url><loc>" + url + "</loc></url>" for url in [U, U, "https://outside.example/", ""]
            )
            + "</urlset>"
        )
        self.assertEqual(len(v.parse_map(xml)[1]), 3)
        with self.assertRaises(ValueError):
            v.parse_map("<html/>")


if __name__ == "__main__":
    unittest.main()
