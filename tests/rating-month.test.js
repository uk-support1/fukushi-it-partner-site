"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { FILES, monthLabel, replaceMonth, listingIds, starCounts, verify } = require("../scripts/update-rating-month");

const service = stars => `<h2>評価・感想（9件）</h2>` + [5, 4, 3, 2, 1].map(n => `<p>星${n} <span>(x)</span></p><b>${stars[n] || 0}件</b>`).join("");

test("the month follows Japan time, also on the 2nd at 03:23 JST and across the new year", () => {
  assert.equal(monthLabel(new Date("2026-12-31T18:23:00Z")), "2027年1月");
  assert.equal(monthLabel(new Date("2027-02-01T18:23:00Z")), "2027年2月");
});

test("every published file has the expected month markers and they all show the same month", () => {
  const months = new Set();
  for (const [name, expected] of Object.entries(FILES)) {
    const text = fs.readFileSync(path.join(__dirname, "..", name), "utf8");
    const next = replaceMonth(text, "2031年3月", expected, name);
    assert.equal(next.split("2031年3月時点").length - 1, expected, name);
    for (const m of text.matchAll(/(?:直近15件すべて星5です|ココナラでの評価)（(\d{4}年\d{1,2}月)時点）/g)) months.add(m[1]);
  }
  assert.equal(months.size, 1);
});

test("a changed wording stops the update instead of being skipped", () => {
  assert.throws(() => replaceMonth("書き方が変わった", "2027年1月", 1, "x.html"), /x\.html/);
});

test("ratings are read per star, and anything below five stars or under 15 reviews stops the update", () => {
  assert.deepEqual(starCounts(service({ 5: 9 })), { 1: 0, 2: 0, 3: 0, 4: 0, 5: 9 });
  assert.equal(starCounts("<p>まだ評価はありません</p>"), null);
  assert.throws(() => starCounts("<p>評価・感想（9件）</p>"), /読み取れません/);
  assert.equal(verify([starCounts(service({ 5: 9 })), null, starCounts(service({ 5: 6 }))]), 15);
  assert.throws(() => verify([starCounts(service({ 5: 20, 4: 1 }))]), /星5ではない/);
  assert.throws(() => verify([starCounts(service({ 5: 14 }))]), /足りません/);
});

test("listing ids come only from the listing section", () => {
  assert.deepEqual(listingIds('/services/1 出品サービス（2件）/services/22 /services/22 /services/33 ポートフォリオ /services/44'), ["22", "33"]);
  assert.throws(() => listingIds("<html></html>"));
});
