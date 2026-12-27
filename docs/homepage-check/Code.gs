/**
 * ホームページ無料診断：材料集めと履歴の記録（Google Apps Script）
 * スプレッドシートの「拡張機能 → Apps Script」に貼り付けて使う。手順は同じフォルダの README.md。
 *
 * - 入力されたURLのページを読みに行き、診断に使う材料を返す
 * - いつ・どのサイトが調べられたかを「診断履歴」シートに1行ずつ残す
 * - 相談した方に、受け付けたことを知らせる確認メールを自動で送る
 * - 表示速度は PageSpeed Insights で測る（スクリプト プロパティ PSI_KEY があるときだけ）
 */
var SHEET = '診断履歴';
var HEADERS = ['日時', '診断ID', '調べたサイト', '総合点', '評価', '各軸の点数', 'いちばんの課題', '見せた提案', '相談ボタン', 'メール申し込み', '端末', '状況'];
var COL = { total: 4, grade: 5, axes: 6, issue: 7, offer: 8, click: 9, sent: 10, state: 12 };
var MAX_HTML = 1500000;   // 1ページで受け取る文字数の上限
var MAX_MAIL_PER_DAY = 40; // 確認メールの1日の上限（いたずら対策）
var MAX_PER_HOUR = 150;   // 全体で1時間に受け付ける診断の上限（いたずら対策）

/** 最初に1回だけ実行する。シートと集計を用意する */
function setup() {
  var book = SpreadsheetApp.getActiveSpreadsheet();
  PropertiesService.getScriptProperties().setProperty('BOOK_ID', book.getId());
  book.setSpreadsheetTimeZone('Asia/Tokyo');
  var log = book.getSheetByName(SHEET) || book.insertSheet(SHEET);
  if (log.getLastRow() === 0) {
    log.appendRow(HEADERS);
    log.setFrozenRows(1);
    log.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold').setBackground('#e8f4ee');
    log.getRange('A:A').setNumberFormat('yyyy/mm/dd hh:mm');
    log.setColumnWidth(3, 300);
    log.setColumnWidth(6, 320);
    log.setColumnWidth(7, 220);
  }
  if (!book.getSheetByName('集計')) {
    var sum = book.insertSheet('集計');
    var from = 'DATE(YEAR(TODAY()),MONTH(TODAY()),1)';
    var rows = [['', '今月', '全期間']];
    [['診断された件数', '!C:C,"http*"'], ['相談ボタンが押された件数', '!I:I,"○"'], ['メールで申し込まれた件数', '!J:J,"○"']].forEach(function (r) {
      var condition = "'" + SHEET + "'" + r[1];
      rows.push([r[0], '=COUNTIFS(' + condition + ",'" + SHEET + "'!A:A,\">=\"&" + from + ')', '=COUNTIFS(' + condition + ')']);
    });
    sum.getRange(1, 1, rows.length, 3).setValues(rows);
    sum.setColumnWidth(1, 240);
  }
}

function doGet() {
  return json({ ok: true, message: 'ホームページ無料診断は動いています' });
}

function doPost(e) {
  try {
    var req = JSON.parse(e.postData.contents);
    if (req.action === 'start') return json(start(req));
    if (req.action === 'pages') return json(pages(req));
    if (req.action === 'speed') return json(speed(req));
    if (req.action === 'record') return json(record(req));
    return json({ ok: false, error: 'bad_request' });
  } catch (err) {
    console.error(err);
    return json({ ok: false, error: err.code || 'server_error' });
  }
}

/* ---------- 1. トップページを読み、履歴に1行足す ---------- */
function start(req) {
  var url = safeUrl(req.url);
  limit();
  var id = Utilities.getUuid();
  var sheet = logSheet();
  sheet.appendRow([new Date(), id, cell(url, 500), '', '', '', '', '', '', '', req.mobile ? 'スマホ' : 'パソコン', '診断中']);
  var top;
  try {
    top = follow(url);
    if (top.status >= 400 || !top.html) throw fail('cannot_open');
  } catch (err) {
    update(id, function (row) { sheet.getRange(row, COL.state).setValue('ページを開けませんでした'); });
    throw err.code ? err : fail('cannot_open');
  }
  // 続きの問い合わせ（pages / speed）は、ここで開けたサイトだけに限る
  CacheService.getScriptCache().put('site:' + id, top.url, 1800);
  var origin = top.url.match(/^https?:\/\/[^\/?#]+/)[0];
  var dir = top.url.replace(/[?#].*$/, '').replace(/[^\/]*$/, '');
  if (dir.length <= origin.length) dir = origin + '/';
  var robots = get(origin + '/robots.txt');
  // エラー画面のHTMLを200で返すサイトがあるので、中身も確かめる
  if (robots.status === 200 && /<html|<!doctype/i.test(robots.text)) robots = { status: 404, text: '' };
  var declared = (robots.text || '').match(/^\s*sitemap\s*:\s*(\S+)/im);
  return {
    ok: true, id: id, url: top.url, html: top.html, xRobotsTag: top.xRobotsTag,
    robots: { status: robots.status, text: (robots.text || '').slice(0, 100000) },
    sitemap: { status: sitemapStatus(origin, dir, declared && declared[1]) },
    notFound: { status: get(dir + 'not-found-' + id.slice(0, 8)).status },
    httpRedirect: /^https:/.test(top.url) ? redirectsToHttps(top.url) : null
  };
}

function sitemapStatus(origin, dir, declared) {
  var list = [declared, dir + 'sitemap.xml', origin + '/sitemap.xml', origin + '/wp-sitemap.xml'];
  var last = 0;
  for (var i = 0; i < list.length; i++) {
    if (!list[i] || list.indexOf(list[i]) !== i || !/^https?:\/\//.test(list[i])) continue;
    var res = get(list[i]);
    if (res.status === 200 && /<(urlset|sitemapindex)|\.gz$/i.test(res.text.slice(0, 3000) + list[i])) return 200;
    last = res.status === 200 ? 404 : res.status || last;
  }
  return last;
}

function redirectsToHttps(url) {
  try {
    var res = UrlFetchApp.fetch(url.replace(/^https:/, 'http:'), { muteHttpExceptions: true, followRedirects: false });
    return res.getResponseCode() >= 300 && res.getResponseCode() < 400 && /^https:/i.test(header(res, 'location'));
  } catch (err) {
    return null;
  }
}

/* ---------- 2. 事業所案内・よくある質問などのページも読む ---------- */
function pages(req) {
  var host = hostOf(siteOf(req.id));
  var list = (req.urls || []).slice(0, 3).filter(function (u) {
    try { return hostOf(safeUrl(u)) === host; } catch (err) { return false; }
  });
  return { ok: true, pages: list.map(function (u) {
    try {
      var page = follow(u);
      return page.status === 200 ? { url: page.url, html: page.html } : null;
    } catch (err) {
      return null;
    }
  }).filter(Boolean) };
}

/* ---------- 3. 表示速度 ---------- */
function speed(req) {
  var url = siteOf(req.id);
  var key = PropertiesService.getScriptProperties().getProperty('PSI_KEY');
  if (!key) return { ok: true, psi: null };
  var requests = ['mobile', 'desktop'].map(function (strategy) {
    return {
      url: 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed?category=performance&strategy=' + strategy +
        '&url=' + encodeURIComponent(url) + '&key=' + encodeURIComponent(key),
      muteHttpExceptions: true
    };
  });
  var results = UrlFetchApp.fetchAll(requests).map(function (res) {
    if (res.getResponseCode() !== 200) return null;
    var lh = JSON.parse(res.getContentText()).lighthouseResult;
    var perf = lh && lh.categories.performance;
    if (!perf || perf.score === null) return null;
    var num = function (name) { return lh.audits[name] && lh.audits[name].numericValue; };
    return {
      score: Math.round(perf.score * 100), lcp: num('largest-contentful-paint') / 1000, fcp: num('first-contentful-paint') / 1000,
      cls: num('cumulative-layout-shift'), tbt: num('total-blocking-time') / 1000
    };
  });
  return { ok: true, psi: results[0] ? { mobile: results[0], desktop: results[1] } : null };
}

/* ---------- 4. 結果・相談ボタン・メール申し込みを、同じ行に書き足す ---------- */
function record(req) {
  var sheet = logSheet();
  var done = update(req.id, function (row) {
    if (req.type === 'result') {
      var axes = (req.axes || []).slice(0, 8).map(function (a) {
        return String(a.name).slice(0, 12) + (typeof a.score === 'number' ? Math.round(a.score) : '－');
      }).join(' / ');
      sheet.getRange(row, COL.total, 1, 5).setValues([[Math.round(Number(req.total)) || 0, cell(req.grade, 2), cell(axes, 200), cell(req.issue, 80), cell(req.offer, 80)]]);
      sheet.getRange(row, COL.state).setValue('診断完了');
    } else if (req.type === 'click') {
      sheet.getRange(row, COL.click).setValue('○');
    } else if (req.type === 'sent') {
      sheet.getRange(row, COL.sent).setValue('○');
    }
  });
  return { ok: done, mailed: done && req.type === 'sent' ? confirmByMail(req.id, req.email) : false };
}

/* ---------- 5. 相談した方への確認メール ---------- */
// 他人のアドレスを入れるいたずらに使われないように、次の決まりにする
// ・本文は決まった文と点数だけ（入力された文字やURLは入れない）
// ・1回の診断につき1通、同じアドレスには6時間に1通、全体で1日 MAX_MAIL_PER_DAY 通まで
function confirmByMail(id, value) {
  var email = String(value || '').trim();
  if (email.length > 200 || !/^[^\s@,;<>"']+@([a-z0-9-]+\.)+[a-z]{2,}$/i.test(email)) return false;
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var cache = CacheService.getScriptCache();
    var props = PropertiesService.getScriptProperties();
    var today = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd');
    var used = String(props.getProperty('MAIL_COUNT') || '').split(':');
    var count = used[0] === today ? Number(used[1]) : 0;
    var address = 'mail:' + email.toLowerCase();
    if (count >= MAX_MAIL_PER_DAY || cache.get('mailed:' + id) || cache.get(address)) return false;
    MailApp.sendEmail({ to: email, name: '福祉ITパートナー', subject: MAIL_SUBJECT, body: mailBody(scoreFor(id)) });
    cache.put('mailed:' + id, '1', 21600);
    cache.put(address, '1', 21600);
    props.setProperty('MAIL_COUNT', today + ':' + (count + 1));
    return true;
  } catch (err) {
    console.error(err); // メールが送れなくても、相談の受付は成功として扱う
    return false;
  } finally {
    lock.releaseLock();
  }
}

function scoreFor(id) {
  var score = 0;
  update(id, function (row) { score = Number(logSheet().getRange(row, COL.total).getValue()) || 0; });
  return score;
}

var MAIL_SUBJECT = '【福祉ITパートナー】お問い合わせありがとうございます';
function mailBody(score) {
  return [
    'お問い合わせありがとうございます。',
    '福祉ITパートナーの上原です。',
    '',
    'ホームページ無料診断からのご相談を受け付けました。',
    '診断の結果を確認して、このメールアドレスにご連絡します。',
    ''
  ].concat(score ? ['診断の点数：' + score + '点（100点中）', ''] : [], [
    'ご相談は無料です。直すかどうかは、ご相談のあとで決めていただけます。',
    '',
    '気になっていることや、お伝えになりたいことがあれば、',
    'このメールにそのままご返信ください。',
    '',
    '※このメールは自動でお送りしています。',
    '　お心当たりのない場合は、お手数ですが削除をお願いします。',
    '',
    '――――――――――',
    '福祉ITパートナー',
    'https://fukushi-it-partner.com/'
  ]).join('\n');
}

/* ---------- 共通 ---------- */
function json(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}

function fail(code) {
  var err = new Error(code);
  err.code = code;
  return err;
}

// 数式として動く文字（= + - @）で始まる入力は、ただの文字として書く
function cell(value, max) {
  var text = String(value === undefined || value === null ? '' : value).replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);
  return /^[=+\-@]/.test(text) ? "'" + text : text;
}

function hostOf(url) {
  return url.match(/^https?:\/\/([^\/?#]+)/i)[1].toLowerCase();
}

function safeUrl(value) {
  var url = String(value || '').trim();
  // 一般に公開されているサイトだけ（ID付きURL、ポート番号、数字だけの住所、社内用の名前は受け付けない）
  if (url.length > 500 || !/^https?:\/\/([a-z0-9_-]+\.)+[a-z][a-z0-9-]+([\/?#]\S*)?$/i.test(url)) throw fail('bad_url');
  if (/\.(local|localhost|internal|lan|home|test|invalid|example)$/i.test(hostOf(url))) throw fail('bad_url');
  return url.replace(/#.*$/, '');
}

function siteOf(id) {
  var url = CacheService.getScriptCache().get('site:' + String(id || ''));
  if (!url) throw fail('expired');
  return url;
}

function limit() {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var cache = CacheService.getScriptCache();
    var key = 'count:' + Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMddHH');
    var count = Number(cache.get(key) || 0) + 1;
    if (count > MAX_PER_HOUR) throw fail('busy');
    cache.put(key, String(count), 3600);
  } finally {
    lock.releaseLock();
  }
}

function logSheet() {
  var id = PropertiesService.getScriptProperties().getProperty('BOOK_ID');
  return SpreadsheetApp.openById(id).getSheetByName(SHEET);
}

function update(id, write) {
  if (!/^[0-9a-f-]{36}$/.test(String(id || ''))) return false;
  var found = logSheet().getRange('B:B').createTextFinder(id).matchEntireCell(true).findNext();
  if (!found) return false;
  write(found.getRow());
  return true;
}

function header(res, name) {
  var headers = res.getHeaders();
  for (var key in headers) if (key.toLowerCase() === name) return String(headers[key]);
  return '';
}

function get(url) {
  try {
    var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    return { status: res.getResponseCode(), text: res.getContentText().slice(0, 100000) };
  } catch (err) {
    return { status: 0, text: '' };
  }
}

// 転送先を1つずつ確かめながらページを開く
function follow(url) {
  for (var i = 0; i < 6; i++) {
    var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: false });
    var status = res.getResponseCode();
    var location = header(res, 'location');
    if (status >= 300 && status < 400 && location) {
      url = safeUrl(resolve(url, location));
      continue;
    }
    var type = header(res, 'content-type');
    if (type && !/html/i.test(type)) throw fail('not_html');
    return { url: url, status: status, html: decode(res, type).slice(0, MAX_HTML), xRobotsTag: header(res, 'x-robots-tag') };
  }
  throw fail('cannot_open');
}

function resolve(base, location) {
  if (/^https?:\/\//i.test(location)) return location;
  if (/^\/\//.test(location)) return base.match(/^https?:/i)[0] + location;
  if (location.charAt(0) === '/') return base.match(/^https?:\/\/[^\/?#]+/i)[0] + location;
  var dir = base.replace(/[?#].*$/, '').replace(/^(https?:\/\/[^\/]+)$/i, '$1/').replace(/[^\/]*$/, '');
  return dir + location.replace(/^\.\//, '');
}

// 古いサイトの文字コード（Shift_JIS・EUC-JP）でも文字化けしないようにする
function decode(res, type) {
  var text = res.getContentText('UTF-8');
  var found = type.match(/charset=["']?([\w-]+)/i) || text.slice(0, 5000).match(/<meta[^>]+charset=["']?([\w-]+)/i);
  var charset = found ? found[1].toLowerCase() : 'utf-8';
  if (/^(shift[_-]?jis|x-sjis|sjis|windows-31j|ms932|cp932)$/.test(charset)) return res.getContentText('Windows-31J');
  if (/^(x-)?euc-jp$/.test(charset)) return res.getContentText('EUC-JP');
  return text;
}
