#!/usr/bin/env node
/*
 * Pages CMSの「お役立ち情報」collection（content/articles/*.md）から、
 *   ① data/blog-index.json      … 一覧用データ（published:trueのみ、新しい順）
 *   ② blog/<slug>.html          … 記事詳細ページ（既存記事と同じURL・同じCSS構造）
 *   ③ blog.html                 … 記事一覧ページ（注目記事＋時系列一覧）
 *   ④ sitemap.xml               … 固定ページ＋記事URLを反映
 * をまとめて生成する。
 *
 * 注目記事は、公開中の記事のうち投稿日が最も新しい1件を自動採用する
 * （Pages CMS側に「注目記事」フラグの入力・管理を追加しないための方針）。
 *
 * 生成対象のblog/<slug>.htmlは、content/articles/<slug>.mdが存在する
 * 記事のみ（＝Pages CMSへ移行済みの記事のみ）。まだ移行していない
 * 既存の手書きblog/*.htmlには一切触れない。
 *
 * YAML解析はyamlパッケージを使用（npm ciで導入）。
 * 実行例: node scripts/generate-blog.js
 */

"use strict";

const fs = require("fs");
const path = require("path");
const lib = require("./lib/articles");
const { homepageCheckBanner } = require("./lib/homepage-check-banner");
const blogArchive = require("./lib/blog-archive");
const imageLibrary = require("./lib/image-library");
const { renderBuhio } = require("./lib/buhio");
const { assertNoMarkdownLeak } = require("./lib/markdown");

const ROOT = path.join(__dirname, "..");
const BLOG_INDEX_FILE = path.join(ROOT, "data", "blog-index.json");
const BLOG_DIR = path.join(ROOT, "blog");
const BLOG_HTML_FILE = path.join(ROOT, "blog.html");
const SITEMAP_FILE = path.join(ROOT, "sitemap.xml");

// sitemap.xmlの固定ページ（現在のsitemap.xmlの記事URL以外の部分をそのまま維持）
const STATIC_PAGES = [
  "https://fukushi-it-partner.com/",
  "https://fukushi-it-partner.com/subsidy-support/",
  "https://fukushi-it-partner.com/subsidy-support/max-plan.html",
  "https://fukushi-it-partner.com/subsidy-support/standard-plan.html",
  "https://fukushi-it-partner.com/subsidy-support/starter-plan.html",
  "https://fukushi-it-partner.com/startup-support.html",
  "https://fukushi-it-partner.com/video-marketing.html",
  "https://fukushi-it-partner.com/works.html",
  "https://fukushi-it-partner.com/flow.html",
  "https://fukushi-it-partner.com/app-development.html",
  "https://fukushi-it-partner.com/homepage-plan.html",
  "https://fukushi-it-partner.com/homepage-cost-reduction.html",
  "https://fukushi-it-partner.com/server-domain-guide.html",
  "https://fukushi-it-partner.com/php-homepage-comparison.html",
  "https://fukushi-it-partner.com/homepage-recovery.html",
  "https://fukushi-it-partner.com/ameba-ownd-end.html",
  "https://fukushi-it-partner.com/blog.html",
];
const STATIC_PAGES_AFTER_ARTICLES = [
  "https://fukushi-it-partner.com/profile.html",
  "https://fukushi-it-partner.com/philosophy.html",
  "https://fukushi-it-partner.com/strength-exchange.html",
  "https://fukushi-it-partner.com/comparative-advantage.html",
  "https://fukushi-it-partner.com/psychological-safety.html",
  "https://fukushi-it-partner.com/homepage-check.html",
  "https://fukushi-it-partner.com/shougai-nenkin.html",
  "https://fukushi-it-partner.com/contact.html",
  "https://fukushi-it-partner.com/privacy.html",
];

// 記事ページ下部のボタンの行き先。front matter の cta_url はサイト内の固定ページ（例：shougai-nenkin.html）だけを許可する。
function ctaHref(value) {
  if (typeof value === "string" && /^[a-z0-9-]+\.html(?:#[A-Za-z0-9_-]+)?$/.test(value)) return "../" + value;
  return "../contact.html#google-form-embed";
}

function formatDateDisplay(isoDate) {
  return String(isoDate || "").split("-").join(".");
}

// Frontmatter is read straight from Markdown, not from a trusted API response,
// so video_url is re-validated here (not just trusted from where it was
// written) before ever being placed into an href.
function safeVideoUrl(value) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.hostname !== "www.youtube.com") return null;
    url.hash = "";
    return url.toString();
  } catch { return null; }
}

function buildRelatedCardHtml(slug, articlesBySlug, imagePositions = new Map()) {
  const cms = articlesBySlug[slug];
  if (!cms || cms.data.published !== true) return "";
  const title = cms.data.title;
  const dateDisplay = formatDateDisplay(cms.data.date);
  const categoryLabel = lib.categoryLabelOf(cms.data);
  const image = cms.data.image;
  const imageAlt = cms.data.image_alt || "";
  const excerpt = lib.excerptOf(cms.data, cms.body, 60);

  const imgSrc = lib.toSiteImagePath(image, "blog");

  return (
    '        <a class="blog-list-item reveal" href="' +
    slug +
    '.html">\n' +
    '          <div class="blog-list-thumb">\n' +
    '            <img src="' +
    imgSrc +
    '" alt="' +
    lib.escapeHtml(imageAlt) +
    '" style="--hero-object-position: ' +
    imageLibrary.objectPositionForImage(imagePositions, image) +
    ';">\n' +
    "          </div>\n" +
    '          <div class="blog-list-body">\n' +
    '            <div class="meta-row">\n' +
    '              <span class="category-badge">' +
    lib.escapeHtml(categoryLabel) +
    "</span>\n" +
    '              <span class="blog-date">' +
    lib.escapeHtml(dateDisplay) +
    "</span>\n" +
    "            </div>\n" +
    "            <h3>" +
    lib.escapeHtml(title) +
    "</h3>\n" +
    '            <p class="excerpt">' +
    lib.escapeHtml(excerpt) +
    "</p>\n" +
    '            <span class="read-more">続きを読む</span>\n' +
    "          </div>\n" +
    "        </a>"
  );
}

const MAX_RELATED = 2;

// 「関連記事」の表示対象slugを決める。
// - Pages CMSで手動選択されていれば、それを使う（自分自身は除外。1件のみでもよい）
// - 何も選択されていない場合のみ、他の公開記事から自動で最大2件補完する
//   （同じカテゴリを優先し、足りなければ投稿日が新しい記事から補う）
function resolveRelatedSlugs(article, published) {
  const selfSlug = article.slug;
  const publicSlugs = new Set(published.filter(a => a.data.published === true).map(a => a.slug));
  const manual = (Array.isArray(article.data.related) ? article.data.related : [])
    .filter(function (s) {
      return s && s !== selfSlug && publicSlugs.has(s);
    })
    .filter(function (s, i, arr) {
      return arr.indexOf(s) === i; // 重複除去
    })
    .slice(0, MAX_RELATED);

  if (manual.length > 0) return manual;

  const myCategory = lib.categoryLabelOf(article.data);
  const others = published
    .filter(function (a) {
      return a.slug !== selfSlug && a.data.published === true;
    })
    .slice()
    .sort(function (a, b) {
      return String(b.data.date).localeCompare(String(a.data.date));
    });

  const sameCategory = others.filter(function (a) {
    return lib.categoryLabelOf(a.data) === myCategory;
  });
  const otherCategory = others.filter(function (a) {
    return lib.categoryLabelOf(a.data) !== myCategory;
  });

  return sameCategory
    .concat(otherCategory)
    .slice(0, MAX_RELATED)
    .map(function (a) {
      return a.slug;
    });
}

// 記事ページの構造化データ（BlogPosting＋パンくず）。値はすべて原稿のfront matterから
// 決まるため、再生成しても同じ結果になる。"<"は文字列 \u003c に置き換え、</script>で
// ブロックを閉じられないようにする。
function articleStructuredData(article, imageUrl) {
  const data = article.data;
  const pageUrl = "https://fukushi-it-partner.com/blog/" + article.slug + ".html";
  const organization = { "@type": "Organization", name: "福祉ITパートナー", url: "https://fukushi-it-partner.com/" };
  const graph = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BlogPosting",
        headline: data.title,
        description: lib.descriptionOf(data, article.body),
        image: [imageUrl],
        datePublished: data.date,
        dateModified: data.date,
        inLanguage: "ja",
        mainEntityOfPage: { "@type": "WebPage", "@id": pageUrl },
        author: organization,
        publisher: Object.assign({}, organization, {
          logo: { "@type": "ImageObject", url: "https://fukushi-it-partner.com/assets/images/logo.png" }
        })
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "ホーム", item: "https://fukushi-it-partner.com/" },
          { "@type": "ListItem", position: 2, name: "お役立ち情報", item: "https://fukushi-it-partner.com/blog.html" },
          { "@type": "ListItem", position: 3, name: data.title, item: pageUrl }
        ]
      }
    ]
  };
  return '<script type="application/ld+json">\n' + JSON.stringify(graph, null, 2).replace(/</g, "\\u003c") + "\n</script>\n";
}

function renderArticlePage(article, articlesBySlug, published, imagePositions = new Map()) {
  const data = article.data;
  const slug = article.slug;
  const categoryLabel = lib.categoryLabelOf(data);
  const dateDisplay = formatDateDisplay(data.date);
  const imageSrc = lib.toSiteImagePath(data.image, "blog");
  const videoUrl = safeVideoUrl(data.video_url);
  const bodyHtml = renderBuhio({title: data.title, description: data.description, bodyMarkdown: article.body}, data.buhio, lib.escapeHtml) + "\n\n" + lib.markdownBodyToHtml(article.body, "blog", data.emphasis || []);
  const description = lib.escapeHtml(lib.descriptionOf(data, article.body));
  const title = lib.escapeHtml(data.title);

  const related = resolveRelatedSlugs(article, published);
  const relatedHtml = related
    .map(function (relSlug) {
      return buildRelatedCardHtml(relSlug, articlesBySlug, imagePositions);
    })
    .filter(Boolean)
    .join("\n\n");

  return (
    "<!DOCTYPE html>\n" +
    '<html lang="ja">\n' +
    "<head>\n" +
    '<meta charset="UTF-8">\n' +
    '<meta name="viewport" content="width=device-width, initial-scale=1.0">\n' +
    "<title>" +
    title +
    "｜福祉ITパートナー</title>\n" +
    '<meta name="description" content="' +
    description +
    '">\n' +
    '<link rel="canonical" href="https://fukushi-it-partner.com/blog/' +
    slug +
    '.html">\n' +
    "\n" +
    '<meta property="og:type" content="article">\n' +
    '<meta property="og:title" content="' +
    title +
    '">\n' +
    '<meta property="og:description" content="' +
    description +
    '">\n' +
    '<meta property="og:url" content="https://fukushi-it-partner.com/blog/' +
    slug +
    '.html">\n' +
    '<meta property="og:site_name" content="福祉ITパートナー">\n' +
    '<meta property="og:image" content="' +
    new URL(imageSrc, "https://fukushi-it-partner.com/blog/").href +
    '">\n' +
    '<meta name="twitter:card" content="summary_large_image">\n' +
    "\n" +
    '<link rel="icon" href="../favicon.ico" sizes="any">\n' +
    '<link rel="icon" type="image/png" sizes="32x32" href="../assets/images/favicon-32x32.png">\n' +
    '<link rel="icon" type="image/png" sizes="16x16" href="../assets/images/favicon-16x16.png">\n' +
    '<link rel="icon" type="image/png" sizes="192x192" href="../assets/images/android-chrome-192x192.png">\n' +
    '<link rel="apple-touch-icon" sizes="180x180" href="../assets/images/apple-touch-icon.png">\n' +
    '<link rel="manifest" href="../site.webmanifest">\n' +
    '<link rel="preconnect" href="https://fonts.googleapis.com">\n' +
    '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n' +
    '<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;500;700;800&display=swap" rel="stylesheet">\n' +
    '<link rel="stylesheet" href="../assets/css/style.css">\n' +
    '<script src="../assets/js/ga4.js"></script>\n' +
    articleStructuredData(article, new URL(imageSrc, "https://fukushi-it-partner.com/blog/").href) +
    "</head>\n" +
    "<body>\n" +
    "\n" +
    '<header class="site-header">\n' +
    '  <div class="nav-bar">\n' +
    '    <a href="../index.html" class="brand">\n' +
    '      <img src="../assets/images/logo-full.png" alt="福祉ITパートナー" class="brand-logo brand-logo--full" width="900" height="174">\n' +
    "    </a>\n" +
    "    <nav>\n" +
    '      <ul class="nav-links">\n' +
    '        <li><a href="../index.html">HOME</a></li>\n' +
    '        <li><a href="../homepage-plan.html">料金プラン</a></li>\n' +
    '        <li><a href="../works.html">制作実績</a></li>\n' +
    '        <li><a href="../flow.html">制作までの流れ</a></li>\n' +
    '        <li><a href="../blog.html" class="active">お役立ち情報</a></li>\n' +
    '        <li><a href="../profile.html">プロフィール</a></li>\n' +
    '        <li><a href="../contact.html">お問い合わせ</a></li>\n' +
    '        <li class="nav-cta-mobile">\n' +
    '          <a href="../contact.html#google-form-embed" class="btn btn-primary js-consult-link">無料相談はこちら</a>\n' +
    "        </li>\n" +
    "      </ul>\n" +
    "    </nav>\n" +
    '    <div class="nav-cta">\n' +
    '      <a href="../contact.html#google-form-embed" class="btn btn-primary js-consult-link">無料相談はこちら</a>\n' +
    "    </div>\n" +
    '    <button type="button" class="nav-toggle" aria-label="メニューを開く" aria-expanded="false">\n' +
    "      <span></span><span></span><span></span>\n" +
    "    </button>\n" +
    "  </div>\n" +
    "</header>\n" +
    "\n" +
    "<main>\n" +
    "  <section>\n" +
    '    <div class="container blog-article">\n' +
    '      <a href="../blog.html" class="back-link">← お役立ち情報一覧へ戻る</a>\n' +
    "      <h1>" +
    title +
    "</h1>\n" +
    '      <div class="meta-row">\n' +
    '        <span class="category-badge">' +
    lib.escapeHtml(categoryLabel) +
    "</span>\n" +
    '        <span class="blog-date"><time datetime="' +
    lib.escapeHtml(data.date) +
    '">' +
    lib.escapeHtml(dateDisplay) +
    "</time></span>\n" +
    "      </div>\n" +
    "\n" +
    '      <div class="article-eyecatch">\n' +
    (videoUrl
      ? '        <a class="article-eyecatch-video-link" href="' +
        lib.escapeHtml(videoUrl) +
        '" target="_blank" rel="noopener noreferrer" aria-label="YouTubeで元の動画を見る">\n' +
        '          <img src="' +
        imageSrc +
        '" alt="' +
        lib.escapeHtml(data.image_alt || "") +
        '">\n' +
        "        </a>\n"
      : '        <img src="' +
        imageSrc +
        '" alt="' +
        lib.escapeHtml(data.image_alt || "") +
        '">\n') +
    "      </div>\n" +
    "\n" +
    bodyHtml +
    "\n" +
    "    </div>\n" +
    "  </section>\n" +
    "\n" +
    // 専用の行き先がある記事（特集など）と障害年金の記事には出さない
    (data.cta_url || categoryLabel === "障害年金" ? "" : homepageCheckBanner("../")) +
    "  <!-- 関連記事：content/articles/" +
    slug +
    ".md のrelatedフィールドから自動生成 -->\n" +
    '  <section style="background: var(--cream-100);">\n' +
    '    <div class="container">\n' +
    '      <h2 class="section-title" style="margin-bottom: 24px;">関連記事</h2>\n' +
    '      <div class="blog-list">\n' +
    "\n" +
    relatedHtml +
    "\n" +
    "\n" +
    "      </div>\n" +
    "    </div>\n" +
    "  </section>\n" +
    "\n" +
    '  <section class="cta-section">\n' +
    '    <div class="container reveal">\n' +
    "      <h2>" +
    lib.escapeHtml(data.cta_heading || "まずはお気軽にご相談ください。") +
    "</h2>\n" +
    '      <div class="btn-group">\n' +
    '        <a href="' + lib.escapeHtml(ctaHref(data.cta_url)) + '" class="btn btn-accent js-consult-link">' +
    lib.escapeHtml(data.cta_button_text || "無料相談はこちら") +
    "</a>\n" +
    "      </div>\n" +
    "    </div>\n" +
    "  </section>\n" +
    "</main>\n" +
    "\n" +
    '<footer class="site-footer">\n' +
    '  <div class="container">\n' +
    '    <div class="footer-grid">\n' +
    '      <div class="footer-col">\n' +
    '        <h2 class="footer-title">サイト<wbr>メニュー</h2>\n' +
    '        <ul>\n' +
    '          <li><a href="../index.html">HOME</a></li>\n' +
    '          <li><a href="../index.html#services">サービス</a></li>\n' +
    '          <li><a href="../homepage-plan.html">料金プラン</a></li>\n' +
    '          <li><a href="../homepage-cost-reduction.html">HP維持費の<wbr>見直し</a></li>\n' +
    '          <li><a href="../server-domain-guide.html">サーバー・<wbr>ドメイン比較</a></li>\n' +
    '          <li><a href="../php-homepage-comparison.html">PHP・<wbr>WordPress<wbr>乗り換え比較</a></li>\n' +
    '          <li><a href="../homepage-recovery.html">ホームページ<wbr>再スタート <wbr>1.5万円</a></li>\n' +
    '          <li><a href="../ameba-ownd-end.html">Ameba Owndの<wbr>終了と<wbr>移行ガイド</a></li>\n' +
    '          <li><a href="../works.html">制作実績</a></li>\n' +
    '          <li><a href="../flow.html">制作までの<wbr>流れ</a></li>\n' +
    '        </ul>\n' +
    '      </div>\n' +
    '      <div class="footer-col">\n' +
    '        <h2 class="footer-title">情報発信・<wbr>学び</h2>\n' +
    '        <ul>\n' +
    '          <li><a href="../blog.html" class="footer-sns-link"><svg class="footer-sns-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="2.5" width="16" height="19" rx="3" fill="#4a8c6f"></rect><path d="M8 8.5h8M8 12h8M8 15.5h5" stroke="#fff" stroke-width="1.6" stroke-linecap="round" fill="none"></path></svg>お役立ち情報</a></li>\n' +
    '          <li><a href="https://www.instagram.com/fukushi_it_partner/" target="_blank" rel="noopener noreferrer" class="footer-sns-link"><svg class="footer-sns-icon" viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="igGradFooter" x1="0%" y1="100%" x2="100%" y2="0%"><stop offset="0%" stop-color="#FFDC80"></stop><stop offset="25%" stop-color="#FCAF45"></stop><stop offset="50%" stop-color="#E1306C"></stop><stop offset="75%" stop-color="#C13584"></stop><stop offset="100%" stop-color="#833AB4"></stop></linearGradient></defs><rect x="1" y="1" width="22" height="22" rx="6" fill="url(#igGradFooter)"></rect><rect x="6.5" y="6.5" width="11" height="11" rx="3.5" fill="none" stroke="#fff" stroke-width="1.6"></rect><circle cx="17.3" cy="6.7" r="1.1" fill="#fff"></circle></svg>Instagram｜<wbr>福祉IT<wbr>パートナー</a></li>\n' +
    '          <li><a href="https://www.youtube.com/channel/UCO008bmCPVaEV-tFV1ApXMg" target="_blank" rel="noopener noreferrer" class="footer-sns-link"><svg class="footer-sns-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="1" y="4" width="22" height="16" rx="5" fill="#FF0000"></rect><polygon points="10,8.5 10,15.5 16,12" fill="#fff"></polygon></svg>YouTube｜<wbr>ぶひおの<wbr>3分福祉</a></li>\n' +
    '          <li><a href="../course.html" class="footer-sns-link"><svg class="footer-sns-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 5.2C5.2 4.1 8.3 4.3 11 6v13.2c-2.7-1.6-5.8-1.8-8.5-.8z" fill="#2c6b54"></path><path d="M21.5 5.2c-2.7-1.1-5.8-.9-8.5.8v13.2c2.7-1.6 5.8-1.8 8.5-.8z" fill="#4a8c6f"></path></svg>ホームページ<wbr>作成講座</a></li>\n' +
    '        </ul>\n' +
    '      </div>\n' +
    '      <div class="footer-col">\n' +
    '        <h2 class="footer-title">ご相談・<wbr>運営者情報</h2>\n' +
    '        <ul>\n' +
    '          <li><a href="../contact.html#google-form-embed" class="js-consult-link">無料相談は<wbr>こちら</a></li>\n' +
    '          <li><a href="../contact.html">お問い合わせ</a></li>\n' +
    '          <li><a href="https://line.me/R/ti/p/@926wbftt" target="_blank" rel="noopener noreferrer" class="footer-sns-link"><svg class="footer-sns-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="1" y="1" width="22" height="22" rx="6" fill="#06C755"></rect><path d="M12 5.6c-4.1 0-7.4 2.6-7.4 5.8 0 2.9 2.6 5.3 6.1 5.7.4.1.5.4.4.7l-.2 1.2c-.1.4.3.6.6.4 2.7-1.5 6.5-4.2 7.5-6.3.3-.6.4-1.1.4-1.7 0-3.2-3.3-5.8-7.4-5.8z" fill="#fff"></path></svg>LINEで<wbr>相談する</a></li>\n' +
    '          <li><a href="../profile.html">プロフィール</a></li>\n' +
    '          <li><a href="../privacy.html">プライバシー<wbr>ポリシー</a></li>\n' +
    '        </ul>\n' +
    '        <h2 class="footer-title footer-title-sub">無料相談・<wbr>診断</h2>\n' +
    '        <ul>\n' +
    '          <li><a href="../homepage-check.html">ホームページ<wbr>無料診断</a></li>\n' +
    '          <li><a href="../shougai-nenkin.html">障害年金の<wbr>無料相談・<wbr>簡易診断</a></li>\n' +
    '        </ul>\n' +
    '      </div>\n' +
    "    </div>\n" +
    '    <div class="footer-bottom">\n' +
    "      &copy; 2026 福祉ITパートナー\n" +
    "    </div>\n" +
    "  </div>\n" +
    "</footer>\n" +
    "\n" +
    '<script src="../assets/js/main.js"></script>\n' +
    '<script src="../assets/js/article-emphasis.js" defer></script>\n' +
    "</body>\n" +
    "</html>\n"
  );
}

function buildBlogIndex(publishedArticles, root = ROOT, imagePositions = imageLibrary.imageObjectPositions(root)) {
  return publishedArticles
    .slice()
    .sort(function (a, b) {
      return lib.compareNewestFirst({ date: a.data.date, slug: a.slug }, { date: b.data.date, slug: b.slug });
    })
    .map(function (a) {
      const image = a.data.image || null;
      return {
        type: a.data.type || "",
        category_label: lib.categoryLabelOf(a.data),
        title: a.data.title,
        date: a.data.date,
        // Markdown front matter is the single source of truth. Hero selection
        // happens before publishing; index generation must never choose again.
        image,
        image_alt: a.data.image_alt || "",
        object_position: imageLibrary.objectPositionForImage(imagePositions, image),
        description: lib.descriptionOf(a.data, a.body),
        excerpt: lib.excerptOf(a.data, a.body, 80),
        slug: a.slug,
      };
    });
}

// blog.htmlの「注目記事」カード・時系列一覧カード（共通のDOM構造、
// 画像・記事詳細へのリンクはサイトルート基準のパス）
function buildBlogCardHtml(entry, variant) {
  const isFeatured = variant === "featured";
  const linkClass = isFeatured ? "blog-featured" : "blog-list-item";
  const thumbClass = isFeatured ? "blog-featured-thumb" : "blog-list-thumb";
  const bodyClass = isFeatured ? "blog-featured-body" : "blog-list-body";
  const headingTag = "h3";
  const indent = isFeatured ? "      " : "        ";

  return (
    indent +
    '<a class="' +
    linkClass +
    ' reveal" href="blog/' +
    entry.slug +
    '.html">\n' +
    indent +
    '  <div class="' +
    thumbClass +
    '">\n' +
    indent +
    '    <img src="' +
    lib.toSiteImagePath(entry.image, "root") +
    '" alt="' +
    lib.escapeHtml(entry.image_alt) +
    '" style="--hero-object-position: ' +
    imageLibrary.normalizeObjectPosition(entry.object_position) +
    ';">\n' +
    indent +
    "  </div>\n" +
    indent +
    '  <div class="' +
    bodyClass +
    '">\n' +
    indent +
    '    <div class="meta-row">\n' +
    indent +
    '      <span class="category-badge">' +
    lib.escapeHtml(entry.category_label) +
    "</span>\n" +
    indent +
    '      <span class="blog-date">' +
    lib.escapeHtml(formatDateDisplay(entry.date)) +
    "</span>\n" +
    indent +
    "    </div>\n" +
    indent +
    "    <" +
    headingTag +
    ">" +
    lib.escapeHtml(entry.title) +
    "</" +
    headingTag +
    ">\n" +
    indent +
    '    <p class="excerpt">' +
    lib.escapeHtml(entry.excerpt) +
    "</p>\n" +
    indent +
    '    <span class="read-more">続きを読む</span>\n' +
    indent +
    "  </div>\n" +
    indent +
    "</a>"
  );
}

function buildBlogHtml(blogIndex) {
  // 一覧に出すのは最新 BLOG_LATEST_COUNT 本だけ。ほかの記事は「過去の記事をさがす」（カレンダー）から。
  const latest = blogIndex.slice(0, blogArchive.BLOG_LATEST_COUNT);
  const featured = latest[0];
  const rest = latest.slice(1);
  const hasOlder = blogIndex.length > latest.length;
  const featuredHtml = featured ? buildBlogCardHtml(featured, "featured") : "";
  const listHtml = rest.map((e) => buildBlogCardHtml(e, "list")).join("\n\n");

  return (
    "<!DOCTYPE html>\n" +
    '<html lang="ja">\n' +
    "<head>\n" +
    '<meta charset="UTF-8">\n' +
    '<meta name="viewport" content="width=device-width, initial-scale=1.0">\n' +
    '<meta name="google-site-verification" content="nfXiE9TQ6FSj5KBW42sQfUnjAfDYocSnfIRQKvavYdE" />\n' +
    "<title>お役立ち情報｜福祉ITパートナー・ホームページ制作・IT支援</title>\n" +
    '<meta name="description" content="福祉事業所のホームページづくり、IT活用、Googleサービス、AI活用などに関する情報を発信しています。福祉ITパートナーのお役立ち情報一覧です。">\n' +
    '<link rel="canonical" href="https://fukushi-it-partner.com/blog.html">\n' +
    "\n" +
    '<meta property="og:type" content="website">\n' +
    '<meta property="og:title" content="お役立ち情報｜福祉ITパートナー">\n' +
    '<meta property="og:description" content="福祉事業所のホームページづくり、IT活用、Googleサービス、AI活用などに関する情報を発信しています。">\n' +
    '<meta property="og:url" content="https://fukushi-it-partner.com/blog.html">\n' +
    '<meta property="og:site_name" content="福祉ITパートナー">\n' +
    '<meta property="og:image" content="https://fukushi-it-partner.com/assets/images/logo.png">\n' +
    '<meta name="twitter:card" content="summary_large_image">\n' +
    "\n" +
    '<link rel="icon" href="favicon.ico" sizes="any">\n' +
    '<link rel="icon" type="image/png" sizes="32x32" href="assets/images/favicon-32x32.png">\n' +
    '<link rel="icon" type="image/png" sizes="16x16" href="assets/images/favicon-16x16.png">\n' +
    '<link rel="icon" type="image/png" sizes="192x192" href="assets/images/android-chrome-192x192.png">\n' +
    '<link rel="apple-touch-icon" sizes="180x180" href="assets/images/apple-touch-icon.png">\n' +
    '<link rel="manifest" href="site.webmanifest">\n' +
    '<link rel="preconnect" href="https://fonts.googleapis.com">\n' +
    '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n' +
    '<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;500;700;800&display=swap" rel="stylesheet">\n' +
    '<link rel="stylesheet" href="assets/css/style.css">\n' +
    '<link rel="stylesheet" href="assets/css/blog-archive.css">\n' +
    '<script src="assets/js/ga4.js"></script>\n' +
    "</head>\n" +
    "<body>\n" +
    "\n" +
    '<header class="site-header">\n' +
    '  <div class="nav-bar">\n' +
    '    <a href="index.html" class="brand">\n' +
    '      <img src="assets/images/logo-full.png" alt="福祉ITパートナー" class="brand-logo brand-logo--full" width="900" height="174">\n' +
    "    </a>\n" +
    "    <nav>\n" +
    '      <ul class="nav-links">\n' +
    '        <li><a href="index.html">HOME</a></li>\n' +
    '        <li><a href="homepage-plan.html">料金プラン</a></li>\n' +
    '        <li><a href="works.html">制作実績</a></li>\n' +
    '        <li><a href="flow.html">制作までの流れ</a></li>\n' +
    '        <li><a href="blog.html" class="active">お役立ち情報</a></li>\n' +
    '        <li><a href="profile.html">プロフィール</a></li>\n' +
    '        <li><a href="contact.html">お問い合わせ</a></li>\n' +
    '        <li class="nav-cta-mobile">\n' +
    '          <a href="contact.html#google-form-embed" class="btn btn-primary js-consult-link">無料相談はこちら</a>\n' +
    "        </li>\n" +
    "      </ul>\n" +
    "    </nav>\n" +
    '    <div class="nav-cta">\n' +
    '      <a href="contact.html#google-form-embed" class="btn btn-primary js-consult-link">無料相談はこちら</a>\n' +
    "    </div>\n" +
    '    <button type="button" class="nav-toggle" aria-label="メニューを開く" aria-expanded="false">\n' +
    "      <span></span><span></span><span></span>\n" +
    "    </button>\n" +
    "  </div>\n" +
    "</header>\n" +
    "\n" +
    "<main>\n" +
    "\n" +
    '  <section class="page-hero">\n' +
    '    <div class="container reveal">\n' +
    '      <span class="section-tag">お役立ち情報</span>\n' +
    "      <h1>お役立ち情報</h1>\n" +
    "      <p>福祉事業所のホームページづくり、IT活用、Googleサービス、AI活用などに関する情報を発信しています。</p>\n" +
    "    </div>\n" +
    "  </section>\n" +
    "\n" +
    "  <section>\n" +
    '    <div class="container">\n' +
    '      <h2 class="visually-hidden">記事一覧</h2>\n' +
    "\n" +
    "      <!-- 注目記事：公開中の記事のうち投稿日が最も新しい1件を自動採用（data/blog-index.jsonの先頭） -->\n" +
    featuredHtml +
    "\n" +
    "\n" +
    "      <!-- 記事一覧（時系列）：data/blog-index.jsonから自動生成 -->\n" +
    '      <div class="blog-list">\n' +
    "\n" +
    listHtml +
    "\n" +
    "\n" +
    "      </div>\n" +
    (hasOlder
      ? '      <p class="blog-more"><a href="#archive">ほかの記事は、日付から さがせます ↓</a></p>\n'
      : "") +
    "    </div>\n" +
    "  </section>\n" +
    "\n" +
    blogArchive.buildBlogArchiveHtml(blogIndex) +
    "\n" +
    '  <section class="cta-section">\n' +
    '    <div class="container reveal">\n' +
    "      <h2>まずはお気軽にご相談ください。</h2>\n" +
    '      <div class="btn-group">\n' +
    '        <a href="contact.html#google-form-embed" class="btn btn-accent js-consult-link">無料相談はこちら</a>\n' +
    "      </div>\n" +
    "    </div>\n" +
    "  </section>\n" +
    "\n" +
    "</main>\n" +
    "\n" +
    '<footer class="site-footer">\n' +
    '  <div class="container">\n' +
    '    <div class="footer-grid">\n' +
    '      <div class="footer-col">\n' +
    '        <h2 class="footer-title">サイト<wbr>メニュー</h2>\n' +
    '        <ul>\n' +
    '          <li><a href="index.html">HOME</a></li>\n' +
    '          <li><a href="index.html#services">サービス</a></li>\n' +
    '          <li><a href="homepage-plan.html">料金プラン</a></li>\n' +
    '          <li><a href="homepage-cost-reduction.html">HP維持費の<wbr>見直し</a></li>\n' +
    '          <li><a href="server-domain-guide.html">サーバー・<wbr>ドメイン比較</a></li>\n' +
    '          <li><a href="php-homepage-comparison.html">PHP・<wbr>WordPress<wbr>乗り換え比較</a></li>\n' +
    '          <li><a href="homepage-recovery.html">ホームページ<wbr>再スタート <wbr>1.5万円</a></li>\n' +
    '          <li><a href="ameba-ownd-end.html">Ameba Owndの<wbr>終了と<wbr>移行ガイド</a></li>\n' +
    '          <li><a href="works.html">制作実績</a></li>\n' +
    '          <li><a href="flow.html">制作までの<wbr>流れ</a></li>\n' +
    '        </ul>\n' +
    '      </div>\n' +
    '      <div class="footer-col">\n' +
    '        <h2 class="footer-title">情報発信・<wbr>学び</h2>\n' +
    '        <ul>\n' +
    '          <li><a href="blog.html">お役立ち情報</a></li>\n' +
    '          <li><a href="https://www.instagram.com/fukushi_it_partner/" target="_blank" rel="noopener noreferrer" class="footer-sns-link"><svg class="footer-sns-icon" viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="igGradFooter" x1="0%" y1="100%" x2="100%" y2="0%"><stop offset="0%" stop-color="#FFDC80"></stop><stop offset="25%" stop-color="#FCAF45"></stop><stop offset="50%" stop-color="#E1306C"></stop><stop offset="75%" stop-color="#C13584"></stop><stop offset="100%" stop-color="#833AB4"></stop></linearGradient></defs><rect x="1" y="1" width="22" height="22" rx="6" fill="url(#igGradFooter)"></rect><rect x="6.5" y="6.5" width="11" height="11" rx="3.5" fill="none" stroke="#fff" stroke-width="1.6"></rect><circle cx="17.3" cy="6.7" r="1.1" fill="#fff"></circle></svg>Instagram｜<wbr>福祉IT<wbr>パートナー</a></li>\n' +
    '          <li><a href="https://www.youtube.com/channel/UCO008bmCPVaEV-tFV1ApXMg" target="_blank" rel="noopener noreferrer" class="footer-sns-link"><svg class="footer-sns-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="1" y="4" width="22" height="16" rx="5" fill="#FF0000"></rect><polygon points="10,8.5 10,15.5 16,12" fill="#fff"></polygon></svg>YouTube｜<wbr>ぶひおの<wbr>3分福祉</a></li>\n' +
    '          <li><a href="course.html" class="footer-sns-link"><svg class="footer-sns-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 5.2C5.2 4.1 8.3 4.3 11 6v13.2c-2.7-1.6-5.8-1.8-8.5-.8z" fill="#2c6b54"></path><path d="M21.5 5.2c-2.7-1.1-5.8-.9-8.5.8v13.2c2.7-1.6 5.8-1.8 8.5-.8z" fill="#4a8c6f"></path></svg>ホームページ<wbr>作成講座</a></li>\n' +
    '        </ul>\n' +
    '      </div>\n' +
    '      <div class="footer-col">\n' +
    '        <h2 class="footer-title">ご相談・<wbr>運営者情報</h2>\n' +
    '        <ul>\n' +
    '          <li><a href="contact.html#google-form-embed" class="js-consult-link">無料相談は<wbr>こちら</a></li>\n' +
    '          <li><a href="contact.html">お問い合わせ</a></li>\n' +
    '          <li><a href="https://line.me/R/ti/p/@926wbftt" target="_blank" rel="noopener noreferrer" class="footer-sns-link"><svg class="footer-sns-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="1" y="1" width="22" height="22" rx="6" fill="#06C755"></rect><path d="M12 5.6c-4.1 0-7.4 2.6-7.4 5.8 0 2.9 2.6 5.3 6.1 5.7.4.1.5.4.4.7l-.2 1.2c-.1.4.3.6.6.4 2.7-1.5 6.5-4.2 7.5-6.3.3-.6.4-1.1.4-1.7 0-3.2-3.3-5.8-7.4-5.8z" fill="#fff"></path></svg>LINEで<wbr>相談する</a></li>\n' +
    '          <li><a href="profile.html">プロフィール</a></li>\n' +
    '          <li><a href="privacy.html">プライバシー<wbr>ポリシー</a></li>\n' +
    '        </ul>\n' +
    '        <h2 class="footer-title footer-title-sub">無料相談・<wbr>診断</h2>\n' +
    '        <ul>\n' +
    '          <li><a href="homepage-check.html">ホームページ<wbr>無料診断</a></li>\n' +
    '          <li><a href="shougai-nenkin.html">障害年金の<wbr>無料相談・<wbr>簡易診断</a></li>\n' +
    '        </ul>\n' +
    '      </div>\n' +
    "    </div>\n" +
    '    <div class="footer-bottom">\n' +
    "      &copy; 2026 福祉ITパートナー\n" +
    "    </div>\n" +
    "  </div>\n" +
    "</footer>\n" +
    "\n" +
    '<script src="assets/js/main.js"></script>\n' +
    '<script src="assets/js/blog-archive.js" defer></script>\n' +
    "</body>\n" +
    "</html>\n"
  );
}

function buildSitemap(publishedArticles, managedArticles, blogDir = BLOG_DIR, root = ROOT) {
  const cmsSlugs = {};
  managedArticles.forEach(function (a) {
    cmsSlugs[a.slug] = true;
  });

  // content/articlesへまだ移行していない既存の手書きblog/*.htmlも
  // 引き続きsitemapへ含める（移行途中でURLが漏れないようにするため）
  let legacyFiles = [];
  try {
    legacyFiles = fs
      .readdirSync(blogDir)
      .filter(function (f) {
        return /\.html$/i.test(f);
      })
      .map(function (f) {
        return f.replace(/\.html$/i, "");
      })
      .filter(function (slug) {
        return !cmsSlugs[slug];
      });
  } catch (err) {
    legacyFiles = [];
  }

  const articleUrls = publishedArticles
    .slice()
    .sort(function (a, b) {
      return String(b.data.date).localeCompare(String(a.data.date));
    })
    .map(function (a) {
      return "https://fukushi-it-partner.com/blog/" + a.slug + ".html";
    })
    .concat(
      legacyFiles.sort().map(function (slug) {
        return "https://fukushi-it-partner.com/blog/" + slug + ".html";
      })
    );

  // ホームページ作成講座のURL（存在する場合のみ追加）。
  // data/course-index.jsonが無い・不正な場合は既存のブログsitemap生成に
  // 一切影響しない（ホームページ作成講座を導入する前のsitemap.xmlと完全に同じ結果になる）。
  let courseUrls = [];
  try {
    const courseIndexPath = path.join(root, "data", "course-index.json");
    if (fs.existsSync(courseIndexPath)) {
      const courseIndex = JSON.parse(fs.readFileSync(courseIndexPath, "utf8"));
      if (Array.isArray(courseIndex) && courseIndex.length > 0) {
        courseUrls = ["https://fukushi-it-partner.com/course.html"].concat(
          courseIndex.map(function (c) {
            return "https://fukushi-it-partner.com/course/" + c.slug + ".html";
          })
        );
      }
    }
  } catch (err) {
    courseUrls = [];
  }

  const allUrls = STATIC_PAGES.concat(articleUrls, courseUrls, STATIC_PAGES_AFTER_ARTICLES);

  const body = allUrls
    .map(function (loc) {
      return "  <url>\n    <loc>" + loc + "</loc>\n  </url>";
    })
    .join("\n");

  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    body +
    "\n</urlset>\n"
  );
}

function generateBlog({ root = ROOT, onlySlug = null } = {}) {
  root = path.resolve(root);
  const articlesDir = path.join(root, "content", "articles");
  const blogIndexFile = path.join(root, "data", "blog-index.json");
  const blogDir = path.join(root, "blog");
  const blogHtmlFile = path.join(root, "blog.html");
  const sitemapFile = path.join(root, "sitemap.xml");
  if (onlySlug !== null && (typeof onlySlug !== "string" ||
      !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(onlySlug))) throw new Error("Unsafe target slug");
  const articles = lib.loadArticles(articlesDir);
  const published = articles.filter(function (a) {
    return a.data.published === true;
  });
  const targetArticles = onlySlug === null ? published : published.filter(a => a.slug === onlySlug);
  if (onlySlug !== null && targetArticles.length !== 1) throw new Error("Target article is not published");

  const imagePositions = imageLibrary.imageObjectPositions(root);
  const articlesBySlug = Object.create(null);
  articles.forEach(function (a) {
    articlesBySlug[a.slug] = a;
  });
  // Finish rendering and checking every target before changing public output files.
  const rendered = new Map(targetArticles.map(article => {
    const html=renderArticlePage(article,articlesBySlug,published,imagePositions);
    assertNoMarkdownLeak(html);
    return [article.slug,html];
  }));

  // Only the exact output of a validated, existing CMS source may be removed.
  fs.mkdirSync(blogDir, { recursive: true });
  if (onlySlug === null) {
    const unpublishedPaths = articles.filter(a => a.data.published !== true)
      .map(a => path.join(blogDir, a.slug + ".html"));
    for (const outPath of unpublishedPaths) {
      if (fs.existsSync(outPath) && !fs.lstatSync(outPath).isFile()) throw new Error("Unsafe output: " + outPath);
    }
    for (const outPath of unpublishedPaths) {
      if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
    }
  }

  // ① data/blog-index.json
  const blogIndex = buildBlogIndex(published, root, imagePositions);
  fs.mkdirSync(path.dirname(blogIndexFile), { recursive: true });
  fs.writeFileSync(blogIndexFile, JSON.stringify(blogIndex, null, 2) + "\n", "utf8");
  console.log("generated " + blogIndexFile + " (" + published.length + " article(s))");

  // ② blog/<slug>.html（content/articlesへ移行済みの記事のみ）
  targetArticles.forEach(function (article) {
    const outPath = path.join(blogDir, article.slug + ".html");
    const html = rendered.get(article.slug);
    fs.writeFileSync(outPath, html, "utf8");
    console.log("generated " + outPath);
  });

  // ③ blog.html（注目記事＋時系列一覧）
  fs.writeFileSync(blogHtmlFile, buildBlogHtml(blogIndex), "utf8");
  console.log("generated " + blogHtmlFile);

  // ④ sitemap.xml
  fs.writeFileSync(sitemapFile, buildSitemap(published, articles, blogDir, root), "utf8");
  console.log("updated " + sitemapFile);
  return {
    publishedCount: published.length,
    files: [
      path.relative(root, blogIndexFile).split(path.sep).join("/"),
      ...targetArticles.map(a => "blog/" + a.slug + ".html"),
      path.relative(root, blogHtmlFile).split(path.sep).join("/"),
      path.relative(root, sitemapFile).split(path.sep).join("/")
    ]
  };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length === 0) generateBlog();
  else if (args.length === 2 && args[0] === "--only-slug") generateBlog({ onlySlug: args[1] });
  else throw new Error("Usage: node scripts/generate-blog.js [--only-slug <slug>]");
}

module.exports = {
  formatDateDisplay,
  buildRelatedCardHtml,
  resolveRelatedSlugs,
  renderArticlePage,
  buildBlogIndex,
  buildBlogCardHtml,
  buildBlogHtml,
  buildSitemap,
  generateBlog
};
