/* ホームページ無料診断：画面の動き
   1. URLを受け取る → 2. Apps Script に材料を集めてもらう → 3. homepage-check-engine.js で採点 → 4. 結果を表示
   見本ページでは、window.HOMEPAGE_CHECK_SAMPLES（記録ずみの材料）を使い、通信しない。 */
(function () {
  "use strict";

  // Apps Script のウェブアプリURL（docs/homepage-check/README.md の手順で発行）。空にすると受付を止める
  var ENDPOINT = "https://script.google.com/macros/s/AKfycbygJW_5dxOZKkgp8OpYDkMY_x51BlPO3bfS9m46yY0epxZUfS6qs87QknQwJVLwFF0/exec";

  var Engine = window.HomepageCheckEngine;
  var samples = window.HOMEPAGE_CHECK_SAMPLES || null;
  var $ = function (id) { return document.getElementById(id); };
  var form = $("hc-form");
  if (!form || !Engine) return;
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var MARK = { ok: ["○", "できています"], warn: ["△", "もう一歩"], ng: ["×", "見直しましょう"], skip: ["－", "対象外"] };
  var LEVEL = { high: "大切さ 高", mid: "大切さ 中", low: "大切さ 低" };
  var ERRORS = {
    bad_url: "URLの形が正しくないようです。「https://」から始まる、公開中のホームページのURLを入れてください。",
    cannot_open: "このホームページを開けませんでした。URLをご確認ください。外からの読み取りを断っているサイトは、診断できないことがあります。",
    not_html: "このURLは、ホームページではないようです（PDFや画像など）。トップページのURLを入れてください。",
    busy: "ただいま混み合っています。1時間ほどおいて、もう一度お試しください。",
    closed: "ただいま準備中です。もうしばらくお待ちください。",
    no_sample: "この見本では、下の一覧のサイトだけ試せます。",
    network: "通信がうまくいきませんでした。少し時間をおいて、もう一度お試しください。"
  };
  var run = 0;          // 中止・再診断したあとに、前の診断の答えが届いても使わないための番号
  var current = null;   // { id, input, result }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function svg(tag, attrs, text) {
    var node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    Object.keys(attrs).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, reduce ? 0 : ms); }); }
  function track(name) { if (typeof window.gtag === "function") window.gtag("event", name); }
  function failWith(code) { var e = new Error(code); e.code = code; return e; }

  function call(body, timeout) {
    var stop = new AbortController();
    var timer = setTimeout(function () { stop.abort(); }, timeout);
    // Content-Type を text/plain のままにすると、Apps Script でも確認の通信（プリフライト）なしで届く
    return fetch(ENDPOINT, { method: "POST", body: JSON.stringify(body), signal: stop.signal })
      .then(function (r) { return r.json(); })
      .catch(function () { throw failWith("network"); })
      .then(function (r) {
        if (!r.ok) throw failWith(ERRORS[r.error] ? r.error : "network");
        return r;
      })
      .finally(function () { clearTimeout(timer); });
  }
  // 履歴の記録に失敗しても、診断や相談は止めない
  function record(type, extra) {
    if (samples || !current || !current.id) return Promise.resolve({});
    return call(Object.assign({ action: "record", type: type, id: current.id }, extra), 30000).catch(function () { return {}; });
  }

  function cleanUrl(value) {
    var text = value.normalize("NFKC").trim();
    if (!/^https?:\/\//i.test(text)) text = "https://" + text;
    try {
      var url = new URL(text);
      if (!/^https?:$/.test(url.protocol) || url.hostname.indexOf(".") === -1 || url.username) return "";
      url.hash = "";
      return url.href;
    } catch (e) { return ""; }
  }

  function show(id) {
    ["hc-start", "hc-progress", "hc-result"].forEach(function (key) { $(key).hidden = key !== id; });
    $("hc-about").hidden = id === "hc-result";
    $("hc-more").hidden = id !== "hc-start";
  }
  function showError(code) {
    show("hc-start");
    $("hc-error").textContent = ERRORS[code] || ERRORS.network;
    $("hc-error").hidden = false;
    $("hc-url").focus();
  }

  /* ---------- 診断中 ---------- */
  var STEPS = ["ホームページを開く", "事業所案内などのページも読む"].concat(Engine.AXES.filter(function (a) { return a.id !== "speed"; })
    .map(function (a) { return a.name + "（" + a.sub + "）を調べる"; }));

  function renderSteps() {
    var list = $("hc-steps");
    list.textContent = "";
    STEPS.forEach(function (name) {
      var li = el("li");
      li.append(el("span", "hc-step-mark", ""), el("span", "hc-step-name", name), el("span", "hc-step-state", ""));
      list.append(li);
    });
  }
  function setStep(done) {
    Array.from($("hc-steps").children).forEach(function (li, i) {
      li.className = i < done ? "is-done" : i === done ? "is-now" : "";
      li.querySelector(".hc-step-mark").textContent = i < done ? "○" : "";
      li.querySelector(".hc-step-state").textContent = i < done ? "完了" : i === done ? "確認中" : "";
    });
    $("hc-bar").style.width = Math.round((done / STEPS.length) * 100) + "%";
  }

  async function collect(url, mine) {
    if (samples) {
      var sample = samples.find(function (s) { return s.url === url; });
      if (!sample) throw failWith("no_sample");
      await wait(700);
      setStep(1);
      await wait(500);
      return { id: "", input: sample };
    }
    if (!ENDPOINT) throw failWith("closed");
    var top = await call({ action: "start", url: url, mobile: window.innerWidth < 768 }, 90000);
    if (mine !== run) return null;
    setStep(1);
    var urls = Engine.pickPages(top.html, top.url);
    if (urls.length) {
      top.pages = await call({ action: "pages", id: top.id, urls: urls }, 60000)
        .then(function (r) { return r.pages; }, function () { return []; });
    }
    return { id: top.id, input: top };
  }

  async function start(url) {
    var mine = ++run;
    $("hc-error").hidden = true;
    $("hc-progress-url").textContent = url;
    renderSteps();
    setStep(0);
    show("hc-progress");
    $("hc-progress").scrollIntoView({ block: "start" });
    track("homepage_check_start");
    try {
      var got = await collect(url, mine);
      if (mine !== run) return;
      var result = Engine.analyze(got.input);
      for (var i = 2; i <= STEPS.length; i++) {
        setStep(i);
        await wait(230);
        if (mine !== run) return;
      }
      current = { id: got.id, input: got.input, result: result, selected: "seo" };
      show("hc-result");
      resetMail();
      render(!samples);
      $("hc-result").scrollIntoView({ block: "start" });
      $("hc-result-title").focus({ preventScroll: true });
      track("homepage_check_complete");
      saveResult();
      if (samples) return;
      // 表示速度は30秒ほどかかるので、先に結果を見せて、あとから足す
      var speed = await call({ action: "speed", id: got.id }, 120000).catch(function () { return { psi: null }; });
      if (mine !== run) return;
      current.input.psi = speed.psi;
      current.result = Engine.analyze(current.input);
      render(false);
      if (speed.psi) saveResult();
    } catch (e) {
      if (mine === run) showError(e.code);
    }
  }
  function saveResult() {
    var r = current.result;
    record("result", { total: r.total, grade: r.grade, issue: r.actions[0] ? r.actions[0].name : "", offer: offerLabel(),
      axes: r.axes.map(function (a) { return { name: a.name, score: a.score }; }) });
  }

  /* ---------- 結果 ---------- */
  function render(measuring) {
    var r = current.result;
    $("hc-result-url").textContent = r.url;
    $("hc-result-date").textContent = "診断した日：" + (current.input.date || new Date().toLocaleDateString("ja-JP")) + "／調べたページ：" + r.pageCount + "ページ";
    $("hc-total").textContent = r.total;
    var ring = $("hc-ring");
    ring.setAttribute("stroke-dasharray", (r.total * 3.2673).toFixed(1) + " 326.73");
    ring.setAttribute("class", "hc-ring-value hc-line-" + r.grade);
    $("hc-grade").textContent = r.grade;
    $("hc-grade").className = "hc-badge hc-badge--big hc-grade-" + r.grade;
    $("hc-grade-label").textContent = r.label;
    $("hc-average").textContent = measuring ? "表示速度を計測中です。30秒ほどで点数に加わります。"
      : r.measured < 8 ? "7つの軸の平均点です。表示速度は、今回は計測できませんでした。" : "8つの軸の平均点です。";
    $("hc-script-note").hidden = !r.scriptOnly;
    renderRadar(r);
    renderAxes(r, measuring);
    renderDetail(measuring);
    renderOffer();
    renderActions(r);
    renderPrintDetails(r);
  }

  function renderRadar(r) {
    var chart = $("hc-radar");
    chart.textContent = "";
    var cx = 215, cy = 150, radius = 105;
    function point(i, ratio) {
      var angle = -Math.PI / 2 + (i * Math.PI * 2) / r.axes.length;
      return [cx + Math.cos(angle) * radius * ratio, cy + Math.sin(angle) * radius * ratio];
    }
    function polygon(ratioOf) { return r.axes.map(function (a, i) { return point(i, ratioOf(a)).map(function (n) { return n.toFixed(1); }).join(","); }).join(" "); }
    [0.25, 0.5, 0.75, 1].forEach(function (ratio) { chart.append(svg("polygon", { points: polygon(function () { return ratio; }), class: "hc-radar-grid" })); });
    r.axes.forEach(function (a, i) {
      var edge = point(i, 1);
      chart.append(svg("line", { x1: cx, y1: cy, x2: edge[0], y2: edge[1], class: "hc-radar-grid" }));
    });
    chart.append(svg("polygon", { points: polygon(function (a) { return (a.score || 0) / 100; }), class: "hc-radar-area" }));
    r.axes.forEach(function (a, i) {
      if (a.score !== null) {
        var p = point(i, a.score / 100);
        chart.append(svg("circle", { cx: p[0], cy: p[1], r: 4, class: "hc-radar-dot" }));
      }
      var t = point(i, 1.13);
      chart.append(svg("text", { x: t[0], y: t[1] + 5, class: "hc-radar-label", "text-anchor": Math.abs(t[0] - cx) < 5 ? "middle" : t[0] > cx ? "start" : "end" }, a.name));
    });
    chart.setAttribute("aria-label", "8つの軸の点数：" + r.axes.map(function (a) { return a.name + (a.score === null ? " 未計測" : " " + a.score + "点"); }).join("、"));
  }

  function renderAxes(r, measuring) {
    var box = $("hc-axes");
    box.textContent = "";
    r.axes.forEach(function (a) {
      var button = el("button", "hc-axis hc-edge-" + (a.score === null ? "none" : a.grade));
      button.type = "button";
      button.dataset.axis = a.id;
      button.setAttribute("aria-pressed", String(a.id === current.selected));
      var name = el("span", "hc-axis-name", a.name);
      name.append(el("small", "", a.sub));
      var score = el("span", "hc-axis-score");
      if (a.score === null) {
        score.append(el("small", "", measuring ? "計測中…" : "未計測"));
      } else {
        score.append(el("span", "hc-badge hc-grade-" + a.grade, a.grade), el("b", "", String(a.score)), el("small", "", "点"));
      }
      button.append(name, score);
      button.addEventListener("click", function () {
        current.selected = a.id;
        Array.from(box.children).forEach(function (b) { b.setAttribute("aria-pressed", String(b === button)); });
        renderDetail(measuring);
        var top = $("hc-detail").getBoundingClientRect().top;
        if (top > window.innerHeight * 0.6 || top < 0) $("hc-detail").scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
      });
      box.append(button);
    });
  }

  function renderDetail(measuring) {
    var a = current.result.axes.find(function (x) { return x.id === current.selected; });
    $("hc-detail-title").textContent = a.name + "（" + a.sub + "）のくわしい結果";
    $("hc-detail-desc").textContent = a.desc;
    var list = $("hc-detail-list");
    list.textContent = "";
    if (!a.checks.length) {
      list.append(el("li", "hc-check-empty", measuring ? "計測しています。30秒ほどお待ちください。" : "今回は計測できませんでした。時間をおいて、もう一度お試しください。"));
      return;
    }
    fillChecks(list, a.checks);
  }

  function fillChecks(list, checks) {
    checks.forEach(function (c) {
      var li = el("li", "hc-check is-" + c.status);
      var mark = el("span", "hc-mark", MARK[c.status][0]);
      mark.setAttribute("role", "img");
      mark.setAttribute("aria-label", MARK[c.status][1]);
      var body = el("div", "hc-check-body");
      var head = el("p", "hc-check-name", c.name);
      head.append(el("span", "hc-level hc-level-" + c.level, LEVEL[c.level]));
      body.append(head, el("p", "hc-check-value", c.value));
      if (c.fix) body.append(el("p", "hc-check-fix", c.fix));
      li.append(mark, body);
      list.append(li);
    });
  }

  // PDFには、8つの軸すべてのくわしい結果をのせる
  function renderPrintDetails(r) {
    var box = $("hc-print-details");
    box.textContent = "";
    r.axes.forEach(function (a) {
      if (!a.checks.length) return;
      var list = el("ul");
      fillChecks(list, a.checks);
      box.append(el("h3", "", a.name + "（" + a.sub + "） " + a.score + "点・" + a.grade), list);
    });
  }

  function renderActions(r) {
    var list = $("hc-actions");
    list.textContent = "";
    r.actions.forEach(function (a, i) {
      var li = el("li", i >= 5 ? "is-more" : "");
      var name = el("p", "hc-action-name", a.name);
      name.append(el("span", "hc-action-axis", a.axis));
      li.append(name, el("p", "hc-action-fix", a.fix));
      list.append(li);
    });
    $("hc-actions-none").hidden = r.actions.length > 0;
    var more = $("hc-actions-more");
    more.hidden = r.actions.length <= 5;
    more.textContent = "残りの" + (r.actions.length - 5) + "件も見る";
    list.classList.remove("is-open");
  }

  /* ---------- ボタン ---------- */
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var url = cleanUrl($("hc-url").value);
    if (!url) { showError("bad_url"); return; }
    $("hc-url").value = url;
    start(url);
  });
  $("hc-cancel").addEventListener("click", function () { run++; show("hc-start"); });
  $("hc-again").addEventListener("click", function () {
    run++;
    show("hc-start");
    $("hc-url").value = "";
    $("hc-start").scrollIntoView({ block: "start" });
    $("hc-url").focus({ preventScroll: true });
  });
  $("hc-actions-more").addEventListener("click", function () {
    $("hc-actions").classList.add("is-open");
    this.hidden = true;
  });
  $("hc-print").addEventListener("click", function () {
    track("homepage_check_pdf");
    window.print();
  });

  /* ---------- いちばん直したいところと、メールアドレスだけの申し込み ---------- */
  function yen(price) { return price.toLocaleString("ja-JP") + "円"; }

  function renderOffer() {
    var r = current.result;
    var best = Engine.pickOffer(r, window.HOMEPAGE_CHECK_OFFERS);
    current.offer = best;
    $("hc-offer").hidden = !best;
    if (!best) return;
    var offer = best.offer;
    var priced = $("hc-offer").dataset.price === "on";
    $("hc-offer-name").textContent = offer.title;
    $("hc-offer-work").textContent = offer.work;
    $("hc-offer-good").textContent = offer.good;
    $("hc-offer-after").hidden = best.after === null || best.after <= r.total;
    $("hc-offer-after").textContent = "診断の点数の見込み：" + r.total + "点 → " + best.after + "点";
    $("hc-price").hidden = !priced;
    $("hc-price-value").textContent = offer.price ? yen(offer.price) : "お見積もり";
    $("hc-price-note").textContent = offer.price
      ? "原則この金額で対応します。表示価格がお支払いの総額です。消費税はかかりません。サイトの作りによってできない場合は、料金をいただく前にお伝えします。"
      : "今の作りを確認してから、金額をお伝えします。お見積もりは無料です。";
    $("hc-mail-lead").textContent = priced
      ? "メールアドレスだけで、無料で相談できます。頼むかどうかは、相談のあとで決めて大丈夫です。"
      : "メールアドレスだけで、くわしい診断と改善のご提案を無料でお送りします。";
    $("hc-mail-send").textContent = priced ? "まずは無料で相談する" : "無料で提案を受け取る";
    $("hc-field-id").value = current.id;
    $("hc-field-summary").value = summary();
  }

  function offerLabel() {
    var best = current.offer;
    if (!best) return "";
    return best.offer.title + ($("hc-offer").dataset.price !== "on" ? "（金額なし）" : best.offer.price ? "（" + yen(best.offer.price) + "）" : "（お見積もり）");
  }

  function summary() {
    var r = current.result;
    return r.url + " ／ 総合 " + r.total + "点（" + r.grade + "） ／ " +
      r.axes.map(function (a) { return a.name + " " + (a.score === null ? "未計測" : a.score + "点"); }).join("、") + " ／ 見せた提案：" + offerLabel();
  }

  $("hc-consult").addEventListener("click", function () {
    record("click");
    track("homepage_check_to_consult");
  });

  var mail = $("hc-mail-form");
  function resetMail() {
    mail.hidden = false;
    $("hc-mail-done").hidden = true;
    $("hc-mail-sent").hidden = true;
    $("hc-mail-error").hidden = true;
  }
  mail.addEventListener("submit", function (e) {
    e.preventDefault();
    var send = $("hc-mail-send");
    var finish = function () {
      send.disabled = false;
      mail.hidden = true;
      $("hc-mail-done").hidden = false;
      $("hc-mail-done").focus();
    };
    if (samples) { finish(); return; }
    send.disabled = true;
    $("hc-mail-error").hidden = true;
    fetch(mail.action, { method: "POST", body: new FormData(mail), headers: { Accept: "application/json" } })
      .then(function (r) {
        if (!r.ok) { mail.submit(); return; } // 画面からの送信が断られたときは、通常の送信に切りかえる
        finish();
        // 確認メールを送れたときだけ、そのことを画面でも知らせる
        record("sent", { email: $("hc-email").value.trim() }).then(function (saved) { $("hc-mail-sent").hidden = !saved.mailed; });
        track("homepage_check_mail_submit");
      })
      .catch(function () {
        send.disabled = false;
        $("hc-mail-error").hidden = false;
      });
  });

  if (samples) {
    var box = $("hc-samples");
    samples.forEach(function (s) {
      var button = el("button", "hc-sample", s.label);
      button.type = "button";
      button.append(el("small", "", s.url.replace(/^https:\/\/|\/$/g, "")));
      button.addEventListener("click", function () { $("hc-url").value = s.url; start(s.url); });
      box.append(button);
    });
    // 見本では、金額あり・なしを切りかえて見くらべられる
    $("hc-switch").hidden = false;
    $("hc-switch").addEventListener("change", function (e) {
      $("hc-offer").dataset.price = e.target.value;
      renderOffer();
    });
    $("hc-samples-wrap").hidden = false;
    $("hc-print").hidden = true;
  }
})();
