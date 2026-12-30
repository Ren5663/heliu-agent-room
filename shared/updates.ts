import {language} from './language.ts'
import {tr} from './i18n.ts'
// Forks publishing their own channel must change BOTH the repository and the
// public verification key, then rebuild all clients. No private material here.
export const releaseProject='Ren5663/heliu-agent-room'
export const updateKey='MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEgoRaMEJOpJr8DWjifTOIffprT+oOvagrB10Crds/v8gON5F60ulcczEOtuAXdV4wizHbe8iwFTDZx4XisC3YSQ=='
export const releaseRoot='https://github.com/'+releaseProject+'/releases'
export const manifestName='Heliu-Update.json'
export const versionPattern='(?:0|[1-9][0-9]{0,4})(?:\\.(?:0|[1-9][0-9]{0,4})){2}'
const pattern=new RegExp('^'+versionPattern+'$')
export function stableVersion(input:unknown):input is string {
  return typeof input==='string'&&pattern.test(input)&&!/[\r\n]/.test(input)
}
export function newer(next:unknown,installed:string){
  if(!stableVersion(next)||!stableVersion(installed))return false
  const old=installed.split('.').map(Number)
  for(const [i,n] of next.split('.').map(Number).entries())if(n!==old[i])return n>old[i]
  return false
}
export const packages=[
  'Heliu-Android.apk','Heliu-iOS-Xcode.zip',
  ...['x64','arm64'].flatMap(arch=>['Heliu-Setup-Windows-'+arch+'.exe','Heliu-Windows-'+arch+'.zip',
    'Heliu-macOS-'+arch+'.zip','Heliu-Server-linux-'+arch+'.tar.gz'])
]
export interface Asset {size:number;sha256:string}
export interface Release {
  schema:1
  project:string
  version:string
  notes:string[]
  notesEn?:string[]
  files:Record<string,Asset>
  windowsSigned:boolean
  macNotarized:boolean
}
export interface Offer extends Asset {
  version:string
  notes:string[]
  notesEn?:string[]
  file:string
  portable?:Asset&{file:string}
  trustedOS?:boolean
}
export interface DownloadState {
  state:'idle'|'downloading'|'ready'|'failed'|'cancelled'
  received:number
  file?:string
  version?:string
  error?:string
}
export function releaseNotes(item:Pick<Release,'notes'|'notesEn'>):string[]{
  return language()==='en'&&item.notesEn?item.notesEn:item.notes
}
export function selectOffer(r:Release,platform:NodeJS.Platform,arch:string):Offer {
  if(!['win32','darwin','linux'].includes(platform)||!['x64','arm64'].includes(arch))throw Error(tr('暂不支持这个平台'))
  const win=platform==='win32'
  const file=win?'Heliu-Setup-Windows-'+arch+'.exe':platform==='darwin'?'Heliu-macOS-'+arch+'.zip':'Heliu-Server-linux-'+arch+'.tar.gz'
  const alt='Heliu-Windows-'+arch+'.zip'
  return {version:r.version,notes:r.notes,...(r.notesEn?{notesEn:r.notesEn}:{}),file,...r.files[file],
    trustedOS:win?r.windowsSigned:platform==='darwin'&&r.macNotarized,
    ...(win?{portable:{file:alt,...r.files[alt]}}:{})}
}
export const checkEvery=12*60*60*1000
export const retryAfter=60*60*1000
export interface Preferences {auto:boolean;skip:string;later:string;until:number;last:number;retry:number;seen:string}
export function preferences(input:unknown,now=Date.now()):Preferences{
  const p=(input&&typeof input==='object'?input:{}) as Partial<Preferences>
  const time=(v:unknown,extra=0)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=now+extra?v:0
  return {auto:p.auto!==false,skip:stableVersion(p.skip)?p.skip:'',later:stableVersion(p.later)?p.later:'',
    until:time(p.until,2*checkEvery),last:time(p.last),retry:time(p.retry,retryAfter),seen:stableVersion(p.seen)?p.seen:''}
}
export function canNotify(p:Preferences,v:string,now=Date.now()){
  return p.skip!==v&&(p.later!==v||now>=p.until)
}
export function shouldCheck(p:Preferences,installed:string,now=Date.now()){
  return p.auto&&now>=p.retry&&(!p.last||now-p.last>=checkEvery||
    (newer(p.seen,installed)&&canNotify(p,p.seen,now)))
}
