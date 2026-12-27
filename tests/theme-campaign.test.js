"use strict";
// 期間限定のテーマ特集（scripts/lib/theme-campaign.js）のテスト。
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("fs"),path=require("path"),os=require("os");
const {CAMPAIGNS,activeCampaigns,nextCampaignTopic,campaignSection}=require("../scripts/lib/theme-campaign");
const {prepareDailyBlog}=require("../scripts/daily-blog");
const {safeOfficialUrl}=require("../scripts/latest-info");
const {CATEGORIES}=require("../scripts/topic-selector");
const lib=require("../scripts/lib/articles");

const campaign=CAMPAIGNS.find(c=>c.id==="shougai-nenkin-2026-12");
const env={GEMINI_API_KEY:"test-only-not-a-real-key",GEMINI_MODEL:"gemini-3.5-flash-lite"};

const homepage=CAMPAIGNS.find(c=>c.id==="homepage-check-2026-12");
const ids=date=>activeCampaigns(date).map(c=>c.id);

test("12/27までは障害年金だけ、12/28からはホームページの困りごとが先、終了日の翌日から通常に戻る",()=>{
  assert.deepEqual(ids("2026-12-17"),[]);
  assert.deepEqual(ids("2026-12-27"),[campaign.id]);
  assert.deepEqual(ids("2026-12-28"),[homepage.id,campaign.id]);
  assert.deepEqual(ids("2027-01-24"),[homepage.id,campaign.id]);
  assert.deepEqual(ids("2027-01-25"),[]);
});

test("残りのテーマは終了日までに書き終えられ、どの出典も許可された公式サイト",()=>{
  const days=(Date.parse(homepage.end)-Date.parse(homepage.start))/86400000+1;
  const writtenBefore=10; // 障害年金の 12/18〜12/27 の10本
  assert.ok(homepage.topics.length+campaign.topics.length-writtenBefore<=days);
  for(const c of CAMPAIGNS){
    assert.equal(new Set(c.topics.map(t=>t.title)).size,c.topics.length);
    for(const t of c.topics){const n=nextCampaignTopic({...c,topics:[t]},[]);
      assert.ok(n.sources.length && n.sources.every(s=>safeOfficialUrl(s.url)),t.title);
      assert.ok(CATEGORIES.includes(n.topic.category),t.title);
      assert.ok(t.title.length<=140);}
  }
});

test("ホームページの困りごと特集は無料診断へ案内し、順位や紹介を約束しない",()=>{
  const section=campaignSection(homepage.id);
  assert.match(section,/\(\.\.\/homepage-check\.html\)/);
  assert.match(section,/目安/);
  assert.equal(homepage.cta.url,"homepage-check.html");
  assert.ok(!section.includes("{{"));
});

test("先の特集を書き終えたら、同じ日から次の特集のテーマに進む",async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"fukushi-campaign-next-"));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const run=async load=>{const topics=[];
    await assert.rejects(prepareDailyBlog({env,now:new Date("2026-12-29T21:17:00Z"),campaigns:CAMPAIGNS,load,articlesDir:directory,
      request:async args=>{topics.push(args.input.topic.title);throw new Error("stop");}}));
    return topics[0];};
  const done=homepage.topics.map((item,i)=>({title:item.title,slug:"a"+i}));
  assert.equal(await run(()=>[]),homepage.topics[0].title);
  assert.equal(await run(()=>done),campaign.topics[0].title);
});

test("特集が重なる期間の定時実行は、特集ごとに1日1本ずつ書き、2本そろえばその日は何もしない",async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"fukushi-campaign-two-"));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const write=(id,date)=>fs.writeFileSync(path.join(directory,id+date+".md"),`---\ntype: column\ntitle: ${id}${date}\ndate: "${date}"\nimage: assets/images/logo.png\npublished: true\nslug: ${id}${date}\ncampaign: ${id}\n---\n\n本文\n`);
  const run=async(load=()=>[])=>{let title=null;
    try{return (await prepareDailyBlog({env:{...env,DAILY_BLOG_EVENT_NAME:"schedule"},now:new Date("2026-12-28T03:17:00Z"),campaigns:CAMPAIGNS,load,articlesDir:directory,
      request:async args=>{title=args.input.topic.title;throw new Error("stop");}})).status;}catch{return title;}};
  write(homepage.id,"2026-12-27"); // 前日の記事は数えない
  assert.equal(await run(),homepage.topics[0].title);
  write(homepage.id,"2026-12-28");
  assert.equal(await run(),campaign.topics[0].title);
  assert.equal(await run(()=>campaign.topics.map((item,i)=>({title:item.title,slug:"n"+i}))),"already_published_today","片方を書き終えたあとは1日1本");
  write(campaign.id,"2026-12-28");
  assert.equal(await run(),"already_published_today");
});

test("特集のテーマは公開済みのタイトルを飛ばして上から順に選び、全部書き終えたら null",()=>{
  const first=nextCampaignTopic(campaign,[]);
  assert.equal(first.topic.title,campaign.topics[0].title);
  assert.equal(first.topic.category,"障害年金");
  assert.ok(first.sources.length>=1 && first.sources.every(s=>safeOfficialUrl(s.url) && s.kind==="official"));
  const second=nextCampaignTopic(campaign,[campaign.topics[0].title]);
  assert.equal(second.topic.title,campaign.topics[1].title);
  assert.equal(nextCampaignTopic(campaign,campaign.topics.map(t=>t.title)),null);
});

test("特集のご案内は障害年金ページの簡易診断と無料相談へリンクし、受給を約束しない",()=>{
  const section=campaignSection(campaign.id);
  assert.match(section,/\(\.\.\/shougai-nenkin\.html#sn-check\)/);
  assert.match(section,/\(\.\.\/shougai-nenkin\.html#sn-contact\)/);
  assert.match(section,/目安/);
  assert.doesNotMatch(section+campaign.articleInstructions,/税込|ここなら/);
});

test("期間中の自動実行は動画を集めず、特集テーマの下書きにリンクとCTAを付ける",async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"fukushi-campaign-"));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const title=campaign.topics[0].title;
  const body=["障害年金は、病気やけがで暮らしや仕事がむずかしくなったときの年金です。","## 障害年金のしくみを知る","制度の考え方をやさしく説明します。".repeat(30),
    "## 受け取るための条件を整理する","初診日や保険料の条件を順番に確かめます。".repeat(30),"## 年金事務所で確かめる","最終的な判断は審査で決まります。".repeat(25)].join("\n\n");
  const article={title,description:"障害年金の基本と条件を、公式の情報をもとにやさしく整理した記事です。",bodyMarkdown:body,
    buhio:{image:"buhio-03-pointing.png",alt:"条件を指し示すぶひお",comment:"まずは初診日がいつだったか、メモに書き出してみようね。"},
    emphasis:[{text:"初診日や保険料の条件",style:"strong"},{text:"最終的な判断は審査で決まります。",style:"marker"}]};
  let collected=0;const prompts=[];
  const result=await prepareDailyBlog({env:{...env,DAILY_BLOG_EVENT_NAME:"schedule"},now:new Date("2026-12-19T21:17:00Z"),
    campaigns:CAMPAIGNS,load:()=>[],articlesDir:directory,alreadyPublishedToday:()=>false,
    collect:async()=>{collected++;return {candidates:[]};},
    request:async args=>{prompts.push(args.instructions);return Object.hasOwn(args.schema.properties,"commentDuplicate")
      ?JSON.stringify({commentDuplicate:false,commentGrounded:true,headingDuplicates:[]}):JSON.stringify(article);}});
  assert.equal(collected,0);
  assert.equal(result.status,"draft_saved");
  assert.equal(result.campaign,campaign.id);
  assert.equal(result.contentMode,"campaign");
  assert.ok(prompts[0].includes("受給の保証"));
  const saved=lib.parseFrontmatter(fs.readFileSync(result.draft.filePath,"utf8"));
  assert.equal(saved.data.published,false);
  assert.equal(saved.data.category_label,"障害年金");
  assert.equal(saved.data.cta_url,"shougai-nenkin.html");
  assert.match(saved.body,/## 障害年金の簡易診断と無料相談のご案内[\s\S]*## 出典・参考情報\n\n- \[日本年金機構｜/);
});

test("特集なし（既定）では、期間中の日付でも通常の流れのまま",async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"fukushi-campaign-off-"));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  let collected=0;
  await assert.rejects(prepareDailyBlog({env,now:new Date("2026-12-19T21:17:00Z"),load:()=>[],articlesDir:directory,
    collect:async()=>{collected++;return {candidates:[]};},request:async()=>{throw new Error("stop");}}));
  assert.equal(collected,1);
});

test("無料相談の一文は、困りやすい話題の記事（consultNote）だけに入る",()=>{
  const flagged=campaign.topics.filter(t=>t.consultNote);
  assert.ok(flagged.length>0 && flagged.length<campaign.topics.length/2);
  assert.ok(campaignSection(campaign.id,flagged[0].title).includes("できる限り対応いたします"));
  assert.ok(!campaignSection(campaign.id,campaign.topics[0].title).includes("できる限り対応いたします"));
  assert.ok(!campaignSection(campaign.id).includes("{{"));
});
