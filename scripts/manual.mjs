// Render the reviewed release notes as one portable, script-free document.
// This publisher-only script never includes server state or live task data.
import {Marked,Renderer} from 'marked'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {basename} from 'node:path'
import assert from 'node:assert/strict'

const chapters=[
  ['README','先选一种用法'],['English','English guide'],['Appearance','外观与语言'],['Assistant','把需求交给你的助理'],['Studio','用工作台跟进协作'],
  ['Install','安装与配对'],['Agents','安装 CLI 和登录'],['Models','模型与分工'],
  ['Operations','升级、迁移与维护'],['Security','连接安全与授权'],
  ['Verification','测试和适用范围'],['Build','从源码构建'],
  ['PLAN','协作流程与计划'],['DesignNotes','产品设计依据'],['Orca','Orca 群聊入口']
]
const chaptersText=new Map(chapters.map(([name])=>[name,readFileSync(name==='README'?'README.md':'docs/'+name+'.md','utf8')]))
const anchor=file=>file.toLowerCase()
// Keep offline cross-references and screenshots attached to a heading even
// when earlier sections are inserted. Only link to sections we actually render.
function sectionId(name,fragment){
  const slug=s=>s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}_ -]/gu,'').replaceAll(' ','-')
  const headings=new Marked().lexer(chaptersText.get(name)).filter(t=>t.type==='heading'&&t.depth<=2)
  const key=decodeURIComponent(fragment).normalize('NFC').toLowerCase()
  const hits=headings.flatMap((h,i)=>slug(h.text)===key?[i]:[])
  assert.equal(hits.length,1,'Missing or ambiguous manual heading '+name+'#'+fragment)
  return anchor(name)+'-'+hits[0]
}
const computerSetup=sectionId('Agents','电脑本机')
const serverSetup=sectionId('Agents','linux-主机')
const screenshots={
  'appearance-0':[['theme-390-settings','七款主题可直接预览。当前选择带有勾选标记。'],['theme-390-glass','全新安装默认使用液态玻璃。下方输入框保留任务草稿。']],
  'appearance-1':[['zh-theme-1360-settings','桌面端使用相同的主题和语言设置。']],
  'english-0':[['theme-1360-glass','Your assistant on a new host. The sample buttons fill the input without sending a request.']],
  'english-4':[['english-board','A scripted demo on the Board. Open Chat or Deliverables to review the work.']],
  'studio-0':[['studio-mobile','助理首页打开工作台，先看等你决定、进展和搜索。'],['studio-decision','从手机查看阻塞范围，核对问题后答复。']],
  'studio-1':[['studio-proof','查看每条要求对应的证据。手工验证需要单独登记。'],['studio-receipts','按任务查看派工、交件、复核和汇报。']],
  'studio-2':[['studio-digest','查看离开后的交付与异常。'],['studio-annotations','把同一版的多条意见一起发送。']],
  'studio-3':[['studio-memory','选择约定的适用范围。'],['studio-routing','额度和数据去向需要分别核对。']],
  'studio-4':[['studio-comparison-full','模拟两个 Codex 会话协作，比较共用同一起点的两个候选。']],
  'studio-5':[['studio-grant','在主机上给指定项目授权。'],['studio-drafts','在个人设备上按需开启加密草稿。']],
  'studio-6':[['studio-peer','只读检查限定文件和接收主机。'],['studio-publish','手动关联公开仓库，按提交跟进各阶段。']],
  'assistant-0':[['bot-mobile-empty','只需描述目标。点击下方的团队名称可调整分工偏好。'],['bot-settings','同一引擎可创建多个独立会话。此处为三个 Codex 会话的模拟案例。']],
  'assistant-1':[['tour-desktop','离线示例中，三个 Codex 会话完成两项工作。你的助理收回报告，给出看板、文件和群聊入口。']],
  'assistant-2':[['bot-approval','如选择先确认计划，在助理的消息下点「查看分工」。'],['bot-review','核对每项工作的执行人、复核人和验收标准。']],
  'assistant-3':[['bot-board-live','进行中的任务会显示成员活动和估算。此处使用模拟回复。'],['bot-mobile-delivery','在交付消息下查看文件，或点「跟进」发起下一轮。']],
  'readme-0':[['desktop','工作台把看板、群聊和文件放在同一个协作空间，图中为离线回放。']],
  'install-1':[['desktop-home','打开桌面端，选择在本机运行、从备份恢复或连接另一台主机。']],
  'install-5':[['pair-phone','手机配对后，可在多台主机间切换。'],['w390','点任务卡查看负责人、进度和验收结果。']],
  'install-6':[['phone-sheet','向下拖标题栏或在内容顶部下拉即可收起弹窗。'],['update-Android','在「版本与更新」查看当前版本，随时检查 GitHub 新版。图为模拟更新检查。']],
  [computerSetup]:[['desktop-settings','先看主机名和安装状态。选择需要的 CLI，核对版本再确认。'],['desktop-login','根据引导在官方终端完成登录，回到合流重新检测。']],
  [serverSetup]:[['mobile-install','仅限已获临时安装授权的设备。在下载阶段可取消，登录仍在主机完成。']],
  'models-2':[['team-trial','先在试配面板查看角色、执行顺序和每轮的思考强度。']],
  'models-3':[['phone-model','手机上也能为成员选择模型。'],['phone-team','把常用搭配保存在当前主机。']],
  'operations-3':[['discussion','用「问答与交接」过滤群聊，查看成员之间的安排。']],
  'operations-4':[['diff','提交前先看增删内容。接收文件前，请独立审阅生成的代码。']]
}
if(process.env.HELIU_WINE_SHOTS==='1'){
  screenshots[computerSetup][0]=['windows-settings','Windows x64 安装版在 Wine 中运行。未检测到 CLI 时，按需选择要安装的程序。']
  screenshots['verification-1']=[['windows-liveboard','在 Wine 中运行的 Windows x64 安装版。演示任务的看板、剩余时间估计和群聊随分工一起更新。']]
}
if(process.env.HELIU_WEBKIT_SHOTS==='1'){
  screenshots['verification-1']=[...(screenshots['verification-1']??[]),['ios-board','WebKit 手机界面测试。每个任务只有一名负责人。'],['ios-chat','同一演示的协作群聊。原生通信接口使用测试程序模拟。']]
}
const html=(s)=>s.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const version=JSON.parse(readFileSync('package.json','utf8')).version
const image=(path,alt)=>{
  const bytes=readFileSync(path)
  assert.equal(bytes.readUInt32BE(0),0x89504e47)
  const width=bytes.readUInt32BE(16),height=bytes.readUInt32BE(20)
  return '<img src="data:image/png;base64,'+bytes.toString('base64')+'" width="'+width+'" height="'+height+'" alt="'+html(alt)+'">'
}
function plates(id){
  if(!screenshots[id])return ''
  // The verification section can contain both a Wine capture and mobile
  // WebKit frames. Select the source per frame, independent of chapter order.
  const groups={wide:[],phones:[]}
  for(const [name,desc] of screenshots[id]){
    const webkit=name.startsWith('ios-')
    const dir=webkit?'.tmp/webkit-screens/':'.tmp/screens/'
    const size=webkit||name.startsWith('theme-390-')||id.startsWith('studio-')&&name!=='studio-comparison-full'||id===serverSetup||/install-[56]|assistant-[023]|models-3/.test(id)?'phones':'wide'
    groups[size].push('<figure>'+image(dir+name+'.png',desc)+'<figcaption>'+html(desc)+'</figcaption></figure>')
  }
  return Object.entries(groups).filter(([,items])=>items.length).map(([size,items])=>
    '<div class="'+size+'">'+items.join('')+'</div>').join('')
}
function render(name,index){
  const md=chaptersText.get(name)
  const id=anchor(name)
  let i=-1
  const nav=[]
  const parser=new Marked({gfm:true,async:false})
  const renderer=new Renderer()
  renderer.heading=function(token){
    const label=this.parser.parseInline(token.tokens)
    if(token.depth>2)return '<h'+token.depth+'>'+label+'</h'+token.depth+'>\n'
    i++
    const here=id+'-'+i
    if(i)nav.push('<a href="#'+here+'">'+label+'</a>')
    return (i>0?plates(id+'-'+(i-1)):'')+'<h'+token.depth+' id="'+here+'">'+label+'</h'+token.depth+'>\n'
  }
  renderer.html=()=>{throw Error('Raw HTML is not allowed in the manual')}
  renderer.image=()=>{throw Error('Use the approved local screenshots')}
  renderer.link=function(token){
    const label=this.parser.parseInline(token.tokens)
    if(/^https:\/\//i.test(token.href)){
      const to=new URL(token.href)
      assert(!to.username&&!to.password)
      return '<a href="'+html(to.href)+'" target="_blank" rel="noopener noreferrer">'+label+'<span class="external" aria-hidden="true">↗</span></a>'
    }
    const [file,fragment,...extra]=token.href.split('#')
    const target=file?basename(file,'.md'):name
    assert(!extra.length&&chaptersText.has(target),'Unexpected manual reference '+token.href)
    const dest=fragment?sectionId(target,fragment):anchor(target)
    return '<a href="#'+dest+'">'+label+'</a>'
  }
  renderer.table=function(token){
    return '<div class="table" role="region" tabindex="0" aria-label="'+(name==='English'?'Reference table':'对照表')+'">'+Renderer.prototype.table.call(this,token)+'</div>'
  }
  parser.setOptions({renderer})
  const text=parser.parse(md)
  const k=text.indexOf('</h1>')+5
  assert(k>4&&i>0)
  const en=name==='English'
  const chapter=(en?'Chapter ':'第 ')+String(index+1).padStart(2,'0')+(en?'':' 章')
  const head='<div class="index">'+chapter+'　/　'+chapters[index][1]+'</div>'
  return '<article id="'+id+'"'+(en?' lang="en"':'')+'>'+head+text.slice(0,k)+'<div class="outline">'+nav.join('')+'</div>'+text.slice(k)+plates(id+'-'+i)+'<a class="back" href="#top">↑ '+(en?'Contents':'回到目录')+'</a></article>'
}
const menu=chapters.map(([name,title],i)=>'<a href="#'+anchor(name)+'"><span>'+String(i+1).padStart(2,'0')+'</span>'+title+'</a>').join('\n')
const document=readFileSync('scripts/manual.html','utf8')
  .replace('<!--ICON-->',()=>image('clients/art/128.png',''))
  .replace('<!--VERSION-->',version)
  .replace('<!--MENU-->',()=>menu)
  .replace('<!--CONTENT-->',()=>chapters.map(([name],i)=>render(name,i)).join('\n'))
assert(!/<script|<iframe|<form|<object|<!--/i.test(document))
mkdirSync('dist',{recursive:true})
writeFileSync('dist/Heliu-Guide.html',document)
console.log(chapters.length,'chapters,',Object.values(screenshots).flat().length,'screenshots · dist/Heliu-Guide.html')
