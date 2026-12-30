import {tr} from './i18n.ts'
import {native,operation} from './native.ts'
import {lifetime} from './drafts.ts'
import type {DraftVault,LocalDocument} from './drafts.ts'

const encoder=new TextEncoder()
type Envelope={iv:Uint8Array<ArrayBuffer>;key:CryptoKey;box:ArrayBuffer;rev:string;expires:number}
function database(){
  return new Promise<IDBDatabase>((resolve,reject)=>{
    const request=indexedDB.open('heliu.unsent',1)
    request.onupgradeneeded=()=>{request.result.createObjectStore('documents')}
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>resolve(request.result)
  })
}
async function access(scope:string,change?:(old?:Envelope)=>Envelope|undefined){
  const db=await database()
  try{
    return await new Promise<Envelope|null|undefined>((resolve,reject)=>{
      const tx=db.transaction('documents','readwrite')
      const store=tx.objectStore('documents')
      // Keep only the opt-in flag after expiry. A read also reaps old data
      // from other pairings, including a host that was removed while offline.
      const request=store.get(scope)
      let value:Envelope|null|undefined
      if(!change){
        const cursor=store.openCursor()
        cursor.onsuccess=()=>{
          const row=cursor.result
          if(!row)return
          if(row.value&&row.value.expires<=Date.now())row.update(null)
          row.continue()
        }
      }
      tx.oncomplete=()=>resolve(value)
      tx.onabort=()=>reject(tx.error)
      request.onsuccess=()=>{
        value=request.result
        if(!change){if(value&&value.expires<=Date.now())value=null;return}
        try{
          value=change(value??undefined)
          if(!value)store.delete(scope)
          else store.put(value,scope)
        }catch{tx.abort()}
      }
    })
  }finally{db.close()}
}
function unlock(text:string){
  const items=JSON.parse(text) as LocalDocument[]
  if(!Array.isArray(items)||items.length>60||items.some(v=>typeof v.id!=='string'||typeof v.value?.body!=='string'||!Array.isArray(v.value.files)))throw new Error()
  return items
}
export function localVault(scope:string):DraftVault{
  if(!/^[a-f0-9]{64}$/.test(scope))throw new Error(tr('主机未提供草稿的保存范围'))
  if(native==='iOS'||native==='Android'){
    const request=(action:string,text?:string)=>operation<{text?:string}>('local/drafts',{action,scope,text})
    return {
      async read(){const {text}=await request('read');return text?unlock(text):undefined},
      async write(documents){await request('write',JSON.stringify(documents))},
      async remove(){await request('clear')}
    }
  }
  const associated=encoder.encode('heliu:unsent:v1:'+scope)
  let current:Envelope|undefined
  return {
    async read(){
      if(!crypto.subtle)throw new Error()
      const loaded=await access(scope)
      current=loaded??undefined
      if(loaded===null)return []
      if(!current)return
      const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:current.iv,additionalData:associated},current.key,current.box)
      const list=unlock(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
      return list
    },
    async write(docs){
      const key=current?.key??await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
      const iv=crypto.getRandomValues(new Uint8Array(12))
      const bytes=encoder.encode(JSON.stringify(docs))
      const box=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:associated},key,bytes)
      const expected=current?.rev
      current=(await access(scope,old=>{
        if(old?.rev!==expected)throw new Error(tr('另一个窗口已更新这份草稿'))
        return {box,key,iv,rev:Array.from(iv).join('.'),expires:(docs.length?Math.max(...docs.map(d=>d.value.at??0)):Date.now())+lifetime}
      }))??undefined
    },
    async remove(){await access(scope,()=>undefined);current=undefined}
  }
}
