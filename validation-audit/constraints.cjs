const S=require('../packages/shared/dist')
const fs=require('node:fs'),out=[]
function check(field,validator,scenario,value,expected){
 let actual
 try {actual=validator.safeParse(value).success?'accept':'reject'} catch {actual='exception'}
 out.push({field,scenario,expected,actual,result:actual===expected?'PASS':'REVIEW'})
}
function walk(path,t){
 if(t.type==='object'){
  for(const [k,v] of Object.entries(t.shape)) walk(path+'.'+k,v)
  return
 }
 const f=t
 while(['pipe','optional','nullable','default','prefault'].includes(t.type))t=t.type==='pipe'?t.def.in:t.def.innerType
 if(t.type==='object')return walk(path,t)
 if(t.type==='array'){
  check(path,f,'wrong collection type',{},'reject')
  for(const c of t.def.checks||[]){
   if(c._zod.def.minimum>0)check(path,f,'empty selection',[],'reject')
  }
  return walk(path+'[]',t.element)
 }
 check(path,f,'object in scalar field',{unexpected:true},'reject')
 if(t.type==='enum'){
  check(path,f,'invalid option','not-a-valid-option','reject')
  for(const v of t.options)check(path,f,'listed option '+v,v,'accept')
 }
 if(t.type==='boolean')check(path,f,'string instead of boolean','false','reject')
 if(t.type==='number'){
  check(path,f,'non-numeric text','x1','reject')
  check(path,f,'not finite',Infinity,'reject')
  for(const c of t.def.checks||[]){
    const d=c._zod.def
    if(d.check==='greater_than')check(path,f,'below '+d.value,d.value-1,'reject')
    if(d.check==='less_than')check(path,f,'above '+d.value,d.value+1,'reject')
  }
 }
 if(t.type==='string'){
  if(t.minLength>0){
   check(path,f,'empty','', 'reject')
   check(path,f,'whitespace',' '.repeat(t.minLength),'reject')
   check(path,f,'short by one','a'.repeat(t.minLength-1),'reject')
  }
  if(t.maxLength)check(path,f,'long by one','a'.repeat(t.maxLength+1),'reject')
  if(t.format)check(path,f,'malformed '+t.format,'invalid','reject')
 }
}
for(const [k,s] of Object.entries(S))if(k.endsWith('Schema')&&s.safeParse)walk(k,s)
fs.writeFileSync(__dirname+'/constraints.csv',Object.keys(out[0]).join(',')+'\n'+out.map(r=>Object.values(r).map(v=>JSON.stringify(v)).join(',')).join('\n'))
console.log(out.length,new Set(out.map(r=>r.field)).size,new Set(out.map(r=>r.field.split('.')[0])).size,out.filter(r=>r.result!=='PASS').slice(0,6))
