'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.resolve(__dirname,'../app.js'),'utf8');
const guestKey='most-support-v2-workspace';
const seed=()=>({version:2,profile:{name:'',region:'Москва',country:'Кыргызстан',language:'ru'},preferences:{},modules:{plan:{tasks:[]},help:{cases:[]},documents:{items:[]}}});
function boot({enabled=true,remote=seed(),userId='42',guest=null,loadError=null,saveError=null,configMissing=false,canSubmitDraft=false,waitForSave=null,indexedDB=null,failGuestWrite=false,formData=FormData,onSave=null}={}){
  const writes=[],saves=[],destinations=[],events={},store=new Map(),nodes={};let invalidation;
  if(guest)store.set(guestKey,JSON.stringify(guest));
  if(configMissing)store.set(guestKey+':deployment:/app/','server');
  function node(id){return nodes[id]||(nodes[id]={innerHTML:'',textContent:'',dataset:{},classList:{add(){},remove(){}},addEventListener(){},focus(){},querySelectorAll(){return[];},showModal(){this.open=true;},close(){this.open=false;},open:false});}
  const document={querySelector:node,querySelectorAll(){return[];},addEventListener(type,fn){events[type]=fn;},body:{classList:{add(){},remove(){}}},activeElement:null};
  const window={MOST_MODULES:{plan:{seed:()=>({tasks:[]})},help:{seed:()=>({cases:[]})},documents:{seed:()=>({items:[]})}},MOST_ICONS:{info:'',user:'',arrow:''},addEventListener(){},scrollTo(){},MOST_SYNC:{create(opts){invalidation=opts.onSessionInvalidated;return {async load(){if(loadError)throw new Error(loadError);return {mode:'account',data:remote,userId,displayName:'Account',empty:false,platform:{canSubmitDraft}};},async save(data){saves.push(data);onSave?.();if(waitForSave)await waitForSave;if(saveError)throw new Error(saveError);return {revision:saves.length};},dispose(){}};}}};
  if(!configMissing)window.MOST_SERVER_CONFIG={enabled};
  if(indexedDB)window.indexedDB=indexedDB;
  const context=vm.createContext({window,document,indexedDB,localStorage:{getItem:k=>store.get(k)||null,setItem(k,v){if(failGuestWrite && k===guestKey)throw Error("Storage full");writes.push({key:k,value:v});store.set(k,v);}},location:{assign:url=>destinations.push(url),hash:'#profile',pathname:'/app/',protocol:'https:'},navigator:{},console,URL,Blob:require('node:buffer').Blob,Date,Intl,FormData:formData,requestAnimationFrame:fn=>fn(),setTimeout:()=>0,clearTimeout(){},setInterval(){}});
  vm.runInContext(source,context);
  return {M:window.MostApp,writes,saves,destinations,store,nodes,events,invalidate:()=>invalidation()};
}
test('account boot loads server data without importing or writing shared guest records',async()=>{
  const guest=seed();guest.profile.name='Guest secret';const remote=seed();remote.profile.name='Account record';
  const s=boot({guest,remote});await s.M.ready;
  assert.equal(s.M.storageMode,'account');assert.equal(s.M.workspaceOwner,'42');assert.equal(s.M.state.profile.name,'Account record');
  assert.equal(JSON.parse(s.store.get(guestKey)).profile.name,'Guest secret');assert.equal(s.writes.filter(x=>x.key===guestKey).length,0);assert.equal(s.saves.length,0);
});
test('account save snapshots values and never stores account JSON in localStorage',async()=>{
  const s=boot();await s.M.ready;s.M.state.profile.name='First';assert.equal(s.M.save(),true);s.M.state.profile.name='Second';await Promise.resolve();
  assert.equal(s.saves[0].profile.name,'First');assert.equal(s.writes.filter(x=>x.key===guestKey).length,0);
});
test('GitHub disabled mode preserves existing guest state and normal local persistence',async()=>{
  const guest=seed();guest.profile.name='Local';const s=boot({enabled:false,guest});await s.M.ready;
  assert.equal(s.M.storageMode,'guest');assert.equal(s.M.state.profile.name,'Local');s.M.state.profile.name='Updated';assert.equal(s.M.save(),true);
  assert.equal(JSON.parse(s.store.get(guestKey)).profile.name,'Updated');assert.equal(s.saves.length,0);
});
test('draft handoff waits for the server save and navigates with only the draft id', async () => {
  let finish;
  const waitForSave = new Promise(resolve => { finish = resolve; });
  const s = boot({canSubmitDraft:true, waitForSave});
  await s.M.ready;
  assert.equal(s.M.canSubmitDraft(), true);
  s.M.state.modules.help.cases.push({id:'draft-1', title:'Private title', text:'Private body'});
  s.M.save();
  const review = s.M.reviewDraft('draft-1');
  assert.deepEqual(s.destinations, []);
  finish();
  await review;
  assert.deepEqual(s.destinations, ['/cases/new/?draft=draft-1']);
  assert.equal(s.writes.filter(x => x.key === guestKey).length, 0);
});
test('guests, closed intake and failed saves cannot open a draft handoff', async () => {
  for (const options of [{enabled:false, canSubmitDraft:true}, {canSubmitDraft:false}, {canSubmitDraft:true, saveError:'Offline'}]) {
    const s = boot(options);
    await s.M.ready;
    if (options.saveError) s.M.save();
    await s.M.reviewDraft('draft-1');
    assert.equal(s.M.canSubmitDraft(), false);
    assert.deepEqual(s.destinations, []);
  }
});
test('account load failures keep editor gated and do not silently open guest records',async()=>{
  const guest=seed();guest.profile.name='Guest secret';const s=boot({guest,loadError:'Offline'});await s.M.ready;
  assert.match(s.nodes['#app'].innerHTML,/Подключение приостановлено/);assert.doesNotMatch(s.nodes['#app'].innerHTML,/Guest secret/);assert.equal(s.M.save(),false);assert.equal(s.saves.length,0);
});
test('invalidated session discards private account state and closes its editors',async()=>{
  const remote=seed();remote.profile.name='Private';const s=boot({remote});await s.M.ready;s.nodes['#modal'].open=true;s.invalidate();
  assert.equal(s.M.workspaceOwner,null);assert.equal(s.M.state.profile.name,'');assert.equal(s.nodes['#modal'].open,false);assert.equal(s.M.save(),false);assert.doesNotMatch(s.nodes['#app'].innerHTML,/Private/);
});
test('missing runtime configuration on a known server fails closed',async()=>{
  const guest=seed();guest.profile.name='Guest secret';const s=boot({guest,configMissing:true});await s.M.ready;
  assert.match(s.nodes['#app'].innerHTML,/Подключение приостановлено/);assert.equal(s.M.save(),false);assert.doesNotMatch(s.nodes['#app'].innerHTML,/Guest secret/);
});
test('save error locks further writes and preserves an exportable in-memory copy',async()=>{
  const s=boot({saveError:'Conflict'});await s.M.ready;s.M.state.profile.name='Unsaved';s.M.save();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(s.M.state.profile.name,'Unsaved');assert.equal(s.M.save(),false);assert.match(s.nodes['#app'].innerHTML,/Изменения пока не сохранены/);assert.match(s.nodes['#app'].innerHTML,/Скачать копию/);
});

// Minimal IndexedDB transactions with isolated stores per account and browser profile.
function fileStores() {
  const stores = new Map();
  return {
    open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const files = stores.get(name);
      const request = {result: {
        close() {},
        transaction() {
          function result(value) {
            const request = {result:value};
            queueMicrotask(() => request.onsuccess?.());
            return request;
          }
          const tx = {objectStore() {return {
            get(id) {return result(files.get(id));},
            put(value) {files.set(value.id, value); return result(value.id);},
            delete(id) {files.delete(id); return result();},
            getAllKeys() {return result([...files.keys()]);},
          };}};
          setImmediate(() => tx.oncomplete?.());
          return tx;
        }
      }};
      queueMicrotask(() => request.onsuccess());
      return request;
    }
  };
}
const testFile = {name:'test.txt',size:5,type:'text/plain',bytes:'12345'};

test('a failed removal preserves the old bytes across a conflict and a fresh account load', async () => {
  const indexedDB = fileStores(), remote = seed();
  const first = boot({indexedDB, remote, saveError:'Revision conflict'});
  await first.M.ready;
  const ref = await first.M.files.put(testFile);
  remote.modules.documents.items = [{id:'doc',files:[ref]}];
  first.M.state.modules.documents.items = [];
  assert.equal(await first.M.files.saveChanges([ref.id]), false);
  assert.match(first.nodes['#app'].innerHTML, /Изменения пока не сохранены/);
  const refreshed = boot({indexedDB, remote});
  await refreshed.M.ready;
  const oldId = refreshed.M.state.modules.documents.items[0].files[0].id;
  assert.equal((await refreshed.M.files.get(oldId)).bytes, '12345');
  refreshed.M.state.modules.documents.items = [];
  assert.equal(await refreshed.M.files.saveChanges([oldId]), true);
  await assert.rejects(refreshed.M.files.get(oldId), /Файл отсутствует/);
});

test('only the last file reference is removed, after the matching save acknowledgement', async () => {
  let confirm;
  const s = boot({indexedDB:fileStores(), waitForSave:new Promise(resolve => {confirm = resolve;})});
  await s.M.ready;
  const old = await s.M.files.put(testFile), replacement = await s.M.files.put({...testFile,bytes:'other'});
  s.M.state.modules.documents.items = [{id:'doc',files:[old]}];
  s.M.state.modules.help.cases = [{id:'draft',files:[replacement]}];
  const removing = s.M.files.saveChanges([old.id]);
  assert.equal((await s.M.files.get(old.id)).bytes, '12345');
  confirm();
  assert.equal(await removing, true);
  assert.equal((await s.M.files.get(old.id)).bytes, '12345');
  s.M.state.modules.documents.items = [];
  assert.equal(await s.M.files.saveChanges([old.id]), true);
  await assert.rejects(s.M.files.get(old.id), /Файл отсутствует/);
  assert.equal((await s.M.files.get(replacement.id)).bytes, 'other');
});

test('a file remains on disk until its removal finishes, and account changes cancel pending cleanup', async () => {
  const indexedDB = fileStores();
  let confirm;
  const s = boot({indexedDB, waitForSave:new Promise(resolve => {confirm = resolve;})});
  await s.M.ready;
  const old = await s.M.files.put(testFile);
  const removing = s.M.files.saveChanges([old.id]);
  assert.equal((await s.M.files.get(old.id)).bytes, '12345');
  s.invalidate();
  confirm();
  assert.equal(await removing, false);
  const sameUser = boot({indexedDB}), otherUser = boot({indexedDB,userId:'99'});
  await Promise.all([sameUser.M.ready, otherUser.M.ready]);
  assert.equal((await sameUser.M.files.get(old.id)).bytes, '12345');
  await assert.rejects(otherUser.M.files.get(old.id), /Файл отсутствует/);
});

test('guest deletion also preserves the local bytes when guest metadata cannot be committed', async () => {
  const s = boot({enabled:false,indexedDB:fileStores(),failGuestWrite:true});
  await s.M.ready;
  const file = await s.M.files.put(testFile);
  assert.equal(await s.M.files.saveChanges([file.id]), false);
  assert.equal((await s.M.files.get(file.id)).bytes, '12345');
});

test('profile reset removes local files only after its workspace save succeeds', {timeout:3000}, async () => {
  class ResetData { get(key) {return key === 'confirmation' ? 'УДАЛИТЬ' : null;} }
  for (const fail of [true,false]) {
    let confirm, onSave;
    const started = new Promise(resolve => {onSave = resolve;});
    const indexedDB = fileStores();
    const s = boot({indexedDB, onSave, formData:ResetData, saveError:fail ? 'Revision conflict' : null,
      waitForSave:new Promise(resolve => {confirm = resolve;})});
    await s.M.ready;
    const original = await s.M.files.put(testFile);
    s.M.state.modules.documents.items = [{id:'doc',files:[original]}];
    const reset = s.events.submit({preventDefault(){},target:{dataset:{form:'app:reset'},reportValidity(){return true;}}});
    await started;
    assert.equal(s.saves[0].modules.documents.items.length, 0);
    assert.equal((await s.M.files.get(original.id)).bytes, '12345');
    confirm();
    await reset;
    const afterReload = boot({indexedDB});
    await afterReload.M.ready;
    if (fail) assert.equal((await afterReload.M.files.get(original.id)).bytes, '12345');
    else await assert.rejects(afterReload.M.files.get(original.id), /Файл отсутствует/);
  }
});
