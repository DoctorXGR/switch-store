// Build (or extend) the catalogue without starting the server.
//   node scripts/scrape.mjs            full crawl
//   node scripts/scrape.mjs --pages 5  only the first 5 pages (500 posts)
//   node scripts/scrape.mjs --search zelda
// It is resumable: stop it and run it again, nothing is lost.

import { join } from "node:path";
import { loadSettings, paths as makePaths } from "../lib/config.mjs";
import { Store } from "../lib/store.mjs";
import { crawlCatalog } from "../lib/romslab.mjs";

const root = join(import.meta.dirname, "..");
const settings = await loadSettings(root);
const paths = makePaths(root);

const store = new Store(paths.catalog);
await store.load();

const args = process.argv.slice(2);
const pagesAt = args.indexOf("--pages");
const searchAt = args.indexOf("--search");
const maxPages = pagesAt >= 0 ? Number(args[pagesAt + 1]) || Infinity : Infinity;
const search = searchAt >= 0 ? args[searchAt + 1] || "" : "";

console.log(`romslab: ${settings.romslab}  (starting from ${store.size()} known games)`);

const started = Date.now();
const result = await crawlCatalog({
  base: settings.romslab,
  store,
  maxPages,
  search,
  onProgress: ({ page, pages, total, indexed, added }) => {
    const pct = pages ? Math.round((page / pages) * 100) : 0;
    console.log(
      `page ${page}/${pages || "?"} (${pct}%)  indexed ${indexed}  +${added} new  of ${total} posts`,
    );
  },
});

console.log(
  `done: ${result.indexed} Switch games in the catalogue, ${result.pages} pages read in ${Math.round(
    (Date.now() - started) / 1000,
  )}s`,
);
