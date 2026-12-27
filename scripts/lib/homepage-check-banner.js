"use strict";
// 記事と講座のページから、ホームページ無料診断（homepage-check.html）へ案内する枠。
function homepageCheckBanner(prefix) {
  return (
    '  <aside class="hc-invite" aria-label="ホームページ無料診断のご案内">\n' +
    '    <div class="container hc-invite-inner">\n' +
    "      <div>\n" +
    '        <p class="hc-invite-title">あなたの<wbr>ホームページは、<wbr>見つけて<wbr>もらえて<wbr>いますか？</p>\n' +
    "        <p>URLを入れるだけで、直すところが分かります。無料、登録なしで使えます。</p>\n" +
    "      </div>\n" +
    '      <a href="' + prefix + 'homepage-check.html" class="btn btn-primary">ホームページを無料で診断</a>\n' +
    "    </div>\n" +
    "  </aside>\n\n"
  );
}
module.exports = { homepageCheckBanner };
