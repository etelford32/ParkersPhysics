#!/usr/bin/env python3
"""Verify the deployed Parker's Physics sitemap with anonymous GETs (Python 3.10+).

Run from the repo root after a release:
    python3 scripts/verify_sitemap.py --repo . --out /tmp/sitemap-audit.json
    python3 -m unittest discover -s tests -p verify_sitemap_test.py

Omit --repo to check production alone. Local edits can legitimately differ from
production before release. The default run includes the legacy redirects, host
and alias controls, and Cosmic Web page and asset checks. Variants and lastmod
differences are informational. This is separate from build-sitemap.mjs --check-urls.

Optional JS navigation checks require Python Playwright and Chromium:
    python3 -m pip install playwright
    python3 -m playwright install chromium
    python3 scripts/verify_sitemap.py --repo . --browser priority

Use --browser all to check every successful listed HTML page. The browser
limits subresources and never signs in. Source patterns alone cannot establish
browser navigation or the indexing status Google assigned.

Exit codes: 0 clean, 1 findings, 2 incomplete. Writes JSON, never submits URLs.
"""

import argparse
import hashlib
import json
import re
import sys
import time
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from html.parser import HTMLParser
from http.client import HTTPException
from pathlib import Path
from urllib.parse import urldefrag, urljoin, urlsplit

BASE = "https://parkersphysics.com"
MAP = BASE + "/sitemap.xml"
ROBOTS = BASE + "/robots.txt"
PRIORITY = [
    "/blog-physics-you-can-check",
    "/validation",
    "/research.html",
    "/simulations.html",
    "/space-weather.html",
    "/space-weather-hub.html",
    "/cosmic-web.html",
    "/galactic-map.html",
    "/station-traffic.html",
    "/orbit-bands.html",
    "/earth.html",
    "/star-collider.html",
    "/launch-planner",
    "/sea-floor.html",
    "/chicxulub.html",
    "/glacier-watch.html",
    "/climalytix.html",
    "/sun.html",
    "/blog",
]
LEGACY = {"/threejs.html": "/solar-system.html", "/star3d.html": "/sirius-planetary.html"}
ALIASES = {
    "/blog-physics-you-can-check.html": "/blog-physics-you-can-check",
    "/validation.html": "/validation",
    "/launch-planner.html": "/launch-planner",
    "/signin.html?next=%2Fspace-weather.html": "/signin",
}
HOST_CONTROLS = {
    "https://www.parkersphysics.com/sitemap.xml": MAP,
    "https://www.parkersphysics.com/blog-physics-you-can-check": BASE + "/blog-physics-you-can-check",
    "http://parkersphysics.com/sitemap.xml": MAP,
}
ASSETS = [
    "/js/cosmic-web-page.js",
    "/js/cosmic-web.js",
    "/data/cosmic-web/index.json",
    "/data/cosmic-web/measured.json",
]
VARIANTS = ["/blog-physics-you-can-check/", "/validation/", "/simulations"]
REDIRECT = {301, 302, 303, 307, 308}
NS = "{http://www.sitemaps.org/schemas/sitemap/0.9}"
LIMIT = 10_000_000


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def git_blob(data):
    return hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()


def parse_map(xml):
    root = ET.fromstring(xml)
    if root.tag != NS + "urlset":
        raise ValueError("Expected a sitemap urlset, not an index or an HTML fallback")
    urls, issues = {}, []
    for row in root.findall(NS + "url"):
        locs = row.findall(NS + "loc")
        url = (locs[0].text or "").strip() if locs else ""
        if len(locs) != 1 or not url or re.search(r"[\s#\\]", url) or not url.startswith(BASE + "/"):
            issues.append("Invalid or out-of-scope loc: " + repr(url))
            continue
        if url in urls:
            issues.append("Duplicate loc: " + url)
        urls[url] = (row.findtext(NS + "lastmod") or "").strip()
    if not urls:
        raise ValueError("No valid sitemap entries")
    return urls, issues


class Robots:
    """Production path syntax, including grouped agents, longest match, * and $."""

    def __init__(self, text):
        self.sitemaps, self.rules = [], {}
        agents, seen_rule = [], False
        for raw in text.lstrip("\ufeff").splitlines():
            field, _, value = raw.partition("#")[0].partition(":")
            field, value = field.lower().strip(), value.strip()
            if field == "sitemap":
                self.sitemaps.append(value)
            elif field == "user-agent":
                if seen_rule:
                    agents = []
                seen_rule = False
                agents.append(value.lower())
                self.rules.setdefault(value.lower(), [])
            elif field in ("allow", "disallow"):
                seen_rule = True
                if value:
                    for agent in agents:
                        self.rules[agent].append((field, value))

    def match(self, url, agent="googlebot"):
        parts = urlsplit(url)
        if parts.netloc != "parkersphysics.com" or parts.scheme != "https":
            return None
        path = (parts.path or "/") + (("?" + parts.query) if parts.query else "")
        group = agent if agent in self.rules else "*"
        hits = [(0, True, "")]
        for action, pattern in self.rules.get(group, []):
            prefix = pattern.removesuffix("$")
            regex = ".*".join(re.escape(x) for x in prefix.split("*"))
            if re.match(regex + ("$" if pattern.endswith("$") else ""), path):
                hits.append((len(prefix.encode()), action == "allow", pattern))
        _, allowed, rule = max(hits)
        return {"group": group, "allowed": allowed, "rule": rule}


class Tags(HTMLParser):
    def __init__(self):
        super().__init__()
        self.in_head = True
        self.in_script = False
        self.canonicals, self.robots, self.refresh, self.links = [], [], [], []
        self.base, self.gate, self.js_location = "", False, False

    def handle_starttag(self, tag, pairs):
        a = {k: v or "" for k, v in pairs}
        if tag == "body":
            self.in_head = False
        if tag == "base" and not self.base:
            self.base = a.get("href", "")
        if tag == "link" and "canonical" in a.get("rel", "").lower().split():
            self.canonicals.append({"href": a.get("href", "").strip(), "head": self.in_head})
        if tag == "meta":
            name = a.get("name", "").lower().strip()
            if name in ("robots", "googlebot"):
                self.robots.append([name, a.get("content", "")])
            if a.get("http-equiv", "").lower() == "refresh":
                self.refresh.append(a.get("content", ""))
        if tag == "a" and a.get("href"):
            self.links.append(a["href"])
        if tag == "script":
            self.in_script = True
        if a.get("id") == "sw-auth-gate":
            self.gate = True

    def handle_endtag(self, tag):
        if tag == "head":
            self.in_head = False
        if tag == "script":
            self.in_script = False

    def handle_data(self, data):
        if self.in_script and re.search(r"\blocation\s*\.\s*(?:replace|assign)\s*\(", data):
            self.js_location = True


def link_targets(headers):
    for line in headers:
        for part in re.split(r",\s*(?=<)", line):
            m = re.match(r"\s*<([^>]+)>", part)
            rel = re.search(r""";\s*rel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^;,\s]+))""", part, re.IGNORECASE)
            if (
                m
                and rel
                and "canonical" in next(x for x in rel.groups() if x is not None).lower().split()
            ):
                yield m[1]


def noindex(value):
    # A preview limit such as max-image-preview:none still allows indexing.
    value = re.sub(r"\bmax-image-preview\s*:\s*none\b", "", value, flags=re.IGNORECASE)
    return bool(re.search(r"(?:^|[,\s])(?:noindex|none)(?=$|[,\s])", value, re.IGNORECASE))


def blocked_by_header(headers):
    for line in headers:
        applies = True
        for rule in line.lower().split(","):
            name, colon, rest = rule.strip().partition(":")
            if colon and name not in (
                "max-snippet",
                "max-image-preview",
                "max-video-preview",
                "unavailable_after",
            ):
                applies = name.strip() in ("googlebot", "*", "robots")
                rule = rest
            if applies and noindex(rule):
                return True
    return False


class Manual(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def request(url):
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "ParkersPhysics-SitemapAudit/1.0", "Accept-Encoding": "identity"},
        method="GET",
    )
    try:
        r = urllib.request.build_opener(Manual()).open(req, timeout=22)
    except urllib.error.HTTPError as e:
        r = e
    with r:
        body = r.read(LIMIT + 1)
        if len(body) > LIMIT:
            raise ValueError("Response exceeds 10 MB limit")
        return r.code, r.headers, body


def chain(start, policy=None, get=request):
    """Record each response, including Location and Googlebot policy at that hop."""
    url, seen, hops = start, set(), []
    for _ in range(11):
        if url in seen:
            return hops, b"", "redirect loop: " + url
        if not (url.startswith(BASE + "/") or url in HOST_CONTROLS):
            return hops, b"", "redirect outside approved hosts: " + url
        seen.add(url)
        for attempt in range(2):
            try:
                status, h, body = get(url)
                if status not in (502, 503, 504) or attempt:
                    break
            except (OSError, ValueError, EOFError, HTTPException, urllib.error.URLError) as e:
                if attempt:
                    return hops, b"", str(e) or type(e).__name__
            time.sleep(1)
        hop = {
            "url": url,
            "status": status,
            "location": h.get("Location"),
            "date": h.get("Date"),
            "content_type": h.get("Content-Type", ""),
            "x_robots_tag": h.get_all("X-Robots-Tag", []),
            "link": h.get_all("Link", []),
            "refresh": h.get_all("Refresh", []),
            "googlebot": policy.match(url) if policy else None,
            "retries": attempt,
            "etag": h.get("ETag"),
            "vercel_cache": h.get("X-Vercel-Cache"),
            "vercel_id": h.get("X-Vercel-Id"),
        }
        hops.append(hop)
        if status not in REDIRECT:
            return hops, body, None
        if not hop["location"]:
            return hops, b"", "redirect without Location"
        url = urldefrag(urljoin(url, hop["location"])).url
    return hops, b"", "more than 10 redirects"


def metadata(doc, hop):
    p = Tags()
    p.feed(doc)
    p.close()
    url = hop["url"]
    base = urljoin(url, p.base)
    canonical = [urljoin(base, c["href"]) for c in p.canonicals if c["head"] and c["href"]]
    canonical.extend(urljoin(url, x) for x in link_targets(hop["link"]))
    fields = {
        "canonical": canonical,
        "html_canonicals": p.canonicals,
        "robots_meta": p.robots,
        "meta_refresh": p.refresh,
        "noindex": blocked_by_header(hop["x_robots_tag"])
        or any(noindex(content) for _, content in p.robots),
        "location_call": p.js_location,
        "sign_in_gate": p.gate and p.js_location,
    }
    return fields, [urljoin(base, x) for x in p.links]


def check(url, kind, policy, target=None, get=request):
    hops, body, err = chain(url, policy, get)
    row = {"url": url, "kind": kind, "hops": hops, "issues": [], "error": err}
    issues = row["issues"]
    if err:
        if not any(
            x in err for x in ("redirect loop", "redirect without", "more than 10", "outside approved")
        ):
            return row
        issues.append(err)
        row["error"] = None
        return row
    final = hops[-1]
    row.update(final=final["url"], git_blob=git_blob(body))
    if "html" in final["content_type"].lower():
        fields, links = metadata(body.decode("utf-8", "replace"), final)
        row.update(fields)
        row["alias_links"] = [
            link for link in links if link.startswith(BASE + "/") and urlsplit(link).path in ALIASES
        ]
        row["legacy_links"] = [
            link for link in links if link.startswith(BASE + "/") and urlsplit(link).path in LEGACY
        ]
    if kind == "variant":
        return row  # outside both sitemaps, diagnostic only
    if kind in ("legacy", "host"):
        if len(hops) != 2 or hops[0]["status"] not in (301, 308) or final["url"] != target:
            issues.append("unexpected normalization chain")
        if kind == "legacy" and hops[0]["status"] != 301:
            issues.append("expected configured 301")
    elif kind not in ("alias",) and len(hops) > 1:
        issues.append("HTTP redirect")
    if final["status"] != 200:
        issues.append("HTTP " + str(final["status"]))
        return row
    if kind == "asset":
        if "html" in final["content_type"]:
            issues.append("asset returned HTML")
        elif url.endswith(".json"):
            try:
                json.loads(body)
            except ValueError:
                issues.append("invalid JSON asset")
        return row
    if target == MAP:
        parse_map(body)
        return row
    if any(h["googlebot"] and not h["googlebot"]["allowed"] for h in hops):
        issues.append("Googlebot disallowed")
    if "canonical" not in row:
        issues.append("expected HTML")
        return row
    if any(not item["head"] for item in row["html_canonicals"]):
        issues.append("canonical outside head")
    if row["canonical"] != [target or final["url"]]:
        issues.append("missing, multiple or different canonical")
    if row["noindex"]:
        issues.append("noindex")
    if row["meta_refresh"] or final["refresh"]:
        issues.append("refresh directive")
    if row["sign_in_gate"] and kind in ("live", "repo_only"):
        issues.append("sign-in gate and location call in source")
    return row


def add_browser(rows, mode, seconds):
    """Nested document requests and analytics are unnecessary for top-level routing."""
    from playwright.sync_api import sync_playwright

    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        for row in rows:
            url = row["url"]
            if (
                row["kind"] not in ("live", "repo_only")
                or not row.get("final")
                or row["hops"][-1]["status"] != 200
            ):
                continue
            if mode != "all" and urlsplit(url).path not in PRIORITY and not row.get("location_call"):
                continue
            ctx = browser.new_context(service_workers="block")
            page = ctx.new_page()
            nav = []

            def route(request_route):
                req = request_route.request
                if (
                    req.method == "GET"
                    and req.url.startswith(BASE + "/")
                    and req.resource_type in ("document", "script", "stylesheet")
                    and not re.search(r"/(?:api/|js/(?:telemetry|analytics)\.)", req.url)
                ):
                    request_route.continue_()
                else:
                    request_route.abort()

            ctx.route("**/*", route)

            def record_response(response, current=page, documents=nav):
                if response.request.resource_type == "document" and response.frame == current.main_frame:
                    documents.append([response.status, response.url])

            page.on("response", record_response)
            try:
                page.goto(url, wait_until="commit", timeout=22000)
                page.wait_for_load_state("domcontentloaded", timeout=25000)
                page.wait_for_timeout(round(1000 * seconds))
                rendered = page.evaluate("""() => ({
                    url: location.href,
                    canonical: [...document.head.querySelectorAll('link[rel~="canonical" i]')].map(x=>x.href),
                    robots: [...document.querySelectorAll('meta[name="robots" i],meta[name="googlebot" i]')].map(x=>x.content)
                })""")
                row["browser"] = dict(rendered, documents=nav)
                if urldefrag(rendered["url"]).url != row["final"]:
                    row["issues"].append("browser navigation after HTTP")
                if rendered["canonical"] != row.get("canonical") and not list(
                    link_targets(row["hops"][-1]["link"])
                ):
                    row["issues"].append("different canonical after rendering")
                if any(noindex(x) for x in rendered["robots"]):
                    row["issues"].append("rendered noindex")
                if not nav or nav[-1][0] != 200:
                    row["issues"].append("browser document did not return 200")
            except Exception as e:
                row["browser"] = {"documents": nav}
                row["error"] = "browser: " + str(e)[:400]
            finally:
                ctx.close()
        browser.close()


def main():
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument(
        "--repo", type=Path, help="Optional checkout root with sitemap.xml to compare by URL"
    )
    parser.add_argument("--out", type=Path, default=Path("sitemap-audit.json"))
    parser.add_argument("--workers", type=int, choices=range(1, 7), default=4)
    parser.add_argument("--browser", choices=["off", "priority", "all"], default="off")
    parser.add_argument("--settle", type=float, default=3, help="Seconds after DOMContentLoaded")
    args = parser.parse_args()
    if args.settle < 0:
        parser.error("--settle must be nonnegative")
    report = {
        "start": now(),
        "method": "GET",
        "browser": args.browser,
        "settle": args.settle,
        "issues": [],
        "errors": [],
        "rows": [],
    }
    issues, errors = report["issues"], report["errors"]

    def resource(url, name):
        hops, data, err = chain(url)
        report[name] = {"hops": hops, "git_blob": git_blob(data)}
        if err or hops[-1]["status"] != 200:
            raise RuntimeError(name + " unavailable: " + (err or str(hops[-1]["status"])))
        if len(hops) > 1:
            issues.append(name + " redirected")
        return data

    try:
        policy = Robots(resource(ROBOTS, "robots").decode("utf-8-sig"))
        report["advertised_sitemaps"] = policy.sitemaps
        if MAP not in policy.sitemaps:
            issues.append("robots.txt does not advertise production sitemap")
        xml = resource(MAP, "sitemap")
        live, warnings = parse_map(xml)
        issues.extend(warnings)
        report["live_count"] = len(live)
        desired = {}
        if args.repo:
            local = (args.repo / "sitemap.xml").read_bytes()
            desired, warnings = parse_map(local)
            issues.extend("local: " + w for w in warnings)
            missing = sorted(desired.keys() - live.keys())
            extra = sorted(live.keys() - desired.keys())
            report["comparison"] = {
                "git_blob": git_blob(local),
                "count": len(desired),
                "repo_only": missing,
                "live_only": extra,
                "lastmod_differences": sorted(
                    u for u in live.keys() & desired.keys() if live[u] != desired[u]
                ),
            }
            if missing or extra:
                issues.append("live and local URL sets differ")
        order = {BASE + p: i for i, p in enumerate(PRIORITY)}
        jobs = {
            url: ("live" if url in live else "repo_only", None)
            for url in sorted(live.keys() | desired.keys(), key=lambda u: (order.get(u, 100), u))
        }
        # Keep the Cosmic Web deployment check even when no checkout is available.
        jobs.setdefault(BASE + "/cosmic-web.html", ("release_probe", None))
        for src, dest in LEGACY.items():
            if BASE + src in live or BASE + dest not in live:
                issues.append("legacy source included or target missing: " + src)
            jobs.setdefault(BASE + src, ("legacy", BASE + dest))
        for src, dest in ALIASES.items():
            jobs.setdefault(BASE + src, ("alias", BASE + dest))
        for src, dest in HOST_CONTROLS.items():
            jobs.setdefault(src, ("host", dest))
        for p in ASSETS + VARIANTS:
            jobs.setdefault(BASE + p, ("asset" if p in ASSETS else "variant", None))

        def audit(url):
            kind, target = jobs[url]
            try:
                row = check(url, kind, policy, target)
                row.update(live_lastmod=live.get(url), repo_lastmod=desired.get(url))
                return row
            except Exception as e:
                return {
                    "url": url,
                    "kind": kind,
                    "hops": [],
                    "issues": [],
                    "error": str(e) or type(e).__name__,
                }

        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            for row in pool.map(audit, jobs):
                report["rows"].append(row)
                if len(report["rows"]) % 25 == 0:
                    print(f"Checked {len(report['rows'])}/{len(jobs)} URLs", file=sys.stderr, flush=True)
        if args.browser != "off":
            add_browser(report["rows"], args.browser, args.settle)
    except Exception as e:
        errors.append(str(e)[:800] or type(e).__name__)
    for row in report["rows"]:
        if row["error"]:
            errors.append(row["url"] + " " + row["error"])
        for finding in row["issues"]:
            issues.append(row["kind"] + " " + row["url"] + " " + finding)
    report["end"] = now()
    report["exit"] = 2 if errors else 1 if issues else 0
    try:
        args.out.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    except OSError as error:
        print(f"Cannot write {args.out}: {error}", file=sys.stderr)
        return 2
    print(
        f"{report.get('live_count', 0)} live URLs, {len(report['rows'])} total probes, browser={args.browser}"
    )
    for message in issues + errors:
        print(message)
    if args.browser == "off":
        print("Static check only. Use --browser priority or --browser all to check client navigation.")
    print("Report:", args.out)
    return report["exit"]


if __name__ == "__main__":
    sys.exit(main())
