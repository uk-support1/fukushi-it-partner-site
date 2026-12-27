/* ホームページ無料診断：採点のしくみ
   集めた材料（HTML、robots.txt の有無、表示速度など）を受け取り、8つの軸の点数と改善の提案を返す。
   通信はしない。画面の表示は homepage-check.js、材料集めは docs/homepage-check/Code.gs が受け持つ。 */
(function () {
  "use strict";

  var WEIGHT = { high: 3, mid: 2, low: 1 };
  var POINT = { ok: 1, warn: 0.5, ng: 0 };
  var GRADES = [
    { min: 85, grade: "A", label: "とても良い" },
    { min: 65, grade: "B", label: "良い" },
    { min: 40, grade: "C", label: "伸びしろあり" },
    { min: 0, grade: "D", label: "早めに見直し" }
  ];
  var AXES = [
    { id: "seo", name: "検索", sub: "SEO", desc: "Google検索で見つけてもらう準備" },
    { id: "meo", name: "地図・地域", sub: "MEO", desc: "近くの方に見つけてもらう準備" },
    { id: "ai", name: "AI検索", sub: "AIO / LLMO", desc: "ChatGPTなどに紹介してもらう準備" },
    { id: "sns", name: "SNS共有", sub: "OGP", desc: "LINEやSNSで送られたときの見え方" },
    { id: "trust", name: "信頼", sub: "E-E-A-T", desc: "安心して問い合わせできる情報" },
    { id: "tech", name: "基本の作り", sub: "技術品質", desc: "スマホ対応や安全な通信" },
    { id: "nap", name: "連絡先の統一", sub: "NAP", desc: "名前・住所・電話番号のそろい方" },
    { id: "speed", name: "表示速度", sub: "PageSpeed", desc: "ページが開くまでの速さ" }
  ];
  // 検索やAIの回答に使われる巡回ロボット（学習専用のものは含めない）
  var AI_BOTS = ["OAI-SearchBot", "ChatGPT-User", "PerplexityBot", "Claude-SearchBot"];

  function gradeOf(score) {
    for (var i = 0; i < GRADES.length; i++) if (score >= GRADES[i].min) return GRADES[i];
    return GRADES[GRADES.length - 1];
  }

  // 全角の数字・記号を半角にそろえ、空白を1つにまとめる
  function normalize(text) {
    return String(text || "").normalize("NFKC").replace(/[‐‑‒–—―−]/g, "-").replace(/\s+/g, " ").trim();
  }

  function short(text, max) {
    var chars = Array.from(String(text || "").replace(/\s+/g, " ").trim());
    return chars.length > max ? chars.slice(0, max).join("") + "…" : chars.join("");
  }

  function parse(html) {
    return new DOMParser().parseFromString(String(html || ""), "text/html");
  }

  function visibleText(doc) {
    if (!doc.body) return "";
    var body = doc.body.cloneNode(true);
    body.querySelectorAll("script, style, noscript, template, svg").forEach(function (el) { el.remove(); });
    // 単語がくっつかないように、要素の境目に空白を入れる
    body.querySelectorAll("p, div, li, dt, dd, td, th, h1, h2, h3, h4, br, a, section").forEach(function (el) {
      el.insertAdjacentText("afterend", " ");
    });
    return normalize(body.textContent);
  }

  function meta(doc, key) {
    var found = "";
    doc.querySelectorAll("meta[content]").forEach(function (el) {
      var name = (el.getAttribute("name") || el.getAttribute("property") || "").toLowerCase();
      if (!found && name === key) found = el.getAttribute("content").trim();
    });
    return found;
  }

  // JSON-LD（検索エンジン向けの説明データ）を、入れ子も含めて平らな一覧にする
  function structuredData(doc) {
    var items = [];
    function walk(node) {
      if (Array.isArray(node)) { node.forEach(walk); return; }
      if (!node || typeof node !== "object") return;
      if (node["@type"]) items.push(node);
      Object.keys(node).forEach(function (key) { walk(node[key]); });
    }
    doc.querySelectorAll('script[type="application/ld+json"]').forEach(function (el) {
      try { walk(JSON.parse(el.textContent)); } catch (e) { /* 書き方が壊れているデータは、無いものとして扱う */ }
    });
    return items;
  }

  function typesOf(item) {
    return [].concat(item["@type"]).map(function (t) { return String(t).replace(/^.*[/#]/, ""); });
  }

  function hasType(items, pattern) {
    return items.some(function (item) { return typesOf(item).some(function (t) { return pattern.test(t); }); });
  }

  function addressText(value) {
    if (Array.isArray(value)) value = value[0];
    if (!value) return "";
    if (typeof value === "string") return value;
    return [value.addressRegion, value.addressLocality, value.streetAddress]
      .filter(function (v) { return typeof v === "string"; }).join("");
  }

  // 番地まである住所を優先する。番地がない地名は、「住所」「所在地」「〒」のすぐ後にあるときだけ住所とみなす
  // （お知らせの文中の「〇〇市で開催」などを、事業所の住所とまちがえないため）
  function findAddress(text) {
    var number = "(?:\\d{1,5}(?:-\\d{1,5})+|\\d{1,5}(?:丁目|番)|[一二三四五六七八九十]+丁目)";
    var city = "(?:(?:東京都|北海道|(?:京都|大阪)府|[一-龥]{2,3}県)\\s?)?[一-龥ぁ-んァ-ヶ]{1,8}[市区町村郡]";
    var full = text.match(new RegExp(city + "[一-龥ぁ-んァ-ヶ\\s]{0,16}" + number + "[^\\s、。「」()]{0,16}"));
    if (full) return full[0];
    var labeled = text.match(new RegExp("(?:住所|所在地|〒\\s?\\d{3}-?\\d{4})\\s?:?\\s?(" + city + "[^\\s、。「」()]{0,20})"));
    return labeled ? labeled[1] : "";
  }

  function phonesIn(text) {
    return text.match(/(?:\+81[- ]?|0)\d{1,4}(?:[- ]?\(\d{1,4}\)[- ]?|[- ])\d{1,4}[- ]\d{3,4}(?!\d)|(?:\+81[- ]?|0)\d{1,4}\(\d{1,4}\)\d{3,4}(?!\d)/g) || [];
  }

  function digits(phone) {
    return String(phone || "").normalize("NFKC").replace(/^\+81/, "0").replace(/\D/g, "");
  }

  // robots.txt で、指定のロボットがサイト全体を断られているか
  function isBlocked(robots, bot) {
    var groups = [];
    var current = null;
    String(robots || "").split(/\r?\n/).forEach(function (line) {
      var m = line.replace(/#.*/, "").match(/^\s*([A-Za-z-]+)\s*:\s*(.*?)\s*$/);
      if (!m) return;
      var key = m[1].toLowerCase();
      if (key === "user-agent") {
        if (!current || current.rules.length) { current = { agents: [], rules: [] }; groups.push(current); }
        current.agents.push(m[2].toLowerCase());
      } else if (current && (key === "disallow" || key === "allow")) {
        current.rules.push([key, m[2]]);
      }
    });
    function matching(agent) { return groups.filter(function (g) { return g.agents.indexOf(agent) !== -1; }); }
    var own = matching(bot.toLowerCase());
    var rules = (own.length ? own : matching("*")).reduce(function (all, g) { return all.concat(g.rules); }, []);
    var denied = rules.some(function (r) { return r[0] === "disallow" && (r[1] === "/" || r[1] === "/*"); });
    return denied && !rules.some(function (r) { return r[0] === "allow" && (r[1] === "/" || r[1] === "/*"); });
  }

  // トップページのリンクから、いっしょに調べるページ（事業所案内・よくある質問など）を選ぶ
  function pickPages(html, url) {
    var doc = parse(html);
    var base = new URL(url);
    var kinds = [
      { kind: "about", re: /会社概要|法人概要|法人案内|事業所概要|事業所案内|施設概要|団体概要|運営者|運営会社|私たちについて|当会について|会について|プロフィール|about|company|profile/i },
      { kind: "faq", re: /よくある(ご)?質問|Q\s*&\s*A|faq/i },
      { kind: "contact", re: /お?問い?合わ?せ|アクセス|contact|access|inquiry/i }
    ];
    var picked = [];
    kinds.forEach(function (k) {
      var links = Array.from(doc.querySelectorAll("a[href]"));
      for (var i = 0; i < links.length; i++) {
        var target;
        try { target = new URL(links[i].getAttribute("href"), base); } catch (e) { continue; }
        target.hash = "";
        if (target.host !== base.host || !/^https?:$/.test(target.protocol)) continue;
        if (target.pathname === base.pathname && target.search === base.search) continue;
        if (/\.(pdf|jpe?g|png|gif|webp|zip|docx?|xlsx?)$/i.test(target.pathname)) continue;
        if (!k.re.test(links[i].textContent) && !k.re.test(target.pathname)) continue;
        if (picked.indexOf(target.href) === -1) { picked.push(target.href); break; }
      }
    });
    return picked;
  }

  function speedChecks(psi) {
    if (!psi || !psi.mobile) return [];
    var m = psi.mobile;
    var list = [];
    function scoreCheck(name, level, value, target) {
      if (typeof value !== "number") return;
      list.push({ name: name, level: level, value: value + "点", status: value >= target ? "ok" : value >= 50 ? "warn" : "ng",
        fix: "写真を軽くする、使っていない機能を外す、などで速くできます。目標は" + target + "点以上です。" });
    }
    function timing(name, level, value, good, poor, unit, fix) {
      if (typeof value !== "number") return;
      list.push({ name: name, level: level, value: (unit === "秒" ? Math.round(value * 10) / 10 : Math.round(value * 1000) / 1000) + unit,
        status: value <= good ? "ok" : value <= poor ? "warn" : "ng", fix: fix });
    }
    scoreCheck("スマホの点数", "high", m.score, 90);
    if (psi.desktop) scoreCheck("パソコンの点数", "mid", psi.desktop.score, 90);
    timing("主な内容が見えるまで（LCP）", "high", m.lcp, 2.5, 4, "秒", "いちばん大きな写真を軽くし、先に読み込むようにしましょう。目標は2.5秒以内です。");
    timing("最初の表示まで（FCP）", "mid", m.fcp, 1.8, 3, "秒", "表示の前に読み込むファイルを減らしましょう。目標は1.8秒以内です。");
    timing("表示のずれ（CLS）", "mid", m.cls, 0.1, 0.25, "", "写真の場所をあらかじめ確保して、読み込み中に文字が動かないようにしましょう。");
    timing("操作の待ち時間（TBT）", "mid", m.tbt, 0.2, 0.6, "秒", "動きのための重いプログラムを減らしましょう。目標は0.2秒以内です。");
    return list;
  }

  function scoreOf(checks) {
    var got = 0;
    var max = 0;
    checks.forEach(function (c) { got += WEIGHT[c.level] * POINT[c.status]; max += WEIGHT[c.level]; });
    return max ? Math.round((got / max) * 100) : null;
  }

  function average(axes) {
    var scores = axes.map(function (a) { return a.score; }).filter(function (s) { return s !== null; });
    return Math.round(scores.reduce(function (sum, s) { return sum + s; }, 0) / scores.length);
  }

  // いちばん点数を落としている「直すところ」を1つ選び、直したあとの点数の見込みも出す
  // 表示速度は、直してみるまで点数が読めないので、見込みを出さない（after は null）
  function pickOffer(result, offers) {
    var best = null;
    offers.forEach(function (offer) {
      var fixes = [];
      result.axes.forEach(function (a) {
        a.checks.forEach(function (c) {
          if ((c.status === "warn" || c.status === "ng") && offer.checks.indexOf(c.name) !== -1) fixes.push(c);
        });
      });
      var lost = fixes.reduce(function (sum, c) { return sum + WEIGHT[c.level] * (1 - POINT[c.status]); }, 0);
      if (lost > 0 && (!best || lost > best.lost)) best = { offer: offer, fixes: fixes, lost: lost };
    });
    if (!best) return null;
    best.after = best.offer.id === "speed" ? null : average(result.axes.map(function (a) {
      if (!a.checks.some(function (c) { return best.fixes.indexOf(c) !== -1; })) return a;
      return { score: scoreOf(a.checks.map(function (c) { return best.fixes.indexOf(c) === -1 ? c : { level: c.level, status: "ok" }; })) };
    }));
    // 一覧でも、選んだところの項目を先頭に並べる（いちばん直したいところと、一覧の1番目が食いちがわないように）
    if (result.actions) {
      var first = best.fixes.map(function (c) { return c.name; });
      result.actions = result.actions.filter(function (x) { return first.indexOf(x.name) !== -1; })
        .concat(result.actions.filter(function (x) { return first.indexOf(x.name) === -1; }));
    }
    return best;
  }

  function analyze(input) {
    var doc = parse(input.html);
    var url = new URL(input.url);
    var extra = (input.pages || []).filter(function (p) { return p && p.html; });
    var extraDocs = extra.map(function (p) { return parse(p.html); });
    var docs = [doc].concat(extraDocs);
    var data = docs.reduce(function (all, d) { return all.concat(structuredData(d)); }, []);
    var topData = structuredData(doc);
    var topText = visibleText(doc);
    var allText = [topText].concat(extraDocs.map(visibleText)).join(" ");
    var links = docs.reduce(function (all, d) { return all.concat(Array.from(d.querySelectorAll("a[href]"))); }, []);
    var robots = input.robots || {};
    var checks = {};
    AXES.forEach(function (a) { checks[a.id] = []; });

    // status: ok / warn / ng。skip は「このサイトには当てはまらない・確かめられない」で、点数に入れない
    function add(axis, level, name, status, value, fix) {
      checks[axis].push({ name: name, level: level, status: status, value: value, fix: status === "ok" || status === "skip" ? "" : fix });
    }
    function yes(condition, otherwise) { return condition ? "ok" : otherwise; }
    function linkMatches(re) {
      return links.some(function (a) { return re.test(a.textContent) || re.test(a.getAttribute("href")); });
    }

    var title = (doc.querySelector("head > title") || doc.querySelector("title") || { textContent: "" }).textContent.trim();
    var description = meta(doc, "description");
    var titleLength = Array.from(title).length;
    var descriptionLength = Array.from(description).length;

    /* 検索（SEO） */
    var noindex = /noindex|none/i.test(meta(doc, "robots") + " " + meta(doc, "googlebot") + " " + (input.xRobotsTag || ""));
    add("seo", "high", "検索に出る設定", noindex ? "ng" : "ok", noindex ? "検索に出さない設定（noindex）" : "検索に出る設定です",
      "検索結果に出ない設定になっています。公開中のサイトなら、noindex を外しましょう。");
    add("seo", "high", "ページの題名（title）", yes(title, "ng"), title ? short(title, 60) : "ありません",
      "事業所の名前と、地域・サービスの内容が分かる題名を入れましょう。");
    if (title) {
      add("seo", "mid", "題名の長さ", titleLength > 60 || titleLength < 8 ? "warn" : "ok", titleLength + "文字",
        titleLength > 60 ? "検索結果で途中までしか出ません。大事な言葉を前に置き、30文字前後にまとめましょう。" : "短すぎて内容が伝わりません。地域名やサービス名を足しましょう。");
    }
    add("seo", "high", "紹介文（description）", yes(description, "ng"), description ? short(description, 80) : "ありません",
      "検索結果で題名の下に出る紹介文です。だれに何をしているかを、80〜120文字で書きましょう。");
    if (description) {
      add("seo", "mid", "紹介文の長さ", descriptionLength < 50 || descriptionLength > 160 ? "warn" : "ok", descriptionLength + "文字",
        descriptionLength < 50 ? "少し短めです。対象の方、地域、特長を足して80〜120文字にしましょう。" : "長くて途中で切れます。80〜120文字にまとめましょう。");
    }
    var h1 = Array.from(doc.querySelectorAll("h1"));
    add("seo", "high", "いちばん大きな見出し（h1）", h1.length === 1 ? "ok" : h1.length ? "warn" : "ng",
      h1.length ? h1.length + "個（" + short(h1[0].textContent || (h1[0].querySelector("img[alt]") || { alt: "" }).alt || "文字なし", 30) + "）" : "ありません",
      h1.length ? "h1 は1ページに1つにすると、ページの主題が伝わりやすくなります。" : "ページの主題を表す大見出し（h1）を1つ入れましょう。");
    var h2 = doc.querySelectorAll("h2").length;
    add("seo", "mid", "中見出し（h2）", h2 >= 2 ? "ok" : h2 ? "warn" : "ng", h2 + "個", "内容のまとまりごとに中見出し（h2）を付けると、読む人にも検索エンジンにも伝わります。");
    var images = Array.from(doc.querySelectorAll("img"));
    var noAlt = images.filter(function (img) { return !img.hasAttribute("alt"); }).length;
    if (images.length) {
      add("seo", "mid", "写真の説明（alt）", noAlt === 0 ? "ok" : noAlt / images.length <= 0.3 ? "warn" : "ng", images.length + "枚中 " + noAlt + "枚が未設定",
        "写真に短い説明を付けましょう。目の不自由な方の読み上げにも使われます。");
    }
    add("seo", "low", "正式なURLの指定（canonical）", yes(doc.querySelector('link[rel~="canonical"][href]'), "warn"),
      doc.querySelector('link[rel~="canonical"][href]') ? "あり" : "ありません", "同じページが別のURLで重複しないように、正式なURLを指定しましょう。");
    var internal = Array.from(doc.querySelectorAll("a[href]")).filter(function (a) {
      try { return new URL(a.getAttribute("href"), url).host === url.host; } catch (e) { return false; }
    }).length;
    add("seo", "low", "サイト内のリンク", internal >= 5 ? "ok" : "warn", internal + "件", "関連するページどうしをリンクでつなぎましょう。");

    /* 地図・地域（MEO） */
    // 種類を細かく書いたデータ（Dentist など）も事業所とみなせるように、住所か電話を持つものを含める
    var orgs = data.filter(function (item) {
      return typesOf(item).some(function (t) { return /Organization|Business|Corporation|NGO|Store|Service$|Clinic|Hospital|Office/i.test(t) && t !== "Service"; }) ||
        (item.name && (item.address || item.telephone) && !hasType([item], /^(Person|Event|Place|JobPosting)$/));
    });
    var orgAddress = orgs.map(function (o) { return addressText(o.address); }).filter(Boolean)[0] || "";
    var orgPhone = orgs.map(function (o) { return typeof o.telephone === "string" ? o.telephone : ""; }).filter(Boolean)[0] || "";
    var address = findAddress(allText) || orgAddress;
    var addressHasNumber = /\d/.test(address);
    var telLinks = links.filter(function (a) { return /^tel:/i.test(a.getAttribute("href")); });
    var phones = phonesIn(allText);
    add("meo", "high", "住所の記載", address ? (addressHasNumber ? "ok" : "warn") : "ng", address ? short(address, 40) : "見つかりません",
      address ? "番地まで書くと、地図や地域の検索で見つかりやすくなります。" : "所在地をページの下やアクセス欄に書きましょう。住所を出せない場合は、対応している地域を書きましょう。");
    add("meo", "high", "押すと電話できる番号", telLinks.length ? "ok" : phones.length ? "warn" : "ng", telLinks.length ? "あり" : phones.length ? "番号はあるがリンクなし" : "見つかりません",
      "スマホで番号を押すと、そのまま電話できるようにしましょう。");
    var hasMap = docs.some(function (d) {
      return Array.from(d.querySelectorAll("iframe, a[href]")).some(function (el) {
        return /google\.[a-z.]+\/maps|maps\.google|maps\.app\.goo\.gl|goo\.gl\/maps/.test(["src", "data-src", "href"].map(function (n) { return el.getAttribute(n) || ""; }).join(" "));
      });
    });
    add("meo", "mid", "地図", yes(hasMap, "warn"), hasMap ? "あり" : "見つかりません", "Googleマップをのせると、来所される方が迷いません。");
    add("meo", "high", "事業所の情報データ（構造化データ）", orgs.length ? "ok" : "ng", orgs.length ? typesOf(orgs[0]).join("・") : "ありません",
      "事業所の名前・住所・電話番号を、検索エンジン用のデータでも入れましょう。見た目は変わりません。");
    if (orgs.length) {
      add("meo", "mid", "情報データの住所", yes(orgAddress, "warn"), orgAddress ? short(orgAddress, 40) : "入っていません", "事業所の情報データに、住所を足しましょう。");
      add("meo", "mid", "情報データの電話番号", yes(orgPhone, "warn"), orgPhone || "入っていません", "事業所の情報データに、電話番号を足しましょう。");
    }
    var hoursData = orgs.some(function (o) { return o.openingHours || o.openingHoursSpecification; });
    var hoursText = /(営業|開所|受付|診療|開館|利用)(日|時間|日時)|\d{1,2}(:|時)\d{0,2}分?\s?[~〜-]\s?\d{1,2}(:|時)/.test(allText);
    add("meo", "low", "受付・営業時間", hoursData || hoursText ? "ok" : "warn", hoursData ? "あり（情報データにも設定）" : hoursText ? "あり" : "見つかりません", "受付時間や開所日を書くと、問い合わせしやすくなります。");

    /* AI検索 */
    var blocked = AI_BOTS.filter(function (bot) { return robots.status === 200 && isBlocked(robots.text, bot); });
    add("ai", "high", "AIからの読み取り", blocked.length ? "ng" : "ok", blocked.length ? "断っている設定：" + blocked.join("、") : "読み取れる設定です",
      "robots.txt でAI検索のロボットを断っています。紹介してほしい場合は、許可しましょう。");
    add("ai", "high", "文章の量", topText.length >= 800 ? "ok" : topText.length >= 300 ? "warn" : "ng", "トップページに約" + topText.length.toLocaleString("ja-JP") + "文字",
      "AIは文章から内容を読み取ります。写真の中の文字だけでなく、本文でもサービスを説明しましょう。");
    var faqText = /よくある(ご)?質問|FAQ|Q\s?&\s?A/i.test(allText) || /(^|\s)Q\d{0,2}[.:．]?\s.{4,80}[?？]/.test(allText);
    add("ai", "high", "よくある質問", yes(faqText, "ng"), faqText ? "あり" : "見つかりません", "実際によく聞かれることを、質問と答えの形でのせましょう。AIが答えに使いやすくなります。");
    var faqData = hasType(data, /^(FAQPage|QAPage)$/);
    add("ai", "mid", "質問の情報データ（FAQPage）", yes(faqData, "warn"), faqData ? "あり" : "ありません", "よくある質問を、検索エンジンやAI用のデータでも入れましょう。");
    var definition = /[一-龥ァ-ヶA-Za-zー]{2,20}とは/.test(allText);
    add("ai", "mid", "「〇〇とは」の説明", yes(definition, "warn"), definition ? "あり" : "見つかりません", "「就労継続支援B型とは」のように、サービスの意味を短く説明する文を入れましょう。");
    var pageData = hasType(topData, /(^WebSite$|WebPage$|Article$|BlogPosting$)/);
    add("ai", "mid", "ページの情報データ", yes(pageData, "warn"), pageData ? "あり" : "ありません", "何のサイト・ページかを伝えるデータ（WebSite など）を入れましょう。");
    var numbers = (allText.match(/\d[\d,.]*\s?(年|名|人|件|社|回|%|か所|ヶ所|施設|万)/g) || []).length;
    add("ai", "low", "具体的な数字", numbers >= 3 ? "ok" : "warn", numbers + "か所", "定員、設立年、利用者数など、事実の数字を書くと正確に伝わります。");

    /* SNS共有（OGP） */
    var ogTitle = meta(doc, "og:title");
    var ogDescription = meta(doc, "og:description");
    var ogImage = meta(doc, "og:image");
    var card = meta(doc, "twitter:card");
    var icon = doc.querySelector('link[rel~="icon"][href], link[rel="apple-touch-icon"][href]');
    add("sns", "high", "共有されたときの写真", !ogImage ? "ng" : /^https?:\/\//.test(ogImage) ? "ok" : "warn", ogImage ? short(ogImage, 50) : "ありません",
      ogImage ? "写真の場所は、https:// から始まる形で書きましょう。" : "LINEなどで送られたときに出る写真（og:image）を設定しましょう。");
    add("sns", "high", "共有されたときの題名", yes(ogTitle, "ng"), ogTitle ? short(ogTitle, 50) : "ありません", "共有されたときの題名（og:title）を設定しましょう。");
    add("sns", "mid", "共有されたときの紹介文", yes(ogDescription, "warn"), ogDescription ? short(ogDescription, 60) : "ありません", "共有されたときの紹介文（og:description）を設定しましょう。");
    add("sns", "low", "X（旧Twitter）での大きな表示", card === "summary_large_image" ? "ok" : "warn", card || "ありません", "twitter:card を summary_large_image にすると、写真が大きく出ます。");
    add("sns", "low", "サイトのアイコン", yes(icon, "warn"), icon ? "あり" : "ページ内に指定なし", "ブラウザのタブに出る小さなマーク（ファビコン）を設定しましょう。");

    /* 信頼（E-E-A-T） */
    var isHttps = url.protocol === "https:";
    var privacy = linkMatches(/プライバシー|個人情報|privacy/i);
    var contact = linkMatches(/お?問い?合わ?せ|ご?相談|contact|inquiry|^mailto:|^tel:/i) || docs.some(function (d) { return d.querySelector("form textarea"); });
    var person = /(代表(者|理事|取締役)?|理事長|会長|施設長|管理者|所長|園長|院長|運営者|責任者)\s?[:/]?\s?(?!電話|番号|作品|的|挨拶|紹介|会議|募集|研修)[一-龥]{1,4}\s?[一-龥ぁ-んァ-ヶ]/.test(allText) || hasType(data, /^Person$/);
    var about = extra.length > 0 && linkMatches(/概要|案内|について|運営者|運営会社|プロフィール|about|company|profile/i) || /(会社|法人|事業所|施設|団体|事業者)(概要|情報|案内)/.test(allText);
    var founded = /(設立|創業|創立|開設|開所|発足|結成)/.test(allText);
    var record = /(実績|事例|利用者(様|さん)?の声|お客様の声|活動報告|活動の様子|導入|受賞|掲載)/.test(allText);
    add("trust", "high", "安全な通信（https）", yes(isHttps, "ng"), isHttps ? "対応しています" : "未対応", "ブラウザに「保護されていない通信」と出ます。サーバーの設定でhttpsにしましょう。");
    add("trust", "high", "問い合わせの入り口", yes(contact, "ng"), contact ? "あり" : "見つかりません", "電話・フォーム・メールなど、連絡できる入り口を分かりやすく置きましょう。");
    add("trust", "high", "運営している人の名前", yes(person, "warn"), person ? "あり" : "見つかりません", "代表者や管理者の名前があると、はじめての方も安心です。");
    add("trust", "high", "個人情報の取り扱い", yes(privacy, "ng"), privacy ? "あり" : "見つかりません", "プライバシーポリシーのページを作り、ページの下からリンクしましょう。");
    add("trust", "mid", "事業所・団体の案内", yes(about, "warn"), about ? "あり" : "見つかりません", "名前・所在地・事業内容をまとめた「事業所案内」を用意しましょう。");
    add("trust", "low", "設立・開所の時期", yes(founded, "warn"), founded ? "あり" : "見つかりません", "いつから活動しているかを書くと、信頼につながります。");
    add("trust", "low", "実績や活動の紹介", yes(record, "warn"), record ? "あり" : "見つかりません", "活動の様子や実績を紹介しましょう。");
    // 特定商取引法の表記は、ネット販売をしているサイトだけに必要
    if (docs.some(function (d) { return d.querySelector('form[action*="cart"], [class*="add-to-cart"], [class*="add_to_cart"], a[href*="/cart"]'); })) {
      var law = linkMatches(/特定商取引|特商法|tokusho|legal/i);
      add("trust", "high", "特定商取引法の表記", yes(law, "ng"), law ? "あり" : "見つかりません", "ネット販売をしている場合は、特定商取引法に基づく表記が必要です。");
    }

    /* 基本の作り */
    var viewport = /width\s*=\s*device-width/i.test(meta(doc, "viewport"));
    var lang = doc.documentElement.getAttribute("lang");
    var insecure = Array.from(doc.querySelectorAll("img[src], script[src], iframe[src], link[rel=stylesheet][href]")).filter(function (el) {
      return /^http:\/\//i.test(el.getAttribute("src") || el.getAttribute("href"));
    }).length;
    add("tech", "high", "スマホ対応", yes(viewport, "ng"), viewport ? "対応の設定あり" : "設定がありません", "スマホで文字が小さくならないように、画面の幅に合わせる設定を入れましょう。");
    function fileCheck(level, name, file, fix) {
      if (!file || !file.status) return;
      add("tech", level, name, file.status === 200 ? "ok" : "warn", file.status === 200 ? "あり" : "見つかりません", fix);
    }
    fileCheck("mid", "ロボットへの案内（robots.txt）", input.robots, "検索エンジンへの案内ファイル（robots.txt）を置きましょう。");
    fileCheck("mid", "ページの一覧（sitemap.xml）", input.sitemap, "ページの一覧（sitemap.xml）を置くと、新しいページが早く見つかります。");
    if (input.notFound && input.notFound.status) {
      var missing = input.notFound.status === 404 || input.notFound.status === 410;
      add("tech", "low", "ないページの案内", yes(missing, "warn"), missing ? "正しく「ない」と返します" : "ないページでも表示されます", "存在しないURLでは「404」を返すように設定しましょう。");
    }
    if (isHttps && typeof input.httpRedirect === "boolean") {
      add("tech", "mid", "httpからhttpsへの自動移動", yes(input.httpRedirect, "warn"), input.httpRedirect ? "移動します" : "移動しません", "古いアドレス（http://）で開いても、安全なページに移るようにしましょう。");
    }
    if (isHttps) {
      add("tech", "mid", "安全でない読み込み", insecure ? "warn" : "ok", insecure ? insecure + "件" : "ありません", "写真などが http:// で読み込まれています。https:// に直しましょう。");
    }
    add("tech", "low", "言語の設定", yes(lang, "warn"), lang || "ありません", "日本語のサイトだと伝える設定（lang=\"ja\"）を入れましょう。");

    /* 連絡先の統一（NAP） */
    var siteName = String((orgs[0] && orgs[0].name) || meta(doc, "og:site_name") || "");
    var flat = function (s) { return normalize(s).replace(/\s/g, "").toLowerCase(); };
    if (siteName) {
      var nameMatches = flat(allText).indexOf(flat(siteName)) !== -1;
      add("nap", "high", "名前のそろい方", yes(nameMatches, "warn"), short(siteName, 40), "見えない情報データの名前と、ページの文章の名前が違います。同じ書き方にそろえましょう。");
    } else {
      add("nap", "high", "名前のそろい方", "warn", "情報データに名前がありません", "事業所の正式な名前を、情報データにも入れましょう。");
    }
    add("nap", "mid", "住所が書かれている", yes(address, "ng"), address ? "あり" : "見つかりません", "所在地を書きましょう。Googleマップや名簿とも同じ書き方にします。");
    add("nap", "mid", "電話番号が書かれている", yes(phones.length || telLinks.length, "ng"), phones[0] || (telLinks.length ? "あり" : "見つかりません"), "電話番号を文字で書きましょう。");
    if (orgPhone && phones.length) {
      var samePhone = phones.some(function (p) { return digits(p) === digits(orgPhone); });
      add("nap", "mid", "電話番号の一致", yes(samePhone, "warn"), samePhone ? "一致しています" : "情報データと本文で違います", "情報データの電話番号と、ページの番号をそろえましょう。");
    }
    // 番号そのものが違うのは（事業所ごとの番号など）問題ない。同じ番号の書き方が混ざるときだけ知らせる
    var styles = {};
    phones.forEach(function (p) { (styles[digits(p)] = styles[digits(p)] || {})[p.trim()] = true; });
    var mixed = Object.keys(styles).filter(function (d) { return Object.keys(styles[d]).length > 1; });
    if (phones.length) {
      add("nap", "low", "電話番号の書き方", mixed.length ? "warn" : "ok", mixed.length ? Object.keys(styles[mixed[0]]).slice(0, 2).join(" と ") : "そろっています", "同じ番号は、同じ書き方にそろえましょう。");
    }

    checks.speed = speedChecks(input.psi);
    checks.speed.forEach(function (c) { if (c.status === "ok") c.fix = ""; });

    var axes = AXES.map(function (a) {
      var score = scoreOf(checks[a.id]);
      // 表示速度は、PageSpeed が出した点数（スマホを重めに）をそのまま使う
      if (a.id === "speed" && score !== null) {
        var psi = input.psi;
        score = psi.desktop ? Math.round((psi.mobile.score * 2 + psi.desktop.score) / 3) : psi.mobile.score;
      }
      return { id: a.id, name: a.name, sub: a.sub, desc: a.desc, score: score,
        grade: score === null ? "－" : gradeOf(score).grade, label: score === null ? "未計測" : gradeOf(score).label, checks: checks[a.id] };
    });
    var scored = axes.filter(function (a) { return a.score !== null; });
    var total = average(axes);
    var actions = [];
    axes.forEach(function (a) {
      a.checks.forEach(function (c) {
        if (c.status === "warn" || c.status === "ng") {
          actions.push({ axis: a.name, name: c.name, level: c.level, status: c.status, fix: c.fix, lost: WEIGHT[c.level] * (1 - POINT[c.status]) });
        }
      });
    });
    actions.sort(function (x, y) { return y.lost - x.lost; });
    return {
      url: input.url, total: total, grade: gradeOf(total).grade, label: gradeOf(total).label, axes: axes, actions: actions,
      measured: scored.length, pageCount: 1 + extra.length,
      // 中身をあとから組み立てるサイトや、フレームで分けた古いサイトは、文章がほとんど取れず、点数が低く出る
      scriptOnly: topText.length < 200 && doc.querySelectorAll("script, frameset, noscript").length > 0
    };
  }

  window.HomepageCheckEngine = { analyze: analyze, pickPages: pickPages, pickOffer: pickOffer, isBlocked: isBlocked, AXES: AXES };
})();
