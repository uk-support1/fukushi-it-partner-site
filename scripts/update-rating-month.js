"use strict";

// 「ココナラでの評価 直近15件すべて星5（◯年◯月時点）」の月を、当月に進めます（毎月2日に自動実行）。
//   node scripts/update-rating-month.js           … ココナラの公開ページで全件が星5か確かめてから、月を書き換える
//   node scripts/update-rating-month.js --check   … 確かめるだけ（ファイルは変えない）
// 星5でない評価があったとき・ページを読めなかったときは、何も書き換えずに失敗で終わります
// （確かめていない月を「時点」と書かないため）。失敗はGitHubのIssueで所有者へ知らせます。

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const PROFILE_URL = "https://coconala.com/users/5383780";
const CLAIMED = 15;
// ファイルごとの、書き換える箇所の数。文面を変えて数が合わなくなったら、止まって知らせる。
const FILES = { "index.html": 2, "homepage-plan.html": 1, "profile.html": 1, "llms.txt": 1, "works.html": 1 };
const PATTERN = /((?:直近15件すべて星5です|ココナラでの評価)（)\d{4}年\d{1,2}月(時点）)/g;

function monthLabel(date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Tokyo", year: "numeric", month: "numeric"
  }).formatToParts(date).map(part => [part.type, part.value]));
  return `${parts.year}年${parts.month}月`;
}

function replaceMonth(text, label, expected, name) {
  let count = 0;
  const result = text.replace(PATTERN, (all, before, after) => { count++; return before + label + after; });
  if (count !== expected) throw new Error(`${name}: 「時点」の箇所が${expected}か所のはずが、${count}か所でした`);
  return result;
}

function toText(html) {
  return html.replace(/<(script|style)[\s\S]*?<\/\1>/g, "").replace(/<[^>]+>/g, "\n").replace(/\s*\n\s*/g, "\n");
}

// プロフィールの「出品サービス」から、評価のある出品のIDを取り出す
function listingIds(profileHtml) {
  const start = profileHtml.indexOf("出品サービス（");
  const end = profileHtml.indexOf("ポートフォリオ", start);
  if (start < 0 || end < 0) throw new Error("プロフィールの出品一覧を読み取れませんでした");
  const ids = [...new Set([...profileHtml.slice(start, end).matchAll(/\/services\/(\d+)/g)].map(m => m[1]))];
  if (!ids.length) throw new Error("出品が見つかりませんでした");
  return ids;
}

// 出品ページの星ごとの件数（評価がまだない出品は null）
function starCounts(serviceHtml) {
  const text = toText(serviceHtml);
  const counts = {};
  for (let star = 1; star <= 5; star++) {
    const match = text.match(new RegExp(`星${star}\\s*\\([^)]*\\)\\s*([\\d,]+)\\s*件`));
    if (match) counts[star] = Number(match[1].replace(/,/g, ""));
  }
  const found = Object.keys(counts).length;
  if (found === 0 && !/評価・感想（\d+件）/.test(text)) return null;
  if (found !== 5) throw new Error("星ごとの件数を読み取れませんでした");
  return counts;
}

function verify(allCounts) {
  let total = 0;
  for (const counts of allCounts.filter(Boolean)) {
    if (counts[1] + counts[2] + counts[3] + counts[4] > 0) {
      throw new Error("星5ではない評価がありました。「直近15件すべて星5」のままでよいか確認してください");
    }
    total += counts[5];
  }
  if (total < CLAIMED) throw new Error(`評価の合計が${total}件で、${CLAIMED}件に足りません`);
  return total;
}

async function get(url) {
  const response = await fetch(url, { headers: { "user-agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`${url} を読めませんでした（${response.status}）`);
  return response.text();
}

async function main(args) {
  const counts = [];
  for (const id of listingIds(await get(PROFILE_URL))) counts.push(starCounts(await get(`https://coconala.com/services/${id}`)));
  console.log(`評価 ${verify(counts)}件、すべて星5でした`);
  if (args.includes("--check")) return;
  const label = monthLabel(new Date());
  const updated = Object.entries(FILES).map(([name, expected]) => {
    const file = path.join(ROOT, name);
    return [file, replaceMonth(fs.readFileSync(file, "utf8"), label, expected, name)];
  });
  for (const [file, text] of updated) fs.writeFileSync(file, text);
  console.log(`${label}時点にしました`);
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { FILES, monthLabel, replaceMonth, listingIds, starCounts, verify };
