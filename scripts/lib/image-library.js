"use strict";

// Image selection is deliberately filesystem based: adding an image below
// assets/images/blog-library/{hero,inline} makes it available on the next run.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const lib = require("./articles");
const semantics = require("./image-semantics");

const IMAGE_EXTENSIONS = new Set([".avif", ".gif", ".jpeg", ".jpg", ".png", ".webp"]);
const RECENT_ARTICLE_LIMIT = 10;
const HERO_RECENT_ARTICLE_LIMIT = 20;
// How many of the most recent published heroes count toward "the blog list
// looks repetitive" when diversifying category/composition (not image reuse,
// which is already handled by HERO_RECENT_ARTICLE_LIMIT above).
const HERO_DIVERSITY_LOOKBACK = 3;
const CATEGORIES = ["welfare", "recruit", "ai", "dx", "web", "seo", "subsidy", "security", "general"];
const NEAR_CATEGORIES = {
  web: ["seo", "dx"], ai: ["dx"], welfare: ["recruit"],
  subsidy: ["welfare", "dx"], security: ["dx"]
};
const JAPANESE_CATEGORIES = {
  "ホームページの困りごと": "web",
  "AI活用": "ai", "IT活用": "dx", "業務効率化": "dx", "補助金活用": "subsidy",
  "採用": "recruit", "ホームページ制作": "web", "Googleマップ／Googleビジネスプロフィール": "seo"
};

function normalizePath(value) { return String(value || "").replace(/\\/g, "/").replace(/^\/+/, ""); }

function normalizeObjectPosition(value) {
  const match = /^\s*(\d{1,3}(?:\.\d+)?)%\s+(\d{1,3}(?:\.\d+)?)%\s*$/.exec(String(value || ""));
  if (!match) return "50% 50%";
  const x = Number(match[1]), y = Number(match[2]);
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 100 || y < 0 || y > 100) return "50% 50%";
  return x + "% " + y + "%";
}

function imageObjectPositions(root) {
  const positions = new Map();
  try {
    const source = JSON.parse(fs.readFileSync(path.join(root, "data", "image-library.json"), "utf8"));
    for (const item of source.images || []) {
      const focal = Number.isFinite(item.focal_x) && Number.isFinite(item.focal_y)
        ? item.focal_x + "% " + item.focal_y + "%"
        : item.object_position;
      if (focal) positions.set(normalizePath(item.path), normalizeObjectPosition(focal));
    }
  } catch { /* Missing metadata safely falls back to the center. */ }
  return positions;
}

function objectPositionForImage(positions, imagePath) {
  const value = positions instanceof Map ? positions.get(normalizePath(imagePath)) : "";
  return normalizeObjectPosition(value);
}

function categoryFor(value) {
  const text = String(value || "").toLowerCase();
  if (JAPANESE_CATEGORIES[value]) return JAPANESE_CATEGORIES[value];
  return CATEGORIES.find(category => new RegExp("(?:^|[^a-z])" + category + "(?:[^a-z]|$)").test(text)) || "general";
}

function seriesFor(filePath, category) {
  const base = path.basename(filePath, path.extname(filePath)).toLowerCase()
    .replace(/(?:^|[-_])(?:hero|inline)(?=[-_]|$)/g, "-")
    .replace(new RegExp("(?:^|[-_])" + category + "(?=[-_]|$)", "g"), "-")
    .replace(/[-_]?\d+$/, "").replace(/[-_]+/g, "-").replace(/^-|-$/g, "");
  return base || category;
}

function imageHash(filePath) {
  try { return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex"); }
  catch { return null; }
}

function imageHashForPath(root, imagePath) {
  const relative = normalizePath(imagePath);
  if (!relative || !root) return null;
  const absolute = path.resolve(root, relative);
  if (!absolute.startsWith(path.resolve(root) + path.sep)) return null;
  return imageHash(absolute);
}

function walkImages(directory, root) {
  if (!fs.existsSync(directory)) return [];
  const found = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...walkImages(absolute, root));
    else if (entry.isFile() && IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      const relative = normalizePath(path.relative(root, absolute));
      const category = categoryFor(relative);
      // Calculated once here and carried through selection, including renamed duplicates.
      found.push({ path: relative, category, series: seriesFor(relative, category), hash: imageHash(absolute) });
    }
  }
  return found;
}

function discoverImages({ root, kind = "hero", catalog: useCatalog = true } = {}) {
  if (!root) throw new Error("IMAGE_LIBRARY_ROOT_REQUIRED");
  let catalog = new Map();
  if (useCatalog) try {
    const source = JSON.parse(fs.readFileSync(path.join(root, "data", "image-library.json"), "utf8"));
    catalog = new Map((source.images || []).map(item => [item.path, item]));
  } catch { /* New files remain eligible with their inferred path metadata. */ }
  return walkImages(path.join(root, "assets", "images", "blog-library", kind), root)
    .map(candidate => ({ ...candidate, ...(catalog.get(candidate.path) || { tags: [candidate.category], themes: [candidate.category], scene: candidate.category, technology_level: "none" }) }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

function usageHistory({ root = path.join(__dirname, "..", ".."), articlesDir = lib.ARTICLES_DIR, kind = "hero" } = {}) {
  if (!fs.existsSync(articlesDir)) return [];
  const entries = [];
  for (const filename of fs.readdirSync(articlesDir).filter(name => /\.md$/i.test(name))) {
    try {
      const parsed = lib.parseFrontmatter(fs.readFileSync(path.join(articlesDir, filename), "utf8"));
      const prefix = kind === "hero" ? "image" : kind + "_image";
      if (!parsed.data[prefix]) continue;
      const image = normalizePath(parsed.data[prefix]);
      entries.push({ image, hash: parsed.data[prefix + "_hash"] || imageHashForPath(root, image), category: parsed.data[prefix + "_category"] ||
        categoryFor(parsed.data.category_label), series: parsed.data[prefix + "_series"] ||
        seriesFor(image, categoryFor(parsed.data[prefix + "_category"] || parsed.data.category_label)),
        article: parsed.data.slug || filename.replace(/\.md$/i, ""), date: String(parsed.data.date || "") });
    } catch { /* Invalid unrelated Markdown must not stop a publication. */ }
  }
  return entries.sort((a, b) => lib.compareNewestFirst(
    { date: a.date, slug: a.article }, { date: b.date, slug: b.article }));
}

function sameImage(candidate, use) {
  return Boolean(candidate && use && candidate.hash && use.hash)
    ? candidate.hash === use.hash
    : candidate.path === use.image;
}

function diversify(eligible, history, latest) {
  // Scoring/priority, not a hard rule: each tier only applies when it leaves at
  // least one candidate, so a shallow library always still returns an image.
  const lookback = history.slice(0, HERO_DIVERSITY_LOOKBACK);
  const recentCategories = new Set(lookback.map(use => use.category).filter(Boolean));
  const recentSeries = new Set(lookback.map(use => use.series).filter(Boolean));
  const notLatest = candidate => !latest || !sameImage(candidate, latest);
  const tiers = [
    candidate => notLatest(candidate) && !recentCategories.has(candidate.category) && !recentSeries.has(candidate.series),
    candidate => notLatest(candidate) && !recentSeries.has(candidate.series),
    candidate => notLatest(candidate),
    () => true
  ];
  for (const tier of tiers) {
    const filtered = eligible.filter(tier);
    if (filtered.length) return filtered;
  }
  return eligible;
}

// reuseWhenExhausted:false（記事内画像の自動投稿用）では、直近で使った画像・内容に合わない画像しか
// 残らないときに「再利用」せず null を返す。呼び出し側は null のとき画像を省略して公開を続ける。
// 既定値(true)の従来動作（ヒーロー画像など）は変えない。
function selectImage({ category, candidates, history = [], recentLimit = RECENT_ARTICLE_LIMIT, excludedHashes = new Set(), profile = null, diversifyHero = false, reuseWhenExhausted = true } = {}) {
  if (!Array.isArray(candidates) || candidates.length === 0) return null;
  const semanticSafe = profile ? candidates.filter(candidate => !semantics.isExcluded(candidate, profile)) : candidates;
  if (!reuseWhenExhausted && semanticSafe.length === 0) return null;
  const safeCandidates = semanticSafe.length ? semanticSafe : candidates;
  const usable = safeCandidates.filter(candidate => !candidate.hash || !excludedHashes.has(candidate.hash));
  if (!reuseWhenExhausted && usable.length === 0) return null;
  // Only relax page-level exclusions after every distinct image has been tried.
  const pool = usable.length ? usable : candidates;
  const wanted = categoryFor(category);
  const recent = history.slice(0, recentLimit);
  const latest = history[0];
  if (profile) {
    const scores = new Map(pool.map(candidate => [candidate, semantics.scoreImage(candidate, profile)]));
    const meaningful = pool.filter(candidate => scores.get(candidate) > 0);
    let semanticPool = meaningful.length ? meaningful : pool;
    const strongTheme = ["ai", "security", "subsidy", "recruit", "seo"].find(theme => profile.themes.includes(theme));
    const strongMatches = strongTheme ? semanticPool.filter(candidate => candidate.category === strongTheme) : [];
    if (strongMatches.length) semanticPool = strongMatches;
    else if (meaningful.length) {
      const bestScore = Math.max(...meaningful.map(candidate => scores.get(candidate)));
      // Rotate only among images that remain close to the best semantic match.
      // A weakly related unused image must not displace a strongly matching recent one.
      semanticPool = meaningful.filter(candidate => scores.get(candidate) >= bestScore - 5);
    }
    const recentFree = semanticPool.filter(candidate => !recent.some(use => sameImage(candidate, use)));
    let eligible = recentFree.length ? recentFree : semanticPool;
    if (diversifyHero && !recentFree.length) {
      // 記事一覧の写真（ヒーロー）：内容に最も合う画像が直近で使い切られていたら、少しでも内容に合う未使用の画像、
      // それもなければ除外テーマ以外の未使用の画像へ広げる。直近の画像の使い回しは最後の手段。
      const unusedOf = list => list.filter(candidate => !recent.some(use => sameImage(candidate, use)));
      eligible = [meaningful, pool].map(unusedOf).find(list => list.length) || semanticPool;
    }
    if (!reuseWhenExhausted && !recentFree.length) {
      // テーマに合う候補が直近で使い切られていても、ほかのカテゴリに適切な未使用画像があればそちらを使う。
      eligible = pool.filter(candidate => !recent.some(use => sameImage(candidate, use)));
      if (!eligible.length) return null;
    }
    if (diversifyHero) {
      eligible = diversify(eligible, history, latest);
    } else {
      const withoutLatest = eligible.filter(candidate => !latest || !sameImage(candidate, latest));
      if (withoutLatest.length) eligible = withoutLatest;
      const withoutLatestSeries = eligible.filter(candidate => !latest || candidate.series !== latest.series);
      if (withoutLatestSeries.length) eligible = withoutLatestSeries;
    }
    const categoryRank = candidate => candidate.category === wanted ? 0 : ((NEAR_CATEGORIES[wanted] || []).includes(candidate.category) ? 1 : 2);
    const lastUse = candidate => history.findIndex(use => sameImage(candidate, use));
    return eligible.slice().sort((a, b) => scores.get(b) - scores.get(a) || categoryRank(a) - categoryRank(b) ||
      (lastUse(a) < 0 ? 0 : 1) - (lastUse(b) < 0 ? 0 : 1) || lastUse(b) - lastUse(a) || a.path.localeCompare(b.path))[0];
  }
  const exact = pool.filter(candidate => candidate.category === wanted);
  const nearby = pool.filter(candidate => (NEAR_CATEGORIES[wanted] || []).includes(candidate.category));
  const unused = list => list.filter(candidate => !recent.some(use => sameImage(candidate, use)));
  if (!reuseWhenExhausted && !unused(pool).length) return null;
  // Prefer exact-category images, but let nearby categories fill a depleted
  // exact pool before reusing a recent image.
  let eligible = unused(exact);
  if (!eligible.length) eligible = unused(nearby);
  if (!eligible.length) eligible = unused(pool);
  if (!eligible.length) eligible = exact.length ? exact : (nearby.length ? nearby : pool);
  // A consecutive duplicate is never selected while a different image exists.
  const withoutLatest = eligible.filter(candidate => !latest || !sameImage(candidate, latest));
  if (withoutLatest.length) eligible = withoutLatest;
  const withoutLatestSeries = eligible.filter(candidate => !latest || candidate.series !== latest.series);
  if (withoutLatestSeries.length) eligible = withoutLatestSeries;
  const lastUse = candidate => history.findIndex(use => sameImage(candidate, use));
  return eligible.slice().sort((a, b) => {
    const aUse = lastUse(a), bUse = lastUse(b);
    const aUnused = aUse < 0 ? 0 : 1, bUnused = bUse < 0 ? 0 : 1;
    return aUnused - bUnused || bUse - aUse || a.path.localeCompare(b.path);
  })[0];
}

module.exports = { RECENT_ARTICLE_LIMIT, HERO_RECENT_ARTICLE_LIMIT, HERO_DIVERSITY_LOOKBACK, categoryFor, seriesFor, imageHash, imageHashForPath, discoverImages, usageHistory, selectImage, sameImage, normalizeObjectPosition, imageObjectPositions, objectPositionForImage };
