/* V2 is isolated from the first application's data and deployment. */
(() => {
  'use strict';
  const runtime=window.MOST_SERVER_CONFIG;
  const portalBase=runtime?.portalBase === '/staff-test' ? runtime.portalBase : '';
  const KEY='most-support-v2-workspace'+portalBase, modules=window.MOST_MODULES||{}, dialog=document.querySelector('#modal');
  const h=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const icon=name=>`<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${window.MOST_ICONS[name]||window.MOST_ICONS.info}"/></svg>`;
  const tr=s=>window.MOST_I18N?.t(s)||s;
  const uid=()=>window.crypto?.randomUUID?.()||Date.now().toString(36)+Math.random().toString(36).slice(2);
  const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`};
  const initial=()=>({version:2,profile:{name:'',region:'Москва',country:'Кыргызстан',language:'ru'},preferences:{},modules:Object.fromEntries(Object.entries(modules).map(([k,m])=>[k,m.seed?.()||{}]))});
  const deploymentKey=KEY+':deployment:'+location.pathname;
  let rememberedMode='';
  try{rememberedMode=localStorage.getItem(deploymentKey)||'';}catch{}
  const preview=runtime?.enabled===true && location.search && new URLSearchParams(location.search).get('editorial')==='application';
  const configMissing=(!runtime || typeof runtime.enabled!=='boolean') && rememberedMode!=='local';
  const serverEnabled=!preview && (runtime?.enabled===true || (!runtime && rememberedMode==='server'));
  if(runtime && typeof runtime.enabled==='boolean'){try{localStorage.setItem(deploymentKey,runtime.enabled?'server':'local');}catch{}}
  let state=initial(),storageOK=true,offlineReady=false,route=location.hash.slice(1)||'home',opener=null,toastTimer,search='';
  let platform={};
  const moduleMode=id=>platform.modules?.[id]||'on';
  const moduleVisible=id=>moduleMode(id)!=='off';
  const moduleWritable=id=>moduleMode(id)==='on';
  const announcement=()=>platform.announcement?.visible
    ? `<div class="notice"><strong data-no-translate>${h(platform.announcement.title)}</strong><p data-no-translate>${h(platform.announcement.text)}</p></div>` : '';
  let account=null,sync=null,syncState={phase:'idle'},loading=serverEnabled&&!configMissing,blocked=configMissing,loadError=configMissing?'Не удалось загрузить настройки подключения. Подключитесь к интернету и обновите страницу.':'',loadGeneration=0,pendingSaves=0,unsaved=false;
  function checkedWorkspace(value){
    const next=cleanJSON(value),defaults=initial();
    if(!next || next.version!==2 || !next.profile || Array.isArray(next.profile) || !next.modules || Array.isArray(next.modules))throw new Error('Формат записей не поддерживается. Сохраните копию и обратитесь к администратору.');
    for(const key of ['name','region','country','language'])if(typeof next.profile[key]!=='string')next.profile[key]=defaults.profile[key];
    for(const [key,mod]of Object.entries(modules)){
      const seed=mod.seed?.()||{};
      if(!next.modules[key] || typeof next.modules[key]!=='object' || Array.isArray(next.modules[key]))next.modules[key]=seed;
      else for(const [field,value]of Object.entries(seed)){
        if(!(field in next.modules[key]))next.modules[key][field]=value;
        if(Array.isArray(value) && (!Array.isArray(next.modules[key][field]) || next.modules[key][field].some(item=>item===null)))throw new Error('Повреждён раздел '+key);
      }
    }
    if(!next.preferences || typeof next.preferences!=='object' || Array.isArray(next.preferences))next.preferences={};
    return next;
  }
  function restoreGuest(){state=initial();try{const saved=JSON.parse(localStorage.getItem(KEY));if(saved)state=checkedWorkspace(saved);storageOK=true;}catch{storageOK=false;}}
  if(!preview&&!serverEnabled&&!configMissing)restoreGuest();
  function editable(){return !loading&&!blocked;}
  function storageScope(){return 'most-support-v2-files'+portalBase+(account?'-user-'+String(account.userId):'');}
  function resetFileScope(){const old=dbPromise;dbPromise=null;if(old)old.then(db=>db.close()).catch(()=>{});}
  function statusText(){
    if(loading)return 'Подключаем личный кабинет…';
    if(blocked)return loadError||'Сохранение приостановлено';
    if(account){if(pendingSaves || syncState.phase==='saving')return 'Сохраняем в личный кабинет…';if(unsaved)return 'Есть несохранённые изменения';return 'Личный кабинет · записи сохранены';}
    return 'Записи на этом устройстве';
  }
  function refreshStatus(){const node=document.querySelector('#workspace-status');if(node)node.textContent=tr(statusText());const bar=document.querySelector('#workspace-banner');if(bar)bar.dataset.status=blocked?'error':pendingSaves?'pending':account?'account':'local';}
  function invalidateSession(){loadGeneration++;account=null;state=initial();resetFileScope();loading=false;blocked=true;unsaved=false;pendingSaves=0;loadError='Сеанс изменился или закончился. Войдите снова, чтобы открыть свои записи.';if(dialog.open)close();render();}
  async function connectAccount(){
    const generation=++loadGeneration;loading=true;blocked=false;loadError='';account=null;state=initial();pendingSaves=0;unsaved=false;resetFileScope();if(dialog.open)close();render();
    try{
      sync?.dispose();
      if(!runtime || runtime.enabled!==true)throw new Error('Не удалось загрузить настройки сервера. Обновите страницу с интернетом.');
      if(!window.MOST_SYNC?.create)throw new Error('Модуль подключения не загрузился. Обновите страницу с интернетом.');
      sync=window.MOST_SYNC.create({onStatus(next){syncState=next||{};refreshStatus();},onSessionInvalidated:invalidateSession});
      const result=await sync.load();if(generation!==loadGeneration)return;
      platform=result.platform||{};
      if(result.mode==='account'){
        if(!result.userId)throw new Error('Сервер не подтвердил владельца записей.');
        account={userId:String(result.userId),displayName:String(result.displayName||'')};
        state=result.empty?initial():checkedWorkspace(result.data);
        if(result.empty)state.profile.name=account.displayName;
      }else if(result.mode==='guest')restoreGuest();
      else throw new Error('Не удалось определить режим личного кабинета.');
      loading=false;blocked=false;storageOK=true;render();
    }catch(error){if(generation!==loadGeneration)return;loading=false;blocked=true;loadError=error.message||'Личный кабинет пока недоступен.';render();}
  }
  function enterGuest(){if(account)platform={modules:Object.fromEntries(Object.keys(modules).map(id=>[id,'off']))};loadGeneration++;sync?.dispose();sync=null;account=null;pendingSaves=0;unsaved=false;loading=false;blocked=false;loadError='';resetFileScope();restoreGuest();render();}
  function connectionGate(){return `<main class="connection-gate"><a class="brand" href="https://migrantmost.ru/"><img src="assets/logo-mark.webp" width="40" alt=""><strong>Мост поддержки</strong></a><section class="panel"><h1>${loading?'Открываем ваши записи':'Подключение приостановлено'}</h1><p class="subtitle">${loading?'Проверяем вход и загружаем личный план.':h(loadError)}</p>${loading?'':`<div class="button-row">${button('Повторить подключение','app:reconnect','refresh')}<a class="btn light" href="/login/?next=/app/">Войти в кабинет</a>${button('Открыть гостевой режим','app:guest','user','light')}</div><p class="muted small space-top">Гостевые записи хранятся отдельно и не переносятся в аккаунт автоматически.</p>`}</section></main>`;}

  const date=value=>{if(!value)return 'Без даты';const parsed=new Date(String(value).length===10?value+'T12:00:00':value);return Number.isFinite(parsed.getTime())?parsed.toLocaleDateString(window.MOST_I18N?.locale()||'ru-RU',{day:'numeric',month:'short',year:'numeric'}):String(value)};
  const money=value=>new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(Number(value)||0)+' ₽';
  function toast(message){if(account&&['Сохранено на этом устройстве','Черновик сохранён на устройстве.','Профиль сохранён'].includes(message))message='Изменения подготовлены. Статус сохранения — вверху экрана.';const node=document.querySelector('#toast');node.textContent=tr(message);node.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>node.classList.remove('show'),5200);}
  let lastAccountSave = Promise.resolve();
  function save(){
    if(preview)return true;
    if(!editable()){toast('Сохранение приостановлено. Проверьте подключение.');return false;}
    if(account){
      const generation=loadGeneration;let snapshot;
      try{snapshot=JSON.parse(JSON.stringify(state));}catch{toast('Не удалось подготовить записи к сохранению.');return false;}
      pendingSaves++;unsaved=true;refreshStatus();
      lastAccountSave = sync.save(snapshot).then(()=>{if(generation!==loadGeneration)return;pendingSaves=Math.max(0,pendingSaves-1);if(!pendingSaves)unsaved=false;refreshStatus();return true;}).catch(error=>{
        if(generation!==loadGeneration)return;pendingSaves=Math.max(0,pendingSaves-1);unsaved=true;blocked=true;loading=false;loadError=error.message||'Не удалось сохранить записи. Скачайте копию перед обновлением.';if(dialog.open)close();render();
      });return true;
    }
    try{localStorage.setItem(KEY,JSON.stringify(state));storageOK=true;return true;}catch{storageOK=false;toast('Не удалось сохранить. Скачайте резервную копию в профиле.');return false;}
  }
  function canSubmitDraft() {
    return Boolean(account && editable() && platform.canSubmitDraft === true);
  }
  async function reviewDraft(id) {
    if (!canSubmitDraft()) return;
    const generation = loadGeneration;
    await lastAccountSave;
    if (generation !== loadGeneration || !canSubmitDraft()) return;
    if (pendingSaves || unsaved) {
      toast('Дождитесь сохранения черновика и повторите переход.');
      return;
    }
    location.assign(portalBase + '/cases/new/?draft=' + encodeURIComponent(id));
  }
  let dbPromise;
  function db(){if(preview || !editable())return Promise.reject(new Error('Сеанс недоступен. Повторите вход.'));if(!('indexedDB' in window))return Promise.reject(new Error('Хранилище файлов недоступно в этом браузере.'));if(!dbPromise)dbPromise=new Promise((resolve,reject)=>{const r=indexedDB.open(storageScope(),1);r.onupgradeneeded=()=>r.result.createObjectStore('files',{keyPath:'id'});r.onsuccess=()=>resolve(r.result);r.onerror=()=>{dbPromise=null;reject(new Error('Не удалось открыть хранилище файлов.'));};});return dbPromise;}
  async function fileOp(mode,callback){const generation=loadGeneration;const database=await db();if(generation!==loadGeneration)throw new Error('Сеанс изменился. Повторите действие.');return new Promise((resolve,reject)=>{const tx=database.transaction('files',mode),req=callback(tx.objectStore('files'));let result;if(req)req.onsuccess=()=>{result=req.result};tx.oncomplete=()=>generation===loadGeneration?resolve(result):reject(new Error('Сеанс изменился. Повторите действие.'));tx.onerror=()=>reject(new Error('Не удалось сохранить файл. Проверьте свободное место.'));tx.onabort=()=>reject(new Error('Операция с файлом прервана.'));});}
  // Backups can reference one local file from more than one record.
  function keepReferencedFiles(candidates, record) {
    if (!candidates.size || !record || typeof record !== 'object') return;
    candidates.delete(record.id);
    for (const value of Object.values(record)) keepReferencedFiles(candidates, value);
  }
  async function saveFileChanges(removedIds = []) {
    const generation = loadGeneration;
    const candidates = new Set(removedIds.filter(id => typeof id === 'string' && id));
    keepReferencedFiles(candidates, state.modules);
    if (!save()) return false;
    if (account && !await lastAccountSave) return false;
    if (generation !== loadGeneration) return false;
    if (candidates.size) {
      await fileOp('readwrite', store => {
        keepReferencedFiles(candidates, state.modules);
        for (const id of candidates) store.delete(id);
      });
    }
    return generation === loadGeneration;
  }
  const files={async put(file){if(!file||!file.size)throw new Error('Выберите непустой файл.');if(file.size>10*1024*1024)throw new Error('Размер файла — не более 10 МБ.');const item={id:uid(),name:file.name||'recording.webm',type:file.type||'application/octet-stream',size:file.size,blob:file};await fileOp('readwrite',s=>s.put(item));return {id:item.id,name:item.name,size:item.size,type:item.type};},async get(id){const item=await fileOp('readonly',s=>s.get(id));if(!item)throw new Error('Файл отсутствует на этом устройстве.');return item.blob;},remove:id=>fileOp('readwrite',s=>s.delete(id)),saveChanges:saveFileChanges};
  function download(filename,content,mime='text/plain;charset=utf-8'){const blob=content instanceof Blob?content:new Blob([content],{type:mime});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}
  function scopePortalLinks(root){
    if(!portalBase)return;
    for(const link of root.querySelectorAll('a[href^="/"]')){
      const value=link.getAttribute('href');
      if(!/^\/(?:app|login|cases|cabinet|partners)\//.test(value))continue;
      const destination=new URL(value,location.origin), next=destination.searchParams.get('next');
      if(next?.startsWith('/')&&!next.startsWith('//'))destination.searchParams.set('next',portalBase+next);
      link.setAttribute('href',portalBase+destination.pathname+destination.search+destination.hash);
    }
  }
  function close(){dialog.close();}
  function modal(title,body,subtitle=''){if(!dialog.open)opener=document.activeElement;dialog.innerHTML=`<div class="modal-head"><div><h2 id="modal-title">${h(title)}</h2>${subtitle?`<p>${h(subtitle)}</p>`:''}</div><button type="button" class="close-modal" data-action="app:close" aria-label="Закрыть">${icon('close')}</button></div><div class="modal-body">${body}</div>`;delete dialog.dataset.caseView;scopePortalLinks(dialog);adjustAccountCopy(dialog);window.MOST_I18N?.apply(dialog);if(!dialog.open)dialog.showModal();document.body.classList.add('modal-open');}
  dialog.addEventListener('close',()=>{document.body.classList.remove('modal-open');requestAnimationFrame(()=>{if(opener?.isConnected)opener.focus({preventScroll:true});else document.querySelector('#main-content')?.focus({preventScroll:true});});});
  dialog.addEventListener('click',e=>{if(e.target!==dialog)return;const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close();});
  function button(label,action,ico='arrow',className=''){return `<button type="button" class="btn ${h(className)}" data-action="${h(action)}">${h(label)}${ico?icon(ico):''}</button>`;}
  const M=window.MostApp={get state(){return state;},h,icon,button,modal,close,toast,download,uid,today,date,money,files,save,render,go,data:id=>state.modules[id]||(state.modules[id]=modules[id]?.seed?.()||{}),config:{get externalPortal(){return serverEnabled?'/cases/':''}},get storageMode(){return account?'account':'guest';},get workspaceOwner(){return account?.userId||null;},
    canSubmitDraft, reviewDraft,
    addTask(input){if(!moduleWritable('plan'))throw new Error('Изменение плана приостановлено.');const task={id:uid(),title:input.title||'Новая задача',date:input.date||'',detail:input.detail||'',source:input.source||'Личная задача',done:false,created:new Date().toISOString()};M.data('plan').tasks.push(task);save();return task;},
    addCase(input){if(!moduleWritable('help'))throw new Error('Создание черновиков приостановлено.');const item={id:uid(),title:input.title||'Моё обращение',topic:input.topic||'Другое',text:input.text||'',created:new Date().toISOString(),updated:new Date().toISOString(),status:'draft',owner:'',nextStep:'',due:'',events:[],files:input.files||[],shareLog:[]};M.data('help').cases.push(item);save();return item;}
  };
  window.ic=icon;window.openModal=(title,subtitle,body)=>modal(title,body,subtitle);window.render=render;
  const categories=[{name:'Ваши дела',ids:['plan','documents','help','nearby','offline']},{name:'Работа и деньги',ids:['work','offers','contract','skills']},{name:'Семья и жизнь',ids:['family','housing','learning','journey']},{name:'Поддержка',ids:['voice','safety','aid']}];
  const descriptions={plan:'Понятные шаги для вашей ситуации',documents:'Сроки и документы под рукой',help:'История, материалы и следующий шаг',nearby:'Официальные сервисы и план встреч',offline:'Важное доступно без интернета',work:'Смены, выплаты и расчёт недоплаты',offers:'Сколько останется после расходов',contract:'Разобраться перед подписью',skills:'Ваш опыт и подтверждения',family:'Общие заботы, отдельные планы',housing:'Заселение, имущество и залог',learning:'Русский для жизни, по 5 минут',journey:'До поездки и после приезда',voice:'Расскажите о своей ситуации',safety:'Проверить подозрительное предложение',aid:'Подготовить заявку на поддержку'};
  const titles={home:'Главная',services:'Все сервисы',profile:'Мой профиль'};
  const navigation=[['home','home','Главная'],['plan','compass','Мой план'],['help','chat','Обращения'],['services','grid','Все сервисы'],['profile','user','Профиль']];
  const brand=()=>`<a class="brand" href="#home" aria-label="Мост поддержки — главная"><img src="assets/logo-mark.webp" alt="" width="40" height="44"><span><strong>Мост<br>поддержки</strong><small>Рядом. На каждом шаге.</small></span></a>`;
  function feature(id){const mod=modules[id];if(!mod||!moduleVisible(id))return '';return `<a class="feature-card" href="#${id}" data-search="${h(mod.title+' '+descriptions[id])}"><span class="icon-box ${['work','aid','housing'].includes(id)?'orange':['family','voice','learning'].includes(id)?'purple':'blue'}">${icon(mod.icon||'spark')}</span><div><strong>${h(mod.title)}</strong><p>${h(descriptions[id])}</p></div>${icon('chevron')}</a>`;}
  function home(){const tasks=M.data('plan').tasks||[],pending=tasks.filter(t=>!t.done).sort((a,b)=>(a.date||'9999').localeCompare(b.date||'9999')),done=tasks.filter(t=>t.done).length,cases=M.data('help').cases||[],next=pending[0];return `<div class="page-heading home-heading"><div><div class="eyebrow">ВАШ ЛИЧНЫЙ ПОМОЩНИК</div><h1>${state.profile.name?`Добрый день, <span data-no-translate>${h(state.profile.name)}</span>`:'Пусть всё получится.'}</h1><p class="subtitle">Понятный план. Нужная помощь. Больше спокойствия.</p></div></div><div class="home-layout"><div class="main-column"><section class="hero"><div class="hero-copy"><span class="hero-kicker">МОСТ К ВАШЕМУ ЗАВТРА</span><h2>Вы не одни.<br><em>Мы рядом.</em></h2><p>Важные дела и поддержка — в вашем ритме.</p><a class="btn" href="#plan">Составить мой план ${icon('arrow')}</a></div><div class="hero-arch" aria-hidden="true"></div><span class="hero-mark" aria-hidden="true">${icon('heart')}</span></section><div class="section-heading"><h2>С чего начнём?</h2><a class="text-link" href="#services">Все сервисы ${icon('arrow')}</a></div><div class="quick-grid">${['documents','work','family','help'].map(feature).join('')}</div><div class="section-heading"><h2>Ваш следующий шаг</h2><a class="text-link" href="#plan">Открыть план ${icon('arrow')}</a></div><section class="panel next-step">${next?`<div class="icon-box">${icon('compass')}</div><div class="row-copy"><h3 data-no-translate>${h(next.title)}</h3><p>${next.date?h(date(next.date)):'Выберите удобную дату в плане'}</p></div><a class="round-link" href="#plan" aria-label="Открыть план">${icon('arrow')}</a>`:`<div class="icon-box">${icon('compass')}</div><div class="row-copy"><h3>Большие перемены — с маленького шага</h3><p>Выберите ситуацию, и мы поможем собрать личный список дел.</p></div><a class="round-link" href="#plan" aria-label="Составить план">${icon('arrow')}</a>`}</section><div class="section-heading"><h2>Поддержка в нужный момент</h2></div><div class="cards">${feature('contract')}${feature('safety')}</div><section class="community"><img src="assets/hero-people.webp" alt="Люди разных профессий — сообщество Моста поддержки" loading="lazy"><div><strong>Вместе легче двигаться вперёд</strong><span>Работа. Семья. Новые возможности.</span></div></section></div><aside class="right-column"><section class="panel progress-panel"><div class="card-head"><h2>Мой путь</h2>${icon('compass')}</div><div class="plan-number"><strong>${done}</strong><span>из ${tasks.length} шагов<br>уже позади</span></div><div class="progress" aria-label="${done} из ${tasks.length} задач выполнено"><span style="width:${tasks.length?Math.round(done/tasks.length*100):0}%"></span></div><p class="muted small">${tasks.length?'Двигайтесь в своём темпе. Мы рядом.':'Ваш маршрут начинается здесь.'}</p><a class="btn light full" href="#plan">Продолжить ${icon('arrow')}</a></section><section class="voice-card"><span class="icon-box">${icon('mic')}</span><h2>Проще<br>рассказать.</h2><p>Опишите ситуацию голосом или текстом. Подготовим обращение вместе.</p><a class="btn full" href="#voice">Рассказать о проблеме ${icon('arrow')}</a></section><section class="panel small-panel"><div class="card-head"><h2>Мои обращения</h2><span class="tag">${cases.length}</span></div><p>${cases.length?'Ваши черновики и материалы собраны вместе.':'Сохраните вопрос и материалы, чтобы подготовиться к разговору со специалистом.'}</p><a class="text-link" href="#help">Открыть обращения ${icon('arrow')}</a></section><a class="offline-card" href="#offline">${icon('download')}<span><strong>Важное — под рукой</strong><small>${offlineReady?'Приложение доступно офлайн':'Сохраните контакты и инструкции'}</small></span>${icon('chevron')}</a></aside></div>`;}
  function services(){return `<div class="page-heading"><div><div class="eyebrow">ДЛЯ ВАШЕЙ ЖИЗНИ</div><h1>Помощь в каждом деле</h1><p class="subtitle">Выберите то, что важно именно сейчас.</p></div></div><div class="searchbox">${icon('search')}<input type="search" id="service-search" placeholder="Найти: жильё, зарплата, семья…" value="${h(search)}" aria-label="Поиск сервисов"></div><div id="service-groups">${categories.map(cat=>`<section class="service-group"><div class="section-heading"><h2>${cat.name}</h2><span class="muted small">${cat.ids.length} возможностей</span></div><div class="feature-grid">${cat.ids.map(feature).join('')}</div></section>`).join('')}</div><div class="empty" id="search-empty" hidden>${icon('search')}<h3>Ничего не найдено</h3><p>Попробуйте «работа», «документы» или «помощь».</p></div>`;}
  function profile(){return `<div class="page-heading"><div><h1>Мой профиль</h1><p class="subtitle">Настройки, которые делают помощь ближе.</p></div></div><div class="profile-layout"><section class="panel"><div class="profile-intro"><span class="avatar">${h((state.profile.name||'М')[0])}</span><div><h2 data-no-translate>${h(state.profile.name||'Ваш личный помощник')}</h2><p class="muted">${account?'Личный кабинет · синхронизация записей':'Гостевой профиль · на этом устройстве'}</p></div></div>${serverEnabled?`<div class="button-row account-actions">${account?button('Мои обращения','app:case-inbox','file','light'):''}${account?'<a class="btn light" href="/cases/">Обращения и выход</a><a class="btn light" href="/cabinet/">Выбрать кабинет</a>':'<a class="btn light" href="/login/?next=/app/">Войти в личный кабинет</a>'}</div>`:''}<form data-form="app:profile"><div class="form-grid"><label class="field">Как к вам обращаться<input name="name" maxlength="80" autocomplete="given-name" value="${h(state.profile.name)}" placeholder="Ваше имя"></label><label class="field">Город<input name="region" maxlength="100" required value="${h(state.profile.region)}"></label><label class="field">Гражданство<select name="country">${['Кыргызстан','Узбекистан','Таджикистан','Казахстан','Армения','Беларусь','Другое'].map(c=>`<option value="${c}" ${c===state.profile.country?'selected':''}>${c}</option>`).join('')}</select></label></div><button class="btn" type="submit">Сохранить профиль ${icon('check')}</button></form></section><section class="panel"><h2>Как вам удобно</h2><div class="settings-row"><div>${icon('sun')}<span>Оформление</span></div>${button('Выбрать тему','app:theme','chevron','light')}</div><div class="settings-row"><div>${icon('globe')}<span>Язык приложения</span></div>${button('Выбрать язык','app:language','chevron','light')}</div><div class="settings-row"><div>${icon('download')}<span>Установить на телефон</span></div>${button('Как установить','app:install','chevron','light')}</div><div class="settings-row"><div>${icon('bell')}<span>Напоминания</span></div>${button('Настроить','app:notifications','chevron','light')}</div></section><section class="panel"><h2>Ваши записи</h2><p class="muted space-top">${account?'Записи сохраняются на сервере в вашем аккаунте. Гостевые записи не перенесены. Файлы остаются на этом устройстве; на другом устройстве их потребуется прикрепить заново.':'Сохраняются только в этом браузере.'} Резервная копия включает записи, но не вложения.</p><div class="button-row">${button('Скачать копию','app:backup','download','light')}${button('Восстановить','app:import','file','light')}${button('Как работает приложение','app:about','info','light')}</div><div class="divider"></div><div class="danger-zone"><div><strong>Очистить данные</strong><p class="small muted">${account?'Очистить личные записи на сервере и локальные вложения этого аккаунта.':'Удалить записи и вложения с этого устройства.'}</p></div>${button('Очистить','app:reset','trash','danger')}</div></section></div>`;}
  function render(){if(loading || (blocked&&!account)){document.querySelector('#app').innerHTML=connectionGate();scopePortalLinks(document.querySelector('#app'));window.MOST_I18N?.apply(document.querySelector('#app'));return;}if(!['home','services','profile',...Object.keys(modules)].includes(route))route='home';document.title=`${tr(titles[route]||modules[route]?.title||'Мост')} — Мост поддержки`;const lang=window.MOST_I18N?.current()||{flag:'🇷🇺',short:'RU'};document.querySelector('#app').innerHTML=`<a class="skip" href="#main-content">Перейти к содержанию</a><aside class="sidebar">${brand()}<div class="nav-label">ВАШ ЛИЧНЫЙ ПОМОЩНИК</div><nav aria-label="Основная навигация">${navigation.filter(([id])=>moduleVisible(id)).map(([id,ico,title])=>`<a href="#${id}" class="nav-item ${route===id?'active':''}" ${route===id?'aria-current="page"':''}>${icon(ico)}<span>${title}</span>${id==='help'&&(M.data('help').cases||[]).length?`<span class="count">${M.data('help').cases.length}</span>`:''}</a>`).join('')}</nav><div class="nav-label">БЫСТРЫЙ ДОСТУП</div><a class="nav-item ${route==='work'?'active':''}" href="#work">${icon('briefcase')}Работа и выплаты</a><a class="nav-item ${route==='family'?'active':''}" href="#family">${icon('family')}Моя семья</a><a class="nav-item ${route==='nearby'?'active':''}" href="#nearby">${icon('pin')}Помощь рядом</a><div class="sidebar-bottom"><a class="side-help" href="#voice">${icon('headphones')}<strong>Начните с простого вопроса</strong><p>Расскажите о том, что вас волнует.</p><span>Мы рядом ${icon('arrow')}</span></a><p class="org">Программа «Мост поддержки»<br>ОФ «САФСПП» · АНО «Институт ЕАЭС»</p></div></aside><div class="app-shell">${portalBase?'<div class="notice" role="note">Тестовая среда. Используйте только вымышленные данные.</div>':''}<header class="topbar"><div class="mobile-brand">${brand()}</div><button class="location" data-action="app:profile">${icon('pin')}<span data-no-translate>${h(state.profile.region)}</span>${icon('down')}</button><div class="top-actions"><button class="bell" data-action="app:notifications" aria-label="Напоминания">${icon('bell')}</button><a class="profile-top" href="#profile"><span class="avatar">${h((state.profile.name||'М')[0])}</span></a>${window.MOST_THEME?.button()||''}<button class="language" data-action="app:language" aria-label="Выбрать язык" aria-haspopup="dialog"><span class="flag" aria-hidden="true">${lang.flag}</span><span class="language-label" data-no-translate>${lang.short}</span>${icon('down')}</button></div></header><main id="main-content" class="content" tabindex="-1"><div class="mode-banner" id="workspace-banner"><span class="mode-dot"></span><span id="workspace-status" role="status">${h(statusText())}</span><button data-action="app:about">Как это работает</button></div>${announcement()}${account?'<p class="account-note">Личные черновики сохраняются в аккаунте. Вложения остаются на этом устройстве. Для обращения к сотруднику откройте <a href="/cases/">кабинет обращений</a>.</p>':''}${blocked?`<div class="notice warm"><strong>Изменения пока не сохранены</strong><p>${h(loadError)}</p><div class="button-row">${button('Скачать копию','app:backup','download','light')}${button('Загрузить серверную версию','app:reload-confirm','refresh','light')}</div></div>`:''}${!storageOK?'<div class="notice warm">Хранилище недоступно. Скачайте резервную копию перед закрытием страницы.</div>':''}<div class="view-fade">${route==='home'?home():route==='services'?services():route==='profile'?profile():`<div class="page-heading"><div><a class="back-link" href="#services">${icon('chevron')}Все сервисы</a><h1>${h(modules[route].title)}</h1><p class="subtitle">${h(modules[route].subtitle||descriptions[route]||'')}</p></div></div>${moduleVisible(route)?modules[route].render(M):'<div class="notice">Раздел пока недоступен.</div>'}`}</div><footer class="footer"><span>Мост поддержки · На каждом шаге рядом.</span><a href="https://migrantmost.ru/" target="_blank" rel="noopener">О программе ${icon('arrow')}</a></footer></main></div><nav class="bottom-nav" aria-label="Мобильная навигация">${[navigation[0],navigation[1],navigation[3],navigation[2],navigation[4]].filter(([id])=>moduleVisible(id)).map(([id,ico,title])=>`<a href="#${id}" class="${route===id?'active':''}" ${route===id?'aria-current="page"':''}>${icon(ico)}<span>${id==='services'?'Сервисы':id==='help'?'Помощь':id==='plan'?'План':title}</span></a>`).join('')}</nav>`;applyModuleVisibility(document.querySelector('#app'));scopePortalLinks(document.querySelector('#app'));adjustAccountCopy(document.querySelector('#app'));window.MOST_I18N?.apply(document.querySelector('#app'));if(blocked)document.querySelectorAll('.view-fade input,.view-fade select,.view-fade textarea,.view-fade button').forEach(el=>{el.disabled=true;});refreshStatus();if(route==='services')filterServices(search);if(moduleWritable(route))modules[route]?.afterRender?.(M);}
  function applyModuleVisibility(root){
    root.querySelectorAll('a[href^="#"]').forEach(link=>{
      const id=link.getAttribute('href').slice(1);
      if(Object.hasOwn(modules,id)&&!moduleVisible(id))link.hidden=true;
    });
    if(Object.hasOwn(modules,route)&&!moduleWritable(route)){
      root.querySelectorAll('.view-fade input,.view-fade select,.view-fade textarea,.view-fade button').forEach(el=>{el.disabled=true;});
    }
  }
  function filterServices(value){search=value;const q=value.toLocaleLowerCase().trim();let found=0;document.querySelectorAll('.service-group').forEach(group=>{let count=0;group.querySelectorAll('[data-search]').forEach(card=>{const show=!q||(card.dataset.search+' '+card.textContent).toLocaleLowerCase().includes(q);card.hidden=!show;if(show){count++;found++;}});group.hidden=!count;});const empty=document.querySelector('#search-empty');if(empty)empty.hidden=found>0;}
  function go(id){if(dialog.open)close();if(route===id){render();return;}location.hash=id;}
  window.addEventListener('hashchange',()=>{const next=location.hash.slice(1);if(next==='main-content'){document.querySelector('#main-content')?.focus();return;}if(dialog.open)close();route=next||'home';search='';render();window.scrollTo({top:0,behavior:'instant'});});
  document.addEventListener('input',e=>{if(e.target.id==='service-search')filterServices(e.target.value);});
  function adjustAccountCopy(root){
    if(!account || !root || !document.createTreeWalker)return;
    const map={'Ваши черновики остаются на устройстве.':'Личные черновики сохраняются в вашем аккаунте.','Локальная организация обращений':'Организация личных черновиков','Это обзор ваших черновиков, а не кабинет сотрудника фонда. Изменения видны только в этом браузере.':'Это ваши личные черновики. Они сохраняются в аккаунте, но не отправляются сотрудникам автоматически.'};
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);let node;
    while((node=walker.nextNode())){if(node.parentElement?.closest('[data-no-translate],input,textarea,select,script,style'))continue;const source=node.nodeValue.trim();if(map[source])node.nodeValue=node.nodeValue.replace(source,map[source]);}
  }
  function about(){if(account)return modal('Ваш личный кабинет',`<p>Записи плана, семьи, работы и личные черновики сохраняются в вашем аккаунте на сервере. Гостевые записи не переносятся автоматически.</p><div class="notice space-top">Файлы и аудио пока остаются на этом устройстве. Синхронизация переносит только записи и сведения о вложениях.</div><h3>Обращения к сотрудникам</h3><p>Личные черновики не отправляются автоматически. Создавайте и отслеживайте отправленные обращения в отдельном кабинете.</p><a class="btn light" href="/cases/">Открыть кабинет обращений</a><h3>При потере связи</h3><p>Изменения остаются в памяти этой вкладки до успешного сохранения. Проверяйте статус вверху и скачайте копию перед закрытием, если сохранение приостановлено.</p>${button('Понятно','app:close','check','full')}`);modal('Как работает приложение',`<p>В гостевом режиме записи и файлы сохраняются в этом браузере.</p><p>Здесь можно вести личный план и готовить черновики обращений.</p><p>На общем устройстве избегайте хранения личных документов и контактов.</p>${button('Понятно','app:close','check','full')}`);}
  function notifications(){if(!moduleVisible('plan')&&!moduleVisible('documents'))return;const tasks=(M.data('plan').tasks||[]).filter(t=>!t.done&&t.date).sort((a,b)=>a.date.localeCompare(b.date)),docs=M.data('documents').items||[];modal('Напоминания',`<div class="notice">Чтобы получать напоминания при закрытом приложении, сохраните события в календарь в разделе «Документы». Фоновые push-уведомления потребуют подключения сервера.</div><h3>Ближайшие задачи</h3>${tasks.length?tasks.slice(0,8).map(t=>`<a href="#plan" class="list-row"><div class="row-copy"><strong data-no-translate>${h(t.title)}</strong><p>${h(date(t.date))}</p></div>${icon('chevron')}</a>`).join(''):'<p class="muted">Добавьте дату к задаче в своём плане.</p>'}<div class="button-row"><a class="btn light" href="#documents">Документы и календарь ${icon('calendar')}</a></div><h3>Пока приложение открыто</h3><p>Можно включить уведомления о задачах на сегодня. Это дополнительный сигнал, а не гарантированное напоминание.</p>${button('Включить уведомления','app:notify','bell','light')}`);}
  let installPrompt;window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e;});
 let caseRequest=0;
  async function openCases(id=''){
    if(!account)return;
    const stamp=String(++caseRequest), owner=account.userId;
    modal('Мои обращения','<p role="status">Загрузка…</p>');
    dialog.dataset.caseView=stamp;
    const active=()=>dialog.open&&dialog.dataset.caseView===stamp&&account?.userId===owner;
    try{
      const endpoint=portalBase+'/api/v2/cases/'+(id?encodeURIComponent(id)+'/':'');
      const response=await fetch(endpoint,{credentials:'same-origin',cache:'no-store',redirect:'error',headers:{Accept:'application/json'}});
      if(!response.ok)throw new Error();
      const result=await response.json();
      if(!active())return;
      if(id){
        const messages=result.messages.map(item=>`<div class="list-row"><div class="row-copy"><strong>${h(item.author)}</strong><small>${h(date(item.createdAt))}</small><p data-no-translate>${h(item.body)}</p></div></div>`).join('');
        modal(result.title,`<p>${h(result.status)}</p>${result.nextStep?`<div class="notice"><strong>Следующий шаг</strong><p data-no-translate>${h(result.nextStep)}</p></div>`:''}<h3>Переписка</h3>${messages||'<p>Сообщений пока нет.</p>'}<div class="button-row">${button('Мои обращения','app:case-inbox','file','light')}<a class="btn" href="${h(result.url)}">Открыть кабинет обращений</a></div>`,result.reference);
        return;
      }
      const rows=result.cases.map(item=>`<div class="list-row"><div class="row-copy"><small>${h(item.reference)} · ${h(item.status)}</small><strong data-no-translate>${h(item.title)}</strong></div>${button('Открыть','app:case/'+item.id,'arrow','light')}</div>`).join('');
      modal('Мои обращения',`${rows||'<p>Обращений пока нет.</p>'}${result.newUrl?`<a class="btn" href="${h(result.newUrl)}">Новое обращение</a>`:''}`);
    }catch(error){
      if(active())modal('Мои обращения',`<p role="alert">Не удалось загрузить обращения.</p>${button('Повторить подключение','app:case-inbox','refresh','light')}`);
    }
  }
  async function appAction(action){if(action==='case-inbox')return openCases();if(action.startsWith('case/'))return openCases(action.slice(5));if(action==='reconnect')return connectAccount();if(action==='guest')return enterGuest();if(action==='reload-confirm')return modal('Загрузить серверную версию',`<p>Несохранённые изменения в этой вкладке будут заменены. Сначала скачайте копию.</p><div class="button-row">${button('Скачать копию','app:backup','download','light')}${button('Загрузить серверную версию','app:reload-account','refresh')}</div>`);if(action==='reload-account')return connectAccount();if(action==='close')return close();if(action==='profile')return go('profile');if(action==='theme')return window.MOST_THEME?.openPicker();if(action==='language')return window.MOST_I18N?.openPicker();if(action==='about')return about();if(action==='notifications')return notifications();if(action==='backup'){download('most-support-v2-backup.json',JSON.stringify(state,null,2),'application/json');return;}if(action==='import')return modal('Восстановить записи',`<form data-form="app:import"><div class="notice warm">${account?'Восстановление отправит записи из выбранного файла на сервер и заменит личное пространство текущего аккаунта.':'Восстановление заменит гостевые записи в этом браузере.'} Сначала сохраните текущую резервную копию. Вложения из другого устройства не переносятся.</div><label class="field">Файл резервной копии<input type="file" name="backup" accept="application/json,.json" required></label><label class="check-field"><input type="checkbox" required>Я сохранил текущие записи и хочу заменить их</label><button class="btn" type="submit">Восстановить</button></form>`);if(action==='reset')return modal(account?'Очистить записи аккаунта':'Очистить записи на этом устройстве',`<form data-form="app:reset"><p>${account?'Будут очищены личные записи на сервере и локальные вложения этого аккаунта. Отправленные в кабинет обращения не удаляются.':'Будут удалены гостевые записи и вложения этого приложения.'} Это нельзя отменить без резервной копии.</p><label class="field space-top">Введите УДАЛИТЬ<input name="confirmation" required autocomplete="off" pattern="УДАЛИТЬ"></label><button class="btn danger" type="submit">Удалить данные</button></form>`);if(action==='install'){if(installPrompt){await installPrompt.prompt();installPrompt=null;return;}return modal('Всегда под рукой',`<div class="stack"><div class="notice"><strong>На iPhone</strong><p>Откройте приложение в Safari → «Поделиться» → «На экран Домой».</p></div><div class="notice"><strong>На Android</strong><p>В меню браузера выберите «Установить приложение» или «Добавить на главный экран».</p></div><p>Для работы офлайн сначала откройте приложение с интернетом. Доступность установки зависит от браузера.</p></div>`);}if(action==='notify'){if(!('Notification' in window))return toast('Этот браузер не поддерживает уведомления. Используйте календарь.');const granted=await Notification.requestPermission();state.preferences.notifications=granted==='granted';save();toast(granted==='granted'?'Уведомления при открытом приложении включены':'Разрешение не получено. Напоминания доступны в календаре.');}}
  document.addEventListener('click',async e=>{const el=e.target.closest('[data-action]');if(!el)return;const full=el.dataset.action;if(full==='close'){close();return;}if(!full.includes(':'))return;const [id,...parts]=full.split(':'),action=parts.join(':');if(id!=='app'&&!moduleWritable(id))return;if(!editable()&&!(id==='app'&&['backup','reconnect','guest','close','reload-confirm','reload-account','about','theme','language'].includes(action))){toast('Сначала восстановите подключение.');return;}try{if(id==='app')await appAction(action);else await modules[id]?.action?.(action,el,M);}catch(error){console.error(error);toast(error.message||'Не удалось выполнить действие.');}});
  function cleanJSON(value){if(Array.isArray(value))return value.map(cleanJSON);if(value&&typeof value==='object'){const obj={};for(const [k,v] of Object.entries(value))if(!['__proto__','constructor','prototype'].includes(k))obj[k]=cleanJSON(v);return obj;}return value;}
  document.addEventListener('submit',async e=>{const form=e.target;if(!form.dataset.form)return;e.preventDefault();if(!editable()){toast('Сначала восстановите подключение.');return;}if(!form.reportValidity())return;const [id,...parts]=form.dataset.form.split(':'),name=parts.join(':'),data=new FormData(form),submitter=e.submitter;if(submitter)submitter.disabled=true;try{if(id!=='app'){if(!moduleWritable(id))return;await modules[id]?.submit?.(name,data,form,M);return;}if(name==='profile'){state.profile.name=String(data.get('name')||'').trim().slice(0,80);state.profile.region=String(data.get('region')||'').trim().slice(0,100);state.profile.country=String(data.get('country')||'');save();render();toast('Профиль сохранён');}if(name==='reset'&&data.get('confirmation')==='УДАЛИТЬ'){if(account&&Object.keys(modules).some(id=>!moduleWritable(id)&&JSON.stringify(state.modules[id])!==JSON.stringify(modules[id].seed?.()||{})))throw new Error('В приостановленных разделах есть записи. Обратитесь к администратору для удаления.');const fileIds=await fileOp('readonly',store=>store.getAllKeys());state=initial();if(!await files.saveChanges(fileIds))return;close();render();toast('Данные удалены');}if(name==='import'){const file=data.get('backup');if(!file?.size||file.size>5*1024*1024)throw new Error('Выберите резервную копию JSON не больше 5 МБ.');const next=checkedWorkspace(JSON.parse(await file.text()));state=next;state.preferences=state.preferences||{};save();close();render();toast('Записи восстановлены. Вложения хранятся отдельно.');}}catch(error){console.error(error);toast(error.message||'Не удалось сохранить. Проверьте поля.');}finally{if(submitter?.isConnected)submitter.disabled=false;}});
  setInterval(()=>{if(!editable()||!moduleWritable('plan')||!state.preferences.notifications||!('Notification' in window)||Notification.permission!=='granted')return;const key=today(),due=(M.data('plan').tasks||[]).filter(t=>!t.done&&t.date===key);if(due.length&&state.preferences.lastNotification!==key){new Notification(tr('Мост поддержки'),{body:`Сегодня в плане: ${due.length}`,tag:'most-v2-today'});state.preferences.lastNotification=key;save();}},60000);
  render();
  M.ready=serverEnabled&&!configMissing?connectAccount():Promise.resolve();
  if(runtime?.enabled && document.createElement){
    const editor=document.createElement('script');
    editor.src='/static/platform/editorial.js?v=1';
    editor.dataset.surface='application';
    document.head.append(editor);
  }
  window.addEventListener('beforeunload',event=>{if(account&&(pendingSaves||unsaved)){event.preventDefault();event.returnValue='';}});
  if(!preview&&!portalBase&&'serviceWorker' in navigator&&location.protocol==='https:')navigator.serviceWorker.register('./sw.js').then(()=>navigator.serviceWorker.ready).then(()=>{offlineReady=true;}).catch(()=>{});
})();
