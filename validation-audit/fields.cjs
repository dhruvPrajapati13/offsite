const S=require('../packages/shared/dist')
const fs=require('node:fs')
const rows=[]
const date='2024-02-29', bad='2025-02-29', end='2024-02-28', id='12345678-1234-4789-8abc-000000000001', other=id.replace(/1$/,'2')
const many=(n,x)=>Array(n).fill(x)
function test(key,base,variants={},risk={}){
 const schema=S[key+'Schema']
 const add=(patch,expected)=>{
  const r=schema.safeParse({...base,...patch})
  const actual=r.success?'accept':'reject'
  const result=expected==='review'?(r.success?'REVIEW':'PASS'):actual===expected?'PASS':'FAIL'
  const details=r.success?Object.fromEntries(Object.keys(patch).map(k=>[k,r.data[k]])):r.error.issues.slice(0,3).map(i=>i.path.join('.')+' '+i.message)
  rows.push({schema:key,change:JSON.stringify(patch).slice(0,120),expected:expected==='review'?'reject (proposed)':expected,actual,result,details:JSON.stringify(details).slice(0,140)})
 }
 add({},'accept')
 for(const [field,[yes,no]] of Object.entries(variants)){
  for(const v of yes)add({[field]:v},'accept')
  for(const v of no)add({[field]:v},'reject')
 }
 for(const [field,values] of Object.entries(risk))for(const v of values)add({[field]:v},'review')
}
const x=n=>'X'.repeat(n),text=(n,min=2)=>[[x(min),x(n),"O'Brien",'  Patel  ','પટેલ','राहुल'],['','   ',x(min-1),x(n+1),x(10000),null]]
const email=[['TEST+1@EXAMPLE.TEST'],['a','x@y','a@@b.com','a b@c.com','@x.com','a@b.','']]
const pw=[[x(8),x(128)],['',x(7),x(129)]]
const auth={name:'Owner',companyName:'QA Ltd',email:'user@example.test',password:x(10)}
test('register',auth,{name:text(100),companyName:text(150),email,password:pw},{password:['        ']})
test('login',auth,{email,password:[[x(1)],['',null]]})
test('changePassword',{currentPassword:'abc',newPassword:x(10)},{newPassword:pw,currentPassword:[[],['']]},{newPassword:['        ']})
const phones=['abc','0000000000','+91 123','+91 +91 9876543210','+!@#']
test('createCompany',{name:'Site'},{name:text(150)})
test('updateCompany',{name:'Site'},{name:text(150),address:[[x(500),'line1\nline2'],[x(501)]],phone:[['+91 9876543210','+44 7700900123'],[x(31)]],email:[[''],['bad']]},{phone:phones,pan:['xyz'],gstin:['abc']})
test('project',{name:'Site',startDate:date},{name:text(150),code:[[x(30)],[x(31)]],city:[[x(80)],[x(81)]],endDate:[[date,'2024-03-01'],[bad,end]],stage:[['planning'],['invalid']],latitude:[[-90,90],[-91,91]],longitude:[[-180,180],[-181,181]],siteRadiusM:[[10,10000],[9,10001]],estimatedBudget:[[0,1e13,''],[-1,1e14,'abc','10..2']]},{estimatedBudget:['   ','0x10']})
test('party',{name:'Acme',type:'vendor'},{name:text(150),type:[['worker'],['','bogus']],pan:[['abcde1234f'],['abc']],aadhaar:[['1234-5678-9012'],['123','12345678901a']],gstin:[['23aaaaa0000a1z5'],['123']],openingBalance:[['10,000',-5],['x',1e13]]},{phone:phones,gstin:[x(15)],openingBalance:['1,,2','0x10']})
for(const [key,max] of [['branch',100],['department',100],['costCode',100],['unit',40]])test(key,{name:'Unit',code:'AA',symbol:'kg'},{name:text(max,1)})
test('account',{name:'Bank',type:'bank'},{name:text(80),ifsc:[['hdfc0001234'],['abcd1234567','123']],openingBalance:[[-100,0,'1,000'],['x',1e14]]},{accountNumber:['!!!'],openingBalance:['0x10','1,,2']})
test('transfer',{date,fromAccountId:id,toAccountId:other,amount:1},{toAccountId:[[],[id,'']],amount:[[0.01,1e12],[-1,0,1e13]],date:[[],[bad]]})
test('paymentRequest',{purpose:'Bricks',amount:100},{purpose:text(300,3),amount:[[1,1e12,'10,000','100.50'],[0,-1,0.5,'','   ',1e13,'₹100','ABC','10..5']],attachmentIds:[[many(10,id)],[many(11,id),['bad']]]},{amount:['1,,2','0x10','100.9999','1e10']})
test('paymentRequest',{purpose:'Goods',partyId:id,amount:10},{otherParty:[[],[true]]})
test('materialCategory',{name:'Metal'},{name:text(100)})
test('material',{name:'Steel',unit:'kg'},{name:text(150),unit:[['kg'],[' ',x(21)]],specs:[[x(500)],[x(501)]]})
const line={materialId:id,quantity:1}
for(const key of ['materialRequest','received','usage'])test(key,{date,type:'used',lines:[line]},{date:[[],[bad]],lines:[[many(100,line)],[[],many(101,line),[{...line,quantity:0}],[{...line,quantity:-2}],[{...line,materialId:'bad'}]]]})
test('worker',{name:'Worker',dailyWage:1},{name:text(100),dailyWage:[[0,1e6],[-1,1e7,'']],overtimeRate:[[0,1e5],[-1,1e6]]},{phone:phones})
const entry=h=>[{workerId:id,status:'present',overtimeHours:h}]
test('attendanceMark',{date,entries:entry(1)},{entries:[[entry(0),entry(16)],[[],entry(-1),entry(17)]],date:[[],[bad]]})
test('shift',{name:'Morning',startTime:'09:00',endTime:'17:00'},{startTime:[['08:00'],['17:00','24:00']],breakMinutes:[[0,240],[-1,241]],graceMinutes:[[0,120],[-1,121]]})
test('rosterRangeQuery',{from:'2024-01-01',to:'2024-01-31'},{to:[['2024-01-01'],['2024-02-01','2023-12-30']]})
test('leaveType',{name:'Paid',code:'PL'},{name:text(60),yearlyQuota:[[0,366],[-1,367]],code:[['CL'],['',x(7)]]})
test('weekOff',{weekOffDays:[0]},{weekOffDays:[[[0,6]],[[-1],[7],[0,1,2,3,4,5,6]]]},{weekOffDays:[[1,1]]})
for(const key of ['teamMonthQuery','payrollRunCreate'])test(key,{month:'2026-12'},{month:[['2026-01'],['2026-00','2026-13','2026-1']]})
test('salaryAdvance',{date,memberId:id,amount:500,monthlyRecovery:100},{monthlyRecovery:[[500],[501,-1,0]],amount:[[1e8],[0,1e9]]})
test('task',{name:'Build',startDate:date,endDate:date,plannedQty:1},{name:text(200),endDate:[[],[end,bad]],plannedQty:[[0.001,1e9],[0,-1,1e10]]})
test('taskProgress',{date,quantity:1},{quantity:[[],[0,-1]],note:[[x(1000)],[x(1001)]]})
test('folder',{name:'Files'},{name:text(100,1)})
test('drawing',{name:'Layout'},{name:text(150),category:[[],['bad']]})
test('drawingComment',{body:'OK'},{body:text(2000,1),x:[[0,1],[-1,2]]})
test('approvalLevel',{roleId:id},{memberId:[[],[other]],roleId:[[],[null]]})
const level={roleId:id}
test('approvalRule',{docType:'transaction',name:'Rule',levels:[level],minAmount:10,maxAmount:100},{levels:[[many(6,level)],[[],many(7,level)]],maxAmount:[[10],[9]],minAmount:[[],[-1]]})
test('role',{name:'Inspector',permissions:{}},{name:text(60),permissions:[[],[{bogus:['read']}]]})
test('inviteMember',{name:'Staff',email:auth.email,roleId:id},{name:text(100),email,roleId:[[],['bad']]},{phone:phones})
test('reportQuery',{from:date,to:date},{to:[['2024-03-01'],[end,bad]],month:[['2026-01'],['2026-13']],projectId:[[id],['bad']]})
for(const key of ['financeTransactionQuery','dateRangeQuery'])test(key,{from:date,to:date},{from:[[],[bad]]},{to:[end]})
const esc=v=>'"'+String(v).replaceAll('"','""')+'"'
fs.writeFileSync(__dirname+'/fields.csv','\ufeff'+Object.keys(rows[0]).join(',')+'\n'+rows.map(r=>Object.values(r).map(esc).join(',')).join('\n'))
console.log(rows.length,new Set(rows.map(r=>r.schema)).size,Object.entries(Object.groupBy(rows,r=>r.result)).map(([k,v])=>[k,v.length]))
console.log(rows.filter(r=>r.result==='FAIL').slice(0,5))
