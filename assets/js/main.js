// 福祉ITパートナー｜main.js

// ===== サイト共通設定 =====
// ココナラのプロフィールURL・Googleフォームの埋め込みURLが決まったら、
// この2箇所だけ書き換えれば全ページに反映されます。
var SITE_CONFIG = {
  coconalaUrl: "https://coconala.com/services/4285270",
  // 無料相談フォーム（Googleフォーム）のURL。別タブで開くボタンのリンク先になります。
  googleFormUrl: "https://forms.gle/3rC6CovbkbumCqgr9"
};

// ===== フォームの確認画面（入力 → 確認 → 送信） =====
// contact.html と shougai-nenkin.html で使う。
// options.fields: [見出し, 値を返す関数] の一覧 ／ options.onSend(done, fail): 送信の処理
window.setupFormConfirm = function (form, options) {
  var submitBtn = form.querySelector('button[type="submit"]');
  submitBtn.textContent = "入力内容を確認する";

  var panel = document.createElement("div");
  panel.className = "form-confirm" + (options.panelClass ? " " + options.panelClass : "");
  panel.hidden = true;
  panel.innerHTML =
    '<h3 class="form-confirm-title" tabindex="-1">入力内容のご確認</h3>' +
    '<p class="form-confirm-lead">以下の内容で送信します。<wbr>よろしければ<wbr>「送信する」を<wbr>押してください。</p>' +
    '<dl class="form-confirm-list"></dl>' +
    '<div class="form-confirm-buttons">' +
    '<button type="button" class="btn btn-accent form-confirm-send">送信する</button>' +
    '<button type="button" class="btn btn-outline form-confirm-back">戻って直す</button>' +
    "</div>";
  form.insertAdjacentElement("afterend", panel);

  var title = panel.querySelector(".form-confirm-title");
  var list = panel.querySelector(".form-confirm-list");
  var sendBtn = panel.querySelector(".form-confirm-send");
  var backBtn = panel.querySelector(".form-confirm-back");
  // 送信に失敗したときの文は、確認画面のボタンの下に出す
  if (options.errorEl) {
    panel.appendChild(options.errorEl);
  }

  function setSending(sending) {
    sendBtn.disabled = sending;
    backBtn.disabled = sending;
    sendBtn.textContent = sending ? "送信中…" : "送信する";
  }

  function hideError() {
    if (options.errorEl) {
      options.errorEl.hidden = true;
    }
  }

  // 必須の入力がそろったときだけ submit が起きる（ブラウザの入力チェック）
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    list.textContent = "";
    options.fields.forEach(function (field) {
      var dt = document.createElement("dt");
      var dd = document.createElement("dd");
      dt.textContent = field[0];
      dd.textContent = field[1]().trim() || "（なし）";
      list.appendChild(dt);
      list.appendChild(dd);
    });
    hideError();
    form.hidden = true;
    panel.hidden = false;
    panel.scrollIntoView({ block: "start" });
    title.focus({ preventScroll: true });
  });

  function showForm() {
    panel.hidden = true;
    form.hidden = false;
  }

  backBtn.addEventListener("click", function () {
    showForm();
    form.scrollIntoView({ block: "start" });
    submitBtn.focus({ preventScroll: true });
  });

  sendBtn.addEventListener("click", function () {
    hideError();
    setSending(true);
    options.onSend(
      function done() {
        panel.hidden = true;
        options.successEl.hidden = false;
        options.successEl.scrollIntoView({ block: "center" });
      },
      function fail() {
        setSending(false);
        if (options.errorEl) {
          options.errorEl.hidden = false;
        }
      }
    );
  });

  // 送信後にブラウザの「戻る」で戻ったとき、ボタンを元に戻す
  window.addEventListener("pageshow", function () {
    setSending(false);
  });

  // 確認画面を開いたまま、ほかのボタンで入力内容が変わったときに、入力欄へ戻すために使う
  return {
    backToForm: function () {
      if (!panel.hidden && !sendBtn.disabled) {
        showForm();
      }
    }
  };
};

document.addEventListener("DOMContentLoaded", function () {
  // ココナラリンクの一括反映
  document.querySelectorAll(".js-coconala-link").forEach(function (link) {
    link.setAttribute("href", SITE_CONFIG.coconalaUrl);
  });

  // 無料相談フォーム（Googleフォーム）を別タブで開くリンクの一括反映
  document.querySelectorAll(".js-google-form-link").forEach(function (link) {
    link.setAttribute("href", SITE_CONFIG.googleFormUrl);
  });

  // GA4イベント送信（ココナラ・無料相談ボタンのクリック計測）
  function sendGaEvent(eventName) {
    if (typeof window.gtag === "function") {
      window.gtag("event", eventName);
    }
  }

  document.querySelectorAll(".js-coconala-link").forEach(function (link) {
    link.addEventListener("click", function () {
      sendGaEvent("coconala_click");
    });
  });

  document.querySelectorAll(".js-consult-link").forEach(function (link) {
    link.addEventListener("click", function () {
      sendGaEvent("free_consultation_click");
    });
  });

  // 電話番号（tel:リンク）のクリック・タップの計測
  document.querySelectorAll(".js-phone-link").forEach(function (link) {
    link.addEventListener("click", function () {
      sendGaEvent("phone_click");
    });
  });

  // お問い合わせフォーム（Formspree）の送信処理
  var contactForm = document.getElementById("contact-form");

  if (contactForm) {
    var contactValue = function (id) {
      return function () {
        return document.getElementById(id).value;
      };
    };

    window.setupFormConfirm(contactForm, {
      panelClass: "contact-form",
      errorEl: document.getElementById("contact-form-error"),
      successEl: document.getElementById("contact-form-success"),
      fields: [
        ["法人名・事業所名", contactValue("cf-org")],
        ["メールアドレス", contactValue("cf-email")],
        ["ご希望のサービス", contactValue("cf-service")],
        ["ご相談内容", contactValue("cf-message")]
      ],
      onSend: function (done, fail) {
        fetch(contactForm.action, {
          method: "POST",
          body: new FormData(contactForm),
          headers: { Accept: "application/json" }
        })
          .then(function (response) {
            if (!response.ok) {
              // Formspree の reCAPTCHA などで画面からの送信が断られたときは、通常の送信に切りかえる
              // （Formspree の画面を通って届く）
              contactForm.submit();
              return;
            }
            done();
          })
          .catch(fail);
      }
    });
  }

  // モバイルナビ開閉
  var toggle = document.querySelector(".nav-toggle");
  var navLinks = document.querySelector(".nav-links");

  if (toggle && navLinks) {
    var setNavOpen = function (isOpen) {
      navLinks.classList.toggle("open", isOpen);
      toggle.classList.toggle("is-active", isOpen);
      toggle.setAttribute("aria-expanded", isOpen ? "true" : "false");
      toggle.setAttribute("aria-label", isOpen ? "メニューを閉じる" : "メニューを開く");
    };

    toggle.addEventListener("click", function () {
      setNavOpen(!navLinks.classList.contains("open"));
    });

    navLinks.querySelectorAll("a").forEach(function (link) {
      link.addEventListener("click", function () {
        setNavOpen(false);
      });
    });
  }

  // 制作実績の詳細モーダル開閉
  document.querySelectorAll("[data-modal-open]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var modal = document.getElementById(btn.getAttribute("data-modal-open"));
      if (modal) {
        modal.classList.add("is-open");
        document.body.style.overflow = "hidden";
      }
    });
  });

  function closeModal(modal) {
    modal.classList.remove("is-open");
    document.body.style.overflow = "";
  }

  document.querySelectorAll("[data-modal]").forEach(function (modal) {
    modal.addEventListener("click", function (e) {
      if (e.target === modal) {
        closeModal(modal);
      }
    });
    var closeBtn = modal.querySelector("[data-modal-close]");
    if (closeBtn) {
      closeBtn.addEventListener("click", function () {
        closeModal(modal);
      });
    }
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      document.querySelectorAll(".modal-overlay.is-open").forEach(function (el) {
        closeModal(el);
      });
    }
  });

  // スクロールでふわっと表示
  var revealEls = document.querySelectorAll(".reveal");

  if ("IntersectionObserver" in window && revealEls.length) {
    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0, rootMargin: "0px 0px -10% 0px" }
    );

    revealEls.forEach(function (el) {
      observer.observe(el);
    });

    // 本文が長い記事など、何らかの理由でintersectionが発生しない場合の
    // セーフティネット。一定時間後にまだ非表示のreveal要素を強制的に表示する。
    setTimeout(function () {
      revealEls.forEach(function (el) {
        el.classList.add("is-visible");
      });
    }, 8000);
  } else {
    revealEls.forEach(function (el) {
      el.classList.add("is-visible");
    });
  }

  // 制作の流れ：Stickyカードスタック
  // パネル自体はCSSのposition: stickyで重なっていく。ここでは、次のパネルが
  // 重なってくる割合に応じて、下になったパネルを少し縮小・暗くして奥行きを出す。
  var stackCards = document.querySelectorAll(".flow-steps .flow-step");

  if (stackCards.length > 1 && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    var stackTicking = false;

    var updateStack = function () {
      for (var i = 0; i < stackCards.length - 1; i++) {
        var cur = stackCards[i].getBoundingClientRect();
        var next = stackCards[i + 1].getBoundingClientRect();
        // 次のパネルが重なり始めてから重なりきるまでを0→1にする
        // （見出し1行分＝--stack-stepだけ残して重なりきったところで1になる）
        var strip = parseFloat(getComputedStyle(stackCards[i].parentElement).getPropertyValue("--stack-step")) || 0;
        var progress = 1 - (next.top - cur.top - strip) / Math.max(1, cur.height - strip);
        progress = Math.max(0, Math.min(1, progress));
        stackCards[i].style.transform = progress > 0 ? "scale(" + (1 - progress * 0.05).toFixed(4) + ")" : "";
        stackCards[i].style.setProperty("--stack-dim", (progress * 0.12).toFixed(3));
      }

      // 貼りつく位置が先頭に戻るカード（STEP 4）が上がってくる間、
      // その下に残るSTEP 1〜3を薄くして、はみ出して見えないようにする
      var resetIndex = -1;
      for (var r = 1; r < stackCards.length; r++) {
        if ((parseInt(getComputedStyle(stackCards[r]).getPropertyValue("--stack-index"), 10) || 0) === 0) {
          resetIndex = r;
          break;
        }
      }
      if (resetIndex > 0) {
        var prev = stackCards[resetIndex - 1].getBoundingClientRect();
        var reset = stackCards[resetIndex].getBoundingClientRect();
        var stackTop = parseFloat(getComputedStyle(stackCards[0].parentElement).getPropertyValue("--stack-top")) || 0;
        var fadeStart = prev.bottom;
        var fade = (fadeStart - reset.top) / Math.max(1, fadeStart - stackTop);
        fade = Math.max(0, Math.min(1, fade));
        for (var k = 0; k < resetIndex; k++) {
          stackCards[k].style.opacity = fade > 0 ? (1 - fade).toFixed(3) : "";
        }
      }

      stackTicking = false;
    };

    var onStackScroll = function () {
      if (!stackTicking) {
        window.requestAnimationFrame(updateStack);
        stackTicking = true;
      }
    };

    window.addEventListener("scroll", onStackScroll, { passive: true });
    window.addEventListener("resize", onStackScroll);
    updateStack();
  }

  // 写真パララックス（写真だけがコンテンツよりゆっくり動く演出）
  // 写真レイヤー（.bg-parallax）は親の枠より上下に大きく作ってあり、
  // transform: translateY()（GPU合成のみで再描画なし）で枠の中を動かす。
  // ・通常の写真：枠が画面中央にあるとき0、そこからのずれ×factorだけ逆方向に動かす
  // ・ヒーロー写真：スクロール量×factorだけ動かす（factor=1で静止して見える）
  // どちらも、写真のはみ出し幅を超えて動かすと枠の中に隙間ができるため上限を設ける。
  var parallaxEls = document.querySelectorAll(".bg-parallax");
  var prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var heroDesktopQuery = window.matchMedia("(min-width: 901px)");
  var DEFAULT_FACTOR = 0.2;

  if (parallaxEls.length && !prefersReducedMotion) {
    var parallaxTicking = false;

    var updateParallax = function () {
      var vh = window.innerHeight;
      parallaxEls.forEach(function (el) {
        var isHero = el.classList.contains("hero-photo");
        // PC幅ではheroごとposition:fixedで固定しているため、ヒーロー写真はJSでは動かさない。
        // リサイズでモバイル→PCに切り替わった際に古いtransformが残らないようリセットする。
        if (isHero && heroDesktopQuery.matches) {
          if (el.style.transform) {
            el.style.transform = "";
          }
          return;
        }
        var container = el.parentElement;
        var rect = container.getBoundingClientRect();
        if (rect.bottom < 0 || rect.top > vh) {
          return;
        }
        var factor = parseFloat(el.dataset.parallaxFactor || DEFAULT_FACTOR);
        var rest = parseFloat(el.dataset.parallaxRest || 0);
        var maxShift = Math.max(0, (el.offsetHeight - container.offsetHeight) / 2);
        var shift = isHero
          ? factor * window.scrollY
          : factor * (vh / 2 - (rect.top + rect.height / 2));
        shift = Math.max(-maxShift, Math.min(maxShift, shift + rest));
        el.style.transform = "translate3d(0, " + shift.toFixed(1) + "px, 0)";
      });
      parallaxTicking = false;
    };

    var onParallaxScroll = function () {
      if (!parallaxTicking) {
        window.requestAnimationFrame(updateParallax);
        parallaxTicking = true;
      }
    };

    window.addEventListener("scroll", onParallaxScroll, { passive: true });
    window.addEventListener("resize", onParallaxScroll);
    updateParallax();
  }
});

// ===== フッターの「お役立ち情報を更新しました」 =====
// 表示の中身は assets/js/latest-updates.js（全ページで共通。main.js と同じ場所から読み込む）
(function () {
  var self = document.querySelector('script[src*="assets/js/main.js"]');
  if (!self || !document.querySelector(".site-footer")) return;
  var js = document.createElement("script");
  js.src = self.src.replace(/main\.js(\?.*)?$/, "latest-updates.js");
  document.body.appendChild(js);
})();
