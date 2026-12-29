// A shared, closed list of network operations. No caller-selected host, URL or headers.
export const get='(?:info|studio|rooms|assistant(?:\\?(?:after|before)=[0-9]{1,15})?|sync\\?cursor=[A-Za-z0-9._-]{0,96}|rooms/[a-f0-9-]{36}(?:/file\\?v=[0-9a-f]{64}|/download\\?type=(?:files|changes|patch|report|json)(?:&cycle=[1-9][0-9]{0,4})?|\\?cycle=[1-9][0-9]{0,4}|\\?(?:after|before)=[0-9]{1,15})?)'
export const post='(?:session|logout|probe|cli-setup|teams|studio|assistant|rooms|rooms/[a-f0-9-]{36}/actions)'
export const csp="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'none'"

const getRoute=new RegExp('^'+get+'$')
const postRoute=new RegExp('^'+post+'$')
export function allowedRoute(path:string,write:boolean){
  return path.length<=220&&!/[\s\0]/.test(path)&&(write?postRoute:getRoute).test(path)
}
