const two=(n:number)=>String(n).padStart(2,'0')
export const clock=(n:number)=>{
  const d=new Date(n)
  return two(d.getHours())+':'+two(d.getMinutes())
}
export const date=(n:number)=>{
  const d=new Date(n)
  return d.getFullYear()+'-'+two(d.getMonth()+1)+'-'+two(d.getDate())
}
export const stamp=(n:number)=>date(n)+' '+clock(n)
export const integer=(n:number)=>n.toLocaleString('zh-CN')
export const moneyColumn=(header:string)=>/(?:金额|价格|单价|总价|费用|预算|成本|余额|应付|应收|报价|收入|支出|货币|税额|\b(?:amount|cost|price|balance|budget|fee|usd|cny|eur|gbp)\b)/i.test(header)&&!/(?:%|率|说明|备注|原因|类别|类型|差异率)/.test(header)
// Format exact decimal strings. Do not round, infer currencies, or rewrite source documents.
export function money(text:string){
  const m=text.trim().match(/^([-+]?)([$¥￥€£]|CNY|USD|GBP|EUR)?\s*((?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+))(?:\.([0-9]+))?\s*(元|美元|人民币|CNY|USD|GBP|EUR)?$/i)
  if(!m||m[3].length>40)return text
  const unit=(m[2]??'').toUpperCase().replace('￥','¥')
  const prefix=unit+(/^[A-Z]/.test(unit)?' ':'')
  const suffix=m[5]?' '+m[5].toUpperCase():''
  return m[1]+prefix+m[3].replaceAll(',','').replace(/\B(?=(\d{3})+(?!\d))/g,',')+'.'+(m[4]??'').padEnd(2,'0')+suffix
}
