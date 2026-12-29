import type {Message} from '../shared/types.ts'

export function adjacent(messages:Message[],leader:string){
  const groups:{first:Message;rest:Message[]}[]=[]
  for(const m of messages){
    const last=groups.at(-1)
    const prior=last?.rest.at(-1)??last?.first
    if(last&&prior&&m.actor===leader&&prior.actor===leader&&m.kind==='discussion'&&prior.kind===m.kind&&
      m.cycle===prior.cycle&&m.task===prior.task&&m.to===prior.to&&m.at-prior.at<180000&&!m.replyTo&&!prior.replyTo&&!m.link&&!prior.link)last.rest.push(m)
    else groups.push({first:m,rest:[]})
  }
  return groups
}
