"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("fs"),path=require("path"),cp=require("child_process"),crypto=require("crypto"),os=require("os");
const {existingArticleInfo,validateTopic,validateReview,requestGemini,selectTopic,topicSchema,DEFAULT_GEMINI_MODEL}=require("../scripts/topic-selector");
const {prepareDailyBlog,failureReport,writeResultFile,hasArticleDatedToday}=require("../scripts/daily-blog");
const {generateArticle,validateArticle,articleSchema}=require("../scripts/article-generator");
const {baseSlugFor,buildArticleMarkdown,saveArticleDraft}=require("../scripts/article-writer");
const YAML=require("yaml");
const ROOT=path.resolve(__dirname,"..");
const articles=[{slug:"vacancy",title:"グループホームの空室情報をホームページで伝える方法",category:"空室対策",summary:"空室情報を掲載して入居相談を増やす",headings:["掲載すべき情報"]}];
const topic={title:"福祉事業所の採用応募フォームで入力負担を減らす設計",category:"採用",target:"福祉事業所の採用担当者",keyword:"福祉 採用 応募フォーム",reason:"空室案内ではなく職員応募時の離脱に着目",angle:"応募入力項目を減らし途中離脱を抑える",service:"ホームページ改善支援"};
const env={GEMINI_API_KEY:"test-only-not-a-real-key",GEMINI_MODEL:"gemini-3.5-flash-lite"};
const review=rows=>JSON.stringify({comparisons:rows.map(a=>({slug:a.slug,duplicate:false,reason:"解決する課題が異なる"}))});
const ok=text=>({ok:true,status:200,text:async()=>JSON.stringify({candidates:[{finishReason:"STOP",content:{parts:[{text}]}}]})});
const articleBody=[
  "福祉事業所の採用ページでは、応募する方が迷わず次の行動へ進める情報整理が大切です。現場の負担にも配慮しながら、できるところから見直していきましょう。",
  "## 応募する方が知りたい情報を整理する",
  "仕事内容や勤務場所、応募後の流れを分かりやすくまとめます。担当者だけで決めず、実際に問い合わせを受ける職員の声も確認すると、説明が不足している箇所を見つけやすくなります。".repeat(5),
  "## 入力項目を必要なものに絞る",
  "最初の連絡で確認する内容と、面談後に確認できる内容を分けます。入力欄の目的を一つずつ確認し、その時点で不要なものを減らすと、応募する方にも担当者にも扱いやすいフォームになります。".repeat(5),
  "## スマートフォンで操作を確認する",
  "採用情報から応募フォームまでを実際に操作し、文字の読みやすさやボタンの位置、エラー表示を確認します。公開後も職員が定期的に試すことで、小さな使いにくさに気づきやすくなります。".repeat(5),
  "## まとめ｜小さな改善から始める",
  "応募フォームは、一度に作り直す必要はありません。質問を一つ減らす、案内文を分かりやすくするなど、確認できた課題から順番に整えることが、応募しやすい入口づくりにつながります。".repeat(4)
].join("\n\n");
const generatedArticle={title:topic.title,description:"福祉事業所の採用応募フォームについて、入力負担を減らし応募しやすい入口を整える実務的なポイントを紹介します。",bodyMarkdown:articleBody,
  buhio:{image:"buhio-03-pointing.png",alt:"応募フォームの入力項目を指し示すぶひお",comment:"応募の入口では、面談で聞ける項目を減らしてみよう。"},
  emphasis:[{text:"入力欄の目的",style:"strong"},{text:"公開後も職員が定期的に試すことで",style:"marker"}]};
const editorialReview=JSON.stringify({commentDuplicate:false,commentGrounded:true,headingDuplicates:[]});
const isEditorial=args=>Object.hasOwn(args.schema.properties,"commentDuplicate");
function temporaryArticles(t) {
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"fukushi-daily-articles-"));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  return directory;
}
test("1/2: Markdown context includes published articles and drafts for duplicate prevention",()=>{
  const real=existingArticleInfo();assert.ok(real.length>=9);assert.ok(real.every(a=>a.title&&a.category&&a.summary&&Array.isArray(a.headings)&&Array.isArray(a.sourceUrls)));
  const row={slug:"one",data:{published:true,title:"Title",type:"column"},body:"## Heading\n\nBody"};
  const data=existingArticleInfo([row,{...row,slug:"draft",data:{...row.data,published:false}}]);
  assert.equal(data.length,2);assert.ok(data[0].summary.includes("Body"));assert.deepEqual(data[0].headings,["Heading"]);
  assert.deepEqual(data.map(item=>item.published),[true,false]);
  assert.throws(()=>validateTopic(JSON.stringify({...topic,title:"Title"}),data),{code:"DUPLICATE_TOPIC"});
});
test("The real published archive comfortably fits the context-size guard, which still rejects a pathologically large archive",()=>{
  const real=existingArticleInfo();
  assert.ok(Buffer.byteLength(JSON.stringify(real),"utf8")<900000);
  // Per-article size is capped by the 1200-character summary slice regardless of
  // body length, so the guard is really protecting against unbounded article
  // *count*; simulate that directly rather than one implausibly huge article.
  const headings=Array.from({length:200},(_, i)=>"## 見出し"+i).join("\n\n");
  const template={data:{published:true,title:"タイトルの繰り返しサンプル文章です",type:"column"},body:headings};
  assert.throws(()=>existingArticleInfo(Array.from({length:2000},(_, i)=>({...template,slug:"a"+i}))),
    {code:"ARTICLE_CONTEXT_TOO_LARGE"});
});
test("Workflow keeps 06:17 JST schedule and connects draft, publish and Pages deployment",()=>{
  const workflow=YAML.parse(fs.readFileSync(path.join(ROOT,".github/workflows/daily-blog.yml"),"utf8"));
  assert.equal(workflow.on.schedule[0].cron,"17 21 * * *");
  assert.equal(workflow.on.schedule[1].cron,"17 0 * * *");
  assert.equal(workflow.on.schedule[2].cron,"17 3 * * *");
  assert.equal(workflow.on.schedule.length,3);
  assert.equal(workflow.on.workflow_dispatch.inputs.continuous_trial.type,"boolean");
  assert.equal(workflow.on.workflow_dispatch.inputs.continuous_trial.default,false);
  assert.deepEqual(workflow.permissions,{contents:"write"});
  const checkout=workflow.jobs.start.steps.find(step=>step.uses==="actions/checkout@v4");
  assert.equal(checkout.with["persist-credentials"],true);
  const select=workflow.jobs.start.steps.find(step=>step.name==="Select today's topic");
  assert.equal(select.env.GEMINI_API_KEY,"${{ secrets.GEMINI_API_KEY }}");
  assert.equal(select.env.GEMINI_MODEL,"${{ vars.GEMINI_MODEL }}");
  assert.equal(select.env.DAILY_BLOG_RESULT_FILE,"${{ runner.temp }}/daily-blog-result.json");
  // The backup cron above only ever no-ops via daily-blog.js's own status; the
  // workflow itself must skip commit/publish/deploy whenever that happens.
  assert.equal(select.id,"select-topic");
  assert.equal(select.env.DAILY_BLOG_EVENT_NAME,"${{ github.event_name }}");
  assert.match(select.run,/status=\$\(node -e/);
  assert.equal(workflow.jobs.start.outputs.status,"${{ steps.select-topic.outputs.status }}");
  const commit=workflow.jobs.start.steps.find(step=>step.name==="Commit and push only the generated draft");
  assert.equal(commit.if,"steps.select-topic.outputs.status == 'draft_saved'");
  assert.equal(commit.run,"node scripts/commit-draft.js");
  assert.equal(commit.env.DAILY_BLOG_RESULT_FILE,"${{ runner.temp }}/daily-blog-result.json");
  assert.equal(commit.env.DAILY_DRAFT_COMMIT_RESULT_FILE,"${{ runner.temp }}/daily-draft-commit-result.json");
  const publish=workflow.jobs.start.steps.find(step=>step.name==="Publish and push only the generated article");
  assert.equal(publish.if,"steps.select-topic.outputs.status == 'draft_saved'");
  assert.equal(publish.run,"node scripts/publish-draft.js");
  assert.equal(workflow.concurrency.group,"github-pages");
  assert.equal(workflow.jobs.deploy.needs,"start");
  assert.equal(workflow.jobs.deploy.if,"needs.start.outputs.status == 'draft_saved'");
  assert.equal(workflow.jobs.deploy.permissions.pages,"write");
  assert.equal(workflow.jobs.deploy.permissions["id-token"],"write");
  assert.equal(workflow.jobs.deploy.steps.find(step=>step.id==="deployment").uses,"actions/deploy-pages@v4");
  assert.match(workflow.jobs.deploy.steps.find(step=>step.name==="Report publication success").run,
    /"status":"published".*"articlesCreated":1.*"shouldPublish":true/);
  const continuation=workflow.jobs["continue-trial"];
  assert.equal(continuation.needs,"deploy");assert.equal(continuation.permissions.actions,"write");
  assert.match(continuation.if,/workflow_dispatch.*continuous_trial/);
  const loop=continuation.steps[0].run;
  assert.match(loop,/2026-09-12 14:40:00Z/);
  assert.ok(loop.includes("next_epoch=$(($(date -u +%s) + 1800))"));
  assert.match(loop,/sleep \$\(\(next_epoch - now_epoch\)\)/);
  assert.match(loop,/gh workflow run daily-blog\.yml --repo "\$GITHUB_REPOSITORY" --ref main -f continuous_trial=true/);
});
test("Missing key stops safely; missing model defaults to Flash-Lite",async()=>{
  let called=false;const request=async()=>{called=true;},load=()=>{called=true;return articles;};
  await assert.rejects(selectTopic({apiKey:"",model:"gemini-3.5-flash-lite",request,load}),{code:"GEMINI_API_KEY_MISSING"});
  assert.equal(called,false);
  let selectedModel;
  let count=0;
  await selectTopic({apiKey:"dummy",model:"",load:()=>articles,request:async args=>{
    selectedModel=args.model;return ++count===1?JSON.stringify(topic):review(articles);
  }});
  assert.equal(selectedModel,DEFAULT_GEMINI_MODEL);
  const result=cp.spawnSync(process.execPath,["scripts/daily-blog.js"],{cwd:ROOT,encoding:"utf8",env:{...process.env,GEMINI_API_KEY:"",GEMINI_MODEL:""}});
  assert.equal(result.status,1);assert.equal(result.stdout,"");assert.equal(JSON.parse(result.stderr).error,"GEMINI_API_KEY_MISSING");
});
test("Gemini 3.5 Flash can be selected and 2.5/unapproved models are rejected",async()=>{
  let count=0,selectedModel;
  await selectTopic({apiKey:"dummy",model:"gemini-3.5-flash",load:()=>articles,request:async args=>{
    selectedModel=args.model;return ++count===1?JSON.stringify(topic):review(articles);
  }});
  assert.equal(selectedModel,"gemini-3.5-flash");
  for (const model of ["gemini-2.5-flash-lite","gemini-2.5-flash","gemini-3.5-pro"]) {
    let called=false;
    await assert.rejects(selectTopic({apiKey:"dummy",model,load:()=>{called=true;},request:async()=>{called=true;}}),{code:"GEMINI_MODEL_NOT_ALLOWED"});
    assert.equal(called,false);
  }
});
test("Topic selection flows into article generation, saves one draft and never publishes",async t=>{
  const directory=temporaryArticles(t);
  const requests=[];const result=await prepareDailyBlog({env,now:new Date("2026-09-11T21:00:00Z"),load:()=>articles,
    collect:async()=>({candidates:[],attemptedSources:3,successfulSources:0}),request:async args=>{
    requests.push(args);return isEditorial(args)?editorialReview:requests.length===1?JSON.stringify(topic):requests.length===2?review(articles):JSON.stringify(generatedArticle);
  },articlesDir:directory});
  assert.equal(result.localDate,"2026-09-12");assert.deepEqual(result.topic,topic);assert.deepEqual(result.article,generatedArticle);
  assert.equal(result.status,"draft_saved");assert.equal(result.shouldPublish,false);assert.equal(result.articlesCreated,1);
  assert.equal(result.draft.filename,result.draft.slug+".md");assert.ok(fs.existsSync(path.join(directory,result.draft.filename)));
  assert.equal(requests.length,4);assert.deepEqual(requests[0].input.existingArticles,articles);assert.deepEqual(requests[1].input.candidate,topic);
  assert.deepEqual(requests[2].input.topic,topic);assert.deepEqual(requests[2].schema,articleSchema);
});
test("The resolved video thumbnail is passed to save(); a thumbnail-fetch failure never fails the run (falls back to null)",async t=>{
  const directory=temporaryArticles(t);
  const thumbnail={image:"assets/images/blog-library/hero-video/abc123.jpg",imageAlt:"",category:"video",series:"video-thumbnail",hash:"deadbeef"};
  let seenSources,seenThumbnail,calls=0;
  const result=await prepareDailyBlog({env,now:new Date("2026-09-11T21:00:00Z"),load:()=>articles,
    collect:async()=>({candidates:[],attemptedSources:3,successfulSources:0}),
    fetchThumbnail:async args=>{seenSources=args.sources;return thumbnail;},
    request:async args=>{calls++;return isEditorial(args)?editorialReview:calls===1?JSON.stringify(topic):calls===2?review(articles):JSON.stringify(generatedArticle);},
    save:args=>{seenThumbnail=args.videoThumbnail;return{slug:"s",filename:"s.md",filePath:path.join(directory,"s.md"),metadata:{}};}
  });
  assert.equal(result.status,"draft_saved");
  assert.deepEqual(seenSources,result.sources);
  assert.deepEqual(seenThumbnail,thumbnail);

  let throwCalls=0;
  const safeResult=await prepareDailyBlog({env,now:new Date("2026-09-11T21:00:00Z"),load:()=>articles,
    collect:async()=>({candidates:[],attemptedSources:3,successfulSources:0}),
    fetchThumbnail:async()=>{throw new Error("thumbnail fetch exploded");},
    request:async args=>{throwCalls++;return isEditorial(args)?editorialReview:throwCalls===1?JSON.stringify(topic):throwCalls===2?review(articles):JSON.stringify(generatedArticle);},
    save:args=>{seenThumbnail=args.videoThumbnail;return{slug:"s2",filename:"s2.md",filePath:path.join(directory,"s2.md"),metadata:{}};}
  });
  assert.equal(safeResult.status,"draft_saved");
  assert.equal(seenThumbnail,null);
});
test("The run only ever selects from the registered YouTube channels (never official RSS): by default it fetches live AND reads the cache; DAILY_BLOG_SOURCES_FILTER isolates either path",async t=>{
  const directory=temporaryArticles(t);
  const cached=[{title:"介護職の夜勤対応のコツ",url:"https://www.youtube.com/watch?v=cached1",publishedAt:"2026-09-11T00:00:00.000Z",source:"放デイラボ（放課後等デイサービスの開業・運営）",summary:"夜勤対応のコツを紹介する動画です。",kind:"video"}];
  const collectWith=async filter=>{
    let args;
    await prepareDailyBlog({env:filter?{...env,DAILY_BLOG_SOURCES_FILTER:filter}:env,now:new Date("2026-09-11T21:00:00Z"),load:()=>articles,
      collect:async a=>{args=a;return {candidates:[],attemptedSources:0,successfulSources:0};},
      loadCache:()=>cached,request:async()=>JSON.stringify(topic),articlesDir:directory}).catch(()=>{});
    return args;
  };
  const auto=await collectWith(undefined);
  assert.equal(auto.sources.length,9);
  assert.ok(auto.sources.every(source=>source.kind==="video"));
  assert.deepEqual(auto.extraCandidates,cached);
  const dropped=[{...cached[0],url:"https://www.youtube.com/watch?v=dropped1",source:"ケアきょう（介護職のためのチャンネル）"}];
  let droppedArgs;
  await prepareDailyBlog({env,now:new Date("2026-09-11T21:00:00Z"),load:()=>articles,
    collect:async a=>{droppedArgs=a;return {candidates:[],attemptedSources:0,successfulSources:0};},
    loadCache:()=>[...cached,...dropped],request:async()=>JSON.stringify(topic),articlesDir:directory}).catch(()=>{});
  assert.deepEqual(droppedArgs.extraCandidates,cached,"videos of a channel that is no longer registered are ignored");
  assert.equal(auto.maxAgeDays,1100,"old videos stay usable (about 3 years)");
  const live=await collectWith("live");
  assert.equal(live.sources.length,9);
  assert.deepEqual(live.extraCandidates,[]);
  const cacheOnly=await collectWith("cache");
  assert.deepEqual(cacheOnly.sources,[]);
  assert.deepEqual(cacheOnly.extraCandidates,cached);
});
test("Videos already used as an article source are excluded before the top-N cut, in either URL form",async t=>{
  const directory=temporaryArticles(t);
  const used=[{...articles[0],sourceUrls:["https://www.youtube.com/watch?v=usedvideo01"]}];
  let exclude;
  await prepareDailyBlog({env,now:new Date("2026-09-11T21:00:00Z"),load:()=>used,
    collect:async a=>{exclude=a.exclude;return {candidates:[],attemptedSources:0,successfulSources:0};},
    request:async()=>JSON.stringify(topic),articlesDir:directory}).catch(()=>{});
  assert.equal(exclude({url:"https://www.youtube.com/watch?v=usedvideo01"}),true);
  assert.equal(exclude({url:"https://www.youtube.com/shorts/usedvideo01"}),true);
  assert.equal(exclude({url:"https://www.youtube.com/watch?v=unusedvid02"}),false);
});
test("hasArticleDatedToday finds a same-date article regardless of published status",t=>{
  const directory=temporaryArticles(t);
  assert.equal(hasArticleDatedToday("2026-09-24",directory),false);
  fs.writeFileSync(path.join(directory,"article-2026-09-24-abc123.md"),
    "---\ntype: column\ntitle: t\ndate: 2026-09-24\nslug: article-2026-09-24-abc123\npublished: false\n---\n\nbody\n");
  assert.equal(hasArticleDatedToday("2026-09-24",directory),true);
  assert.equal(hasArticleDatedToday("2026-09-25",directory),false);
});
test("A scheduled backup firing is a safe no-op when today's article already exists; workflow_dispatch is never guarded this way",async t=>{
  const directory=temporaryArticles(t);
  let requested=false,collected=false;
  const scheduledNoop=await prepareDailyBlog({env:{...env,DAILY_BLOG_EVENT_NAME:"schedule"},
    now:new Date("2026-09-11T21:00:00Z"),load:()=>articles,articlesDir:directory,
    alreadyPublishedToday:()=>true,
    collect:async()=>{collected=true;return{candidates:[],attemptedSources:0,successfulSources:0};},
    request:async()=>{requested=true;return JSON.stringify(topic);}});
  assert.equal(scheduledNoop.status,"already_published_today");
  assert.equal(scheduledNoop.articlesCreated,0);
  assert.equal(scheduledNoop.shouldPublish,false);
  // The whole point: it must return before doing any work, not just before saving.
  assert.equal(collected,false);
  assert.equal(requested,false);

  let count=0;
  const scheduledProceeds=await prepareDailyBlog({env:{...env,DAILY_BLOG_EVENT_NAME:"schedule"},
    now:new Date("2026-09-11T21:00:00Z"),load:()=>articles,articlesDir:directory,
    alreadyPublishedToday:()=>false,
    collect:async()=>({candidates:[],attemptedSources:0,successfulSources:0}),
    request:async args=>isEditorial(args)?editorialReview:++count===1?JSON.stringify(topic):count===2?review(articles):JSON.stringify(generatedArticle)});
  assert.equal(scheduledProceeds.status,"draft_saved");

  let manualCount=0,manualRequested=false;
  const manualRun=await prepareDailyBlog({env,now:new Date("2026-09-11T21:00:00Z"),load:()=>articles,articlesDir:directory,
    alreadyPublishedToday:()=>true,
    collect:async()=>({candidates:[],attemptedSources:0,successfulSources:0}),
    request:async args=>{manualRequested=true;return isEditorial(args)?editorialReview:++manualCount===1?JSON.stringify(topic):manualCount===2?review(articles):JSON.stringify(generatedArticle);}});
  assert.equal(manualRun.status,"draft_saved");
  assert.equal(manualRequested,true);
});
test("Generated article is saved with compatible front matter and body",t=>{
  const directory=temporaryArticles(t),date="2026-09-12";
  const saved=saveArticleDraft({article:generatedArticle,topic,date,directory});
  const raw=fs.readFileSync(saved.filePath,"utf8");
  const parsed=require("../scripts/lib/articles").parseFrontmatter(raw);
  assert.deepEqual(parsed.data,{
    type:"column",category_label:topic.category,title:generatedArticle.title,date,
    image:"assets/images/blog-library/hero/hero-recruit-001.png",
    image_alt:"",image_role:"hero",image_category:"recruit",image_series:"recruit-interview",
    image_hash:require("../scripts/lib/image-library").imageHash(path.join(ROOT,"assets/images/blog-library/hero/hero-recruit-001.png")),
    image_selection:{themes:["recruit","welfare"],preferredTags:["採用","面談","職員","チーム"],preferredScenes:["採用面談"],excludedThemes:["ai","security","subsidy","seo"],allowTechnology:false},
    inline_image:"assets/images/blog-library/inline/inline-recruit-001.png",
    inline_image_alt:"採用活動を支えるイメージ",inline_image_category:"recruit",inline_image_series:"recruit",
    inline_image_hash:require("../scripts/lib/image-library").imageHash(path.join(ROOT,"assets/images/blog-library/inline/inline-recruit-001.png")),
    inline_image_selection:{themes:["recruit","welfare"],preferredTags:["採用","面談","職員","チーム"],preferredScenes:["採用面談"],excludedThemes:["ai","security","subsidy","seo"],allowTechnology:false},
    published:false,description:generatedArticle.description,slug:saved.slug,
    buhio:generatedArticle.buhio,emphasis:generatedArticle.emphasis
  });
  assert.equal(parsed.body.replace(/!\[[^\]]*\]\(assets\/images\/blog-library\/inline\/[^)\s]+\)\s*/g,"").trim(),generatedArticle.bodyMarkdown);
  assert.match(saved.slug,/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/);
  assert.equal(saved.slug,baseSlugFor(generatedArticle.title,date));
});
test("YAML serialization safely preserves special characters",()=>{
  const specialTopic={...topic,title:'福祉事業所の「採用: 改善」#入門'};
  const specialArticle={...generatedArticle,title:specialTopic.title,description:'説明: 「安全」#確認'};
  const slug=baseSlugFor(specialArticle.title,"2026-09-12");
  const built=buildArticleMarkdown({article:specialArticle,topic:specialTopic,date:"2026-09-12",slug});
  const parsed=require("../scripts/lib/articles").parseFrontmatter(built.markdown);
  assert.equal(parsed.data.title,specialArticle.title);assert.equal(parsed.data.description,specialArticle.description);
});
test("Duplicate slugs never overwrite an existing Markdown file",t=>{
  const directory=temporaryArticles(t),date="2026-09-12";
  const first=saveArticleDraft({article:generatedArticle,topic,date,directory});
  const original=fs.readFileSync(first.filePath,"utf8");
  const second=saveArticleDraft({article:generatedArticle,topic,date,directory});
  assert.equal(second.slug,first.slug+"-2");assert.notEqual(second.filePath,first.filePath);
  assert.equal(fs.readFileSync(first.filePath,"utf8"),original);
  assert.equal(fs.readdirSync(directory).filter(name=>name.endsWith(".md")).length,2);
});
test("Save failure keeps articlesCreated at zero and shouldPublish false",async()=>{
  const missingDirectory=path.join(os.tmpdir(),"missing-draft-directory-"+crypto.randomUUID());
  assert.throws(()=>saveArticleDraft({article:generatedArticle,topic,date:"2026-09-12",directory:missingDirectory}),
    {code:"ARTICLE_DIRECTORY_INVALID"});
  let requests=0,caught;
  try {
    await prepareDailyBlog({env,load:()=>articles,collect:async()=>{throw new Error("offline");},request:async args=>isEditorial(args)?editorialReview:++requests===1?JSON.stringify(topic):requests===2?review(articles):JSON.stringify(generatedArticle),
      save:()=>{throw new (require("../scripts/topic-selector").TopicError)("ARTICLE_SAVE_FAILED");}});
  } catch(error) { caught=error; }
  assert.equal(caught.code,"ARTICLE_SAVE_FAILED");
  assert.deepEqual(failureReport(caught),{status:"failed",error:"ARTICLE_SAVE_FAILED",articlesCreated:0,shouldPublish:false});
});
test("Daily result is written once outside the article tree for the commit step",t=>{
  const directory=temporaryArticles(t),resultFile=path.join(directory,"result.json");
  const result={status:"draft_saved",articlesCreated:1,shouldPublish:false};
  writeResultFile(result,resultFile);
  assert.deepEqual(JSON.parse(fs.readFileSync(resultFile,"utf8")),result);
  assert.throws(()=>writeResultFile(result,resultFile),{code:"DAILY_RESULT_SAVE_FAILED"});
});
test("Article JSON returns title, description and bodyMarkdown",async()=>{
  const requests=[];
  const result=await generateArticle({apiKey:"dummy",model:DEFAULT_GEMINI_MODEL,localDate:"2026-09-12",topic,request:async args=>{
    requests.push(args);return JSON.stringify(generatedArticle);
  }});
  assert.deepEqual(result,generatedArticle);assert.equal(requests.length,1);assert.deepEqual(requests[0].input.topic,topic);
  assert.equal(requests[0].input.outputRequirements.language,"ja");assert.equal(requests[0].model,DEFAULT_GEMINI_MODEL);
  assert.match(requests[0].instructions,/存在しない制度/);assert.match(requests[0].instructions,/一般論に留め/);
});
test("A video-kind source adds non-authoritative-commentary guidance and attaches the video via fileParts; other sources do neither",async()=>{
  const videoSources=[{title:"動画タイトル",url:"https://www.youtube.com/watch?v=abc",publishedAt:"2026-09-15T00:00:00.000Z",source:"精神保健福祉士うさぎ",summary:"配信者の説明",kind:"video"}];
  let videoInstructions,videoFileParts;
  const withVideo=await generateArticle({apiKey:"dummy",model:DEFAULT_GEMINI_MODEL,localDate:"2026-09-12",topic,sources:videoSources,
    request:async args=>{videoInstructions=args.instructions;videoFileParts=args.fileParts;return JSON.stringify(generatedArticle);}});
  assert.deepEqual(withVideo,generatedArticle);
  assert.match(videoInstructions,/個人の配信者・専門職による動画/);
  assert.deepEqual(videoFileParts,[{fileData:{fileUri:"https://www.youtube.com/watch?v=abc"}}]);
  const officialSources=[{title:"報酬改定資料",url:"https://www.mhlw.go.jp/a",publishedAt:"2026-09-15T00:00:00.000Z",source:"厚生労働省",summary:"公式資料"}];
  let officialInstructions,officialFileParts;
  await generateArticle({apiKey:"dummy",model:DEFAULT_GEMINI_MODEL,localDate:"2026-09-12",topic,sources:officialSources,
    request:async args=>{officialInstructions=args.instructions;officialFileParts=args.fileParts;return JSON.stringify(generatedArticle);}});
  assert.match(officialInstructions,/入力されたsourceInformationだけ/);
  assert.ok(!officialInstructions.includes("個人の配信者"));
  assert.deepEqual(officialFileParts,[]);
});
test("A video-kind source also asks for a company-voice reaction (福祉ITパートナーとして) to what the creator said, not just neutral commentary",async()=>{
  const videoSources=[{title:"動画タイトル",url:"https://www.youtube.com/watch?v=abc",publishedAt:"2026-09-15T00:00:00.000Z",source:"精神保健福祉士うさぎ",summary:"配信者の説明",kind:"video"}];
  let videoInstructions;
  await generateArticle({apiKey:"dummy",model:DEFAULT_GEMINI_MODEL,localDate:"2026-09-12",topic,sources:videoSources,
    request:async args=>{videoInstructions=args.instructions;return JSON.stringify(generatedArticle);}});
  assert.match(videoInstructions,/福祉ITパートナーとしても/);
  assert.match(videoInstructions,/当社として力になりたい姿勢/);
  const officialSources=[{title:"報酬改定資料",url:"https://www.mhlw.go.jp/a",publishedAt:"2026-09-15T00:00:00.000Z",source:"厚生労働省",summary:"公式資料"}];
  let officialInstructions;
  await generateArticle({apiKey:"dummy",model:DEFAULT_GEMINI_MODEL,localDate:"2026-09-12",topic,sources:officialSources,
    request:async args=>{officialInstructions=args.instructions;return JSON.stringify(generatedArticle);}});
  assert.ok(!officialInstructions.includes("福祉ITパートナーとしても"));
});
test("the video is attached only on the first generation attempt, never on style retries (avoids burning the free-tier token quota per attempt)",async()=>{
  const videoSources=[{title:"動画タイトル",url:"https://www.youtube.com/watch?v=abc",publishedAt:"2026-09-15T00:00:00.000Z",source:"精神保健福祉士うさぎ",summary:"配信者の説明",kind:"video"}];
  const duplicateHistory=[{slug:"old",title:"別の記事",headings:["応募する方が知りたい情報を整理する"],comment:"既存のコメント",summary:"既存の記事です"}];
  const seenFileParts=[];
  await assert.rejects(generateArticle({apiKey:"dummy",model:DEFAULT_GEMINI_MODEL,localDate:"2026-09-12",topic,sources:videoSources,
    recentArticleStyles:duplicateHistory,diagnosticLog:()=>{},request:async args=>{
      seenFileParts.push(args.fileParts);
      return JSON.stringify(generatedArticle);
    }}));
  assert.equal(seenFileParts.length,3);
  assert.deepEqual(seenFileParts[0],[{fileData:{fileUri:"https://www.youtube.com/watch?v=abc"}}]);
  assert.deepEqual(seenFileParts[1],[]);
  assert.deepEqual(seenFileParts[2],[]);
});
test("Article validation rejects empty body, malformed JSON, missing fields and changed title",()=>{
  assert.deepEqual(validateArticle(JSON.stringify(generatedArticle),topic),generatedArticle);
  for(const raw of ["not JSON",JSON.stringify({...generatedArticle,bodyMarkdown:""}),
    JSON.stringify({title:topic.title,bodyMarkdown:articleBody}),JSON.stringify({...generatedArticle,title:"別のタイトル"})]) {
    assert.throws(()=>validateArticle(raw,topic));
  }
});
test("Gemini failure stops article generation",async()=>{
  await assert.rejects(generateArticle({apiKey:"dummy",model:DEFAULT_GEMINI_MODEL,localDate:"2026-09-12",topic,
    request:async()=>{throw new (require("../scripts/topic-selector").TopicError)("GEMINI_HTTP_ERROR",{httpStatus:429,apiErrorStatus:"RESOURCE_EXHAUSTED",apiErrorCode:429,message:"Quota exceeded"});}}),
  {code:"GEMINI_HTTP_ERROR"});
});
test("5/6: malformed JSON, missing/extra fields, invalid categories and HTML rejected",()=>{
  for(const raw of ["not JSON","```json\n{}\n```","[]",JSON.stringify({title:"only title"}),JSON.stringify({...topic,extra:true}),JSON.stringify({...topic,category:"other"}),JSON.stringify({...topic,title:"<script>bad</script>"})])assert.throws(()=>validateTopic(raw,articles));
  assert.deepEqual(validateTopic(JSON.stringify(topic),articles),topic);
});
test("Duplicate titles and near titles rejected locally",()=>{
  for(const title of [articles[0].title,articles[0].title+"とは？"])assert.throws(()=>validateTopic(JSON.stringify({...topic,title}),articles),{code:"DUPLICATE_TOPIC"});
});
test("Semantically duplicate paraphrases rejected by independent review",async()=>{
  let count=0;
  await assert.rejects(selectTopic({apiKey:"dummy",model:DEFAULT_GEMINI_MODEL,load:()=>articles,request:async()=>++count%2===1?JSON.stringify({...topic,title:"入居相談を増やすウェブ上の募集案内",angle:"住まいの空き状況を案内する"}):JSON.stringify({comparisons:[{slug:"vacancy",duplicate:true,reason:"同じ空室案内の課題と解決策"}]})}),{code:"DUPLICATE_TOPIC"});
});
test("Incomplete/invalid semantic review fails closed",()=>{
  for(const raw of ["{}",review([]),review([{slug:"unknown"}]),JSON.stringify({comparisons:[{slug:"vacancy",duplicate:"false",reason:"reason"}]})])assert.throws(()=>validateReview(raw,articles));
  assert.throws(()=>validateReview(review([articles[0],articles[0]]),[articles[0],{...articles[0],slug:"other"}]));
});
// --- 2026-10-22: INCOMPLETE_DUPLICATE_REVIEW が、記事数の増加とともに定時実行を止めていた問題の回帰テスト ---
const manyArticles=n=>Array.from({length:n},(_,i)=>({slug:`archive-${String(i).padStart(3,"0")}`,title:`既存の記事${i}：別の課題を扱う`,category:"集客",summary:`要約${i}`,headings:[`見出し${i}`]}));
test("Duplicate review asks about the archive in chunks of at most 16 and covers every article exactly once, even for a model that cannot answer more than 20 rows at a time",async()=>{
  const archive=manyArticles(64),reviews=[];let selections=0;
  const result=await selectTopic({apiKey:"dummy",model:DEFAULT_GEMINI_MODEL,load:()=>archive,request:async args=>{
    if(!args.input.candidate){selections++;return JSON.stringify(topic);}
    reviews.push(args.input.existingArticles.map(a=>a.slug));
    assert.equal(args.input.expectedComparisons,args.input.existingArticles.length);
    // The production failure: a long answer that silently stops early. Anything past 20 rows is dropped.
    return review(args.input.existingArticles.slice(0,20));
  }});
  assert.deepEqual(result.topic,topic);assert.equal(selections,1);
  assert.deepEqual(reviews.map(r=>r.length),[16,16,16,16]);
  assert.deepEqual(reviews.flat(),archive.map(a=>a.slug),"every article is reviewed once, in order");
});
test("A whole-archive review of 64 articles by a model that stops after 20 rows is exactly what failed before (regression guard for the old single request)",()=>{
  const archive=manyArticles(64);
  assert.throws(()=>validateReview(review(archive.slice(0,20)),archive),{code:"INCOMPLETE_DUPLICATE_REVIEW"});
});
test("An incomplete chunk is retried on its own and the run continues; the other chunks are not asked again",async()=>{
  const archive=manyArticles(40),reviews=[];let dropped=false;
  await selectTopic({apiKey:"dummy",model:DEFAULT_GEMINI_MODEL,load:()=>archive,request:async args=>{
    if(!args.input.candidate)return JSON.stringify(topic);
    const rows=args.input.existingArticles;reviews.push(rows[0].slug);
    if(rows[0].slug==="archive-016"&&!dropped){dropped=true;return review(rows.slice(0,-1));}
    return review(rows);
  }});
  assert.deepEqual(reviews,["archive-000","archive-016","archive-016","archive-032"]);
});
test("A persistently incomplete review fails closed after a bounded number of requests, with a counts-only diagnostic",async()=>{
  const {TopicError}=require("../scripts/topic-selector");
  const archive=manyArticles(40);let calls=0;
  const error=await selectTopic({apiKey:"dummy",model:DEFAULT_GEMINI_MODEL,load:()=>archive,request:async args=>{
    calls++;
    return args.input.candidate?review(args.input.existingArticles.slice(0,-1)):JSON.stringify(topic);
  }}).then(()=>null,e=>e);
  assert.ok(error instanceof TopicError);assert.equal(error.code,"INCOMPLETE_DUPLICATE_REVIEW");
  assert.equal(calls,1+5,"one selection, then the first chunk once plus a retry budget of four");
  assert.match(error.diagnostic.message,/returned 15 of 16 comparisons/);
  const report=failureReport(error);
  assert.equal(report.error,"INCOMPLETE_DUPLICATE_REVIEW");assert.match(report.message,/15 of 16/);
  assert.ok(!JSON.stringify(report).includes("既存の記事"),"no article text in the failure report");
});
test("A duplicate verdict is final even inside an incomplete answer, so a retry can never overturn it; a malformed review is retried a bounded number of times, then fails",async()=>{
  const two=manyArticles(2);
  assert.throws(()=>validateReview(JSON.stringify({comparisons:[{slug:two[0].slug,duplicate:true,reason:"同じ課題と解決策"}]}),two),{code:"DUPLICATE_TOPIC"});
  assert.throws(()=>validateReview(review([two[0],two[0]]),two),{code:"INCOMPLETE_DUPLICATE_REVIEW"});
  let calls=0;
  await assert.rejects(selectTopic({apiKey:"dummy",model:DEFAULT_GEMINI_MODEL,load:()=>manyArticles(40),request:async args=>{
    // Complete rows, but one has an empty reason: malformed content, not an incomplete answer.
    calls++;return args.input.candidate?JSON.stringify({comparisons:args.input.existingArticles.map(a=>({slug:a.slug,duplicate:false,reason:""}))}):JSON.stringify(topic);
  },diagnosticLog:()=>{}}),{code:"INVALID_AI_FIELDS"});
  assert.equal(calls,8,"four attempts (one plus three retries), each a selection and a review");
});
test("The selection request names the latest ten articles by id only; their details are already in existingArticles",async()=>{
  const archive=manyArticles(20);let seen;
  await selectTopic({apiKey:"dummy",model:DEFAULT_GEMINI_MODEL,load:()=>archive,request:async args=>{
    if(args.input.candidate)return review(args.input.existingArticles);
    seen=args.input;return JSON.stringify(topic);
  }});
  assert.equal(seen.recentArticles.length,10);
  for(const item of seen.recentArticles)assert.deepEqual(Object.keys(item).sort(),["category","date","slug","title"]);
  assert.equal(seen.existingArticles.length,20);
});
function dailyArticleFiles(directory,date,count){
  for(let i=0;i<count;i++)fs.writeFileSync(path.join(directory,`campaign-${i}.md`),
    `---\ntype: column\ntitle: 記事${i}\ndate: "${date}"\nimage: assets/images/logo.png\npublished: true\nslug: campaign-${i}\n---\n\n本文${i}\n`);
}
test("Twelve articles dated 2026-10-22 block only the JST day 2026-10-22: the 06:17 JST run on 10-23 proceeds, a 09:17 JST backup on 10-22 is a no-op",async t=>{
  // Every scenario gets its own articles directory: a draft saved by one run is, correctly, "today's article" for the next.
  const run=async now=>{
    const directory=temporaryArticles(t);dailyArticleFiles(directory,"2026-10-22",12);let count=0;
    return prepareDailyBlog({env:{...env,DAILY_BLOG_EVENT_NAME:"schedule"},now:new Date(now),load:()=>articles,articlesDir:directory,
      collect:async()=>({candidates:[],attemptedSources:0,successfulSources:0}),
      request:async args=>isEditorial(args)?editorialReview:args.input.candidate?review(args.input.existingArticles):++count===1?JSON.stringify(topic):JSON.stringify(generatedArticle)});
  };
  const primary=await run("2026-10-22T21:17:00Z");              // 2026-10-23 06:17 JST
  assert.equal(primary.localDate,"2026-10-23");assert.equal(primary.status,"draft_saved");
  const delayedPrimary=await run("2026-10-22T23:50:00Z");       // GitHub delayed it: 2026-10-23 08:50 JST
  assert.equal(delayedPrimary.localDate,"2026-10-23");assert.equal(delayedPrimary.status,"draft_saved");
  const sameDay=await run("2026-10-22T00:17:00Z");              // 2026-10-22 09:17 JST: the date of the campaign articles
  assert.equal(sameDay.localDate,"2026-10-22");assert.equal(sameDay.status,"already_published_today");
  const lastSecond=await run("2026-10-22T14:59:59Z");           // 2026-10-22 23:59:59 JST
  assert.equal(lastSecond.status,"already_published_today");
  const midnight=await run("2026-10-22T15:00:00Z");             // 2026-10-23 00:00:00 JST
  assert.equal(midnight.localDate,"2026-10-23");assert.equal(midnight.status,"draft_saved");
});
test("After the 06:17 run saved today's draft, a later scheduled run the same JST day is a safe no-op (the backup behaviour)",async t=>{
  const directory=temporaryArticles(t);dailyArticleFiles(directory,"2026-10-22",12);let count=0;
  const options=now=>({env:{...env,DAILY_BLOG_EVENT_NAME:"schedule"},now:new Date(now),load:()=>articles,articlesDir:directory,
    collect:async()=>({candidates:[],attemptedSources:0,successfulSources:0}),
    request:async args=>isEditorial(args)?editorialReview:args.input.candidate?review(args.input.existingArticles):++count===1?JSON.stringify(topic):JSON.stringify(generatedArticle)});
  assert.equal((await prepareDailyBlog(options("2026-10-22T21:17:00Z"))).status,"draft_saved");
  assert.equal((await prepareDailyBlog(options("2026-10-23T00:17:00Z"))).status,"already_published_today");
});
test("Gemini request uses generateContent, API-key header and structured JSON",async()=>{
  const text=await requestGemini({apiKey:"dummy",model:DEFAULT_GEMINI_MODEL,instructions:"instructions",input:{articles},schema:topicSchema},async(url,options)=>{
    assert.equal(url,"https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent");
    assert.equal(options.headers["x-goog-api-key"],"dummy");assert.equal(options.headers.Authorization,undefined);
    const body=JSON.parse(options.body);
    assert.equal(body.systemInstruction.parts[0].text,"instructions");
    assert.deepEqual(JSON.parse(body.contents[0].parts[0].text),{articles});
    assert.equal(body.generationConfig.responseMimeType,"application/json");
    assert.deepEqual(body.generationConfig.responseJsonSchema,topicSchema);
    assert.equal(body.generationConfig.maxOutputTokens,8000);
    assert.ok(!options.body.includes("dummy"));assert.equal(options.redirect,"error");assert.ok(options.signal);
    return ok(JSON.stringify(topic));
  });assert.deepEqual(JSON.parse(text),topic);
});
test("fileParts (YouTube video understanding) are prepended before the text part; default stays text-only",async()=>{
  const videoPart={fileData:{fileUri:"https://www.youtube.com/watch?v=abc"}};
  const text=await requestGemini({apiKey:"dummy",model:DEFAULT_GEMINI_MODEL,instructions:"instructions",input:{articles},schema:topicSchema,fileParts:[videoPart]},async(url,options)=>{
    const body=JSON.parse(options.body);
    assert.deepEqual(body.contents[0].parts[0],videoPart);
    assert.deepEqual(JSON.parse(body.contents[0].parts[1].text),{articles});
    assert.equal(body.contents[0].parts.length,2);
    return ok(JSON.stringify(topic));
  });assert.deepEqual(JSON.parse(text),topic);
  await requestGemini({apiKey:"dummy",model:DEFAULT_GEMINI_MODEL,instructions:"instructions",input:{articles},schema:topicSchema},async(url,options)=>{
    assert.equal(JSON.parse(options.body).contents[0].parts.length,1);
    return ok(JSON.stringify(topic));
  });
});
test("Malformed responses, timeout and request failures are rejected without raw messages",async()=>{
  const args={apiKey:"secret-test-value",model:DEFAULT_GEMINI_MODEL,schema:topicSchema,input:{},instructions:"test"};
  const cases=[async()=>{throw new Error("secret-test-value");},async()=>{const e=new Error("secret-test-value");e.name="TimeoutError";throw e;},async()=>({ok:true,status:200,text:async()=>"not JSON"}),async()=>({ok:true,status:200,text:async()=>JSON.stringify({candidates:[]})})];
  for(const fetch of cases)await assert.rejects(requestGemini(args,fetch),e=>!e.message.includes("secret-test-value")&&!!e.code);
});
test("400/401/403/429 expose allowlisted Gemini diagnostics without secrets",async()=>{
  const apiKey="AIzaTestSecretValue123456789012345";
  const cases=[
    [400,"INVALID_ARGUMENT","Invalid request"],
    [401,"UNAUTHENTICATED",`Invalid API key: ${apiKey}`],
    [403,"PERMISSION_DENIED","x-goog-api-key is not permitted"],
    [429,"RESOURCE_EXHAUSTED","Quota exceeded"]
  ];
  for(const [status,apiStatus,message] of cases) {
    let caught;
    try {
      await requestGemini({apiKey,model:DEFAULT_GEMINI_MODEL,schema:topicSchema,input:{},instructions:"test"},async()=>({
        ok:false,status,text:async()=>JSON.stringify({error:{code:status,status:apiStatus,message},request:{"x-goog-api-key":apiKey}})
      }));
    } catch(error) { caught=error; }
    assert.equal(caught.code,"GEMINI_HTTP_ERROR");
    assert.deepEqual(Object.keys(caught.diagnostic),["httpStatus","apiErrorStatus","apiErrorCode","message"]);
    const report=JSON.stringify(failureReport(caught));
    assert.equal(JSON.parse(report).httpStatus,status);
    assert.equal(JSON.parse(report).apiErrorStatus,apiStatus);
    assert.equal(JSON.parse(report).apiErrorCode,status);
    assert.ok(JSON.parse(report).message);
    assert.ok(!report.includes(apiKey));
    assert.ok(!report.includes('"request"'));
  }
});
test("Abnormal finishReason and prompt blockReason are reported safely",async()=>{
  const args={apiKey:"secret-value",model:DEFAULT_GEMINI_MODEL,schema:topicSchema,input:{},instructions:"test"};
  await assert.rejects(requestGemini(args,async()=>({ok:true,status:200,text:async()=>JSON.stringify({candidates:[{finishReason:"MAX_TOKENS",content:{parts:[]}}]})})),error=>{
    const report=failureReport(error);return report.error==="GEMINI_FINISH_REASON"&&report.finishReason==="MAX_TOKENS"&&!JSON.stringify(report).includes("secret-value");
  });
  await assert.rejects(requestGemini(args,async()=>({ok:true,status:200,text:async()=>JSON.stringify({promptFeedback:{blockReason:"SAFETY"}})})),error=>{
    const report=failureReport(error);return report.error==="GEMINI_BLOCKED"&&report.blockReason==="SAFETY"&&!JSON.stringify(report).includes("secret-value");
  });
});
test("Existing articles and public files are unchanged when a draft is tested in a temporary directory",async t=>{
  const directory=temporaryArticles(t);
  const files=cp.execFileSync("git",["ls-files","-z"],{cwd:ROOT,encoding:"utf8"}).split("\0").filter(Boolean);
  const hashes=()=>files.map(f=>crypto.createHash("sha256").update(fs.readFileSync(path.join(ROOT,f))).digest("hex"));
  const status=()=>cp.execFileSync("git",["status","--porcelain","--untracked-files=all"],{cwd:ROOT,encoding:"utf8"});
  const before=hashes(),beforeStatus=status();let count=0;
  const result=await prepareDailyBlog({env,articlesDir:directory,collect:async()=>({candidates:[]}),request:async args=>isEditorial(args)?editorialReview:args.input.candidate?review(args.input.existingArticles):++count===1?JSON.stringify(topic):JSON.stringify(generatedArticle)});
  assert.equal(result.articlesCreated,1);assert.equal(result.shouldPublish,false);
  assert.deepEqual(hashes(),before);assert.equal(status(),beforeStatus);
});

test("Duplicate first choice is reselected and daily blog saves exactly one draft",async t=>{
  const directory=temporaryArticles(t), selections=[];
  const rejected={...topic,title:articles[0].title};
  const result=await prepareDailyBlog({env,articlesDir:directory,load:()=>articles,
    collect:async()=>({candidates:[]}),request:async args=>{
      if(args.schema===topicSchema) {
        selections.push(args);
        return JSON.stringify(selections.length===1?rejected:topic);
      }
      if(isEditorial(args))return editorialReview;
      if(args.input.candidate)return review(articles);
      assert.deepEqual(args.input.topic,topic);
      return JSON.stringify(generatedArticle);
    }});
  assert.equal(selections.length,2);
  assert.deepEqual(selections[1].input.rejectedTopics,[Object.fromEntries(['title','category','keyword','angle'].map(k=>[k,rejected[k]]))]);
  assert.match(selections[1].instructions,/実質的に異なるテーマ/);
  assert.match(selections[1].instructions,/カテゴリや解決策も可能なら変え/);
  assert.equal(result.status,'draft_saved');assert.equal(result.articlesCreated,1);
  assert.equal(fs.readdirSync(directory).length,1);
  assert.equal(require('../scripts/lib/articles').parseFrontmatter(fs.readFileSync(result.draft.filePath,'utf8')).data.published,false);
});

const videoCandidates=n=>Array.from({length:n},(_,i)=>({url:`https://www.youtube.com/watch?v=video${String(i+1).padStart(6,"0")}`,title:`情報${i+1}`}));
test("Video-based topics skip the semantic duplicate review: a topic overlapping an existing article is accepted without any review request",async()=>{
  const latestInfo=videoCandidates(4);
  let reviews=0;
  const overlapping={...topic,title:articles[0].title+"（動画で紹介された考え方）",sourceUrls:[latestInfo[0].url],importance:"standard"};
  const result=await selectTopic({apiKey:'dummy',load:()=>articles,latestInfo,diagnosticLog:()=>{},request:async args=>{
    if(args.input.candidate){reviews++;return review(articles);}
    return JSON.stringify(overlapping);
  }});
  assert.equal(reviews,0);
  assert.equal(result.contentMode,'latest_info');
  assert.deepEqual(result.sources.map(source=>source.url),[latestInfo[0].url]);
});

test("Only an identical title is refused for a video topic; the refused video leaves the list, and after three video attempts the rest are evergreen (which still get the full review)",async()=>{
  const latestInfo=videoCandidates(8);
  const selections=[];let reviews=0;
  const result=await selectTopic({apiKey:'dummy',load:()=>articles,latestInfo,diagnosticLog:()=>{},request:async args=>{
    if(args.input.candidate){reviews++;return review(articles);}
    selections.push(args);
    return JSON.stringify(args.schema===topicSchema?topic:{...topic,title:articles[0].title,sourceUrls:[args.input.latestInformationCandidates[0].url],importance:"standard"});
  }});
  assert.equal(selections.length,4);
  assert.deepEqual(selections.slice(0,3).map(args=>args.input.latestInformationCandidates.length),[8,7,6]);
  assert.equal(selections[1].input.latestInformationCandidates.some(c=>c.url===latestInfo[0].url),false);
  assert.equal(selections[3].schema,topicSchema);
  assert.equal(selections[3].input.latestInformationCandidates,undefined);
  assert.equal(selections[3].input.rejectedTopics.length,3);
  assert.equal(reviews,1,"only the evergreen topic is reviewed");
  assert.equal(result.contentMode,'evergreen');assert.deepEqual(result.sources,[]);
});

test("Evergreen reselection still applies the semantic duplicate review with its ambiguity rule",async()=>{
  const reviews=[];
  await selectTopic({apiKey:'dummy',load:()=>articles,diagnosticLog:()=>{},request:async args=>{
    if(args.input.candidate){
      reviews.push(args);
      return JSON.stringify({comparisons:articles.map(a=>({slug:a.slug,duplicate:reviews.length<2,reason:'実質的な問いと解決策を比較'}))});
    }
    return JSON.stringify({...topic,angle:`切り口${reviews.length}`});
  }});
  assert.equal(reviews.length,2);
  for(const args of reviews) {
    assert.deepEqual(args.input.existingArticles,articles);
    assert.match(args.instructions,/判断が曖昧な場合もtrue/);
    assert.match(args.instructions,/既存記事を1件も省略せず/);
  }
});

test("Five duplicate choices fail safely before generation or saving",async()=>{
  let choices=0,saves=0,generations=0;
  await assert.rejects(prepareDailyBlog({env,load:()=>articles,collect:async()=>({candidates:[]}),
    request:async()=>{choices++;return JSON.stringify({...topic,title:articles[0].title});},
    articleRequest:async()=>{generations++;},save:()=>{saves++;}}),{code:'DUPLICATE_TOPIC'});
  assert.equal(choices,5);assert.equal(generations,0);assert.equal(saves,0);
});

test("API/auth errors are never retried; a malformed JSON/fields answer is retried up to three more times",async()=>{
  const {TopicError}=require('../scripts/topic-selector');
  for(const atReview of [false,true])for(const kind of ['auth','json','fields']) {
    let calls=0;
    await assert.rejects(selectTopic({apiKey:'dummy',load:()=>articles,diagnosticLog:()=>{},request:async()=>{
      calls++;
      if(atReview&&calls%2===1)return JSON.stringify(topic);
      if(kind==='auth')throw new TopicError('GEMINI_HTTP_ERROR',{httpStatus:401});
      return kind==='json'?'not JSON':'{}';
    }}),{code:kind==='auth'?'GEMINI_HTTP_ERROR':kind==='json'?'INVALID_AI_JSON':'INVALID_AI_FIELDS'});
    const perAttempt=atReview?2:1;
    assert.equal(calls,kind==='auth'?perAttempt:perAttempt*4);
  }
});

test("Source URLs are matched by video id across URL spellings, unknown ones are dropped, and a persistently unusable source falls back to an evergreen topic",async()=>{
  const {normalizeSourceUrl,validateLatestTopic}=require('../scripts/topic-selector');
  for(const url of ["https://www.youtube.com/watch?v=abcDEF12345","https://youtube.com/watch?v=abcDEF12345&t=3s","https://m.youtube.com/watch?v=abcDEF12345",
    "https://youtu.be/abcDEF12345","https://www.youtube.com/shorts/abcDEF12345","https://www.youtube.com/embed/abcDEF12345"," abcDEF12345 "])
    assert.equal(normalizeSourceUrl(url),"youtube:abcDEF12345",url);
  assert.equal(normalizeSourceUrl("https://www.mhlw.go.jp/a"),"https://www.mhlw.go.jp/a");
  const latestInfo=[1,2,3].map(n=>({url:`https://www.youtube.com/shorts/video${String(n).padStart(6,"0")}`,title:`情報${n}`}));
  const mixed=validateLatestTopic(JSON.stringify({...topic,importance:"standard",
    sourceUrls:["https://youtu.be/video000001","https://www.youtube.com/watch?v=video000001","https://example.com/made-up"]}),articles,latestInfo);
  assert.deepEqual(mixed.sourceUrls,[latestInfo[0].url]);
  assert.throws(()=>validateLatestTopic(JSON.stringify({...topic,importance:"standard",sourceUrls:["https://example.com/made-up"]}),articles,latestInfo),
    error=>error.code==="INVALID_AI_SOURCE"&&/made-up/.test(error.diagnostic.message));
  let timelyCalls=0;
  const result=await selectTopic({apiKey:'dummy',load:()=>articles,latestInfo,diagnosticLog:()=>{},request:async args=>{
    if(args.input.candidate)return review(articles);
    if(args.schema!==topicSchema){timelyCalls++;return JSON.stringify({...topic,importance:"standard",sourceUrls:["https://example.com/made-up"]});}
    return JSON.stringify(topic);
  }});
  assert.equal(timelyCalls,4,"one attempt plus three retries before giving up on video candidates");
  assert.equal(result.contentMode,'evergreen');
});
test("An unusable generated article (e.g. a changed title) is regenerated instead of ending the day; API errors are not retried",async t=>{
  const directory=temporaryArticles(t);
  const flow=articleRequest=>{
    let topicCalls=0;
    return prepareDailyBlog({env,now:new Date("2026-09-11T21:00:00Z"),load:()=>articles,articlesDir:directory,
      collect:async()=>({candidates:[],attemptedSources:0,successfulSources:0}),
      request:async()=>++topicCalls===1?JSON.stringify(topic):review(articles),articleRequest});
  };
  let articleCalls=0;
  const result=await flow(async args=>{
    if(isEditorial(args))return editorialReview;
    return JSON.stringify(++articleCalls===1?{...generatedArticle,title:"別のタイトル"}:generatedArticle);
  });
  assert.equal(result.status,"draft_saved");assert.equal(articleCalls,2);
  const {TopicError}=require("../scripts/topic-selector");
  let apiCalls=0;
  await assert.rejects(flow(async()=>{apiCalls++;throw new TopicError("GEMINI_HTTP_ERROR",{httpStatus:403});}),{code:"GEMINI_HTTP_ERROR"});
  assert.equal(apiCalls,1);
  let always=0;
  await assert.rejects(flow(async args=>{always++;return isEditorial(args)?editorialReview:JSON.stringify({...generatedArticle,title:"別のタイトル"});}),{code:"ARTICLE_TITLE_MISMATCH"});
  assert.equal(always,3,"three attempts in total, then it stops");
});

test("A failed live fetch is retried up to three times, stops early once every feed succeeds, and gives up after two total failures in a row",async t=>{
  const directory=temporaryArticles(t);
  const run=async results=>{
    const calls=[],sleeps=[];let i=0;
    await prepareDailyBlog({env,now:new Date("2026-09-11T21:00:00Z"),load:()=>articles,articlesDir:directory,loadCache:()=>[],
      sleep:async ms=>{sleeps.push(ms);},
      collect:async args=>{calls.push(args);const r=results[Math.min(i++,results.length-1)];if(r instanceof Error)throw r;return {candidates:[],...r};},
      request:async()=>JSON.stringify(topic)}).catch(()=>{});
    return {calls:calls.length,sleeps:sleeps.length,sortBy:calls[0].sortBy};
  };
  const allOk=await run([{attemptedSources:4,successfulSources:4}]);
  assert.deepEqual(allOk,{calls:1,sleeps:0,sortBy:"recent"});
  const partialThenOk=await run([{attemptedSources:4,successfulSources:3},{attemptedSources:4,successfulSources:4}]);
  assert.equal(partialThenOk.calls,2);
  const blocked=await run([{attemptedSources:4,successfulSources:0}]);
  assert.equal(blocked.calls,2,"two straight total failures: blocked today, stop trying");
  const flaky=await run([{attemptedSources:4,successfulSources:0},{attemptedSources:4,successfulSources:2},{attemptedSources:4,successfulSources:3}]);
  assert.equal(flaky.calls,3,"a partial success resets the failure streak, but attempts are capped at three");
  const threw=await run([new Error("network"),new Error("network"),new Error("network")]);
  assert.equal(threw.calls,1,"collect itself never throws in practice; an exception ends collection and the run falls back as before");
  const noLive=await run([{attemptedSources:0,successfulSources:0}]);
  assert.equal(noLive.calls,1,"cache-only (nothing live to fetch) is never retried");
});

test("The best live result across attempts is the one used",async t=>{
  const directory=temporaryArticles(t);
  const mk=n=>({title:"福祉の動画"+n,url:"https://www.youtube.com/watch?v=best"+String(n).padStart(7,"0"),publishedAt:"2026-09-11T00:00:00.000Z",source:"c"+n,summary:"福祉",kind:"video"});
  const results=[{candidates:[mk(1)],attemptedSources:4,successfulSources:2},{candidates:[mk(1),mk(2),mk(3)],attemptedSources:4,successfulSources:4}];
  let i=0,seenCandidates;
  const result=await prepareDailyBlog({env,now:new Date("2026-09-11T21:00:00Z"),load:()=>articles,articlesDir:directory,loadCache:()=>[],sleep:async()=>{},
    collect:async()=>results[Math.min(i++,1)],
    request:async args=>{if(args.input&&args.input.latestInformationCandidates)seenCandidates=args.input.latestInformationCandidates;return JSON.stringify(topic);}}).catch(()=>null);
  assert.equal(i,2);
  assert.equal(seenCandidates.length,3);
});

test("Backfill: a manual run can date an evergreen article in the past; the cron can never, and invalid or non-past dates fail",async t=>{
  const directory=temporaryArticles(t);
  const base={now:new Date("2026-11-08T03:00:00Z"),load:()=>articles,articlesDir:directory,loadCache:()=>[{title:"動画",url:"https://www.youtube.com/watch?v=cached00001",publishedAt:"2026-11-07T00:00:00.000Z",source:"x",summary:"福祉",kind:"video"}]};
  let collectArgs=0,topicSchemaSeen=[];
  const run=(extraEnv,overrides={})=>{
    let n=0;collectArgs=0;
    return prepareDailyBlog({env:{...env,...extraEnv},...base,
      collect:async()=>{collectArgs++;return {candidates:[],attemptedSources:0,successfulSources:0};},
      request:async args=>isEditorial(args)?editorialReview:(topicSchemaSeen.push(args.schema),++n===1?JSON.stringify(topic):n===2?review(articles):JSON.stringify(generatedArticle)),
      ...overrides});
  };
  const past=await run({DAILY_BLOG_EVENT_NAME:"workflow_dispatch",DAILY_BLOG_TARGET_DATE:"2025-10-12",DAILY_BLOG_FORCE_EVERGREEN:"true"});
  assert.equal(past.localDate,"2025-10-12");
  assert.match(past.draft.slug,/^article-2025-10-12-/);
  assert.equal(past.contentMode,"evergreen");
  assert.deepEqual(past.sources,[]);
  assert.equal(past.latestInformation.candidateCount,0);
  const cron=await run({DAILY_BLOG_EVENT_NAME:"schedule",DAILY_BLOG_TARGET_DATE:"2025-10-12",DAILY_BLOG_FORCE_EVERGREEN:"true"},{alreadyPublishedToday:()=>false});
  assert.equal(cron.localDate,"2026-11-08","the schedule ignores a target date");
  for(const bad of ["2025-13-40","abc","2026-11-08","2027-01-01","2025-1-5"])
    await assert.rejects(run({DAILY_BLOG_EVENT_NAME:"workflow_dispatch",DAILY_BLOG_TARGET_DATE:bad,DAILY_BLOG_FORCE_EVERGREEN:"true"}),{code:"INVALID_TARGET_DATE"},bad);
  // Without the evergreen flag a manual run still collects video candidates as usual.
  await run({DAILY_BLOG_EVENT_NAME:"workflow_dispatch",DAILY_BLOG_TARGET_DATE:"2025-10-26"});
  assert.equal(collectArgs,1);
});

test("Backfill: a past-dated article avoids the images of the articles just before it on the timeline, not those of the newest ones",t=>{
  const imageLibrary=require("../scripts/lib/image-library");
  const {articleImage}=require("../scripts/article-writer");
  const candidates=imageLibrary.discoverImages({root:ROOT,kind:"hero"}).filter(c=>c.category==="welfare");
  assert.ok(candidates.length>3);
  const history=candidates.slice(0,3).map((c,i)=>({image:c.path,hash:c.hash,category:c.category,series:c.series,article:"a"+i,date:["2026-11-07","2025-10-10","2025-10-01"][i]}));
  const asOf=articleImage("福祉事業所の広報",{kind:"hero",history,asOfDate:"2025-10-12",content:{title:"福祉",body:"福祉"}});
  assert.notEqual(asOf.hash,history[1].hash,"avoids the article dated just before it");
  assert.notEqual(asOf.hash,history[2].hash);
  const unscoped=articleImage("福祉事業所の広報",{kind:"hero",history,content:{title:"福祉",body:"福祉"}});
  assert.ok(unscoped.hash);
});

test("Backfill: a past-dated hero also differs in series and scene from the article just AFTER it on the timeline",t=>{
  const imageLibrary=require("../scripts/lib/image-library");
  const {articleImage}=require("../scripts/article-writer");
  const candidates=imageLibrary.discoverImages({root:ROOT,kind:"hero"}).filter(c=>c.category==="welfare");
  const next=candidates[0];
  const history=[{image:next.path,hash:next.hash,category:next.category,series:next.series,article:"later",date:"2026-09-12"}];
  for(const asOf of ["2025-12-12","2026-01-12","2026-03-12"]){
    const picked=articleImage("福祉事業所の広報",{kind:"hero",history,asOfDate:asOf,content:{title:"福祉",body:"福祉"}});
    assert.notEqual(picked.series,next.series,asOf);
    assert.notEqual(imageLibrary.discoverImages({root:ROOT,kind:"hero"}).find(c=>c.path===picked.image).scene,next.scene,asOf);
  }
});
