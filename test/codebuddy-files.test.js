'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const sync=require('../scripts/session-sync');
const {createCodeBuddyFiles}=require('../scripts/codebuddy-files');
function fixture(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'codedaddy-files-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const files=createCodeBuddyFiles({root,sync}),cwd='/fixture';
  files.register({id:'source',user_id:'user-a',cwd,title:'Fixture'});
  files.register({id:'target',user_id:'user-b',cwd,title:'Fixture'});
  const base=path.join(root,'user-a','CodeBuddyIDE','user-a','history',crypto.createHash('md5').update(path.normalize(cwd)).digest('hex'));
  fs.mkdirSync(path.join(base,'source','messages'),{recursive:true});
  fs.writeFileSync(path.join(base,'index.json'),JSON.stringify({conversations:[{id:'source',type:'craft',name:'Fixture',createdAt:'2026-01-01',lastMessageAt:'2026-01-01'}],current:'source'}));
  fs.writeFileSync(path.join(base,'source','index.json'),JSON.stringify({messages:[{id:'message',role:'user'}],requests:[]}));
  fs.writeFileSync(path.join(base,'source','messages','message.json'),JSON.stringify({id:'message',role:'user',message:'fixture',extra:{conversationId:'source'}}));
  return {root,files,base};
}
test('backup aliases resolve to official owners before native history paths are constructed',t=>{
  const {root,base}=fixture(t);
  const files=createCodeBuddyFiles({root,sync,resolveAccountUid:uid=>uid==='enterprise-backup'?'user-a':uid});
  files.register({id:'source',user_id:'enterprise-backup',cwd:'/fixture'});
  assert.equal(files.snapshot(null,'source').records.length,1);
  assert.ok(files.collect('source').every(file=>file.source.startsWith(base)));
  assert.equal(fs.existsSync(path.join(root,'enterprise-backup')),false);
});
test('native history copy uses the shared guarded transaction and publishes a complete workspace index',async t=>{
  const {root,files}=fixture(t);
  const source=files.snapshot(null,'source',['target']),target=files.snapshot(null,'target',['source']);
  assert.equal(source.records.length,1);assert.equal(target.records,null);
  const result=await sync.applySnapshotAsync(source,target,{backupRoot:path.join(root,'backups'),commit:async verify=>{await verify();await files.publish('target','source');}});
  assert.ok(result.copiedBytes>0);
  assert.equal(sync.compareSnapshots(files.snapshot(null,'source',['target']),files.snapshot(null,'target',['source'])).kind,'equal');
  const copied=files.collect('target');assert.equal(copied.length,2);
  const message=JSON.parse(fs.readFileSync(copied.find(f=>f.path.includes('/messages/')).source));assert.equal(message.extra.conversationId,'target');assert.equal(message.message,'fixture');
  const index=JSON.parse(fs.readFileSync(path.join(path.dirname(path.dirname(copied[0].source)),'index.json')));assert.equal(index.conversations[0].id,'target');
});
test('native history copy rolls files back when metadata commit fails',async t=>{
  const {root,files}=fixture(t);
  await assert.rejects(sync.applySnapshotAsync(files.snapshot(null,'source'),files.snapshot(null,'target'),{backupRoot:path.join(root,'backups'),commit:async()=>{throw Error('fixture failure');}}),/fixture failure/);
  assert.equal(files.snapshot(null,'target').files.size,0);
});
test('native history rejects partial messages, unknown owners, traversal and symlink paths',async t=>{
  const {files,base}=fixture(t);
  assert.throws(()=>files.snapshot(null,'unknown'),/归属/);
  assert.throws(()=>files.register({id:'x',user_id:'../escape',cwd:'/fixture'}),/无效/);
  fs.unlinkSync(path.join(base,'source','messages','message.json'));
  assert.throws(()=>files.snapshot(null,'source'),/缺少消息/);
  await assert.rejects(files.restore({record:{id:'source'},files:[{path:'workspace/sessions/source/../../escape',data:'eA=='}]},'target',false),/路径/);
});

test('ownership migration moves all native paths and rolls back on a failed native commit',async t=>{
  const {files}=fixture(t);
  const before={conversationId:'source',userId:'user-a',cwd:'/fixture'},after={...before,userId:'user-b'};
  const original=files.collect('source').map(f=>f.source);
  await assert.rejects(files.commit([{id:'source',before,after}],async()=>{throw Error('denied');}),/denied/);
  assert.deepEqual(files.collect('source').map(f=>f.source),original);
  await files.commit([{id:'source',before,after}],async()=>({changed:1}));
  assert.ok(files.collect('source').every(f=>f.source.includes(path.join('user-b','CodeBuddyIDE','user-b'))));
});

test('encrypted-transfer file mapping restores messages under a new owner and session identity',async t=>{
  const {files}=fixture(t);
  const archive={record:{id:'source'},files:files.collect('source').map(f=>({path:f.path,data:fs.readFileSync(f.source).toString('base64')}))};
  await files.restore(archive,'target',false);
  const copy=files.collect('target');const message=JSON.parse(fs.readFileSync(copy.find(f=>f.path.includes('/messages/')).source));
  assert.equal(message.extra.conversationId,'target');assert.equal(message.message,'fixture');
});

test('native deletion rolls files and workspace index back when the service rejects a running session',async t=>{
  const {files,base}=fixture(t);
  const index=fs.readFileSync(path.join(base,'index.json'),'utf8');
  await assert.rejects(files.deleteSessions(['source'],async()=>{throw Error('busy');}),/busy/);
  assert.equal(files.snapshot(null,'source').records.length,1);
  assert.equal(fs.readFileSync(path.join(base,'index.json'),'utf8'),index);
  await files.deleteSessions(['source'],async()=>({changed:1}));
  assert.equal(files.snapshot(null,'source').files.size,0);
});

test('workspace parse failures do not disclose stored text',async t=>{
  const {files,base}=fixture(t);
  fs.writeFileSync(path.join(base,'index.json'),'{private fixture');
  await assert.rejects(files.publish('target','source'),e=>!e.message.includes('private fixture') && /索引/.test(e.message));
});

test('native file-tree attachments survive the real encrypted archive codec',async t=>{
  const {root,files,base}=fixture(t);
  const tree=path.join(path.dirname(path.dirname(base)),'file-tree',path.basename(base),'source');
  fs.mkdirSync(tree,{recursive:true});fs.writeFileSync(path.join(tree,'snapshot.bin'),Buffer.from([0,1,255]));
  const {writeSessionTransfer,readSessionTransfer}=require('../scripts/session-transfer');
  const archive=path.join(root,'export.wds');
  await writeSessionTransfer(archive,[{record:{id:'source'},files:files.collect('source')}],'fixture-password');
  const decoded=await readSessionTransfer(archive,'fixture-password',path.join(root,'decoded'));
  await files.restore(decoded.sessions[0],'target',true);
  const copied=files.collect('target').find(f=>f.path.startsWith('codebuddy-file-tree/'));
  assert.ok(copied);assert.deepEqual(fs.readFileSync(copied.source),Buffer.from([0,1,255]));
});

test('size and invalidation probes use metadata without reading conversation bodies',async t=>{
  const {files}=fixture(t);
  const read=fs.readFileSync;fs.readFileSync=()=>{throw Error('content read forbidden');};
  try {
    const sizes=await files.sync.readSessionSizes(null,['source']);assert.ok(sizes.get('source')>0);
    assert.match(await files.sync.readSessionQuickFingerprintAsync(null,'source'),/^[a-f0-9]{64}$/);
  }finally{fs.readFileSync=read;}
});

// 列表页只读缓存：首次调用先返回 null，体积由后台补齐；补齐后同 id 能读到真实字节数。
// 默认调用（同步/归档）不传 cachedOnly，必须当场算出完整结果 —— 否则会静默少算。
test('cached session sizes answer immediately and fill in from the background sweep',async t=>{
  const {files}=fixture(t);
  const first=await files.sync.readSessionSizes(null,['source'],{cachedOnly:true});
  assert.equal(first.get('source'),null);
  let filled=null;
  for(let i=0;i<300;i++){
    const again=await files.sync.readSessionSizes(null,['source'],{cachedOnly:true});
    if(again.get('source')!==null){filled=again.get('source');break;}
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.ok(filled>0,'后台补齐后应能读到真实体积');
  assert.equal(filled,(await files.sync.readSessionSizes(null,['source'])).get('source'));
});

// 客户端删除的会话在登记表里只剩墓碑，旧安装遗留的历史甚至没有记录：用量统计
// 必须按账号历史树读取，否则对应日期的 Token 会凭空变成 0。
test('usage collection reads account history trees including deleted or unregistered sessions',async t=>{
  const {root,files,base}=fixture(t);
  const cwd='/fixture';
  const gone=path.join(root,'user-b','CodeBuddyIDE','user-b','history',crypto.createHash('md5').update(path.normalize(cwd)).digest('hex'),'gone');
  fs.mkdirSync(path.join(gone,'messages'),{recursive:true});
  fs.writeFileSync(path.join(gone,'index.json'),JSON.stringify({messages:[],requests:[{
    id:'request-1',type:'craft',state:'complete',startedAt:Date.parse('2026-09-20T10:00:00+08:00'),
    usage:{inputTokens:10,outputTokens:2},
  }]}));
  const options=files.tokenOptions();
  assert.deepEqual(options.files.map(file=>path.relative(root,file)).sort(),[
    path.join('user-a','CodeBuddyIDE','user-a','history',path.basename(base),'source','index.json'),
    path.join('user-b','CodeBuddyIDE','user-b','history',crypto.createHash('md5').update(path.normalize(cwd)).digest('hex'),'gone','index.json'),
  ]);
  assert.equal(options.sourceSession(path.join(base,'source','index.json')),'source');
  assert.equal(options.sessionAccounts.gone,'user-b');
  const {scanTokenStatsCached}=require('../scripts/token-stats.js');
  const stats=scanTokenStatsCached(root,{...options,days:7,now:Date.parse('2026-09-21T12:00:00+08:00'),accountOptions:[{uid:'user-b'}]});
  assert.deepEqual(stats.totals,{input:10,output:2,cacheRead:0,cacheWrite:0,total:12,calls:1});
  assert.equal(stats.accounts[0].account,'user-b');
});

// 枚举整棵历史树约 150ms；窗口内复用结果，刷新（refresh）必须重新扫描，
// 否则刚刚结束的会话在点击刷新后仍然看不到。
test('history index is reused inside the window and re-walked on refresh',async t=>{
  const {root,files}=fixture(t);
  assert.equal(files.tokenOptions({refresh:true}).files.length,1);
  const late=path.join(root,'user-b','CodeBuddyIDE','user-b','history',crypto.createHash('md5').update('/fixture').digest('hex'),'late');
  fs.mkdirSync(path.join(late,'messages'),{recursive:true});
  fs.writeFileSync(path.join(late,'index.json'),JSON.stringify({messages:[],requests:[]}));
  assert.equal(files.tokenOptions().files.length,1,'the cached index must be reused inside the window');
  assert.equal(files.tokenOptions({refresh:true}).files.length,2,'refresh must re-walk the history tree');
  assert.equal(files.tokenOptions().files.length,2,'the refreshed index becomes the cached one');
});

test('token history excludes owners belonging to the other CodeBuddy profile',async t=>{
  const {root,files,base}=fixture(t);
  const foreign=path.join(root,'user-b','CodeBuddyIDE','user-b','history',path.basename(path.dirname(base)),'foreign');
  fs.mkdirSync(foreign,{recursive:true});
  fs.writeFileSync(path.join(foreign,'index.json'),JSON.stringify({messages:[],requests:[]}));
  const all=files.tokenOptions({refresh:true});
  assert.equal(all.files.length,2);
  const filtered=files.tokenOptions({excludeOwners:['user-b']});
  assert.equal(filtered.files.length,1);
  assert.equal(filtered.sessionAccounts.foreign,undefined);
  assert.equal(filtered.sourceSession(path.join(foreign,'index.json')),'');
});

// 共享（user_id 置空）在 CodeBuddy 下是纯元数据变更：正文留在原账号目录，
// 由共享对账按当前登录账号搬过去。commit 绝不能拿空归属去拼路径。
test('sharing to an empty owner changes metadata only and leaves the body in place',async t=>{
  const {files,base}=fixture(t);
  const before={conversationId:'source',userId:'user-a',cwd:'/fixture'},after={...before,userId:''};
  const original=files.collect('source').map(f=>f.source);
  await files.commit([{id:'source',before,after}],async()=>({changed:1}));
  assert.deepEqual(files.collect('source').map(f=>f.source),original,'共享不得搬动正文');
  assert.ok(fs.existsSync(path.join(base,'source','index.json')));
});

// 取消共享时正文在共享记录给出的 bodyUid 下（归属是空串，不能当路径用）。
test('unsharing moves the body back from the recorded body owner',async t=>{
  const {root,files,base}=fixture(t);
  const bodyOwner=path.join(root,'user-b','CodeBuddyIDE','user-b','history',crypto.createHash('md5').update(path.normalize('/fixture')).digest('hex'));
  fs.mkdirSync(bodyOwner,{recursive:true});
  fs.renameSync(path.join(base,'source'),path.join(bodyOwner,'source'));
  files.register({id:'source',user_id:'',body_user_id:'user-b',cwd:'/fixture',title:'Fixture'});
  const before={conversationId:'source',userId:'',cwd:'/fixture'},after={...before,userId:'user-a'};
  await files.commit([{id:'source',before,after,bodyUid:'user-b'}],async()=>({changed:1}));
  assert.ok(fs.existsSync(path.join(base,'source','index.json')),'正文必须搬回归属账号');
  assert.equal(fs.existsSync(path.join(bodyOwner,'source')),false);
});

test('body location helpers find, move and report the owning account',async t=>{
  const {root,files,base}=fixture(t);
  const otherAccount=path.join(root,'user-b','CodeBuddyIDE','user-b','history');
  fs.mkdirSync(otherAccount,{recursive:true});
  assert.equal(files.hasBody('user-a','source','/fixture'),true);
  assert.equal(files.hasBody('user-b','source','/fixture'),false);
  assert.equal(files.locateBody('source','/fixture',['user-b','user-a']),'user-a');
  assert.equal(files.locateBody('source','/fixture',['user-b']),'');
  assert.equal(files.locateBody('source','/fixture',['../escape','user-a']),'user-a','非法账号名必须被跳过');
  assert.deepEqual(files.accountDirs().sort(),['user-a','user-b']);
  await files.moveBody('source','user-a','user-b',{cwd:'/fixture',title:'Fixture'});
  assert.equal(files.hasBody('user-a','source','/fixture'),false);
  assert.equal(files.hasBody('user-b','source','/fixture'),true);
  const target=path.join(root,'user-b','CodeBuddyIDE','user-b','history',crypto.createHash('md5').update(path.normalize('/fixture')).digest('hex'));
  const index=JSON.parse(fs.readFileSync(path.join(target,'index.json'),'utf8'));
  assert.equal(index.conversations.some(c=>c.id==='source'),true,'目标工作区索引必须补上该会话');
  assert.equal(files.snapshot(null,'source').records.length,1);
});

test('moving a body refuses to overwrite an existing session in the target account',async t=>{
  const {root,files}=fixture(t);
  const ws=crypto.createHash('md5').update(path.normalize('/fixture')).digest('hex');
  const occupied=path.join(root,'user-b','CodeBuddyIDE','user-b','history',ws,'source');
  fs.mkdirSync(occupied,{recursive:true});
  await assert.rejects(files.moveBody('source','user-a','user-b',{cwd:'/fixture',title:'Fixture'}),/未覆盖/);
  assert.equal(files.hasBody('user-a','source','/fixture'),true,'失败必须保持源正文不动');
});

// 1.2.235 回归：旧版共享用符号链接把正文「借」给其它账号，正文搬走后留下大量断链。
// 断链背后没有数据，却会让 safe() 拒绝整条路径，表现为「共享设置失败：会话目录包含符号链接」。
// 清理必须严格限定：只删「目标已不存在且仍在数据根内」的链接，指向外部的链接一个都不能碰。
test('moving a body clears dead symlinks but never follows or deletes links that point outside',async t=>{
  const {root,files}=fixture(t);
  const ws=crypto.createHash('md5').update(path.normalize('/fixture')).digest('hex');
  const dead=path.join(root,'user-b','CodeBuddyIDE','user-b','history',ws,'source');
  fs.mkdirSync(path.dirname(dead),{recursive:true});
  try { fs.symlinkSync(path.join(root,'user-a','CodeBuddyIDE','user-a','history',ws,'gone'),dead,'dir'); }
  catch(error) { t.skip('当前环境无法创建符号链接：'+error.code); return; }
  await files.moveBody('source','user-a','user-b',{cwd:'/fixture',title:'Fixture'});
  assert.equal(fs.lstatSync(dead).isSymbolicLink(),false,'断链必须被清掉，正文才能落位');
  assert.equal(files.hasBody('user-b','source','/fixture'),true);

  // 指向数据根之外的链接：放在被遍历的正文目录内，即使目标不存在也必须保留并被拒绝
  const outside=path.join(root,'user-b','CodeBuddyIDE','user-b','history',ws,'source','escape');
  try { fs.symlinkSync(path.join(os.tmpdir(),'codedaddy-outside-'+crypto.randomUUID()),outside,'dir'); }
  catch(error) { return; }
  assert.throws(()=>files.snapshot(null,'source'),/符号链接/);
  assert.equal(fs.lstatSync(outside).isSymbolicLink(),true,'指向外部的链接不得被删除');
});
