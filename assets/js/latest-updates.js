/* フッターの「お役立ち情報を更新しました」
 * お役立ち情報（data/blog-index.json）とホームページ作成講座（data/course-index.json）の
 * 新しい順の6件を、日付つきでフッターの上に表示する。毎日の公開で、この2つのファイルが
 * 更新されるため、ページ側の書き換えは不要（assets/js/main.js が、この JS を読み込む）。
 * <body data-updates-category="障害年金"> のように分類を書いたページでは、代わりに、その分類の
 * お役立ち情報だけを全部出す（特集記事の一覧。記事が増えると自動で増える）。
 * ほかの分類の記事も並べたいときは、data-updates-extra に記事のslugを空白で区切って書く。
 * data-updates-photos を付けると、小さな写真つきの一覧になる（最初は6本、残りはボタンで開く）。
 * 通信に失敗したときは何も表示しない（ページの表示や操作には影響しない）。 */
(function () {
  "use strict";

  var MAX_ITEMS = 6;
  var script = document.currentScript || document.querySelector('script[src*="latest-updates.js"]');
  var footerBox = document.querySelector(".site-footer .container");
  var body = document.body;
  if (!script || !footerBox || document.querySelector(".latest-updates")) return;
  // 独立型ページ（PHP・Ameba Ownd・補助金活用）には出さない
  if (body.classList.contains("lp-shell") || body.classList.contains("jlp-body")) return;

  var category = body.getAttribute("data-updates-category") || ""; // 特集ページだけにある
  var extra = (body.getAttribute("data-updates-extra") || "").split(/\s+/).filter(Boolean);
  var photos = body.getAttribute("data-updates-photos") !== null;
  var root = new URL("../../", script.src).href; // サイトのルート（blog/ 配下のページでも同じ）

  function load(path, kind) {
    return fetch(root + path, { credentials: "same-origin" })
      .then(function (res) {
        if (!res.ok) throw new Error(String(res.status));
        return res.json();
      })
      .then(function (list) {
        return (Array.isArray(list) ? list : []).map(function (item) {
          return {
            kind: kind,
            slug: String(item.slug || ""),
            title: String(item.title || ""),
            image: String(item.image || ""),
            date: String(item.date || ""),
            category: String(item.category_label || ""),
            url: root + (kind === "course" ? "course/" : "blog/") + item.slug + ".html"
          };
        });
      })
      .catch(function () {
        return [];
      });
  }

  function dot(date) {
    return date.replace(/-/g, ".");
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function validDate(item) {
    return /^\d{4}-\d{2}-\d{2}$/.test(item.date) && item.title && item.url;
  }

  // 元の写真は大きいので、小さい版（blog-library/thumb）を使う。なければ元の写真を出す
  function photo(item) {
    var img = el("img", "latest-updates-photo");
    img.alt = "";
    img.loading = "lazy";
    img.onerror = function () {
      img.onerror = null;
      img.src = root + item.image;
    };
    img.src = root + item.image.replace(/\/hero\/([^/]+)\.\w+$/, "/thumb/$1.webp");
    return img;
  }

  function render(items) {
    var section = el("section", "latest-updates" + (photos ? " latest-updates--photos" : ""));
    section.setAttribute("aria-labelledby", "latest-updates-title");

    var head = el("div", "latest-updates-head");
    var titleBox = el("div", "latest-updates-titlebox");
    titleBox.appendChild(el("span", "latest-updates-badge", category ? "全" + items.length + "本" : "毎日更新"));
    var title = el("h2", "latest-updates-title", category ? category + (extra.length ? "を解決する記事" : "の特集記事") : "お役立ち情報を更新しました");
    title.id = "latest-updates-title";
    titleBox.appendChild(title);
    head.appendChild(titleBox);

    var latest = el("p", "latest-updates-latest", "最終更新：");
    var time = el("time", null, dot(items[0].date));
    time.setAttribute("datetime", items[0].date);
    latest.appendChild(time);
    head.appendChild(latest);
    section.appendChild(head);

    var list = el("ul", "latest-updates-list");
    items.forEach(function (item, index) {
      var li = el("li", "latest-updates-item");
      if (photos) {
        if (index >= MAX_ITEMS) li.hidden = true;
        li.appendChild(photo(item));
      }
      var t = el("time", "latest-updates-time", dot(item.date));
      t.setAttribute("datetime", item.date);
      li.appendChild(t);
      if (!category) {
        li.appendChild(
          el("span", "latest-updates-kind is-" + item.kind, item.kind === "course" ? "ホームページ作成講座" : "お役立ち情報")
        );
      }
      var a = el("a", "latest-updates-link", item.title);
      a.href = item.url;
      li.appendChild(a);
      list.appendChild(li);
    });
    section.appendChild(list);
    if (photos && items.length > MAX_ITEMS) {
      var button = el("button", "latest-updates-open", "残りの" + (items.length - MAX_ITEMS) + "本も見る");
      button.type = "button";
      button.addEventListener("click", function () {
        Array.prototype.forEach.call(list.children, function (li) { li.hidden = false; });
        button.remove();
      });
      section.appendChild(button);
    }

    if (!category) {
      var more = el("p", "latest-updates-more");
      var all = el("a", null, "お役立ち情報をすべて見る →");
      all.href = root + "blog.html";
      var course = el("a", null, "ホームページ作成講座を見る →");
      course.href = root + "course.html";
      more.appendChild(all);
      more.appendChild(course);
      section.appendChild(more);
    }

    footerBox.insertBefore(section, footerBox.firstChild);
  }

  function start() {
    var css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = root + "assets/css/latest-updates.css";
    document.head.appendChild(css);

    var sources = [load("data/blog-index.json", "blog")];
    if (!category) sources.push(load("data/course-index.json", "course"));
    Promise.all(sources).then(function (res) {
      var items = res[0]
        .concat(res[1] || [])
        .filter(validDate)
        .filter(function (item) {
          return !category || item.category === category || extra.indexOf(item.slug) !== -1;
        })
        .map(function (item, index) {
          item.order = index; // 同じ日付のときは、元の並び（お役立ち情報が先）を保つ
          return item;
        })
        .sort(function (a, b) {
          return a.date < b.date ? 1 : a.date > b.date ? -1 : a.order - b.order;
        });
      if (!category) items = items.slice(0, MAX_ITEMS);
      if (items.length) render(items);
    });
  }

  // フッターが近づいたときに読み込む（ページの表示を遅らせない）
  if ("IntersectionObserver" in window) {
    var observer = new IntersectionObserver(
      function (entries) {
        if (entries[0].isIntersecting) {
          observer.disconnect();
          start();
        }
      },
      { rootMargin: "600px 0px" }
    );
    observer.observe(footerBox);
  } else {
    start();
  }
})();
