// Self-contained, script-free walkthrough. Only approved fixture images may enter.
import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const steps=[
  ['proof','每条要求如何验收','看板 → 验收','手册已交付，手机排版还没有实测。展开第二条要求，查看对应的文件版本与复核人。','逐条登记实测结果。文件和要求变化时，先核对证据是否仍有效。'],
  ['local','只等受影响的步骤','看板 → 待决定','封面标题还在等你选读者。独立的附录已经可以先写完。','先看影响范围。若涉及全局权限或总预算，需要整个协作室一起等。'],
  ['decision','在一处做决定','工作台 → 待决定','这里优先展示风险较高或会挡住较多步骤的决定。先核对分工，也可以稍后再处理。','手机查看、电脑答复。过期决定不能从旧设备再次批准。'],
  ['duplicates','识别重复交办','主 Bot → 发送需求','同一目标再次提交时，先看相似任务、附件变化和之前的期次。','可以跟进现有工作，也可以明确单独执行。明确要两套候选可以选择对比方案。'],
  ['receipts','核对派工和交件','看板 → 派工记录','顺着任务编号，查看负责人接手、交件和独立复核的顺序。','若交付消息没有到达，先核对回执，避免重派同一张任务卡。'],
  ['digest','回来先看进展','工作台 → 进展简报','这里汇总离开期间的交付、待答和异常。点一条记录可以回到现场。','也可以直接给主 Bot 发「离开后进展」。生成简报不调用模型。'],
  ['memory','只记住合适的约定','工作台 → 项目记忆','保存一条经你确认的约定。选个人、工作空间或仅限本期，还可以设到期时间。','成员只能提出建议。回看来源、修改或移除都由你决定。'],
  ['aside','只问一句','群聊 → 更多 → 旁问','问清排序理由，先不改变任务。只读旁问使用一次独立模型调用。','若决定采纳，再转为需求。要紧急禁止改动，请到看板设置保护范围。'],
  ['annotations','把修改意见放回原文','看板 → 批注','选中出行清单的一行，再给截图和 PDF 加上意见。核对版本，三条批注一次交给 Leader。','截图可以框选区域，PDF 填页码。原始媒体留在设备上。'],
  ['routing','分配共享额度','工作台 → 额度与备用模型','多个会话共用同一额度时，可以把它们放到同一组，限制并发，留出复核回合。','收到限额信号后进入冷却。只有明确授权的备用服务才会接收工作。'],
  ['handover','核对交接内容','看板 → 派工记录 → 交接记录','临时更换 Leader 后，查看当时文件、未决问题、已知失败与下一步。','重要结论可回到原文核查，交接摘要不作为验收证据。'],
  ['thread','把问题交给具体会话','群聊 → 引用提问','两名成员都是 Codex。引用其中一人的原文，再在收件人里选择另一位。','发送后只唤醒所选会话。按任务过滤话题可以回看相应讨论。'],
  ['original','从结论回到出处','工作台 → 跨群搜索','用「充电器」找到出行准备的具体条目。可限定工作空间、协作室和内容类型。','核对期次、版本和上下文，再沿用历史决定。'],
  ['recovery','保留草稿并核对送达','工作台 → 通知与草稿','个人设备可以选择加密保存。切回应用时先看原草稿和收件人。','同一主机和配对下可恢复最近 72 小时的草稿。不会自动重发或审批。'],
  ['workflow','保存常做的工作','工作台 → 常用流程','将行前准备存成流程，用 {{目的地}} 作变量，下次直接替换。','团队、步骤和预算可以复用。新任务不带旧文件或发布授权。'],
  ['project-edit','按总目标分组协作','协作设置 → 任务组织 → 多协作室','为资料整理和路线手册组分配独立目标，列出各组能接收的输入。','主 Bot 可以先出草案。你确认后才开始，文件依赖会记录具体版本。'],
  ['scoped','一台设备只看一个项目','本机 → 手机共享 → 项目权限','给一台设备授予查看和评论权限。它可以提出建议，无法从评论直接派工。','下载、审批和调整负责人单独授权。撤销后，已经保存的副本无法收回。'],
  ['accounts','登录由本人处理','工作台 → 登录与会话','检查运行主机上每个 CLI 的状态。到官方流程完成登录，再回来重新检测。','不要把密码、令牌或验证码发进群聊。确认要恢复的工作后再重试。'],
  ['comparison-full','从同一起点选方案','协作设置 → 任务组织 → 对比方案','时间顺序和按目的地分组各做一版。检查相同标准下的复核、测试和消耗。','选择其中一套作为后续工作的起点，保留其他候选供回看。'],
  ['peer','让另一台主机只读复核','工作台 → 跨主机检查','用单次授权码确认接收主机和模型，再选必要的文件。手机可以管理这次检查。','只做文本复核。设备掉线后先核对回执，不冒充真机运行或签名。'],
  ['publish','交付以后跟进发布','工作台 → 发布跟进','示例 PR 已合并，但本次构建失败。当前没有可确认的新安装包。','按提交核对各阶段。只读查询公开元数据，修复另行确认，不会自动上线。']
]
const group=['交办与验收','回顾与补充','会话和上下文','跨组协作','交付后的工作']
const ranges=[0,5,9,14,19,21]
const version=JSON.parse(readFileSync('package.json')).version
assert.equal(steps.length,21)
assert(new Set(steps.map(r=>r[0])).size===steps.length)
const number=i=>String(i+1).padStart(2,'0')
const render=(file,label)=>{
  assert(/^[a-z-]+$/.test(file))
  const buf=readFileSync('.tmp/screens/studio-'+file+'.png')
  assert.equal(buf.readUInt32BE(0),0x89504e47)
  const width=buf.readUInt32BE(16),height=buf.readUInt32BE(20)
  return '<img width="'+width+'" height="'+height+'" src="data:image/png;base64,'+buf.toString('base64')+'" alt="'+label+'">'
}
const pages=steps.map(([file,title,path,first,last],i)=>{
  const previous=i?'#s'+number(i-1):'#home'
  const next=i+1<steps.length?'#s'+number(i+1):'#home'
  return `<section class="step" id="s${number(i)}" tabindex="-1">
    <header><a href="#home" aria-label="回到目录">合流 <span>工作台导览</span></a><span>${number(i)} / 21</span></header>
    <div class="case">
      <div class="copy">
        <b>${path}</b><h1>${title}</h1><p>${first}</p><p>${last}</p>
        <nav><a href="${previous}">${i?'上一项':'目录'}</a><a class="main" href="${next}">${i===20?'回到目录':'下一项'}<span aria-hidden="true">→</span></a></nav>
      </div>
      <figure>${render(file,title+'的示例界面')}<figcaption>隔离测试界面 · 模拟数据</figcaption></figure>
    </div>
  </section>`
}).join('')
const index=group.map((g,j)=>`<div><h2>${g}</h2>${steps.slice(ranges[j],ranges[j+1]).map(([,title],k)=>`<a href="#s${number(k+ranges[j])}"><span>${number(k+ranges[j])}</span>${title}</a>`).join('')}</div>`).join('')
const result=`<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'">
<title>合流 · 工作台导览</title><style>
*{box-sizing:border-box}html{scrollbar-gutter:stable;color-scheme:light dark;--ink:#283238;--muted:#515f67;--line:#d6d6d0;--accent:#496274;--paper:#fff;--bg:#edf1f3}
body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.7 system-ui,"Microsoft YaHei",sans-serif}
a{color:inherit;text-decoration:none;min-height:44px;display:inline-flex;align-items:center;gap:12px}
a:hover{text-decoration:underline}a:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
main{max-width:1200px;margin:auto;padding:0 clamp(18px,4vw,60px) 28px}
header{display:flex;justify-content:space-between;align-items:center;min-height:74px;border-bottom:1px solid var(--line);font-size:20px;font-weight:650}
header span,small,figcaption{font-weight:400;color:var(--muted);font-size:14px}
h1{font-size:clamp(28px,3.4vw,46px);line-height:1.25;letter-spacing:-.03em;margin:14px 0 18px;text-wrap:balance}
h2{font-size:17px;line-height:1.5;margin:0 0 8px}p{color:var(--muted);margin:0 0 14px;text-wrap:pretty}
.step{display:none;outline:none}.step:target{display:block}main:has(.step:target) #home{display:none}#home{outline:none}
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
@media(prefers-color-scheme:dark){html{--ink:#f1eee9;--muted:#bfc7cb;--line:#363d40;--accent:#aec7d7;--paper:#23282b;--bg:#2b383f}}
@page{size:A5;margin:8mm}
@media print{
 html{color-scheme:light;scrollbar-gutter:auto;--ink:#283238;--muted:#515f67;--line:#d6d6d0;--accent:#496274;--paper:#fff;--bg:#edf1f3;print-color-adjust:exact}
 body{font-size:15px;line-height:1.55}main{padding:0}
 .step,.step:target,main:has(.step:target) #home{display:block}.step{break-before:page}
 header{min-height:42px;font-size:18px}header span,figcaption{font-size:12px}header a{min-height:37px}
 h1{font-size:25px;margin:7px 0 10px}h2{font-size:15px;margin-bottom:4px}
 .intro{padding:14px 0 9px}.main,nav{display:none}
 .index{display:grid;grid-template-columns:1fr 1fr;gap:12px 22px}
 .index>div{padding-top:8px}.index a{font-size:14px;min-height:27px;gap:6px}.index a span{font-size:12px}
 .case{display:block;min-height:0;margin-top:16px}.copy p{margin:4px 0}
 figure{margin-top:18px;padding:10px;break-inside:avoid}img{max-height:113mm;border-radius:4px}figcaption{margin-top:6px}
}
</style></head><body><main><section id="home" tabindex="-1">
<header><strong>合流</strong><span>工作台导览 · v${version}</span></header>
<div class="intro"><h1>从一句需求到一份交付</h1><p>跟着一份旅行手册，了解怎样分工、补充意见、核对成果和选择方案。共 21 项，可以按需跳读。画面使用测试数据，离线浏览不会连接主机或调用模型。</p>
<a class="main" href="#s01">开始浏览 <span aria-hidden="true">→</span></a></div>
<div class="index">${index}</div></section>${pages}</main></body></html>`
assert(!/<script|https?:|<form|<iframe|<object/i.test(result))
writeFileSync('dist/Heliu-Studio.html',result)
console.log('21 scenes · offline studio walkthrough')
