"use strict";
// ホームページ無料診断：材料集め（docs/homepage-check/Code.gs）の入力チェックと、AIロボットの判定
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const read = file => fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");

const gas = vm.createContext({});
vm.runInContext(read("docs/homepage-check/Code.gs"), gas);
const browser = vm.createContext({ window: {} });
vm.runInContext(read("assets/js/homepage-check-engine.js"), browser);
vm.runInContext(read("assets/js/homepage-check-offers.js"), browser);
const { isBlocked, pickOffer } = browser.window.HomepageCheckEngine;
const offers = browser.window.HOMEPAGE_CHECK_OFFERS;

test("直すところの項目名は採点の項目名と同じで、重なりがない", () => {
  const engine = read("assets/js/homepage-check-engine.js");
  const names = offers.flatMap(offer => [...offer.checks]);
  for (const name of names) assert.ok(engine.includes('"' + name + '"'), name);
  assert.equal(new Set(names).size, names.length);
});

test("いちばん点数を落としているところを1つ選び、直したあとの見込みを出す", () => {
  const axis = (id, score, checks) => ({ id, score, checks });
  const check = (name, level, status) => ({ name, level, status });
  const result = { axes: [
    axis("sns", 0, [check("共有されたときの写真", "high", "ng"), check("共有されたときの題名", "high", "ng")]),
    axis("trust", 50, [check("個人情報の取り扱い", "high", "ng"), check("問い合わせの入り口", "high", "ok")]),
    axis("speed", null, [])
  ] };
  const best = pickOffer(result, offers);
  assert.equal(best.offer.id, "sns");
  assert.equal(best.after, 75);
  assert.equal(pickOffer({ axes: [axis("sns", 100, [check("共有されたときの写真", "high", "ok")])] }, offers), null);
});

test("一般に公開されているサイトのURLだけを受け付ける", () => {
  for (const url of ["https://example.com", "http://www.example.co.jp/a/?b=1", "https://xn--eckwd4c7c.xn--zckzah.jp/"]) assert.equal(gas.safeUrl(url), url);
  assert.equal(gas.safeUrl("https://example.com/#top"), "https://example.com/");
  for (const url of ["", "javascript:alert(1)", "file:///etc/passwd", "http://127.0.0.1/", "http://localhost/", "http://192.168.0.1/a", "https://nas.local/", "https://example.com:8080/", "https://user:pass@example.com/", "https://example.com/" + "a".repeat(500)]) {
    assert.throws(() => gas.safeUrl(url), { code: "bad_url" }, url);
  }
});

test("入力された文字が、スプレッドシートの数式として動かない", () => {
  for (const text of ["=1+1", "+1", "-1", "@x"]) assert.equal(gas.cell(text, 80), "'" + text);
  assert.equal(gas.cell("就労支援\nセンター", 80), "就労支援 センター");
  assert.equal(gas.cell("あ".repeat(100), 80).length, 80);
});

test("転送先のURLを正しく組み立てる", () => {
  assert.equal(gas.resolve("https://a.jp/x/y.html", "/z"), "https://a.jp/z");
  assert.equal(gas.resolve("https://a.jp/x/y.html", "z.html"), "https://a.jp/x/z.html");
  assert.equal(gas.resolve("https://a.jp", "z/"), "https://a.jp/z/");
  assert.equal(gas.resolve("http://a.jp/", "//b.jp/"), "http://b.jp/");
});

test("robots.txt でAIのロボットを断っているかを見分ける", () => {
  assert.equal(isBlocked("User-agent: *\nDisallow: /", "OAI-SearchBot"), true);
  assert.equal(isBlocked("User-agent: *\nDisallow: /wp-admin/", "OAI-SearchBot"), false);
  assert.equal(isBlocked("User-agent: *\nDisallow:", "OAI-SearchBot"), false);
  assert.equal(isBlocked("User-agent: PerplexityBot\nUser-agent: OAI-SearchBot\nDisallow: /\n\nUser-agent: *\nAllow: /", "OAI-SearchBot"), true);
  assert.equal(isBlocked("User-agent: GPTBot\nDisallow: /", "OAI-SearchBot"), false);
  assert.equal(isBlocked("", "OAI-SearchBot"), false);
});

test("確認メール：1回の診断に1通だけ。おかしなアドレスや、上限をこえた分は送らない", () => {
  const sent = [];
  const cache = {};
  const props = {};
  const box = vm.createContext({
    console,
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    CacheService: { getScriptCache: () => ({ get: key => cache[key] || null, put: (key, value) => { cache[key] = value; } }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: key => props[key] || null, setProperty: (key, value) => { props[key] = value; } }) },
    Utilities: { formatDate: () => "20261227" },
    MailApp: { sendEmail: mail => sent.push(mail) }
  });
  vm.runInContext(read("docs/homepage-check/Code.gs"), box);
  box.scoreFor = () => 84;
  for (const email of ["", "a", "a@b", "a@example.com,b@example.com", "a@example.com\nBcc: b@example.com", "<a@example.com>"]) assert.equal(box.confirmByMail("id0", email), false, email);
  assert.equal(box.confirmByMail("id1", "a@example.com"), true);
  assert.equal(box.confirmByMail("id1", "b@example.com"), false, "同じ診断から2通目");
  assert.equal(box.confirmByMail("id2", "A@example.com"), false, "同じアドレスに2通目");
  assert.equal(sent.length, 1);
  assert.match(sent[0].body, /診断の点数：84点/);
  for (let i = 0; i < 100; i++) box.confirmByMail("x" + i, "x" + i + "@example.com");
  assert.equal(sent.length, 40);
});

test("診断ページ：よくある質問と点数の見方が、情報データや採点の基準と一致している", () => {
  const html = read("homepage-check.html");
  const graph = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])["@graph"];
  const shown = [...html.matchAll(/<details><summary>(.*?)<\/summary><p>(.*?)<\/p>/g)].map(m => m.slice(1).map(text => text.replace(/<[^>]+>/g, "")));
  assert.deepEqual(graph.find(item => item["@type"] === "FAQPage").mainEntity.map(item => [item.name, item.acceptedAnswer.text]), shown);
  for (const [, min, grade, label] of read("assets/js/homepage-check-engine.js").matchAll(/\{ min: (\d+), grade: "(\w)", label: "(.*?)" \}/g)) {
    const card = html.match(new RegExp(`<li class="hc-scale-${grade}">.*?</li>`))[0];
    assert.ok(card.includes(`>${label}<`), grade);
    if (Number(min)) assert.ok(new RegExp(`>${min}(点以上|〜)`).test(card), min);
  }
  // 見本の点数は、8つの軸の平均と合わせる
  const scores = [...html.matchAll(/<\/i><\/span><b>(\d+)<\/b>/g)].map(m => Number(m[1]));
  assert.equal(scores.length, 8);
  assert.ok(html.includes(`<b>${Math.round(scores.reduce((a, b) => a + b) / 8)}</b><span>100点中</span>`));
});

test("記事から診断への案内：ふつうの記事には出し、障害年金の記事には出さない", () => {
  const pages = JSON.parse(read("data/blog-index.json"));
  const banner = page => read(`blog/${page.slug}.html`).includes('class="hc-invite"');
  const pension = pages.filter(page => page.slug.startsWith("article-2026-12-2"));
  assert.ok(pension.length && pension.every(page => !banner(page)));
  assert.ok(pages.some(banner));
});
