# Turn 2: what the public searches, and where

Decided 2027-01-01. This is the scope for the first public version. Built and launched the same day; how it is built is in [README.en.md](README.en.md).

## Decisions

1. **What is searched: every public Dawn page.** The list of sites comes from https://dawnstudio.app/products.json, the pages from each site's sitemap. No outside sites, no visitor's own notes, and nothing from Dawn's private canon or vault.
2. **Public name: DawnFind**, meant for `dawnfind.dawnstudio.app`. On 2027-01-01 Cloudflare refused that address ("The hostname is part of a banned domain"), so the page is served at `opengoogle.dawnstudio.app` until the address is settled. OpenGoogle stays the name of the founding project and of this repo. The name was checked once more before launch (2027-01-01).
3. **Surface: one search box.** The query is in the URL (`?q=`), so a search can be shared. It is readable without an account. There is no API in the first version.
4. **Every result says why it ranks.** It shows its signals (match, authority, freshness) and links to its source page.
5. **No human step.** A scheduled job reads the sitemaps, builds the map and publishes it as a static file.
6. **Queries are not stored with an identifier.** Only counts and the words that found nothing are kept.

## What the corpus looks like

Measured on 2027-01-01 from products.json, robots.txt and the sitemaps:

- 71 sites, 2,236 pages listed.
- Two sites hold 80% of the pages: RealUFO 1,030 and GlobalNewsShorts 761.
- 24 sites have no sitemap: `/sitemap.xml` answers 404.
- Some sitemaps list pages on the product's own domain, not on `dawnstudio.app` (GlobalNewsShorts, MoneyRate).

## Rules that follow

- **One engine.** The public map has the shape `checkMap` accepts and is ranked by `engine/opengoogle.js`. There is no second scorer. `engine/rank.js` holds the scorer without file access; `engine/opengoogle.js` adds the vault's files.
- **Large sites do not fill the page.** At most two results from one site in the first ten, then "more from this site".
- **A site without a sitemap is still found.** Its home page goes in, and the build lists it as missing a sitemap. Only XML with a `<urlset>` or `<sitemapindex>` counts as a sitemap.
- **Hosts are an allowlist.** A page is read only if its host is in products.json, or is the domain that such a site redirects to or names as canonical.
- **`robots.txt` and `noindex` are obeyed**, on our own sites too.
- **Authority comes from links between the pages.** The seeds are the product home pages (TrustRank). Header and footer links that every Dawn page shares do not count, or every page would vote for the same few.
- **Provenance for a web page** is its URL, the date it was read and the MD5 of what was read.
- **A failed run keeps the last good map.** The page shows the date of the map, and a run that loses more than a fifth of the pages fails instead of publishing.
- **The query stays out of analytics.** It is in the URL, so page addresses are recorded without `?q=`. Of a search that found nothing, only the words are kept, without the time of day or any id, and words with digits or `@` are dropped.

## Done when

- A search in English and one in Chinese each return the expected page from the live site, with signals and source.
- A query that matches RealUFO and a small site shows both in the first ten.
- A test fails if the map holds a host outside the allowlist, or any canon or vault path.
- The scheduled job has run once without a person, and its date shows on the page.
- The page works at 320 px and without an account.

## Left out of the first version

Outside sites (crawling, storage and takedown duties), a visitor's own notes (a different product, with no links to rank by), an API, accounts and personalised results.

## Studied

Brin and Page, *The Anatomy of a Large-Scale Hypertextual Web Search Engine* (1998), for PageRank. Gyöngyi, Garcia-Molina and Pedersen, *Combating Web Spam with TrustRank* (2004), for the seeds.
