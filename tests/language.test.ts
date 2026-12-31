import {test} from 'node:test'
import assert from 'node:assert/strict'
import {setTimeout as wait} from 'node:timers/promises'
import {execFileSync,spawnSync} from 'node:child_process'
import {copyFileSync} from 'node:fs'
import {join} from 'node:path'
import {formatMessage,language,languageOf,preferred} from '../shared/language.ts'
import {inLanguage,requestLanguage,terminalLanguage} from '../server/language.ts'
import {copy as shared} from '../shared/i18n.ts'
import {copy as server} from '../server/i18n.ts'
import {copy as web} from '../web/i18n.ts'
import {copy as desktop} from '../clients/desktop/i18n.ts'
import {resolveDisplay,styles} from '../web/display.ts'
import {artwork} from '../web/illustrations.mjs'
import {releaseNotes} from '../shared/updates.ts'
import {tempDir} from '../server/process.ts'
import {Engine} from '../server/engine.ts'
import {Store} from '../server/store.ts'
import {report} from '../server/export.ts'
import {feed} from '../server/conversation.ts'
import {member} from '../server/validate.ts'
import {requestedSessions,sessions} from '../server/dispatch.ts'
import {info,testService,until} from './support.ts'

const han=/\p{Script=Han}/u
test('English and Chinese copy use the same arguments and leave inserted text alone',()=>{
  const ids=(s:string)=>[...new Set(Array.from(s.matchAll(/\{(\d+)(?::[^|{}]*\|[^{}|]*)?\}/g),m=>m[1]))].sort()
  for(const catalog of [web,shared,server,desktop]){
    for(const [zh,en] of Object.entries(catalog)){
      assert.deepEqual(ids(zh),ids(en),zh)
      assert(!han.test(en)&&!!en.trim(),zh)
      assert(!/主\s*[Bb][Oo][Tt]|协作室|(?<!-)\b(?:Leader|[Aa]gents?)\b/u.test(zh),zh)
    }
  }
  const literal='客户 $& {0} {1:name|names} 演示 <b> {1}'
  assert.equal(formatMessage('{1} {0} {0:agent|agents}',[2,literal]),literal+' 2 agents')
  assert.equal(formatMessage('{0:agent|agents}',[1]),'agent')
  const sample={notes:['更新说明'],notesEn:['Release notes']}
  assert.deepEqual(inLanguage('en',()=>releaseNotes(sample)),sample.notesEn)
  assert.deepEqual(inLanguage('zh',()=>releaseNotes(sample)),sample.notes)
  assert.deepEqual(inLanguage('en',()=>releaseNotes({notes:sample.notes})),sample.notes)
})

test('Seven local themes. Only a new profile defaults to glass. Existing choices take priority.',()=>{
  assert.deepEqual(Object.keys(artwork).sort(),[...styles].sort())
  assert.equal(new Set(Object.values(artwork)).size,7)
  assert.equal(resolveDisplay({},['zh-Hans']).art,'glass')
  assert.equal(resolveDisplay({},['en'],true).art,'pixel')
  assert.equal(resolveDisplay({language:'auto'},['en']).art,'pixel')
  assert.equal(resolveDisplay({art:'glass'},['en'],true).art,'glass')
  for(const art of styles){
    assert.equal(resolveDisplay({art},['en'],true).art,art)
    assert.match(artwork[art],/^data:image\/svg\+xml/)
    for(const theme of ['light','dark']){
      assert.deepEqual(resolveDisplay({art,theme,language:'zh'},['en-GB']),{art,theme,language:'zh',current:'zh',saved:true})
    }
  }
  assert.equal(resolveDisplay({theme:'dark'},['zh-Hans']).art,'pixel')
  assert.deepEqual(resolveDisplay({art:'constructor',theme:'no',language:'DE'},['fr','en-US']),
    {art:'pixel',theme:'light',language:'auto',current:'en',saved:true})
  assert.equal(preferred(['fr-FR','zh-Hant','en']),'zh')
  assert.equal(languageOf('endpoint'),undefined)
  assert.equal(terminalLanguage({LC_ALL:'C',LANG:'en_GB'}),'zh')
  assert.equal(terminalLanguage({HELIU_LANG:'en',LANG:'zh_CN.UTF-8'}),'en')
  assert.equal(terminalLanguage({LANG:'en_GB.UTF-8'}),'en')
  assert.equal(requestLanguage('fr,zh-CN;q=0.4,en-GB;q=0.9'),'en')
  assert.equal(requestLanguage('en;q=0, zh-Hans'),'zh')
  assert.equal(requestLanguage('en\nx-extra: 1'),'zh')
  assert.equal(requestLanguage('en'+' '.repeat(513)),'zh')
})

test('Language follows an async call, including failures, and cannot cross devices',async t=>{
  const srv=await testService()
  t.after(()=>srv.cleanup())
  await Promise.all(['zh-CN','en-US','zh','en','de, en;q=0.8','zh-Hant'].map(async header=>{
    const lang=requestLanguage(header)
    const [actual,expected]=await Promise.all([
      fetch(srv.base+'/api/info',{headers:{'Accept-Language':header}}),
      inLanguage(lang,async()=>{await wait(12);return language()})
    ])
    assert.equal(expected,lang)
    assert.equal(actual.status,401)
    assert.equal(actual.headers.get('content-language'),lang==='en'?'en-US':'zh-CN')
    const data=await actual.json()
    assert.equal(han.test(data.error),lang==='zh')
  }))
  assert.equal(language(),'zh')
})

test('English help uses the same command options as Chinese help',t=>{
  const tmp=tempDir()
  t.after(()=>tmp.clean())
  const help=(value:string)=>execFileSync(process.execPath,['server/main.ts','help'],
    {encoding:'utf8',env:{HOME:tmp.dir,HELIU_DATA:tmp.dir,HELIU_LANG:value}}).toString()
  // A missing build is reported by the shell launcher before Node starts.
  if(process.platform!=='win32'){
    const path=join(tmp.dir,'room')
    copyFileSync('room',path)
    for(const [env,english] of [[{LANG:'en_GB.UTF-8'},true],[{LANG:'zh_CN',HELIU_LANG:'en'},true],
      [{LANG:'en_US',LC_ALL:'zh_CN'},false],[{LANG:'C'},false]] as const){
      const result=spawnSync('/bin/sh',[path,'help'],{encoding:'utf8',env:{...env,PATH:'/usr/bin:/bin'}})
      assert.equal(result.status,1)
      assert.equal(!han.test(result.stderr),english)
      assert.match(result.stderr,/npm run build/)
    }
  }
  const en=help('en'),zh=help('zh')
  assert(!han.test(en))
  assert.match(zh,/你的助理/)
  for(const flag of ['--agent','--leader','--room','--space','--check','--confirm-plan','--dispatch','HELIU_LANG']){
    assert(en.includes(flag)&&zh.includes(flag),flag)
  }
})

test('Repeated providers keep independent valid names, without accepting reserved names',()=>{
  for(const lang of ['en','zh'])inLanguage(lang,()=>{
    const team=sessions(Array(6).fill('codex'))
    const names=team.map((item,i)=>member(item,i).name)
    assert.equal(new Set(names).size,6)
    for(const name of ['我','system','assistant','主bot','你的助理','everyone','合流']){
      assert.throws(()=>member({...team[0],name},0))
    }
  })
  assert.deepEqual(requestedSessions('Use two independent Codex agents.'),['codex','codex'])
  assert.deepEqual(requestedSessions('Codex 3 个智能体'),['codex','codex','codex'])
  assert.deepEqual(requestedSessions('two Codex and one Claude Code agent'),['codex','codex','claude'])
})

test('Queued intakes keep their language, model labels and original user input',async t=>{
  const tmp=tempDir(),store=new Store(tmp.dir)
  const calls:string[]=[]
  const engine=new Engine(store,{capabilities:()=>info.cli,
    intake:async call=>{
      await wait(4)
      calls.push(language()+' '+call.agent.name)
      assert.equal(call.prompt.includes('使用简体中文'),language()==='zh')
      return {data:{action:'clarify',message:language()==='zh'?'你打算什么时候发布？':'When should this ship?'}}
    },invoke:async()=>{throw Error('Unexpected agent invocation')}})
  t.after(async()=>{await engine.shutdown();store.close();tmp.clean()})
  const originals=['协作室是我写的旧文案 {0} $&','Keep “主 Bot” verbatim, including {0}.']
  for(const [i,body] of originals.entries())inLanguage(i?'en':'zh',()=>engine.assistant({op:'send',body}))
  for(let i=0;i<150&&feed(store).pending.length;i++)await wait(10)
  assert.equal(feed(store).pending.length,0)
  assert.deepEqual(calls,['zh 你的助理','en Your assistant'])
  const messages=feed(store).messages
  assert.deepEqual(messages.filter(m=>m.actor==='user').map(m=>m.body),originals)
  assert.deepEqual(messages.filter(m=>m.actor==='assistant').map(m=>m.body),['你打算什么时候发布？','When should this ship?'])
  for(const body of ['协作空间进度','How much longer?','Show my progress','Daily brief','/status']){
    inLanguage('en',()=>engine.assistant({op:'send',body}))
    assert.equal(feed(store).messages.at(-1)?.kind,'status')
  }
  assert.equal(calls.length,2)
  assert.equal(store.list().length,0)
})

test('Two simultaneous offline demos complete in the original languages. Report labels can switch.',async t=>{
  const tmp=tempDir(),s=new Store(tmp.dir)
  let used=false
  const deny=async()=>{used=true;throw Error('Unexpected invocation')}
  const e=new Engine(s,{demoMs:3,capabilities:()=>info.cli,concurrency:3,intake:deny,invoke:deny})
  t.after(async()=>{await e.shutdown();s.close();tmp.clean()})
  const rooms=(['en','zh'] as const).map(lang=>inLanguage(lang,()=>e.assistant({op:'demo'}).id))
  const [en,zh]=await Promise.all(rooms.map(id=>until(s,id,r=>r.status!=='running')))
  for(const r of [en,zh]){
    assert.equal(r.status,'finished',r.gate?.reason)
    assert.equal(r.cards.length,3)
    assert.equal(r.cards.find(c=>c.id==='T2')?.rounds,1)
    assert.match(s.read(r.id,r.files['temperature.test.mjs']),r===en?/crossover/:/交点/)
    assert.equal(han.test(r.assistant!.report!.message),r===zh)
  }
  assert.equal(en.language,'en')
  assert.equal(zh.language,'zh')
  assert.equal(used,false)
  const old=JSON.stringify(s.get(en.id))
  const text=inLanguage('en',()=>report(s,en))
  assert.match(text,/## Goal/)
  assert.deepEqual(text.split('\n').filter(l=>han.test(l)),[])
  assert.match(inLanguage('zh',()=>report(s,en)),/## 目标/)
  assert.equal(JSON.stringify(s.get(en.id)),old)
})
