"use strict";
// フォームの確認画面（入力 → 確認 → 送信）。contact.html と shougai-nenkin.html の両方で、確認画面を通ってから送信する。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const read = file => fs.readFileSync(path.resolve(__dirname, "..", file), "utf8").replace(/\r\n/g, "\n");
const main = read("assets/js/main.js");
const nenkin = read("assets/js/shougai-nenkin.js");

test("確認画面に「送信する」「戻って直す」があり、送信は確認画面のボタンからだけ", () => {
  const helper = main.match(/window\.setupFormConfirm = function[\s\S]*?\n};\n/)[0];
  assert.match(helper, /入力内容のご確認/);
  assert.match(helper, /form-confirm-send">送信する</);
  assert.match(helper, /form-confirm-back">戻って直す</);
  const onSubmit = helper.match(/form\.addEventListener\("submit"[\s\S]*?\n  }\);/)[0];
  assert.ok(!/onSend|fetch/.test(onSubmit), "submit only opens the confirmation");
  assert.match(helper.match(/sendBtn\.addEventListener\("click"[\s\S]*?\n  }\);/)[0], /options\.onSend\(/);
  // 入力された文字は、HTMLとして解釈させない
  assert.match(helper, /dd\.textContent = /);
});

test("相談フォームの、見える入力欄がすべて確認画面に出る", () => {
  for (const [page, formId, js] of [["contact.html", "contact-form", main], ["shougai-nenkin.html", "sn-form", nenkin], ["homepage-check.html", "hc-consult-form", read("assets/js/homepage-check.js")]]) {
    const form = read(page).match(new RegExp('<form [^>]*id="' + formId + '"[\\s\\S]*?</form>'))[0];
    const ids = [...form.matchAll(/<(?:input type="(?:text|email)"|select|textarea) id="([^"]+)"/g)].map(match => match[1]);
    assert.ok(ids.length >= 3, page + " fields: " + ids);
    for (const id of ids) assert.match(js, new RegExp('(?:contactValue|value)\\("' + id + '"\\)'), page + " shows " + id);
  }
  assert.match(nenkin, /input\[name="ご相談者"\]:checked/);
});
