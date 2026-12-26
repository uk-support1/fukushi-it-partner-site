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
const { isBlocked } = browser.window.HomepageCheckEngine;

test("一般に公開されているサイトのURLだけを受け付ける", () => {
  for (const url of ["https://example.com", "http://www.example.co.jp/a/?b=1", "https://xn--eckwd4c7c.xn--zckzah.jp/"]) assert.equal(gas.safeUrl(url), url);
  assert.equal(gas.safeUrl("https://example.com/#top"), "https://example.com/");
  for (const url of ["", "javascript:alert(1)", "file:///etc/passwd", "http://127.0.0.1/", "http://localhost/", "http://192.168.0.1/a", "https://nas.local/", "https://example.com:8080/", "https://user:pass@example.com/", "https://example.com/" + "a".repeat(500)]) {
    assert.throws(() => gas.safeUrl(url), { code: "bad_url" }, url);
  }
});

test("事業所名などの入力が、スプレッドシートの数式として動かない", () => {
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
