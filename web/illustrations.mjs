// Seven original, deterministic illustrations. Only built-in geometry is used,
// including the bitmap grid for the lake. No remote images, fonts or scripts.
const join=(n,f)=>Array.from({length:n},(_,i)=>f(i)).join('')
const g=(transform,contents,more='')=>`<g transform="${transform}" ${more}>${contents}</g>`
const C=(x,y,r,fill)=>`<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`
const R=(x,y,w,h,fill)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`
const P=(d,f='none',s='',w=1)=>`<path d="${d}" fill="${f}"${s?' stroke="'+s+'" stroke-width="'+w+'"':''}/>`
const L=(d,s,w=2)=>P(d,'none',s,w)
const rng=seed=>()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
const point=(x,y)=>Math.round(x)+' '+Math.round(y)
export const artwork={}
const add=(id,viewBox,base,markup)=>{
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewBox}"><rect width="100%" height="100%" fill="${base}"/>${markup}</svg>`
  artwork[id]='data:image/svg+xml;charset=UTF-8,'+encodeURIComponent(svg)
}
// Two streams fold into a single loop. Layer the far side, refracted inner
// surface and near rim separately. The middle remains clear in both modes.
{
 const paint=(name,angle,inks)=>`<linearGradient id="${name}" gradientTransform="rotate(${angle} .5 .5)">${
  inks.split(' ').map(token=>{
   const [offset,color,alpha='1']=token.split(':')
   return `<stop offset="${offset}%" stop-color="#${color}" stop-opacity="${alpha}"/>`
  }).join('')}</linearGradient>`
 const ink=id=>'url(#'+id+')'
 const defs=[
  paint('tide',16,'0:29aff3 11:a1f9f3 25:95e5ff 46:1675ee 57:2529bb 74:9b95ff 88:c6bcff 100:e2e7ff'),
  paint('ice',-5,'0:2a71d7 12:6eafff 28:a8fcff 45:f3ffff 56:89e6fc 73:49a7ff 89:4268f4 100:7a6ae7'),
  paint('caustic',89,'0:fffffe 26:a3e3ff:.4 46:19a8d6:.13 70:0752cb:.56 86:9ee8ff:.3 98:f3ffff:.85'),
  paint('pool',64,'0:f9ffff 13:d5feff 28:98f7fc 64:1dc1eb 86:127beb 100:4b5fdf'),
  paint('dusk',-71,'0:222a92 30:298dff 52:afcbff 79:ece9ff 100:afaaff'),
  paint('shine',0,'0:ffffff:.16 15:ffffff 36:ffffff:.64 59:ffffff:.08 85:ffffff 100:ffffff:.22'),
  paint('edge',24,'0:94deff 11:246bcf 20:36cbe2 39:ffffff 54:7477eb 73:3748d8 97:dbf6ff')
 ].join('')
 const left='M370 125C305 185 243 245 190 211C135 176 158 73 226 64C281 57 334 103 370 125Z M333 132C284 101 238 80 203 113C182 133 182 168 206 179C237 193 285 165 333 132Z'
 const right='M342 146C402 76 450 16 513 37C582 61 587 168 522 196C471 218 392 174 342 146Z M386 131C433 153 491 165 519 140C544 117 531 82 505 79C462 73 421 101 386 131Z'
 const body='M204 74C277 23 351 147 468 147C505 147 530 133 531 108C546 193 453 204 378 162C319 129 215 56 175 123C178 100 188 84 204 74Z'
 const front='M185 164C201 189 232 190 266 174C346 136 423 11 507 36C521 40 536 50 547 67C452 0 366 219 248 228C210 231 182 206 176 183Z'
 const glassLoop='<defs>'+defs+'</defs>'+
  '<g transform="rotate(-5 360 135)" fill-rule="evenodd" stroke-linecap="round" stroke-linejoin="round">'+
  P(left,ink('pool'),ink('edge'),2)+P(right,ink('dusk'),ink('edge'),2)+
  P(left,ink('caustic'))+P(right,ink('caustic'))+
  P(body,ink('tide'))+
  P('M191 99C240 42 311 108 372 135S502 182 528 129C496 208 411 176 370 151S239 61 191 99Z',ink('shine'))+
  L('M206 75C281 28 357 151 470 148C507 147 530 133 531 108',ink('shine'),4)+
  L('M195 115C233 60 315 127 370 159C454 207 540 187 533 108',ink('edge'),2)+
  P('M492 42C551 41 596 165 491 194C535 172 555 109 518 85C509 79 492 76 468 83C473 69 478 56 492 42Z',ink('caustic'))+
  L('M391 132C440 153 490 170 520 141C548 114 532 70 489 78',ink('shine'),3)+
  L('M408 178C463 203 510 206 541 171C576 132 551 68 527 53',ink('shine'),5)+
  P(front,ink('ice'),ink('edge'),1.8)+P(front,ink('caustic'))+
  P('M170 133C165 191 212 223 286 184C356 148 490 1 540 65C472 34 370 221 251 229C183 233 147 167 170 133Z',ink('ice'))+
  P('M165 148C183 300 383 141 432 92C345 162 310 204 218 196C188 193 172 175 165 148Z',ink('caustic'))+
  L('M165 139C170 210 245 213 321 158S467 23 524 52',ink('shine'),4)+
  L('M185 166C268 261 419 -10 513 39',ink('shine'),3)+
  L('M529 65C461 20 364 215 250 227C185 234 151 171 171 126',ink('edge'),2.6)+
  L('M342 178C305 204 263 225 229 221C175 215 155 151 182 103',ink('shine'),3)+
  L('M180 137C184 99 208 86 232 84',ink('shine'),5)+
  L('M422 84C455 60 476 53 485 53','#fff',4)+
  L('M242 186C271 179 295 164 312 150','#f2ffff',2.3)+
  '</g>'
 add('glass','720 270','none',glassLoop)
}
{
 const rnd=rng(220)
 const ridge=(pts,fill,foot,diff=5,edge='',direction=1)=>{
  const data=[];let lines=''
  for(let i=1;i<pts.length;i++){
   const [a,b]=pts[i-1],[x,y]=pts[i],count=(x-a)/3;
   for(let k=0;k<count;k++){
    const t=k/count,H=(b+(y-b)*t)+(rnd()-.5)*diff+Math.sin((k+a)/4)*diff*.25,X=Math.round(a+3*k)
    data.push(point(X,H))
    if(edge&&rnd()<.48&&foot-H>12){
      const size=Math.round((.1+rnd()*.7)*(foot-H))
      lines+='M'+point(X,H+1)+'q'+point(1+direction*size*.07,size*.46)+' '+point(direction*size*.31,size)
    }
   }
  }
  return P('M'+data.join('L')+'L'+point(731,foot)+'H-10Z',fill)+(edge?g('translate(0)',L(lines,edge,1.5),'opacity=".26"'):'')
 }
 const pine=(x,y,s,flip=false)=>g(`translate(${x},${y}) scale(${flip?-s:s},${s})`,
   P('M-2 0Q-3-14 0-31L-12-41L1-34Q4-51 0-65Q5-59 4-50L12-55L4-46L3-26L20-36L3-22L3 0Z','#16463e')+
   [[0,-62,14],[15,-56,10],[-13,-48,17],[3,-45,8],[18,-37,15],[-9,-32,11],[27,-29,12]].map(([a,b,l])=>g('translate('+a+' '+b+') scale('+l/15+')',P('M-15 3Q-16-2-10-3Q-8-9-3-6Q-1-10 6-7Q8-5 9-3Q14-4 16 1Q7 4-2 2Q-10 5-15 3Z','#16463e'))).join(''))
 const birds=[[315,62,1],[340,53,.68],[363,62,.55],[294,75,.53]].map(([x,y,s])=>g('translate('+x+' '+y+') scale('+s+')',L('M-12-3Q-3-3 0 3Q4-4 13-5','#244842',2.6))).join('')
 const pagoda=g('translate(169 161) scale(.91)',
   P('M-10 0V-44H10V0H6V-19H-6V0Z','#173e35')+P('M0-86L3-63H-3Z','#173e35')+
   join(3,i=>g('translate(0 '+(-61+i*17)+') scale('+(1+i*.24)+')',P('M-19 5Q-10 7-1-4L2-4Q11 7 19 5L13 10H-13Z','#163e35')+R(-8,10,16,4,'#a65339')+L('M-5 10v4M5 10v4','#e4bc80',2))))
 const boat=g('translate(413 229)',
   P('M-38-6Q-19-1 30-5L38-8L29 1H-30Z','#15392f')+L('M5-5L6-46','#414e42',1.7)+P('M3-40L-13-12L4-10Z','#bb4f35')+P('M8-34Q20-21 20-10L8-8Z','#df9162')+L('M-20 5h45M-2 11h14','#578472',1.4))
 add('hills','720 270','#f4eedb',
  C(487,69,38,'#ce6749')+P('M332 35H526L596 38H407ZM307 92H553L448 98H344Z','#f5efdf')+
  ridge([[-8,119],[74,80],[108,88],[178,49],[219,91],[250,74],[288,127],[319,104],[348,115],[410,62],[433,82],[461,107],[518,103],[590,55],[615,58],[668,5],[730,48]],'#ccd8c5',153,5)+
  ridge([[-6,55],[88,112],[128,102],[186,133],[214,98],[227,99],[274,145],[292,141],[339,152],[374,105],[386,113],[404,104],[432,130],[454,121],[491,143],[532,135],[572,89],[618,70],[643,76],[698,33],[730,67]],'#9bbbb0',170,6,'#537a69')+
  P('M0 157C123 154 230 172 340 161Q430 153 594 159L428 168Q439 174 720 161V270H0Z','#eeeeda')+
  P('M173 184L436 177L365 182L435 183L352 191H53Z M295 204L600 191L536 199L699 213H489L565 205Z M131 218H383L310 222H428L248 231Z M188 244H387L333 247H493L207 255Z','#b7cfbb')+
  ridge([[-6,92],[36,64],[70,86],[85,77],[119,137],[170,151],[181,147],[226,169],[257,166],[286,177],[340,184],[730,184]],'#568f80',184,4,'#194c47',-1)+
  P('M-2 178L337 184L410 185L227 191H0Z','#548879')+
  ridge([[-8,202],[400,202],[481,186],[503,182],[520,158],[542,163],[565,134],[592,146],[626,110],[660,93],[690,88],[729,44]],'#34746d',203,5,'#174a44')+
  P('M361 202L720 194V225L547 209L425 209L473 206Z','#33746c')+
  pagoda+pine(126,166,.77)+pine(211,177,.65)+pine(224,181,.49)+pine(579,169,.52)+pine(645,133,.66)+pine(620,150,.86,true)+birds+boat+
  P('M0 126Q45 129 68 170L112 182L138 207L210 222L228 237L306 257L339 270H0Z M720 146Q682 160 665 189L624 197L589 239L518 246L481 270H720Z','#204f48')+
  P('M0 199L72 206L97 229L183 251L188 270H0Z M721 217L669 225L586 267L532 271H720Z','#113d39')+
  pine(44,196,1.45)+pine(86,211,.87,true)+pine(683,205,1.55,true)+pine(652,218,.87)+pine(17,175,.97,true)+pine(133,221,.45)+pine(622,236,.53)+
  join(16,i=>{let x=300+rnd()*247,y=212+rnd()*58;return L('M'+point(x,y)+'h'+Math.round(rnd()*35+8),'#fff9e7',1.5)}))
}
{
 const ink='#22282c',red='#cd462d',blue='#234b88',cream='#ede7d5',yellow='#e3a628'
 const arc=(x,y,col,reverse)=>P('M'+x+' '+y+'a135 135 0 0 '+reverse+' 270 0Z',col)
 add('bau','720 270',cream,
  R(0,0,135,270,ink)+C(67.5,67.5,54,yellow)+
  join(4,i=>join(4,j=>((i+j)%2?R(i*33.75,135+j*33.75,33.85,33.85,cream):'')))+
  R(135,0,135,135,blue)+P('M135 0L270 0V135Z',red)+R(270,0,135,135,yellow)+
  R(135,135,270,135,yellow)+arc(135,135,red,0)+
  R(405,0,135,270,blue)+P('M405 269.8L540 135V270Z',ink)+P('M405 0L540 135H405Z',cream)+
  C(270,135,87,ink)+C(270,135,50,cream)+C(270,135,15,blue)+
  R(540,0,180,135,cream)+join(10,i=>L('M'+(545+18*i)+' 0v135',ink,6))+
  R(540,135,180,135,red)+P('M540 270A135 135 0 0 1 675 135L675 270Z',cream)+
  P('M540 270A95 95 0 0 1 635 175L635 270Z',ink)+
  P('M540 270A55 55 0 0 1 595 215L595 270Z',yellow)+
  C(439,103,14,red))
}

{
 const rnd=rng(431)
 const stars=join(110,()=>C(+(rnd()*720).toFixed(1),+(rnd()*216).toFixed(1),+(rnd()*1.45+.35).toFixed(1),rnd()<.4?'#9db3c4':'#ffe9bb'))
 const star=(x,y,z)=>g('translate('+x+' '+y+') scale('+z+')',P('M0-14L2-2L10 0L2 2L0 14L-2 2L-10 0L-2-2Z','#ffe7b9'))
 const orbital=(rx,ry,col,w)=>`<ellipse cx="0" cy="0" rx="${rx}" ry="${ry}" stroke="${col}" stroke-width="${w}" fill="none"/>`
 const earth=g('translate(368 121) rotate(-15)',
  orbital(236,33,'#e6ab80',1.6)+orbital(225,29,'#ffda96',4)+orbital(207,26,'#eba576',20)+orbital(185,20,'#cc6b5b',4)+
  C(0,0,103,'#f4c881')+
  P('M-103 0A103 103 0 0 1-92-46H92A103 103 0 0 1 76 69H-76A103 103 0 0 1-103 0Z','#ec8657')+
  P('M-103 0H103A103 103 0 0 1-103 0Z','#bd5454')+
  P('M-92 46H92A103 103 0 0 1-92 46Z','#7d415d')+
  P('M-64 80.7H64A103 103 0 0 1-64 80.7Z','#483452')+
  L('M-79-65H79M-83-59H83M-95-37H95M-101-12H101M-99 29H99','#ffeea8',2)+
  L('M-96-32H96M-99-25H99M-90 50H90','#ffd087',3)+
  L('M-172 16Q0 51 177 15','#101e32',11)+
  P('M-217 1C-217 49 217 49 217 1L197 0C197 22-197 22-197 0Z','#eba576')+
  L('M-225 0A225 30 0 0 0 225 0','#ffda96',3)+
  L('M-236 0A236 37 0 0 0 236 0','#ffc58c',2)+L('M-190 0A190 19 0 0 0 190 0','#eb947c',3))
 const bases= P('M0 183L29 180L95 215L131 202L209 234L242 224L301 250L354 236L431 249L489 215L535 202L546 209L621 152L643 173L692 138L720 116V270H0Z','#654059')+
 P('M538 215L621 152L587 196L583 198L561 223ZM670 158L722 115L694 165L690 148L677 157Z','#e9896d')+
 P('M0 182L29 176L44 191L55 192L82 201L146 242L218 228L250 247L286 249L305 262L400 256L427 264L474 252L499 224L534 221L542 210L550 217L602 185L630 198L688 169L720 164V270H0Z','#35304c')+
 P('M0 161L48 197L58 196L106 220L120 220L177 248L231 246L282 270H0Z M720 177L653 223L630 214L572 237L538 238L465 270H720Z','#121c32')
 add('space','720 270','#14233b',stars+star(193,48,1.2)+star(564,61,.7)+star(488,186,1.1)+star(48,116,.76)+
  L('M16 0Q117 75 130 161M670 0Q567 171 380 265','#54748a',1.2)+
  C(97,90,17,'#72adae')+P('M91 74A17 17 0 1 0 113 94Q99 101 91 74Z','#3b6682')+
  C(606,92,12,'#fbbf6a')+C(212,131,3,'#eb8268')+earth+
  P('M43 36L148 70L39 39Z M88 35L171 58L95 35Z','#eedda6')+
  bases+L('M280 269L437 267M321 259L361 258','#e9956e',2.5))
}
{
 const dark='#274d43',leafGreen='#6d886a',light='#bbbd89',cream='#fff3d9',sun='#dda95e',wine='#83403e',rose='#c67871'
 const leaf=(x,y,r,z,b)=>g('translate('+x+' '+y+') rotate('+r+') scale('+z+')',
  P('M0 0C-12-26-37-55-4-115C-1-83 42-66 0 0Z',b,dark,2)+
  L('M0 0Q8-58-4-105M0-19L14-48M1-34L-15-67M4-51L12-67',b===dark?'#adc191':dark,1.6))
 const blossom=(x,y,s,angle)=>g('translate('+x+' '+y+') rotate('+angle+') scale('+s+')',
  join(7,i=>g('rotate('+(360/7*i).toFixed(1)+')',P('M0 0C-4-14-44-35-22-61C-14-70-10-57-2-68C8-72 35-54 25-34Q22-21 0 0Z',i%2?'#f4d5b3':'#fcdfc1',wine,1.7)+
    L('M-9-16Q-22-33-20-53M4-13Q11-34 6-53M-2-17Q-8-34-6-57','#cd8880',1.25)))+
  join(6,i=>g('rotate('+(i*60+20)+')',P('M0 0C-23-10-23-45-4-47C10-44 15-54 18-32C18-22 5-13 0 0Z',i%2?rose:'#df9180',wine,1.5)+L('M0-8L-4-39M6-12L11-31M-7-12L-14-31','#f9c9ae',1.5)))+
  C(0,0,20,wine)+join(12,i=>g('rotate('+i*30+')',C(0,15,2.3,cream)))+C(0,0,10,sun)+C(0,0,4,dark))
 const stems='M-30 274C30 132 245 88 124-10M115 292C363 231 246 28 386 34C447 41 418 104 383 97M332 281Q437 236 483 142T766-31M438 279C510 228 688 289 730 121M687 274Q708 209 609 151Q530 120 559-23M20 224Q32 70 99 98C156 118 93 192 70 132M226 245Q148 233 132 194'
 const vine=(x,y,r,s)=>g('translate('+x+' '+y+') scale('+s+') rotate('+r+')',
  L('M0 114C65 72-17 42 15 0Q48-27 58 6Q60 24 43 23Q33 19 41 11',dark,3)+
  L('M8 115C76 69-8 43 18 3Q32-10 47 0','#b68249',2)+C(43,12,4,wine))
 add('flora','720 270','#eeead3',C(358,113,106,'#e2d5ae')+`<circle cx="358" cy="113" r="113" stroke="#b18550" stroke-width="2" fill="none"/>`+
  L(stems,dark,10)+L(stems,'#bba769',3)+
  [[8,202,-14,1.1],[24,169,10,1.49],[19,227,75,1.04],[48,205,67,1.08],[122,159,3,1.4],[157,137,-9,1.3],[161,138,48,1.55],[225,271,-68,1.32],[234,260,-44,1],[282,209,-21,1.44],[303,184,5,.93],[363,265,-7,1.25],[356,282,44,1.25],[320,278,-44,.99],[465,179,-11,1.4],[512,119,-22,1.06],[525,121,20,.98],[526,249,17,1.19],[496,258,47,1.4],[574,228,30,1.25],[614,224,68,1.13],[693,169,0,1.57],[667,154,21,1.49],[645,139,-31,1.5],[687,238,-47,1.11],[703,262,-20,1.43],[131,263,-89,1.01]].map(([x,y,r,z],i)=>leaf(x,y,r,z,[dark,leafGreen,light,leafGreen][i%4])).join('')+
  vine(234,87,21,.95)+vine(412,191,15,.88)+vine(336,65,2,.73)+vine(8,64,12,.72)+
  blossom(570,115,1.22,-13)+blossom(173,137,1.31,14)+blossom(398,166,.74,13)+blossom(88,255,.63,-3)+
  L('M0 9H720M0 260H720','#b28c49',2))
}

{
 const dark='#0d2f30',brass='#c7a366',light='#f0d695',night='#0d282a',teal='#205052'
 const arc=(r,fill,stroke='none',w=2)=>`<circle cx="360" cy="223" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${w}"/>`
 const half=g('translate(0)',L('M-20 44L169 233M-20 63L169 252M50 0L242 192M60 0L252 192M128 0L310 182M137 0L310 173',brass,2)+
  P('M-10 58L161 229V187L242 269H-10Z',night,brass,2)+
  join(13,i=>L('M'+i*9+' 270L0 '+(257-i*13),brass,2))+
  P('M52 270V154H75V128H110V154H134V271Z',teal,brass,2)+L('M62 270V165H81V138H103V165H123V270',light,2.2)+
  P('M142 270V202H159V181H186V146H205V123H236V146H252V175H269V205H300V270Z',dark,light,2.3)+
  join(5,i=>L('M'+(196+i*11)+' 270V'+(158-(2-Math.abs(i-2))*11),brass,2.4))+
  P('M112 270V238H157V216H189V241H208V270Z',night,brass,2)+
  P('M216 283L327 172V270Z',night,brass,2)+join(6,i=>L('M'+(235+i*16)+' 282L343 '+(173+i*16),brass,2)))
 add('deco','720 270',dark,
  arc(213,'none',brass)+arc(203,teal,brass)+
  g('translate(360 222)',join(27,i=>g('rotate('+(-84.5+i*6.5)+')',P('M0 0L-4-201Q0-206 4-201Z',i%2?'#497065':brass))))+
  arc(159,'none',light)+arc(151,'none',light)+arc(114,light,brass)+arc(104,'none',dark)+arc(99,'none',dark)+
  half+g('translate(720 0) scale(-1 1)',half)+
  P('M300 270V176H318V140H332V108H346V83L360 43L374 83V108H388V140H402V176H420V270Z',dark,light,2.4)+
  L('M314 270V185H329V150H342V118H353V90L360 69L367 90V118H378V150H391V185H406V270M360 92V256',brass,3)+
  P('M0 254H185L207 236H276L360 164L443 236H513L536 254H720V277H0Z',night,light,2)+
  P('M268 270L360 187L452 270Z',teal,brass,3)+P('M298 270L360 213L422 270Z',dark,brass,2)+
  P('M322 270L360 236L398 270Z',brass)+L('M0 10H720M0 261H181M539 261H720',brass,2))
}
{
 const rnd=rng(1351)
 // Reduce the lake to one compound path per ink. Paint order is
 // resolved on a small grid instead of keeping thousands of SVG nodes.
 const grid=Array.from({length:60},()=>Array(160))
 const row=(x,y,w,h,c)=>{
   for(let j=Math.max(0,y);j<Math.min(60,y+h);j++){
     if(x<160&&x+w>0)grid[j].fill(c,Math.max(0,x),Math.min(160,x+w))
   }
 }
 const a='#2c2659',b='#181a3f',c='#55467c',yellow='#ffd892',apricot='#efa283',pink='#d97d95',lilac='#a575b4'
 row(0,0,160,11,'#51458e');row(0,11,160,8,'#8260af');row(0,19,160,7,lilac);row(0,26,160,6,pink);row(0,32,160,7,apricot)
 for(let i=0;i<49;i++)row(Math.floor(rnd()*160),Math.floor(rnd()*22),1,1,i%4?'#b2acf9':'#fff3cb')
 for(const [x,y] of [[40,6],[79,15],[134,11],[14,14]]){row(x,y-1,1,3,'#ffe9bc');row(x-1,y,3,1,'#ffe9bc')}
 for(let i=-11;i<=11;i++){const half=Math.round(Math.sqrt(128-i*i));row(110-half,21+i,half*2+1,1,i<4?'#ffe3a2':'#ffc186')}
 for(const [x,y,k] of [[0,8,24],[18,16,27],[16,24,39],[52,8,18],[57,22,19],[80,18,11],[118,21,22],[137,16,32],[103,29,29]]){
   row(x,y,k,2,'#f4a58f');row(x+3,y-1,k-7,2,'#ed99a4');row(x+6,y-3,Math.max(2,k-15),2,'#d991bc');row(x-5,y+1,k,1,'#ffc097')
 }
 const range=(pts,ink,floor,jit)=>{
  for(let i=1;i<pts.length;i++){
   let [x1,y1]=pts[i-1],[x2,y2]=pts[i]
   for(let x=x1;x<x2;x++){
    const y=Math.round(y1+(y2-y1)*(x-x1)/(x2-x1)+(rnd()-.5)*jit)
    row(x,y,1,floor-y,ink)
   }
  }
 }
 range([[0,25],[22,28],[34,20],[43,27],[48,25],[57,32],[63,29],[78,23],[83,24],[89,29],[92,28],[107,36],[125,30],[133,32],[149,23],[160,25]],'#925b91',40,1.2)
 range([[0,29],[14,23],[30,34],[41,32],[48,35],[61,28],[70,33],[88,35],[96,31],[107,38],[124,36],[136,28],[149,31],[160,26]],c,40,1.4)
 row(0,39,160,2,'#e295a5');row(0,41,160,19,'#7566b0')
 for(let i=0;i<85;i++)row(Math.floor(rnd()*154),Math.floor(rnd()*17+41),Math.ceil(rnd()*13),1,i%2?'#b488c5':'#494a92')
 for(let i=0;i<35;i++)row(Math.round(rnd()*20+96),Math.round(rnd()*17+39),Math.ceil(rnd()*14),1,i%3?apricot:yellow)
 const pine=(x,y,h,col)=>{
  row(x,y-h,1,h,col)
  for(let i=1;i<=3;i++)for(let j=0;j<=i+2;j++){
    const k=Math.round((j+i*.35)*h/34);row(x-k,y-h+Math.ceil(h*(i*.18-.15+j*.048)),k*2+1,Math.max(1,Math.round(h*.066)),col)
  }
 }
 for(let i=0;i<40;i++)pine(Math.floor(rnd()*94),40,Math.round(rnd()*9+3),a)
 for(let i=0;i<24;i++)pine(Math.floor(rnd()*45)+118,40,Math.round(rnd()*9+4),a)
 range([[0,27],[22,32],[33,37],[52,42],[65,47],[80,50],[94,58],[114,58],[144,42],[160,36]],b,60,1.4)
 row(34,33,21,11,'#38294d');row(38,31,12,4,'#38294d')
 for(let i=0;i<8;i++){row(31+i,35-i,27-i*2,1,b);row(31+i,35-i,3,1,'#c66e74')}
 row(51,24,2,7,b)
 for(let j=0;j<3;j++)row(36+j*7,37,3,4,yellow)
 row(37,38,1,3,'#e98357');row(50,40,3,1,'#ae5167')
 for(const [x,y,h] of [[6,43,40],[26,45,31],[18,47,38],[0,47,39],[147,53,33],[157,49,41],[137,58,20],[63,49,19]])pine(x,y,h,b)
 row(59,47,40,2,b);for(let i=0;i<5;i++)row(65+8*i,47,1,8,b)
 const paths=new Map()
 grid.forEach((line,y)=>{
   for(let x=0;x<160;){
     const ink=line[x]??c
     let end=x+1
     while(end<160&&(line[end]??c)===ink)end++
     if(ink!==c)paths.set(ink,(paths.get(ink)??'')+`M${x} ${y}H${end}v1H${x}Z`)
     x=end
   }
 })
 const pixels=Array.from(paths,([ink,path])=>P(path,ink)).join('')
 add('pixel','160 60',c,'<g shape-rendering="crispEdges">'+pixels+'</g>')
}
