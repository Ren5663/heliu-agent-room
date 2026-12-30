import {tr} from './i18n.ts'
// Shared by ingestion, durable drafts and diagnostic filtering. These checks
// limit accidental disclosure. They cannot recognize arbitrary user secrets.
const credential=/(?:H[LD]1-[\w-]{30,}|[?#&]ticket=[\w-]{16,}|-----BEGIN [^-\r\n]{0,48}PRIVATE KEY(?: BLOCK)?-----|\b(?:tskey-[a-z]{2,30}-[\w-]{12,}|sk-[\w-]{20,}|gh[pousr]_\w{20,}|github_pat_\w{24,}|xox[baprs]-[\w-]{16,}|(?:AKIA|ASIA)[A-Z0-9]{16}\b|AIza[\w-]{25,}|ya29\.[\w.-]{20,}|eyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]{12,}|Bearer[ \t]+[a-z0-9~+./=_-]{12,}|Basic[ \t]+(?=[a-z0-9~+./=_-]*[0-9~=+/_-])[a-z0-9~+./=_-]{8,}|Authorization[ \t]*:[ \t]*(?:Basic|Bearer)[ \t]+\S+))/i
const labelled=/(?:密码|验证码|密钥|访问令牌|登录码|口令|password|passphrase|token|api[_ -]?key|secret)["']?\s*[:=：是为]\s*\S|https?:\/\/[^\s/]*@|[?&#](?:key|token|auth|secret|sig|signature|ticket|access_token|refresh_token|id_token)=\S|Authorization\s*:\s*\S/i
export function containsCredential(text:string){return credential.test(text)}
export function unsafeToRemember(text:string){return credential.test(text)||labelled.test(text)}

// Discard the entire line if the value may contain spaces, and never show
// later lines after the start of a private key, even with a missing footer.
export function hideCredentials(text:string){
  const clean=text.replace(/\x1b\[[0-9;]*m/g,'')
    .replace(/-----BEGIN [^-\r\n]{0,48}PRIVATE KEY(?: BLOCK)?-----[\s\S]*/i,tr('[已隐藏]'))
  return clean.split(/\r\n?|\n/).map(line=>{
    if(unsafeToRemember(line))return tr('[已隐藏]')
    return line.replace(/sk-[\w-]{12,}|gh[pousr]_\w{15,}|Bearer\s+\S+|AIza[\w-]{20,}|https?:\/\/\S+|[\w.+-]{1,128}@[\w.-]{1,128}\.\w+/gi,tr('[已隐藏]'))
  }).join('\n').trim()
}
