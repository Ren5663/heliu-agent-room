// Self-contained, script-free walkthrough. Only approved fixture images may enter.
import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const steps=[
  ['proof','每条要求如何验收','看板 → 验收','手册已交付，手机排版还没有实测。展开第二条要求，查看对应的文件版本与复核人。','逐条登记实测结果。文件和要求变化时，先核对证据是否仍有效。'],
  ['local','只等受影响的步骤','看板 → 等你决定','封面标题还在等你选读者。独立的附录已经可以先写完。','先看影响范围。若涉及全局权限或总预算，需要整个协作空间一起等。'],
  ['decision','在一处做决定','工作台 → 等你决定','这里优先展示风险较高或会挡住较多步骤的决定。先核对分工，也可以稍后再处理。','手机查看、电脑答复。过期决定不能从旧设备再次批准。'],
  ['duplicates','识别重复交办','你的助理 → 发送需求','同一目标再次提交时，先看相似任务、附件变化和之前的轮次。','可以跟进现有工作，也可以明确单独执行。明确要两套候选可以选择对比方案。'],
  ['receipts','核对派工和交件','看板 → 分工记录','顺着任务编号，查看负责人接手、交件和独立复核的顺序。','若交付消息没有到达，先核对回执，避免重派同一张任务卡。'],
  ['digest','回来先看进展','工作台 → 进展简报','这里汇总离开期间的交付、待答和异常。点一条记录可以回到现场。','也可以直接给你的助理发「进展简报」。生成简报不调用模型。'],
  ['memory','只记住合适的约定','工作台 → 项目记忆','保存一条经你确认的约定。选个人、项目或仅限本轮，还可以设到期时间。','成员只能提出建议。回看来源、修改或移除都由你决定。'],
  ['aside','只问一句','群聊 → 更多操作 → 只读提问','问清排序理由，先不改变任务。只读提问使用一次独立模型调用。','若决定采纳，再转为需求。要紧急禁止改动，请到看板设置保护范围。'],
  ['annotations','把修改意见放回原文','看板 → 批注','选中出行清单的一行，再给截图和 PDF 加上意见。核对版本，三条批注一次交给负责人。','截图可以框选区域，PDF 填页码。原始媒体留在设备上。'],
  ['routing','分配共享额度','工作台 → 额度与备用模型','多个会话共用同一额度时，可以把它们放到同一组，限制并发，留出复核回合。','收到限额信号后进入冷却。只有明确授权的备用服务才会接收工作。'],
  ['handover','核对交接内容','看板 → 分工记录 → 交接记录','临时更换负责人后，查看当时文件、未决问题、已知失败与下一步。','重要结论可回到原文核查，交接摘要不作为验收证据。'],
  ['thread','把问题交给具体会话','群聊 → 引用提问','两名成员都是 Codex。引用其中一人的原文，再在收件人里选择另一位。','发送后只唤醒所选会话。按任务过滤话题可以回看相应讨论。'],
  ['original','从结论回到出处','工作台 → 搜索所有协作空间','用「充电器」找到出行准备的具体条目。可限定项目、协作空间和内容类型。','核对轮次、版本和上下文，再沿用历史决定。'],
  ['recovery','保留草稿并核对送达','工作台 → 通知与草稿','个人设备可以选择加密保存。切回应用时先看原草稿和收件人。','同一主机和配对下可恢复最近 72 小时的草稿。不会自动重发或审批。'],
  ['workflow','保存常做的工作','工作台 → 常用流程','将行前准备存成流程，用 {{目的地}} 作变量，下次直接替换。','团队、步骤和预算可以复用。新任务不带旧文件或发布授权。'],
  ['project-edit','按总目标分组协作','协作设置 → 任务安排 → 多个协作空间','为资料整理和路线手册组分配独立目标，列出各组能接收的输入。','你的助理可以先出草案。你确认后才开始，文件依赖会记录具体版本。'],
  ['scoped','一台设备只看一个项目','本机 → 共享给手机 → 项目权限','给一台设备授予查看和评论权限。它可以提出建议，无法从评论直接派工。','下载、审批和调整负责人单独授权。撤销后，已经保存的副本无法收回。'],
  ['accounts','登录由本人处理','工作台 → 登录与会话','检查运行主机上每个 CLI 的状态。到官方流程完成登录，再回来重新检测。','不要把密码、令牌或验证码发进群聊。确认要恢复的工作后再重试。'],
  ['comparison-full','从同一起点选方案','协作设置 → 任务安排 → 对比方案','时间顺序和按目的地分组各做一版。检查相同标准下的复核、测试和消耗。','选择其中一套作为后续工作的起点，保留其他候选供回看。'],
  ['peer','让另一台主机只读复核','工作台 → 跨主机检查','用单次授权码确认接收主机和模型，再选必要的文件。手机可以管理这次检查。','只做文本复核。设备掉线后先核对回执，不冒充真机运行或签名。'],
  ['publish','交付以后跟进发布','工作台 → 发布跟进','示例 PR 已合并，但本次构建失败。当前没有可确认的新安装包。','按提交核对各阶段。只读查询公开元数据，修复另行确认，不会自动上线。']
]
const english=[
  ['proof','Check each requirement','Board → Verify','The guide is ready. Its mobile layout still needs a manual check. Expand the second requirement to see the file version and reviewer.','Record each result. If the file or requirement changes, check the evidence again.'],
  ['local','Keep independent work moving','Board → Needs a decision','The cover needs your choice of audience. The appendix can be written independently.','Check which tasks are affected. A decision about global permissions or the total budget may hold up the entire space.'],
  ['decision','Make decisions in one place','Workspace tools → Needs a decision','Items with more risk or more dependent tasks appear first. Read the proposed assignments before you decide.','Read on your phone and reply on your computer. An old screen cannot approve a decision that has expired.'],
  ['duplicates','Spot a repeated request','Your assistant → Send','When a new request resembles earlier work, compare the tasks, attachments and previous rounds.','Follow up on the original or start a separate task. Choose Compare options when you want two independent versions.'],
  ['receipts','Follow a single assignment','Board → Assignment history','Follow the task ID from the initial assignment to submission, review and delivery.','If a message seems missing, check its receipt before assigning the same task again.'],
  ['digest','Catch up after a break','Workspace tools → Progress brief','Review recent deliveries, unanswered questions and problems. Open an item to return to the conversation.','You can also ask your assistant for a progress brief. Summarizing recorded activity uses no model calls.'],
  ['memory','Choose what to remember','Workspace tools → Project memory','Confirm a rule for your account, this project or just this round. Add an expiry date when useful.','Agents can suggest rules. You decide whether to keep, edit or delete them and can revisit the source.'],
  ['aside','Ask without changing the plan','Chat → More actions → Read-only question','Ask why the checklist is in a particular order. A read-only question uses a separate model call.','Turn the answer into a request if you agree. To prevent edits immediately, protect files on the board.'],
  ['annotations','Attach notes to the work','Board → Notes','Mark a line in the checklist, annotate a screenshot and reference a PDF page. Confirm the version and send the three notes together.','Select an area in an image or enter a page number. The original media stays on your device.'],
  ['routing','Manage shared quotas','Workspace tools → Quota and fallback models','Group sessions sharing one quota. Limit concurrent tasks and reserve enough turns for review.','A rate limit starts a cooldown. Only an explicitly authorized fallback provider may receive work.'],
  ['handover','Review a handoff','Board → Assignment history → Handoff history','When the lead changes, check the current files, open questions, known failures and next step.','Follow the links to the original messages. A handoff summary alone cannot satisfy a requirement.'],
  ['thread','Choose the session to ask','Chat → Quote and ask','Both members use Codex. Quote one member and select the other as the recipient.','Only the selected session receives the question. Filter by task to return to this discussion later.'],
  ['original','Find the original decision','Workspace tools → Search all spaces','Search the travel project for the charger. The sample document is in Chinese, so the search uses its original wording.','Narrow the results by project, space or type. Check the round, version and context before reusing a conclusion.'],
  ['recovery','Recover an unsent draft','Workspace tools → Notifications and drafts','Opt into encrypted drafts on a personal device. Reopen the app and check your text and the recipient.','The same pairing and host can recover drafts from the past 72 hours. Nothing is resent or approved automatically.'],
  ['workflow','Save a repeatable task','Workspace tools → Saved workflows','Save trip preparation as a workflow. Add a variable like {{destination}} to fill in on the next trip.','Reuse the team, steps and budget. A new task leaves previous files and publishing permissions behind.'],
  ['project-edit','Divide a larger goal','Collaboration settings → Task structure → Multiple spaces','Give the research and itinerary teams separate goals and specify what each can receive.','Review the draft from your assistant. Work begins after confirmation. File dependencies retain their exact versions.'],
  ['scoped','Limit access to one project','Share with phone → Project permissions','Give one device permission to view and comment. Its suggestions cannot start work directly.','Downloads, approvals and lead changes need separate permission. Revoking access cannot remove copies already saved.'],
  ['accounts','Sign in on the host','Workspace tools → Sign-in and sessions','Check each CLI on the host. Complete the official sign-in process, then check again.','Keep passwords, tokens and verification codes out of chat. Confirm which work to resume before retrying.'],
  ['comparison-full','Compare two approaches','Collaboration settings → Task structure → Compare options','Compare a chronological guide with one grouped by destination. Review tests, feedback and usage under the same criteria.','Continue with your preferred version. Other candidates remain available for reference.'],
  ['peer','Request a second review','Workspace tools → Cross-host review','Confirm the receiving host and model with a one-time code. Select only the files needed for review.','This is a text review. If a device disconnects, check the receipt first. Device tests and signing remain separate.'],
  ['publish','Track a release','Workspace tools → Release tracking','The example pull request was merged, but its build failed. No new installer is confirmed.','Check each stage against its commit. This feature reads public metadata. Repair and publication need separate actions.']
]
assert.deepEqual(english.map(s=>s[0]),steps.map(s=>s[0]))
const group=['交办与验收','回顾与补充','会话和上下文','跨组协作','交付后的工作']
const ranges=[0,5,9,14,19,21]
const version=JSON.parse(readFileSync('package.json')).version
assert.equal(steps.length,21)
assert(new Set(steps.map(r=>r[0])).size===steps.length)
const number=i=>String(i+1).padStart(2,'0')
const render=(file,label,en)=>{
  assert(/^[a-z-]+$/.test(file))
  const buf=readFileSync('.tmp/screens/'+(en?'en-':'')+'studio-'+file+'.png')
  assert.equal(buf.readUInt32BE(0),0x89504e47)
  const width=buf.readUInt32BE(16),height=buf.readUInt32BE(20)
  return '<img width="'+width+'" height="'+height+'" src="data:image/png;base64,'+buf.toString('base64')+'" alt="'+label+'">'
}
function chapter(en){
  const rows=en?english:steps
  const t=(zh,translation)=>en?translation:zh
  const home=t('home','english')
  const id=i=>(en?'en':'s')+number(i)
  const switcher=i=>`<a class="language" lang="${en?'zh-CN':'en'}" href="#${i<0?t('english','home'):t('en','s')+number(i)}">${t('English','简体中文')}</a>`
  const pages=rows.map(([file,title,path,first,last],i)=>{
    const previous=i?id(i-1):home
    const next=i+1<rows.length?id(i+1):home
    return `<section class="step" id="${id(i)}" lang="${en?'en':'zh-CN'}" tabindex="-1">
    <header><a href="#${home}">${t('合流','Heliu')} <span>${t('工作台导览','Tour')}</span></a><span>${number(i)} / 21</span>${switcher(i)}</header>
    <div class="case">
      <div class="copy">
        <b>${path}</b><h1>${title}</h1><p>${first}</p><p>${last}</p>
        <nav><a href="#${previous}">${i?t('上一项','Previous'):t('目录','Contents')}</a><a class="main" href="#${next}">${i===20?t('回到目录','Contents'):t('下一项','Next')}<span aria-hidden="true">→</span></a></nav>
      </div>
      <figure>${render(file,title+t('的示例界面',' · Sample screen'),en)}<figcaption>${t('隔离测试界面 · 模拟数据','Test screen · Sample data')}</figcaption></figure>
    </div>
  </section>`
  }).join('')
  const titles=en?['Assignments and checks','Feedback and context','Sessions and history','Working across teams','After delivery']:group
  const index=titles.map((g,j)=>`<div><h2>${g}</h2>${rows.slice(ranges[j],ranges[j+1]).map(([,title],k)=>`<a href="#${id(k+ranges[j])}"><span>${number(k+ranges[j])}</span>${title}</a>`).join('')}</div>`).join('')
  return `<section class="start" id="${home}" lang="${en?'en':'zh-CN'}" tabindex="-1">
  <header><strong>${t('合流','Heliu')}</strong><span>${t('工作台导览','Tour')} · v${version}</span>${switcher(-1)}</header>
  <div class="intro"><h1>${t('从一句需求到一份交付','From request to delivery')}</h1>
  <p>${t('跟着一份旅行手册，了解怎样分工、补充意见、核对成果和选择方案。共 21 项，可以按需跳读。画面使用测试数据，离线浏览不会连接主机或调用模型。','Follow a travel guide through 21 examples. Switch languages on any page. The original sample messages and files are in Chinese. This offline tour uses no host or model calls.')}</p>
  <a class="main" href="#${id(0)}">${t('开始浏览','Start tour')} <span aria-hidden="true">→</span></a></div>
  <div class="index">${index}</div></section>${pages}`
}
const result=`<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'">
<title>合流 · 工作台导览</title><style>
*{box-sizing:border-box}html{scrollbar-gutter:stable;color-scheme:light dark;--ink:#302643;--muted:#514260;--line:#e3ddee;--accent:#64428e;--paper:#fff;--bg:#f2eff9}
body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.7 system-ui,"Microsoft YaHei",sans-serif}
a{color:inherit;text-decoration:none;min-height:44px;display:inline-flex;align-items:center;gap:12px}
a:hover{text-decoration:underline}a:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
main{max-width:1200px;margin:auto;padding:0 clamp(18px,4vw,60px) 28px}
header{display:flex;justify-content:space-between;align-items:center;min-height:74px;border-bottom:1px solid var(--line);font-size:20px;font-weight:650}
header span,small,figcaption{font-weight:400;color:var(--muted);font-size:14px}
h1{font-size:clamp(28px,3.4vw,46px);line-height:1.25;letter-spacing:-.03em;margin:14px 0 18px;text-wrap:balance}
h2{font-size:17px;line-height:1.5;margin:0 0 8px}p{color:var(--muted);margin:0 0 14px;text-wrap:pretty}
section{display:none;outline:none}section:target,main:not(:has(section:target)) #home{display:block}
.language{font-size:14px;font-weight:600;color:var(--accent)}
[lang=en] .intro{max-width:730px}
[lang=en] .index a{line-height:1.4}
[lang=en] header{gap:8px}
@media(max-width:400px){header{font-size:16px}header a{gap:6px}header span,.language{font-size:13px}}
.intro{max-width:660px;padding:clamp(18px,4vw,54px) 0 32px}
.main{display:inline-flex;gap:20px;padding:11px 22px;border-radius:10px;background:var(--accent);color:var(--paper);font-weight:600}
nav{display:flex;gap:26px;align-items:center;margin-top:26px}
.index{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,258px),1fr));gap:30px 42px}
.index>div{border-top:1px solid var(--line);padding-top:16px}
.index a{display:flex;min-height:44px;color:var(--accent);font-size:16px}
.index a span{color:var(--muted);font-size:14px;font-variant-numeric:tabular-nums}
.case{min-height:calc(100svh - 110px);display:grid;grid-template-columns:2fr 3fr;gap:5%;align-items:center;margin-top:16px}
.copy b{font-size:14px;color:var(--accent)}figure{margin:0;min-width:0;padding:18px;background:var(--bg);text-align:center;border-radius:16px}
img{display:block;max-width:100%;max-height:calc(100svh - 210px);width:auto;height:auto;object-fit:contain;margin:0 auto;border-radius:8px}
figcaption{margin-top:12px}
@media(max-width:760px){header{min-height:58px}.case{display:flex;flex-direction:column;align-items:stretch;gap:20px}nav{margin-top:12px}.copy p{margin-bottom:6px}figure{padding:10px}img{max-height:80svh}}
@media(prefers-color-scheme:dark){html{--ink:#f7f0ff;--muted:#bdb2d5;--line:#3a3355;--accent:#d2b3fa;--paper:#201e35;--bg:#26223c}}
@page{size:A5;margin:8mm}
@media print{
 html{color-scheme:light;scrollbar-gutter:auto;--ink:#302643;--muted:#514260;--line:#e3ddee;--accent:#64428e;--paper:#fff;--bg:#f2eff9;print-color-adjust:exact}
 body{font-size:15px;line-height:1.55}main{padding:0}
 section{display:block}section+section{break-before:page}header .language{display:none}
 [lang=en] .index a{font-size:12px;min-height:25px;line-height:1.15}
 [lang=en] .copy{line-height:1.4;font-size:14px}
 [lang=en] .copy h1{font-size:23px}
 header{min-height:42px;font-size:18px}header span,figcaption{font-size:12px}header a{min-height:37px}
 h1{font-size:25px;margin:7px 0 10px}h2{font-size:15px;margin-bottom:4px}
 .intro{padding:14px 0 9px}.main,nav{display:none}
 .index{display:grid;grid-template-columns:1fr 1fr;gap:12px 22px}
 .index>div{padding-top:8px}.index a{font-size:14px;min-height:27px;gap:6px}.index a span{font-size:12px}
 .case{display:block;min-height:0;margin-top:16px}.copy p{margin:4px 0}
 figure{margin-top:18px;padding:10px;break-inside:avoid}img{max-height:113mm;border-radius:4px}figcaption{margin-top:6px}
}
</style></head><body><main>${chapter(false)}${chapter(true)}</main></body></html>`
assert(!/<script|https?:|<form|<iframe|<object/i.test(result))
writeFileSync('dist/Heliu-Studio.html',result)
console.log('21 sections in two languages · offline studio walkthrough')
