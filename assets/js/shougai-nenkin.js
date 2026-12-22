/* 障害年金の無料相談ページ：簡易診断・等級の目安・相談フォーム */
(function () {
  "use strict";

  // ---- 診断書（精神の障害用）「日常生活能力の判定」7項目 ----
  // 1〜2は「自発的に」、3〜7は「おおむね」の書き方（診断書の様式どおり）
  var ITEMS = [
    { title: "適切な食事", help: "配膳などの準備も含めて、適当な量をバランスよくとることができるか", type: "a" },
    { title: "身辺の清潔保持", help: "洗面・入浴・着替えなどの身体の清潔や、自室の掃除・片付けができるか", type: "a" },
    { title: "金銭管理と買い物", help: "お金をひとりで管理してやりくりし、計画的に買い物ができるか", type: "b" },
    { title: "通院と服薬", help: "決まったとおりに通院・服薬し、病状を主治医に伝えられるか", type: "b" },
    { title: "他人との意思伝達及び対人関係", help: "人の話を聞く、自分の考えを伝える、集団での行動ができるか", type: "b" },
    { title: "身辺の安全保持及び危機対応", help: "事故などの危険から身を守り、いつもと違うときに助けを求められるか", type: "b" },
    { title: "社会性", help: "銀行や役所・公共施設をひとりで利用し、生活に必要な手続きができるか", type: "b" }
  ];
  var CHOICES = {
    a: ["できる", "自発的にできるが、時には助言や指導が必要", "自発的・適正にはできないが、助言や指導があればできる", "助言や指導をしても、できない・行わない"],
    b: ["できる", "おおむねできるが、時には助言や指導が必要", "助言や指導があればできる", "助言や指導をしても、できない・行わない"]
  };
  var DEGREES = {
    seishin: [
      "精神障害を認めるが、社会生活は普通にできる",
      "家庭内での日常生活は普通にできるが、社会生活には援助が必要（例：家事はこなせるが、状況や手順が変わると困ることがある）",
      "家庭内での単純な日常生活はできるが、時に応じて援助が必要（例：習慣になった外出はできるが、家事には助言や指導が必要）",
      "日常生活における身のまわりのことも、多くの援助が必要（例：自分から話すことが少ない、お金の管理ができない）",
      "身のまわりのこともほとんどできないため、常時の援助が必要（例：食事や身のまわりのことを自分からできない、外出に付き添いが必要）"
    ],
    chiteki: [
      "知的障害を認めるが、社会生活は普通にできる",
      "家庭内での日常生活は普通にできるが、社会生活には援助が必要（例：簡単な漢字の読み書きや会話はできるが、抽象的なことは難しい）",
      "家庭内での単純な日常生活はできるが、時に応じて援助が必要（例：ごく簡単な読み書きや計算はでき、助言があれば作業ができる）",
      "日常生活における身のまわりのことも、多くの援助が必要（例：簡単な文字や数字は分かり、保護的な環境なら単純作業ができる）",
      "身のまわりのこともほとんどできないため、常時の援助が必要（例：文字や数の理解がほとんどなく、言葉でのやりとりも難しい）"
    ]
  };

  // ---- 〔表1〕障害等級の目安（行：判定平均、列：程度(5)〜(1)） ----
  var MATRIX = [
    ["1級", "1級又は2級", "", "", ""],
    ["1級又は2級", "2級", "2級", "", ""],
    ["", "2級", "2級又は3級", "", ""],
    ["", "2級", "2級又は3級", "3級又は3級非該当", ""],
    ["", "", "3級", "3級又は3級非該当", ""],
    ["", "", "", "3級非該当", "3級非該当"]
  ];
  var ROW_LABELS = ["3.5以上", "3.0以上3.5未満", "2.5以上3.0未満", "2.0以上2.5未満", "1.5以上2.0未満", "1.5未満"];

  function rowIndex(avg) {
    if (avg >= 3.5) return 0;
    if (avg >= 3.0) return 1;
    if (avg >= 2.5) return 2;
    if (avg >= 2.0) return 3;
    if (avg >= 1.5) return 4;
    return 5;
  }

  // 障害基礎年金では「3級」を「2級非該当」に読みかえる
  function adaptForKiso(grade) {
    return grade.replace(/3級非該当/g, "2級非該当").replace(/3級/g, "2級非該当").replace(/2級非該当又は2級非該当/g, "2級非該当");
  }

  // 表のマスの文字を「2級」「又は」「非該当」などのかたまりで折り返す（スマホで「非該/当」のように切れないように）
  function fmtCell(text) {
    return text.replace(/(\d\.\d以上|\d\.\d未満|(?:又は)?\d級|非該当)/g, '<span class="sn-tk">$1</span><wbr>');
  }
  function formatTable(table, kiso) {
    table.querySelectorAll("tbody th, tbody td").forEach(function (cell) {
      var t = cell.textContent.trim();
      if (!t) return;
      if (kiso && cell.tagName === "TD") t = adaptForKiso(t);
      cell.innerHTML = fmtCell(t);
    });
  }

  var root = document.getElementById("sn-check");
  if (!root) return;

  var state = { kind: "seishin", degree: null, scores: [] };
  var step1 = document.getElementById("sn-step1");
  var step2 = document.getElementById("sn-step2");
  var result = document.getElementById("sn-result");
  var progress = document.getElementById("sn-progress-bar");
  var toStep2 = document.getElementById("sn-to-step2");
  var toResult = document.getElementById("sn-to-result");
  var matrixTable = document.getElementById("sn-matrix-table");
  if (matrixTable) formatTable(matrixTable, false);

  // ---- 7項目を組み立て ----
  var itemsEl = document.getElementById("sn-items");
  ITEMS.forEach(function (item, i) {
    var li = document.createElement("li");
    li.className = "sn-item";
    var html = '<p class="sn-item-title"><span>' + (i + 1) + "</span>" + item.title + '</p><p class="sn-item-help">' + item.help + '</p><div class="sn-scale">';
    CHOICES[item.type].forEach(function (label, k) {
      html += '<label><input type="radio" name="item' + i + '" value="' + (k + 1) + '"><span><b>' + (k + 1) + "点</b>" + label + "</span></label>";
    });
    html += "</div>";
    li.innerHTML = html;
    itemsEl.appendChild(li);
  });

  // ---- 程度（精神／知的）を組み立て ----
  var degreeEl = document.getElementById("sn-degree");
  function renderDegrees() {
    degreeEl.innerHTML = "";
    DEGREES[state.kind].forEach(function (label, k) {
      var n = k + 1;
      var lab = document.createElement("label");
      lab.innerHTML = '<input type="radio" name="degree" value="' + n + '"' + (state.degree === n ? " checked" : "") + "><span><b>(" + n + ")</b>" + label + "</span>";
      degreeEl.appendChild(lab);
    });
  }
  renderDegrees();
  document.querySelectorAll(".sn-tab").forEach(function (tab) {
    tab.addEventListener("click", function () {
      state.kind = tab.getAttribute("data-kind");
      document.querySelectorAll(".sn-tab").forEach(function (t) {
        var on = t === tab;
        t.classList.toggle("is-active", on);
        t.setAttribute("aria-selected", on ? "true" : "false");
      });
      renderDegrees();
    });
  });

  function val(name) {
    var el = root.querySelector('input[name="' + name + '"]:checked');
    return el ? el.value : null;
  }

  function isKiso() {
    var s = val("shoshin");
    return s === "before20" || s === "kokumin";
  }

  // ---- STEP1 ----
  var Q1 = ["age", "shoshin", "nofu", "elapsed", "type"];
  function step1Done() {
    return Q1.every(function (n) { return val(n) !== null; });
  }
  function updateProgress() {
    var answered = Q1.filter(function (n) { return val(n) !== null; }).length;
    for (var i = 0; i < 7; i++) if (val("item" + i)) answered++;
    if (val("degree")) answered++;
    progress.style.width = Math.round((answered / 13) * 100) + "%";
  }

  step1.addEventListener("change", function () {
    // 20歳前に初診日がある場合、納付要件はない
    var nofuQ = root.querySelector('[data-q="nofu"]');
    var before20 = val("shoshin") === "before20";
    nofuQ.classList.toggle("is-muted", before20);
    if (before20 && !val("nofu")) {
      root.querySelector('input[name="nofu"][value="ok"]').checked = true;
    }
    toStep2.disabled = !step1Done();
    document.getElementById("sn-step1-hint").hidden = step1Done();
    updateProgress();
  });

  function show(el) {
    [step1, step2, result].forEach(function (s) { s.hidden = s !== el; });
    var top = root.querySelector(".sn-diag").getBoundingClientRect().top + window.pageYOffset - 90;
    window.scrollTo({ top: top, behavior: "smooth" });
  }

  toStep2.addEventListener("click", function () {
    var mental = val("type") === "mental";
    document.getElementById("sn-step2-intro").hidden = false;
    document.getElementById("sn-step2-other").hidden = mental;
    show(step2);
  });
  document.getElementById("sn-back1").addEventListener("click", function () { show(step1); });
  document.getElementById("sn-skip-step2").addEventListener("click", function () { renderResult(true); });

  // ---- STEP2：その場で平均・等級の目安を表示 ----
  function calc() {
    var scores = [];
    for (var i = 0; i < 7; i++) {
      var v = val("item" + i);
      if (v) scores.push(Number(v));
    }
    var degree = val("degree") ? Number(val("degree")) : null;
    var avg = scores.length === 7 ? scores.reduce(function (a, b) { return a + b; }, 0) / 7 : null;
    var grade = null;
    var r = null;
    var c = null;
    if (avg !== null && degree !== null) {
      r = rowIndex(avg);
      c = 5 - degree; // 列は(5)(4)(3)(2)(1)の順
      grade = MATRIX[r][c];
    }
    return { scores: scores, avg: avg, degree: degree, grade: grade, r: r, c: c };
  }

  // 表の該当マスを光らせ、行と列の見出しにも印をつける
  function markTable(table, r, c) {
    table.querySelectorAll(".is-hit, .is-axis").forEach(function (el) { el.classList.remove("is-hit", "is-axis"); });
    if (r === null || r === undefined) return;
    var row = table.tBodies[0].rows[r];
    if (!row || !row.cells[c + 1]) return;
    row.cells[c + 1].classList.add("is-hit");
    row.cells[0].classList.add("is-axis");
    var head = table.tHead.rows[0].cells[c + 1];
    if (head) head.classList.add("is-axis");
  }
  // ページ下の常設の表には印をつけない（点滅は結果画面の表だけ）
  function highlightMatrix() {}

  // 結果の中に、実際の表を出して位置を示す
  function renderResultMatrix(r, c) {
    var box = document.getElementById("sn-result-matrix");
    if (!box || !matrixTable) return;
    var table = matrixTable.cloneNode(true);
    table.removeAttribute("id");
    formatTable(table, isKiso());
    markTable(table, r, c);
    var hit = table.querySelector("td.is-hit");
    if (hit && !hit.textContent.trim()) hit.textContent = "ここ";
    box.innerHTML = "";
    box.appendChild(table);
  }

  function gradeText(grade) {
    if (grade === null) return "－";
    if (grade === "") return "表に目安なし";
    return isKiso() ? adaptForKiso(grade) : grade;
  }

  step2.addEventListener("change", function (e) {
    if (e.target.name === "degree") state.degree = Number(e.target.value);
    var res = calc();
    var sum = res.scores.reduce(function (a, b) { return a + b; }, 0);
    document.getElementById("sn-live-avg").textContent = res.avg !== null ? (Math.floor(res.avg * 100) / 100).toFixed(2) : (res.scores.length ? sum + "点／" + res.scores.length + "項目" : "－");
    document.getElementById("sn-live-deg").textContent = res.degree !== null ? "(" + res.degree + ")" : "－";
    toResult.disabled = !(res.avg !== null && res.degree !== null);
    updateProgress();
  });

  toResult.addEventListener("click", function () { renderResult(false); });

  // ---- 結果画面：上から順に、じわじわ現れる ----
  var revealTimers = [];
  function playReveal(res) {
    revealTimers.forEach(clearTimeout);
    revealTimers = [];
    var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // [要素, 次に進むまでの時間(ms), 出し方]
    var steps = [];
    // 条件は1行ずつ、左から右へ（0.5秒）。次の行まで0.3秒あける
    result.querySelectorAll(".sn-result-item").forEach(function (el) { steps.push([el, 800, "wipe"]); });
    steps.push([document.getElementById("sn-result-notes"), 500, "fade"]);
    var gradeBox = document.getElementById("sn-result-grade");
    if (res) {
      steps.push([gradeBox.querySelector(".sn-result-grade-label"), 500, "fade"]);
      steps.push([document.getElementById("sn-result-matrix-label"), 400, "fade"]);
      // 等級表はゆっくりじわじわ（2秒）
      steps.push([document.getElementById("sn-result-matrix"), 2100, "slow"]);
      // 該当マスの点滅（2回ほど）→ 0.3秒あけて等級の目安
      steps.push(["hit", 2200 + 300, ""]);
      steps.push([document.getElementById("sn-result-grade-value"), 1300, "big"]);
      steps.push([document.getElementById("sn-result-grade-detail"), 500, "fade"]);
    }
    steps.push([result.querySelector(".sn-result-caution"), 400, "fade"]);
    steps.push([result.querySelector(".sn-result-cta"), 300, "fade"]);
    var hitCell = res ? document.querySelector("#sn-result-matrix td.is-hit") : null;
    if (hitCell) hitCell.classList.add("is-waiting");
    var axisEls = res ? Array.prototype.slice.call(document.querySelectorAll("#sn-result-matrix .is-axis")) : [];
    axisEls.forEach(function (el) { el.classList.remove("is-axis"); });
    if (res) highlightMatrix(null);
    var ALL = ["sn-appear", "sn-appear-wipe", "sn-appear-slow", "sn-appear-big"];
    steps.forEach(function (st) {
      if (st[0] && st[0] !== "hit") {
        ALL.forEach(function (c) { st[0].classList.remove(c); });
        st[0].classList.add(st[2] === "wipe" ? "sn-pending-wipe" : "sn-pending");
      }
    });
    var t = reduce ? 0 : 300;
    steps.forEach(function (st) {
      revealTimers.push(setTimeout(function () {
        if (st[0] === "hit") {
          if (hitCell) hitCell.classList.remove("is-waiting");
          axisEls.forEach(function (el) { el.classList.add("is-axis"); });
          highlightMatrix(res.r, res.c);
        } else if (st[0]) {
          st[0].classList.remove("sn-pending", "sn-pending-wipe");
          st[0].classList.add({ wipe: "sn-appear-wipe", slow: "sn-appear-slow", big: "sn-appear-big" }[st[2]] || "sn-appear");
        }
      }, t));
      t += reduce ? 0 : st[1];
    });
  }

  // ---- 結果 ----
  var summaryText = "";
  function renderResult(skipped) {
    var items = [];
    var lines = [];
    var age = val("age");
    var shoshin = val("shoshin");
    var nofu = val("nofu");
    var elapsed = val("elapsed");
    var caution = 0;

    // 条件ごとに ○（満たしていそう）△（確認が必要）×（まだ）で表示。補足は※で小さく
    var ng = 0;
    var notes = [];
    function add(mark, label, value, note) {
      items.push([mark, label, value]);
      if (note) notes.push(note);
      if (mark === "△") caution++;
      if (mark === "×") ng++;
    }
    // 初診日（どの年金か）
    if (shoshin === "unknown") {
      add("△", "初診日の年金", "確認が必要", "※初診日に入っていた年金で、受け取れる年金の種類が決まります。");
    } else if (shoshin === "kosei") {
      add("○", "初診日の年金", "厚生年金 → 障害厚生年金（1〜3級）");
    } else if (shoshin === "before20") {
      add("○", "初診日の年金", "20歳前 → 障害基礎年金（1・2級）");
    } else {
      add("○", "初診日の年金", "国民年金 → 障害基礎年金（1・2級）");
    }
    // 保険料
    if (shoshin === "before20") {
      add("○", "保険料の納付", "条件なし（20歳前の初診）");
    } else if (nofu === "ok") {
      add("○", "保険料の納付", "満たしていそう", "※念のため、年金事務所などで納付の記録を確認しておくと安心です。");
    } else {
      add("△", "保険料の納付", "確認が必要", "※未納があっても、「3分の2以上」か「直近1年に未納なし」を満たせば対象です。");
    }
    // 請求の時期
    if (elapsed === "yes") {
      add("○", "請求の時期", "請求できる", "※初診日から1年6か月の時点の状態によっては、さかのぼって受け取れることも（最大5年分）。");
    } else if (elapsed === "no") {
      add("×", "請求の時期", "まだ（初診日から1年6か月後から）", "※今から書類の準備ができます。人工透析など、早く請求できる場合もあります。");
    } else {
      add("△", "請求の時期", "確認が必要");
    }
    // 年齢
    if (age === "65plus") {
      add("△", "年齢", "65歳以上", "※65歳以上は請求できる方法が限られます。早めにご相談ください。");
    } else if (age === "under20") {
      add("△", "年齢", "20歳未満", "※障害年金は原則20歳から受け取れます。準備は今から始められます。");
    } else {
      add("○", "年齢", "20〜64歳");
    }

    var listEl = document.getElementById("sn-result-list");
    listEl.innerHTML = "";
    var markClass = { "○": "ok", "△": "warn", "×": "ng" };
    items.forEach(function (it) {
      var li = document.createElement("li");
      li.className = "sn-result-item sn-result-item--" + markClass[it[0]];
      li.innerHTML = '<span class="sn-mark" aria-hidden="true">' + it[0] + '</span><span class="sn-cond-label">' + it[1] + '</span><span class="sn-cond-value">' + it[2] + "</span>";
      li.setAttribute("aria-label", it[1] + "：" + it[2]);
      listEl.appendChild(li);
      lines.push("・" + it[1] + "：" + it[0] + " " + it[2]);
    });
    var notesEl = document.getElementById("sn-result-notes");
    notesEl.innerHTML = "";
    notes.forEach(function (n) {
      var li = document.createElement("li");
      li.textContent = n;
      notesEl.appendChild(li);
    });
    notesEl.hidden = notes.length === 0;

    var title;
    if (ng > 0) title = "まだ請求の時期ではありません。今から準備を始められます。";
    else if (caution === 0) title = "条件はそろっていそうです。準備を始めてみましょう。";
    else title = "確認が必要な条件があります。一緒に整理しましょう。";
    document.getElementById("sn-result-title").textContent = title;

    var gradeBox = document.getElementById("sn-result-grade");
    var res = calc();
    if (!skipped && res.avg !== null && res.degree !== null) {
      var g = gradeText(res.grade);
      var avgShow = (Math.floor(res.avg * 100) / 100).toFixed(2);
      var valueEl = document.getElementById("sn-result-grade-value");
      valueEl.innerHTML = fmtCell(g);
      // 非該当だけのとき（と表に目安がないとき）は黒でやや小さく
      valueEl.classList.toggle("is-none", /^\d級非該当$/.test(g) || res.grade === "");
      var detail = "判定の平均 " + avgShow + "（" + ROW_LABELS[res.r] + "）× 程度(" + res.degree + ")";
      if (res.grade === "") {
        detail += "。この組み合わせは表に目安がありません。2つの評価がかみ合っていない状態で、医師への確認などをしたうえで総合的に判断されます。";
      } else if (isKiso() && /3級/.test(res.grade)) {
        detail += "。障害基礎年金には3級がないため、表の「3級」を「2級非該当」と読みかえています。";
      }
      document.getElementById("sn-result-grade-detail").textContent = detail;
      renderResultMatrix(res.r, res.c);
      gradeBox.hidden = false;
      lines.push("・等級の目安：" + g + "（判定の平均 " + avgShow + "／程度(" + res.degree + ")／" + (state.kind === "chiteki" ? "知的障害" : "精神障害") + "の書き方）");
    } else {
      gradeBox.hidden = true;
    }

    var typeLabel = { mental: "心の病気・発達障害・知的障害", body: "からだの障害", internal: "内臓の病気" }[val("type")];
    summaryText = "【簡易診断の結果】\n・障害の種類：" + typeLabel + "\n" + lines.join("\n") + "\n\n";
    show(result);
    progress.style.width = "100%";
    playReveal(!skipped && res.avg !== null && res.degree !== null ? res : null);
  }

  document.getElementById("sn-restart").addEventListener("click", function () {
    root.querySelectorAll("input[type=radio]").forEach(function (r) { r.checked = false; });
    state.degree = null;
    renderDegrees();
    toStep2.disabled = true;
    toResult.disabled = true;
    document.getElementById("sn-step1-hint").hidden = false;
    ["sn-live-avg", "sn-live-deg"].forEach(function (id) { document.getElementById(id).textContent = "－"; });
    highlightMatrix(null);
    root.querySelector('[data-q="nofu"]').classList.remove("is-muted");
    updateProgress();
    show(step1);
  });

  // 結果を相談フォームに添える
  document.getElementById("sn-result-send").addEventListener("click", function () {
    var msg = document.getElementById("sn-message");
    if (msg && summaryText && msg.value.indexOf("【簡易診断の結果】") === -1) {
      msg.value = summaryText + msg.value;
    }
    if (typeof window.gtag === "function") {
      window.gtag("event", "shougai_check_to_consult");
    }
  });
})();

/* 相談フォーム（Formspree） */
(function () {
  "use strict";
  var form = document.getElementById("sn-form");
  if (!form) return;
  var value = function (id) {
    return function () { return document.getElementById(id).value; };
  };
  // 確認画面は main.js の setupFormConfirm
  var confirmPanel = window.setupFormConfirm(form, {
    errorEl: document.getElementById("sn-form-error"),
    successEl: document.getElementById("sn-form-success"),
    fields: [
      ["お名前", value("sn-name")],
      ["メールアドレス", value("sn-email")],
      ["ご相談されるのは", function () {
        var who = form.querySelector('input[name="ご相談者"]:checked');
        return who ? who.value : "";
      }],
      ["ご相談内容", value("sn-message")]
    ],
    onSend: function (done, fail) {
      fetch(form.action, { method: "POST", body: new FormData(form), headers: { Accept: "application/json" } })
        .then(function (r) {
          if (!r.ok) {
            // Formspree の reCAPTCHA などで画面からの送信が断られたときは、通常の送信に切りかえる
            // （Formspree の画面を通って届く）
            form.submit();
            return;
          }
          done();
          if (typeof window.gtag === "function") window.gtag("event", "shougai_consult_submit");
        })
        .catch(fail);
    }
  });
  // 確認画面を開いたまま診断の結果を添えたときは、入力欄に戻して見直してもらう
  document.getElementById("sn-result-send").addEventListener("click", confirmPanel.backToForm);
})();

/* 英字の見出し（画面に入ったら書くように表示）、スマホの追従ボタン、動きを減らす設定 */
(function () {
  "use strict";
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (reduce) {
    document.querySelectorAll(".sn-buhio-motion[data-still]").forEach(function (img) {
      img.src = img.getAttribute("data-still");
    });
  }

  var scripts = document.querySelectorAll(".sn-script");
  if ("IntersectionObserver" in window && !reduce) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) {
          en.target.classList.add("is-drawn");
          io.unobserve(en.target);
        }
      });
    }, { threshold: 0 });
    scripts.forEach(function (s) { io.observe(s); });
  } else {
    scripts.forEach(function (s) { s.classList.add("is-drawn"); });
  }

  var sticky = document.getElementById("sn-sticky");
  var hero = document.querySelector(".sn-hero");
  var contact = document.getElementById("sn-contact");
  var check = document.getElementById("sn-check");
  if (sticky && hero && contact) {
    var onScroll = function () {
      var y = window.pageYOffset;
      var pastHero = y > hero.offsetTop + hero.offsetHeight - 80;
      var atContact = contact.getBoundingClientRect().top < window.innerHeight * 0.6;
      var inCheck = false;
      if (check) {
        var cr = check.getBoundingClientRect();
        inCheck = cr.top < window.innerHeight * 0.5 && cr.bottom > window.innerHeight * 0.5;
      }
      var on = pastHero && !atContact && !inCheck;
      sticky.classList.toggle("is-visible", on);
      sticky.setAttribute("aria-hidden", on ? "false" : "true");
      sticky.querySelectorAll("a").forEach(function (a) { a.tabIndex = on ? 0 : -1; });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
  }
})();
