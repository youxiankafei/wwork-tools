'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const identityKeys = new Set(['conversationId','sessionId','conversation_id','session_id','ownerConversationId']);
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(value);

// CodeBuddy's extension owns per-account history trees. Expose their files in
// the existing archive/snapshot vocabulary so panel and sync transactions stay
// shared; never synthesize an empty WorkBuddy transcript for a native session.
function createCodeBuddyFiles({root, sync, resolveAccountUid = uid => uid}) {
  const rows = new Map();
  function parseIndex(text) {
    try { return JSON.parse(text); } catch (_) { throw Error('CodeBuddy 会话索引格式不兼容'); }
  }
  // 共享会话的归属是空串（跨账号可见），正文却在某个具体账号目录下。`body_user_id`
  // 就是那个账号 —— 只用来定位文件，不参与归属判定。有归属的行一律以 user_id 为准，
  // 所以正常会话即使残留该字段也不会走错目录。
  function bodyOwner(row) {
    if (validId(row.user_id)) return row.user_id;
    return validId(row.body_user_id) ? row.body_user_id : '';
  }
  function register(row) {
    // 上游 1.2.20 起先按 account-identity 归一化归属；本 fork 的共享会话允许空 user_id，
    // 因此归属校验仍走 bodyOwner（要求有正文归属），不能用 validId(user_id) 一刀切。
    if (row) row = {...row, user_id: resolveAccountUid(row.user_id)};
    if (!row || !validId(row.id) || typeof row.cwd !== 'string' || !path.isAbsolute(row.cwd) || !bodyOwner(row)) throw Error('CodeBuddy 会话归属或工作区无效');
    rows.set(row.id, row);
  }
  function bases(id) {
    const row=rows.get(id);
    if(!row) throw Error('未找到 CodeBuddy 会话归属');
    const owner=bodyOwner(row);
    const workspace=crypto.createHash('md5').update(path.normalize(row.cwd)).digest('hex');
    const base=[owner,'CodeBuddyIDE',owner];
    return [
      ['workspace/sessions', [...base,'history',workspace,id].join('/')],
      ['tasks', [...base,'plan-task',workspace,id].join('/')],
      ['file-history', [...base,'check-point',workspace,id].join('/')],
      ['codebuddy-file-tree', [...base,'file-tree',workspace,id].join('/')],
    ];
  }
  function safe(relative) {
    const parts=relative.split('/');
    if(parts.some(p=>!p || p==='.' || p==='..' || /[\\\x00]/.test(p))) throw Error('无效的会话文件路径');
    let target=path.resolve(root);
    for(const part of parts) {
      target=path.join(target,part);
      try {if(fs.lstatSync(target).isSymbolicLink()) throw Error('会话目录包含符号链接');}
      catch(e){if(e.code!=='ENOENT')throw e;}
    }
    return target;
  }
  // 旧版共享用符号链接把正文「借」给其它账号，正文后来被物理搬走，就在原账号目录里
  // 留下大量指向已不存在目录的断链（本机实测 621 个，全部失效）。断链背后没有任何
  // 数据，却会让 safe() 拒绝整条路径 —— 表现就是「共享设置失败：会话目录包含符号链接」，
  // 185 个会话永远搬不动正文。
  // 这里只在**写入前**清理断链，且必须同时满足三条：是符号链接、目标已不存在、
  // 链接目标仍落在本数据根内（不碰指向外部的链接）。有效链接一律保留，safe() 继续拒绝。
  function dropDeadLinks(relative) {
    const parts=String(relative||'').split('/');
    if(parts.some(p=>!p || p==='.' || p==='..' || /[\\\x00]/.test(p))) return;
    const boundary=path.resolve(root);
    let target=boundary;
    for(const part of parts) {
      target=path.join(target,part);
      let stat;
      try {stat=fs.lstatSync(target);} catch(_) {return;}
      if(!stat.isSymbolicLink()) continue;
      if(fs.existsSync(target)) return;
      let pointed='';
      try {pointed=fs.readlinkSync(target);} catch(_) {return;}
      const absolute=path.isAbsolute(pointed) ? pointed : path.resolve(path.dirname(target),pointed);
      if(!absolute.startsWith(boundary+path.sep)) return;
      try {fs.unlinkSync(target);} catch(_) {return;}
    }
  }
  // 写入路径统一走它：先清断链，再按原规则校验（有效链接仍然报错）。
  function safeWritable(relative) {
    dropDeadLinks(relative);
    return safe(relative);
  }
  function relativeFor(key,id) {
    for(const [prefix,relative] of bases(id)) {
      const lead=prefix+'/__session__/';
      if(key.startsWith(lead)) return relative+'/'+key.slice(lead.length);
    }
    throw Error('CodeBuddy 会话归档格式不兼容');
  }
  function normalize(value,aliases) {
    if(Array.isArray(value)) return value.map(v=>normalize(v,aliases));
    if(value && typeof value==='object') return Object.fromEntries(Object.keys(value).sort().map(k=>[k,identityKeys.has(k)&&aliases.includes(value[k])?'__session__':normalize(value[k],aliases)]));
    return value;
  }
  function snapshot(_root,id,aliases=[]) {
    const known=Array.from(new Set([id,...aliases])), files=new Map();let totalBytes=0;
    function visit(relative,key) {
      const file=safe(relative);let stat;
      try{stat=fs.lstatSync(file);}catch(e){if(e.code==='ENOENT')return;throw e;}
      if(stat.isDirectory()) {for(const name of fs.readdirSync(file).sort()) {
        if(name.startsWith('.') || /\.(?:lock|tmp|bak)$/.test(name))continue;
        visit(relative+'/'+name,key+'/'+name);
      }return;}
      if(!stat.isFile())throw Error('不支持的会话文件类型');
      const bytes=fs.readFileSync(file),after=fs.statSync(file);
      if(bytes.length!==stat.size || stat.mtimeMs!==after.mtimeMs || stat.ctimeMs!==after.ctimeMs)throw Error('会话文件正在变化');
      let semantic=hash(bytes);
      if(key.startsWith('workspace/sessions/') && file.endsWith('.json')) {
        let json;try{json=JSON.parse(bytes);}catch{throw Error('CodeBuddy 会话文件未写完或已损坏');}
        semantic=hash(JSON.stringify(normalize(json,known)));
      }
      files.set(key,{relative,sourcePath:file,bytes,hash:hash(bytes),semantic,size:stat.size,mode:stat.mode&0o777,mtimeMs:stat.mtimeMs,ctimeMs:stat.ctimeMs});totalBytes+=stat.size;
    }
    for(const [prefix,relative] of bases(id)) visit(relative,prefix+'/__session__');
    const indexKey='workspace/sessions/__session__/index.json',indexFile=files.get(indexKey);
    let records=null;
    if(indexFile) {
      const index=JSON.parse(indexFile.bytes);
      if(!Array.isArray(index.messages))throw Error('CodeBuddy 消息索引格式不兼容');
      records=index.messages.map(entry=>{
        if(!validId(entry.id))throw Error('CodeBuddy 消息标识无效');
        const file=files.get('workspace/sessions/__session__/messages/'+entry.id+'.json');
        if(!file)throw Error('CodeBuddy 会话缺少消息文件');
        return file.semantic;
      });
      if(!records.length)throw Error('会话消息文件没有消息，未同步');
    } else if(files.size) throw Error('CodeBuddy 会话缺少消息索引');
    const result={root:path.resolve(root),id,aliases:known,files,totalBytes,records,transcriptKey:indexFile?indexKey:null};
    result.reread=()=>snapshot(null,id,known);
    result.resolveRelative=key=>relativeFor(key,id);
    result.rewriteBytes=(key,file,target)=>{
      if(!key.startsWith('workspace/sessions/') || !key.endsWith('.json')) return null;
      const rewrite=value=>{
        if(Array.isArray(value))return value.map(rewrite);
        if(value && typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,identityKeys.has(k)&&known.includes(v)?target.id:rewrite(v)]));
        return value;
      };
      return Buffer.from(JSON.stringify(rewrite(JSON.parse(file.bytes))));
    };
    return result;
  }
  async function fileMarkers(id) {
    const markers=[];let totalBytes=0;
    async function visit(relative) {
      const file=safe(relative);let stat;
      try {stat=await fs.promises.lstat(file);}catch(error){if(error.code==='ENOENT')return;throw error;}
      if(stat.isSymbolicLink())throw Error('会话目录包含符号链接');
      markers.push([relative,stat.size,stat.mtimeMs,stat.ctimeMs]);
      if(stat.isDirectory()) {
        for(const name of (await fs.promises.readdir(file)).sort()) {
          if(name.startsWith('.') || /\.(?:lock|tmp|bak)$/.test(name))continue;
          await visit(relative+'/'+name);
        }
      } else if(stat.isFile())totalBytes+=stat.size;
      else throw Error('不支持的会话文件类型');
    }
    for(const [,relative] of bases(id))await visit(relative);
    return {totalBytes,fingerprint:hash(JSON.stringify(markers))};
  }
  // CodeDaddy keeps each conversation's request log inside the owning account's
  // history tree. Statistics read that tree instead of the live session
  // registry: a conversation deleted in the client keeps its files, and history
  // left by an older install has no session record at all — both still hold real
  // token usage that must not vanish from a day's totals. The owning directory
  // names the account, so an unregistered session stays attributed.
  // Walking a large history costs ~150ms, so the last index is reused briefly:
  // range switches and re-opens within the window stay instant, while the
  // panel's refresh button passes {refresh:true} to re-walk and always sees a
  // session that just finished. File contents are still re-checked by
  // token-stats through mtime/size, this window only caches the file list.
  const TOKEN_INDEX_TTL_MS = 15000;
  let tokenIndex = null;
  function tokenOptions(options={}) {
    const excludedOwners = new Set((Array.isArray(options.excludeOwners) ? options.excludeOwners : [])
      .map(value => String(value || '').trim()).filter(validId));
    const excludedKey = [...excludedOwners].sort().join('\0');
    if (!options.refresh && tokenIndex && tokenIndex.excludedKey === excludedKey &&
        Date.now() - tokenIndex.at < TOKEN_INDEX_TTL_MS) return tokenIndex.value;
    const files=[],owners=new Map(),accounts={};
    function directories(dir) {
      try {return fs.readdirSync(dir,{withFileTypes:true}).filter(entry=>entry.isDirectory()&&!entry.isSymbolicLink());}
      catch(_) {return [];}
    }
    for(const owner of directories(root)) {
      if(!validId(owner.name))continue;
      if(excludedOwners.has(owner.name))continue;
      const history=path.join(root,owner.name,'CodeBuddyIDE',owner.name,'history');
      for(const workspace of directories(history)) {
        const base=path.join(history,workspace.name);
        for(const session of directories(base)) {
          if(!validId(session.name))continue;
          const file=path.join(base,session.name,'index.json');
          if(!fs.existsSync(file))continue;
          files.push(file);owners.set(file,session.name);accounts[session.name]=owner.name;
        }
      }
    }
    const value = {files,source:'local-codebuddy-requests',sessionAccounts:accounts,
      sourceSession:file=>owners.get(file) || '',
      readRecords:text=>{const index=parseIndex(text);return Array.isArray(index.requests)?index.requests:[];}};
    tokenIndex = {at:Date.now(),excludedKey,value};
    return value;
  }
  function collect(id) {
    return [...snapshot(null,id).files].map(([key,file])=>({path:key.replace('/__session__/','/'+id+'/'),source:file.sourcePath,size:file.size}));
  }
  async function restore(archive,newId,staged) {
    const oldId=String(archive.record?.id || '');if(!validId(oldId))throw Error('会话归档 ID 无效');
    const targets=new Set();const written=[];
    try {
      for(const entry of archive.files || []) {
        if(typeof entry.path!=='string')throw Error('会话归档路径无效');
        const key=entry.path.replace('/'+oldId+'/','/__session__/');
        const target=safe(relativeFor(key,newId));
        if(targets.has(target))throw Error('会话归档路径重复');targets.add(target);
        fs.mkdirSync(path.dirname(target),{recursive:true,mode:0o700});
        if(staged)await fs.promises.copyFile(entry.source,target,fs.constants.COPYFILE_EXCL);
        else {
          if(typeof entry.data!=='string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(entry.data))throw Error('会话归档数据无效');
          await fs.promises.writeFile(target,Buffer.from(entry.data,'base64'),{flag:'wx',mode:0o600});
        }
        written.push(target);await fs.promises.chmod(target,0o600);
        if(key.startsWith('workspace/sessions/') && key.endsWith('.json')) {
          const rewrite=value=>{
            if(Array.isArray(value))return value.map(rewrite);
            if(value && typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,identityKeys.has(k)&&v===oldId?newId:rewrite(v)]));
            return value;
          };
          let json;try{json=JSON.parse(await fs.promises.readFile(target,'utf8'));}catch{throw Error('CodeBuddy 会话归档格式不兼容');}
          await fs.promises.writeFile(target,JSON.stringify(rewrite(json)),{mode:0o600});
        }
      }
      snapshot(null,newId);
    }catch(e){for(const file of written)await fs.promises.unlink(file).catch(()=>{});throw e;}
  }
  async function publish(id,sourceId,metadata) {
    const row=rows.get(id);if(!row)throw Error('未找到会话归属');
    const indexFile=safeWritable(path.posix.dirname(bases(id)[0][1])+'/index.json');
    fs.mkdirSync(path.dirname(indexFile),{recursive:true,mode:0o700});
    // Match the official proper-lockfile directory lock; never replace a
    // workspace index while its HistoryManager is updating it.
    const lock=indexFile+'.lock';
    try{fs.mkdirSync(lock,{mode:0o700});}catch(e){if(e.code==='EEXIST')throw Error('工作区会话索引正在更新，请稍后重试');throw e;}
    let created;
    try {
      let index={conversations:[],current:''};
      if(fs.existsSync(indexFile)) index=parseIndex(fs.readFileSync(indexFile,'utf8'));
      if(!Array.isArray(index.conversations))throw Error('工作区会话索引格式不兼容');
      if(index.conversations.some(c=>c.id===id))return async()=>{};
      let original=metadata;
      if(!original && sourceId && rows.has(sourceId)) {
        const sourceIndex=safeWritable(path.posix.dirname(bases(sourceId)[0][1])+'/index.json');
        if(fs.existsSync(sourceIndex)) original=parseIndex(fs.readFileSync(sourceIndex,'utf8')).conversations?.find(c=>c.id===sourceId);
      }
      const now=new Date().toISOString();
      created={...original,id,type:original?.type || 'craft',name:row.custom_title || row.title || original?.name || '',createdAt:original?.createdAt || now,lastMessageAt:original?.lastMessageAt || now,originalId:id};
      index.conversations.push(created);
      const temp=indexFile+'.codedaddy-'+crypto.randomUUID();
      try{fs.writeFileSync(temp,JSON.stringify(index),{flag:'wx',mode:0o600});fs.renameSync(temp,indexFile);}finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}
    }finally{fs.rmdirSync(lock);}
    return async()=>{
      fs.mkdirSync(lock,{mode:0o700});
      try{const index=parseIndex(fs.readFileSync(indexFile,'utf8'));const i=index.conversations.findIndex(c=>c.id===id && JSON.stringify(c)===JSON.stringify(created));
        if(i>=0){index.conversations.splice(i,1);const temp=indexFile+'.codedaddy-'+crypto.randomUUID();fs.writeFileSync(temp,JSON.stringify(index),{flag:'wx',mode:0o600});fs.renameSync(temp,indexFile);}
      }finally{fs.rmdirSync(lock);}
    };
  }
  function removeIndex(id) {
    const indexFile=safeWritable(path.posix.dirname(bases(id)[0][1])+'/index.json');
    if(!fs.existsSync(indexFile))return ()=>{};
    const lock=indexFile+'.lock';fs.mkdirSync(lock,{mode:0o700});
    let before,after;
    try {
      before=fs.readFileSync(indexFile,'utf8');const index=parseIndex(before);
      if(!Array.isArray(index.conversations))throw Error('工作区会话索引格式不兼容');
      index.conversations=index.conversations.filter(c=>c.id!==id);
      if(index.current===id)index.current='';
      after=JSON.stringify(index);const temp=indexFile+'.codedaddy-'+crypto.randomUUID();
      fs.writeFileSync(temp,after,{flag:'wx',mode:0o600});fs.renameSync(temp,indexFile);
    } finally {fs.rmdirSync(lock);}
    return ()=>{
      fs.mkdirSync(lock,{mode:0o700});
      try {
        if(fs.readFileSync(indexFile,'utf8')!==after)throw Error('会话索引已变化，恢复未确认');
        const temp=indexFile+'.codedaddy-'+crypto.randomUUID();fs.writeFileSync(temp,before,{flag:'wx',mode:0o600});fs.renameSync(temp,indexFile);
      }finally{fs.rmdirSync(lock);}
    };
  }
  // CodeBuddy 的正文目录带账号维度（<uid>/CodeBuddyIDE/<uid>/history/<ws>/<id>），
  // 跨账号迁移就是把这些目录连同工作区索引一起搬到目标账号。抽成独立函数是因为
  // 共享（user_id 置空）与取消共享都要用它：共享不改归属，正文必须留在原账号；
  // 取消共享要按共享时记下的正文所在账号搬回，而不能拿空归属去猜。
  async function moveBodyFiles(id, fromUid, toUid) {
    const row = rows.get(id);
    if (!row) throw Error('未找到 CodeBuddy 会话归属');
    if (!validId(fromUid) || !validId(toUid)) throw Error('无法确认 CodeBuddy 会话正文所在账号');
    if (fromUid === toUid) return [];
    register({...row,id,user_id:fromUid});
    const sourceBases = bases(id);
    const sourceIndex = safeWritable(path.posix.dirname(sourceBases[0][1]) + '/index.json');
    let metadata;
    if (fs.existsSync(sourceIndex)) metadata = parseIndex(fs.readFileSync(sourceIndex,'utf8')).conversations?.find(c=>c.id===id);
    const undo = [removeIndex(id)];
    register({...row,id,user_id:toUid});
    undo.push(()=>register({...row,id,user_id:fromUid}));
    const targets = bases(id);
    for (let i=0;i<sourceBases.length;i++) {
      const source=safeWritable(sourceBases[i][1]),target=safeWritable(targets[i][1]);
      if(!fs.existsSync(source))continue;
      if(fs.existsSync(target))throw Error('目标账号已有同名会话文件，未覆盖');
      fs.mkdirSync(path.dirname(target),{recursive:true,mode:0o700});
      fs.renameSync(source,target);undo.push(()=>fs.renameSync(target,source));
    }
    undo.push(await publish(id,null,metadata));
    return undo;
  }
  // 正文目录的纯路径计算：不写 rows，供共享对账在只读探测阶段使用。
  function bodyPath(uid,id,cwd) {
    const value=String(cwd || '');
    if (!validId(uid) || !validId(id) || !path.isAbsolute(value)) return '';
    const workspace=crypto.createHash('md5').update(path.normalize(value)).digest('hex');
    return path.resolve(root,uid,'CodeBuddyIDE',uid,'history',workspace,id);
  }
  function hasBody(uid,id,cwd) {
    const target=bodyPath(uid,id,cwd);
    if (!target) return false;
    try { return fs.existsSync(target); } catch (_) { return false; }
  }
  // 在候选账号里找出真正存放该会话正文的那个。共享记录可能缺失或过期（旧版本
  // 留下的空归属会话没有任何归属记录），这时按候选逐个探测比猜测可靠。
  function locateBody(id,cwd,candidates) {
    const seen=new Set();
    for (const uid of Array.isArray(candidates)?candidates:[]) {
      const value=String(uid || '').trim();
      if(!validId(value) || seen.has(value))continue;
      seen.add(value);
      if(hasBody(value,id,cwd))return value;
    }
    return '';
  }
  function accountDirs() {
    try {
      return fs.readdirSync(root,{withFileTypes:true})
        .filter(entry=>entry.isDirectory() && !entry.isSymbolicLink() && validId(entry.name))
        .map(entry=>entry.name);
    } catch (_) { return []; }
  }
  // 共享对账搬正文时，会话本身可能还没有注册行（空归属的会话在 readItems 里只带
  // body_user_id，或干脆还没被读过）。meta 提供 cwd/title，用它临时补一条基准行。
  async function moveBody(id,fromUid,toUid,meta) {
    if(!rows.has(id) && meta) register({id,user_id:fromUid,cwd:meta.cwd,title:meta.title || '',custom_title:meta.custom_title || ''});
    const undo=await moveBodyFiles(id,fromUid,toUid);
    return async()=>{for(const restore of undo.reverse())await restore();};
  }
  async function commit(changes,write) {
    const undo=[];
    try {
      for(const change of changes) {
        if(!change.before || !change.after)continue;
        const beforeUid=String(change.before.userId || ''),afterUid=String(change.after.userId || '');
        // bodyUid：共享会话的正文并不在归属账号下（归属已置空），调用方必须显式告知。
        const bodyUid=String(change.bodyUid || '').trim();
        if(beforeUid===afterUid && (!bodyUid || bodyUid===afterUid))continue;
        // 共享（归属置空）：只改元数据。正文留在原账号，由共享对账按当前登录账号
        // 就位 —— 归属为空时没有任何账号能代表它，搬过去就再也找不回来了。
        if(!afterUid)continue;
        const fromUid=bodyUid || beforeUid;
        if(!validId(fromUid))throw Error('无法确认 CodeBuddy 会话正文所在账号');
        if(fromUid===afterUid)continue;
        const before={...change.before,id:change.id,user_id:fromUid,cwd:change.before.cwd};
        register(before);
        undo.push(...await moveBodyFiles(change.id,fromUid,afterUid));
      }
      return await write();
    } catch(error) {
      for(const restore of undo.reverse())await restore();
      throw error;
    }
  }
  async function deleteSessions(ids,write) {
    const undo=[],staged=[];
    try {
      for(const id of ids) {
        undo.push(removeIndex(id));
        for(const [,relative] of bases(id)) {
          const original=safeWritable(relative);
          if(!fs.existsSync(original))continue;
          const temporary=original+'.codedaddy-delete-'+crypto.randomUUID();
          fs.renameSync(original,temporary);staged.push(temporary);
          undo.push(()=>fs.renameSync(temporary,original));
        }
      }
      await write();
    } catch(error) {
      let failed=false;
      for(const restore of undo.reverse()) {try {await restore();}catch(_){failed=true;}}
      if(failed)throw Error('会话删除失败，文件恢复未确认');
      throw error;
    }
    // Metadata has committed. Cleanup failure must not roll back only the files.
    for(const file of staged)await fs.promises.rm(file,{recursive:true,force:true}).catch(()=>{});
    return staged.length;
  }
  function remove(id) {removeIndex(id);let count=0;for(const [,relative] of bases(id)){const file=safeWritable(relative);if(fs.existsSync(file)){fs.rmSync(file,{recursive:true});count++;}}return count;}
  // 会话体积只服务列表展示，但原实现是「串行 + 每个文件都用 safe() 逐级同步 lstat
  // 父链」。CodeBuddy 的会话正文落在 <owner>/CodeBuddyIDE/<owner>/history/<hash>/<id>/
  // 下，每个会话的 messages/ 里有数百个 JSON，400+ 会话合计数十万次 stat —— 单次
  // /api/sessions 要 40 秒以上，面板直接报「本地 API 失败」。
  // 这里换成：目录校验按前缀记忆化（父链只查一次）+ 受限并发 + 结果缓存，并把
  // 首次补齐放到后台，列表请求只读缓存，缺失的先返回 null。
  const SESSION_SIZE_TTL_MS = 5 * 60 * 1000;
  const sessionSizeCache = new Map();
  const sizeSweepQueue = [];
  let sizeSweep = null;
  async function sessionBytes(id) {
    const dirs = new Map();
    // 只校验目录前缀：同一前缀在一次统计里只 lstat 一次，且拒绝符号链接。
    async function resolveDir(relative) {
      if (!relative) return root;
      if (dirs.has(relative)) return dirs.get(relative);
      const cut = relative.lastIndexOf('/');
      const parent = await resolveDir(cut < 0 ? '' : relative.slice(0, cut));
      if (!parent) { dirs.set(relative, null); return null; }
      const target = path.join(parent, relative.slice(cut + 1));
      let stat = null;
      try { stat = await fs.promises.lstat(target); }
      catch (error) { if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error; }
      // 符号链接一律拒绝；中间层是普通文件时整棵子树不可能存在，按「缺失」跳过，
      // 不能让它把整个会话的体积变成未知（旧实现同样只是跳过）。
      if (stat && stat.isSymbolicLink()) throw Error('会话目录包含符号链接');
      dirs.set(relative, stat && stat.isDirectory() ? target : null);
      return dirs.get(relative);
    }
    let total = 0;
    async function visit(relative) {
      const cut = relative.lastIndexOf('/');
      const parent = await resolveDir(cut < 0 ? '' : relative.slice(0, cut));
      if (!parent) return;
      const file = path.join(parent, cut < 0 ? relative : relative.slice(cut + 1));
      let stat;
      try { stat = await fs.promises.lstat(file); }
      catch (error) { if (error.code === 'ENOENT') return; throw error; }
      if (stat.isSymbolicLink()) throw Error('会话目录包含符号链接');
      if (stat.isFile()) { total += stat.size; return; }
      if (!stat.isDirectory()) throw Error('不支持的会话文件类型');
      let names;
      try { names = await fs.promises.readdir(file); }
      catch (error) { if (error.code === 'ENOENT') return; throw error; }
      for (const name of names) {
        if (name.startsWith('.') || /\.(?:lock|tmp|bak)$/.test(name)) continue;
        await visit(relative + '/' + name);
      }
    }
    for (const [, relative] of bases(id)) await visit(relative);
    return total;
  }
  async function computeSessionSizes(ids) {
    const result = new Map(), queue = Array.from(new Set(ids.map(String)));
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(8, queue.length) }, async () => {
      while (next < queue.length) {
        const id = queue[next++];
        try { result.set(id, await sessionBytes(id)); } catch (_) { result.set(id, null); }
      }
    }));
    return result;
  }
  function cachedSessionSizes(ids) {
    const now = Date.now(), result = new Map(), missing = [];
    for (const raw of ids) {
      const id = String(raw), hit = sessionSizeCache.get(id);
      if (hit && now - hit.at < SESSION_SIZE_TTL_MS) result.set(id, hit.bytes);
      else { result.set(id, null); missing.push(id); }
    }
    if (missing.length) sweepSessionSizes(missing);
    return result;
  }
  function sweepSessionSizes(ids) {
    for (const id of ids) if (!sizeSweepQueue.includes(id)) sizeSweepQueue.push(id);
    if (sizeSweep) return;
    sizeSweep = (async () => {
      while (sizeSweepQueue.length) {
        const batch = sizeSweepQueue.splice(0, 8);
        await Promise.all(batch.map(async (id) => {
          let bytes = null;
          try { bytes = await sessionBytes(id); } catch (_) { bytes = null; }
          sessionSizeCache.set(id, { bytes, at: Date.now() });
        }));
      }
    })().catch(() => {}).finally(() => { sizeSweep = null; });
  }
  return {register,collect,tokenOptions,restore,remove,snapshot,publish,commit,deleteSessions,
    moveBody,bodyPath,hasBody,locateBody,accountDirs,
    sync:{...sync,readSnapshot:snapshot,readSnapshotAsync:async(...args)=>snapshot(...args),
      // cachedOnly：列表页只要「已知体积」，缺失的后台补齐，不阻塞响应；
      // 不传则保持既有契约（本次调用完整计算），同步/归档等场景不受影响。
      readSessionSizes:async(_root,ids,options)=>(options&&options.cachedOnly?cachedSessionSizes(ids):computeSessionSizes(ids)),
      readSessionFingerprintAsync:async(_root,id)=>(await fileMarkers(id)).fingerprint,
      readSessionQuickFingerprintAsync:async(_root,id)=>(await fileMarkers(id)).fingerprint,
    },
  };
}
module.exports={createCodeBuddyFiles};
