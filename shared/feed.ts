import type { View } from './types.ts'

// A room snapshot and its events arrive together. A long disconnect may have
// created a gap larger than one page. In that case reset to a contiguous suffix.
export function newer(old:View|undefined,value:View,after:number):View{
  if(old?.room.id!==value.room.id)return value
  if(old.room.rev>value.room.rev)return old
  const end=old.messages.at(-1)?.seq||0
  if(!after||value.earlier||end<after)return value
  return {room:value.room,earlier:old.earlier,messages:old.messages.concat(value.messages.filter(m=>m.seq>end))}
}
export function previous(old:View|undefined,value:View,before:number):View|undefined{
  if(old?.room.id!==value.room.id||old.messages[0]?.seq!==before)return old
  return {room:old.room,earlier:value.earlier,messages:[...value.messages,...old.messages]}
}
