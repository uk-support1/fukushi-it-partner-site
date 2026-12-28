"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const YAML = require("yaml");
const lib = require("./lib/articles");
const imageLibrary = require("./lib/image-library");
const { articleImageProfile } = require("./lib/image-semantics");
const { validateArticle } = require("./article-generator");
const { CATEGORIES, TopicError } = require("./topic-selector");
const { safeOfficialUrl } = require("./latest-info");
const { selectBuhio } = require("./lib/buhio");
const { campaignById, campaignSection } = require("./lib/theme-campaign");

const IMAGE_BY_CATEGORY = {
  "Googleマップ／Googleビジネスプロフィール": {
    image: "assets/images/services/service-google-support.jpg",
    imageAlt: "Googleサービスの活用を支援するイメージ"
  },
  "AI活用": {
    image: "assets/images/services/service-ai-support.jpg",
    imageAlt: "福祉事業所でのAI活用を支援するイメージ"
  },
  "IT活用": {
    image: "assets/images/services/service-it-support.jpg",
    imageAlt: "福祉事業所のIT活用を支援するイメージ"
  },
  "業務効率化": {
    image: "assets/images/services/service-it-support.jpg",
    imageAlt: "福祉事業所の業務効率化を支援するイメージ"
  },
  "補助金活用": {
    image: "assets/images/services/service-subsidy-support.jpg",
    imageAlt: "福祉事業所の補助金活用を支援するイメージ"
  }
};
const DEFAULT_IMAGE = {
  image: "assets/images/services/service-homepage.jpg",
  imageAlt: "福祉事業所のホームページ活用を支援するイメージ"
};

function fail(code) { throw new TopicError(code); }

function validateDate(date) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
    fail("INVALID_ARTICLE_DATE");
  }
}

function baseSlugFor(title, date) {
  validateDate(date);
  if (typeof title !== "string" || !title.trim()) fail("INVALID_ARTICLE_TITLE");
  const normalized = title.normalize("NFKC").trim();
  const digest = crypto.createHash("sha256").update(normalized, "utf8").digest("hex").slice(0, 12);
  return `article-${date}-${digest}`;
}

function articleImage(category, { root = path.join(__dirname, ".."), articlesDir = lib.ARTICLES_DIR, kind = "hero", content = {}, history = null, excludedHashes = new Set(), precomputedHero = null, asOfDate = null, omitWhenExhausted = false } = {}) {
  const profile = articleImageProfile({ ...content, category });
  // A video's own thumbnail (fetched once, beforehand, by scripts/lib/video-thumbnail.js)
  // takes priority over the curated stock library, but only for the hero image.
  if (kind === "hero" && precomputedHero) return { ...precomputedHero, profile };
  // asOfDate: an article written for a past date (backfill) must avoid the images of the
  // articles just before it on the timeline, not those of the newest ones. For a normal
  // same-day article every entry is on/before today, so this changes nothing.
  const fullHistory = history || imageLibrary.usageHistory({ root, articlesDir, kind });
  const imageHistory = asOfDate ? fullHistory.filter(use => !use.date || use.date <= asOfDate) : fullHistory;
  // 記事内画像は、直近の記事で使った画像（同一内容＝同じハッシュ）を必ず避ける。
  // 採用など「強いテーマ」の画像が少ないカテゴリでは、テーマ一致を優先する選び方だと
  // 直近の記事と同じ画像を繰り返してしまい、公開前の自動テスト（直近10本は重複なし）で
  // 公開が止まる原因になった。除外に加えておけば、候補が尽きない限り重複しない。
  const recentInlineHashes = kind === "inline"
    ? imageHistory.slice(0, imageLibrary.RECENT_ARTICLE_LIMIT).map(use => use.hash).filter(Boolean) : [];
  // A past-dated (backfill) hero sits between two existing articles on the blog list, so it
  // must differ in series and scene from BOTH neighbours: the one just before it (already
  // handled by the history order) and the one just after it (handled here).
  let candidates = imageLibrary.discoverImages({ root, kind });
  if (asOfDate && kind === "hero") {
    const later = fullHistory.filter(use => use.date && use.date > asOfDate);
    // 1日に2本出す日は、同じ日の記事と前の日の記事のどちらの隣にも並びうるので、両方と離す。
    const sameDay = imageHistory.filter(use => use.date === asOfDate);
    const before = imageHistory.find(use => use.date !== asOfDate);
    const neighbours = [...sameDay, before, later[later.length - 1]].filter(Boolean);
    const apart = candidates.filter(candidate => neighbours.every(use => {
      const known = candidates.find(other => imageLibrary.sameImage(other, use));
      return !imageLibrary.sameImage(candidate, use) && (!use.series || candidate.series !== use.series) &&
        (!known || !known.scene || candidate.scene !== known.scene);
    }));
    // Also keep clear of the heroes of the newest-window articles that come after it, because
    // the "no repeated hero within the recent window" check counts the newest articles by date.
    const laterHashes = new Set(later.slice(-imageLibrary.HERO_RECENT_ARTICLE_LIMIT).map(use => use.hash).filter(Boolean));
    const wide = apart.filter(candidate => !laterHashes.has(candidate.hash));
    if (wide.length) candidates = wide;
    else if (apart.length) candidates = apart;
  }
  // A past-dated inline image must also differ from those of the articles that come after it,
  // since "the latest ten inline images are unique" counts the newest articles by date.
  const laterInlineHashes = asOfDate && kind === "inline"
    ? fullHistory.filter(use => use.date && use.date > asOfDate).slice(-imageLibrary.RECENT_ARTICLE_LIMIT).map(use => use.hash).filter(Boolean) : [];
  const selected = imageLibrary.selectImage({ category,
    candidates,
    history: imageHistory,
    recentLimit: kind === "hero" ? imageLibrary.HERO_RECENT_ARTICLE_LIMIT : imageLibrary.RECENT_ARTICLE_LIMIT,
    excludedHashes: new Set([...excludedHashes, ...recentInlineHashes, ...laterInlineHashes]), profile, diversifyHero: kind === "hero",
    // 記事内画像の自動投稿では、候補が尽きたら再利用せず null（=画像を省略）にする
    reuseWhenExhausted: !(kind === "inline" && omitWhenExhausted) });
  if (selected) return { image: selected.path, imageAlt: "", category: selected.category, series: selected.series, hash: selected.hash, profile };
  if (kind !== "hero") return null;
  const fallback = IMAGE_BY_CATEGORY[category] || DEFAULT_IMAGE;
  return { ...fallback, category: imageLibrary.categoryFor(category), series: imageLibrary.seriesFor(fallback.image, imageLibrary.categoryFor(category)), profile };
}

function inlineImage(category, options) { return articleImage(category, { ...options, kind: "inline" }); }

// 記事内画像を省略したことを、GitHub Actionsのログ（警告アノテーション）に残す。
function warnInlineImageOmitted(category) {
  const message = "記事内画像に使える画像（直近10本で未使用で、内容に合うもの）が見つからないため、" +
    "記事内画像なしで公開します（カテゴリ: " + String(category || "不明") + "）。" +
    "画像ライブラリ（assets/images/blog-library/inline）への追加をご検討ください。";
  if (process.env.GITHUB_ACTIONS === "true") console.log("::warning title=記事内画像を省略して公開::" + message);
  else console.warn("WARNING: " + message);
}

function inlineAlt(category) {
  const labels = { welfare: "福祉の現場を支えるイメージ", recruit: "採用活動を支えるイメージ",
    ai: "AI活用のイメージ", dx: "業務のデジタル化を支えるイメージ", web: "ホームページ活用のイメージ",
    seo: "情報発信を支えるイメージ", subsidy: "補助金活用のイメージ", security: "情報セキュリティのイメージ",
    general: "一般的な事務作業のイメージ" };
  return labels[imageLibrary.categoryFor(category)] || "記事内容を補足するイメージ";
}

// Place the illustration after the first substantial section: this keeps the
// opening readable and puts the image near the article's early-middle point.
function insertInlineImage(body, image) {
  if (!image || !image.image || String(body).includes("(" + image.image + ")")) return String(body || "");
  const blocks = String(body || "").trim().split(/\r?\n\s*\r?\n/);
  const headings = blocks.map((block, index) => /^##\s+/.test(block) ? index : -1).filter(index => index >= 0);
  if (headings.length < 2) return String(body || "");
  const insertionAt = headings[Math.floor(headings.length / 2)];
  blocks.splice(insertionAt, 0, `![${inlineAlt(image.category)}](${image.image})`);
  return blocks.join("\n\n");
}

function validateTopicForDraft(topic) {
  if (!topic || typeof topic !== "object" ||
      typeof topic.category !== "string" || !CATEGORIES.includes(topic.category)) {
    fail("INVALID_ARTICLE_CATEGORY");
  }
}

function existingSlugs(directory) {
  let entries;
  try {
    const stat = fs.lstatSync(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) fail("ARTICLE_DIRECTORY_INVALID");
    entries = fs.readdirSync(directory).filter(name => /\.md$/i.test(name));
  } catch (error) {
    if (error instanceof TopicError) throw error;
    fail("ARTICLE_DIRECTORY_INVALID");
  }
  const slugs = new Set();
  for (const filename of entries) {
    const filenameSlug = filename.replace(/\.md$/i, "");
    slugs.add(filenameSlug);
    try {
      const parsed = lib.parseFrontmatter(fs.readFileSync(path.join(directory, filename), "utf8"));
      if (typeof parsed.data.slug === "string" && parsed.data.slug) slugs.add(parsed.data.slug);
    } catch {
      // An invalid managed file makes collision checks unreliable, so do not write.
      fail("ARTICLE_DIRECTORY_SCAN_FAILED");
    }
  }
  return slugs;
}

function availableSlug(title, date, directory) {
  const base = baseSlugFor(title, date);
  const used = existingSlugs(directory);
  if (!used.has(base)) return base;
  for (let suffix = 2; suffix <= 9999; suffix += 1) {
    const candidate = `${base}-${suffix}`;
    if (!used.has(candidate)) return candidate;
  }
  fail("ARTICLE_SLUG_EXHAUSTED");
}

function sourceSection(sources = []) {
  if (!Array.isArray(sources) || sources.length === 0) return "";
  const lines = sources.map(source => {
    if (!source || typeof source !== "object" || !safeOfficialUrl(source.url) ||
        typeof source.source !== "string" || !source.source.trim() ||
        typeof source.title !== "string" || !source.title.trim()) fail("INVALID_ARTICLE_SOURCES");
    const label = `${source.source}｜${source.title}`.replace(/[\[\]]/g, "").replace(/\s+/g, " ").trim();
    return `- [${label}](${source.url})`;
  });
  return `\n\n## 出典・参考情報\n\n${lines.join("\n")}`;
}

// 本文のあとにコードが付け足す部分。テーマ特集の期間中は、特集のご案内（リンク付き）を出典の前に入れる。
function articleTrailer(sources = [], campaignId = null, topicTitle = null) {
  return `${campaignSection(campaignId, topicTitle)}${sourceSection(sources)}`;
}

function buildArticleMarkdown({ article, topic, date, slug, sources = [], imageOptions, campaignId = null } = {}) {
  validateTopicForDraft(topic);
  validateDate(date);
  const cleanArticle = validateArticle(JSON.stringify(article), topic);
  if (typeof slug !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(slug)) fail("INVALID_ARTICLE_SLUG");
  const content = { title: cleanArticle.title, body: cleanArticle.bodyMarkdown };
  const image = articleImage(topic.category, { ...imageOptions, content });
  const inline = inlineImage(topic.category, { ...imageOptions, content, omitWhenExhausted: true });
  if (!inline) warnInlineImageOmitted(topic.category);
  const campaign = campaignId ? campaignById(campaignId) : null;
  if (campaignId && !campaign) fail("INVALID_ARTICLE_CAMPAIGN");
  const metadata = {
    type: "column",
    category_label: topic.category,
    title: cleanArticle.title,
    date,
    image: image.image,
    image_alt: image.imageAlt,
    image_role: "hero",
    image_category: image.category,
    image_series: image.series,
    ...(image.hash ? { image_hash: image.hash } : {}),
    ...(image.videoUrl ? { video_url: image.videoUrl } : {}),
    image_selection: image.profile,
    ...(inline ? { inline_image: inline.image, inline_image_alt: inlineAlt(inline.category),
      inline_image_category: inline.category, inline_image_series: inline.series,
      ...(inline.hash ? { inline_image_hash: inline.hash } : {}),
      inline_image_selection: inline.profile } : {}),
    published: false,
    description: cleanArticle.description,
    slug,
    buhio: selectBuhio(cleanArticle, cleanArticle.buhio),
    ...(cleanArticle.emphasis ? {emphasis:cleanArticle.emphasis} : {}),
    ...(campaign ? { campaign: campaign.id, cta_heading: campaign.cta.heading,
      cta_button_text: campaign.cta.buttonText, cta_url: campaign.cta.url } : {})
  };
  const markdown = `---\n${YAML.stringify(metadata).trimEnd()}\n---\n\n${insertInlineImage(cleanArticle.bodyMarkdown, inline)}${articleTrailer(sources, campaignId, topic.title)}\n`;
  const parsed = lib.parseFrontmatter(markdown);
  if (parsed.data.slug !== slug || parsed.data.published !== false || !parsed.body.trim()) {
    fail("INVALID_ARTICLE_MARKDOWN");
  }
  return { markdown, metadata };
}

function saveArticleDraft({ article, topic, date, sources = [], directory = lib.ARTICLES_DIR, imageRoot, imageKind = "hero", videoThumbnail = null, campaignId = null }) {
  validateTopicForDraft(topic);
  for (let attempt = 0; attempt < 9999; attempt += 1) {
    const slug = availableSlug(article && article.title, date, directory);
    const filename = `${slug}.md`;
    const filePath = path.join(directory, filename);
    const built = buildArticleMarkdown({ article, topic, date, slug, sources, campaignId,
      imageOptions: { root: imageRoot || path.join(__dirname, ".."), articlesDir: directory, kind: imageKind, precomputedHero: videoThumbnail, asOfDate: date } });
    try {
      fs.writeFileSync(filePath, built.markdown, { encoding: "utf8", flag: "wx" });
      return { slug, filename, filePath, metadata: built.metadata };
    } catch (error) {
      if (error && error.code === "EEXIST") continue;
      fail("ARTICLE_SAVE_FAILED");
    }
  }
  fail("ARTICLE_SLUG_EXHAUSTED");
}

module.exports = {
  IMAGE_BY_CATEGORY,
  DEFAULT_IMAGE,
  baseSlugFor,
  articleImage,
  inlineImage,
  inlineAlt,
  warnInlineImageOmitted,
  insertInlineImage,
  availableSlug,
  sourceSection,
  articleTrailer,
  buildArticleMarkdown,
  saveArticleDraft
};
