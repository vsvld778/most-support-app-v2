'use strict';
(()=>{
'use strict';
// The historical sample and all new deals use synthetic, browser-local data.
const Desk=(()=>{
 const client='ООО «Север»', supplier='ООО «Меридиан Капитал»';
 const actor={company:'Юридическое лицо',provider:'Поставщик ликвидности',bank:'Сотрудник ВТБ',director:'Руководитель'};
 const names={request:'Новая заявка',quoted:'Курс предложен',expired:'Курс истёк',review:'На проверке',docs:'Нужны документы',reconcile:'На сверке',done:'Исполнена',cancel:'Отменена'};
 const owners={request:'provider',quoted:'company',expired:'provider',review:'bank',docs:'company',reconcile:'bank'};
 const rnd=x=>Math.round(x*100)/100;
 const gross=d=>rnd(d.qty*d.price), total=d=>rnd(gross(d)+(d.side==='buy'?d.fee:-d.fee));
 const margin=d=>rnd((d.side==='buy'?1:-1)*d.qty*(d.price-d.cost));
 const locked=d=>['review','docs','reconcile'].includes(d.status);
 const status=(d,at=Date.now())=>d.status==='quoted'&&d.until<=at?'expired':d.status;
 const next=(d,at)=>owners[status(d,at)];
 const quote=(d,rate,now,mins)=>{
   d.cost=rnd(rate);d.price=rnd(rate+(d.side==='buy'?.15:-.15));d.fee=Math.round(d.qty*Math.round(d.price*100)/400)/100;d.until=now+mins*60000;
 };
 function record(d,who,what,state,now){
   d.status=state;d.updated=now;d.log.push({who,what,at:now,state});
 }
 function create(s,side,qty,now,company=client){
   const d={id:'M-'+s.seq++,created:now,company,side,qty,log:[]};
   record(d,'company','Заявка на '+(side==='buy'?'покупку':'продажу')+' USDT создана','request',now);
   s.orders.unshift(d);
   return d;
 }
 function seed(now=Date.now()){
   const s={version:1,seq:12652,base:now,orders:[],rev:0};
   const examples=[
     ['ООО «Нева Проект»','buy',24000,'done',99],
     [client,'sell',18000,'docs',62],
     ['ООО «Полюс Трейд»','buy',42000,'reconcile',45],
     [client,'buy',60000,'quoted',26],
     [client,'sell',35000,'request',17],
     [client,'buy',25000,'review',10],
     ['ООО «Вектор Плюс»','sell',12000,'done',6]
   ];
   for(const [company,side,qty,stage,delay] of examples){
     let t=now-delay*60000;
     const d=create(s,side,qty,t,company);
     if(stage==='request')continue;
     quote(d,side==='buy'?89.30:89.16,t+=30000,60);
     record(d,'provider','Котировка предоставлена','quoted',t);
     if(stage==='quoted')continue;
     record(d,'company','Курс согласован, средства зарезервированы','review',t+=45000);
     if(stage==='review')continue;
     if(stage==='docs'){d.reason='Подтверждение происхождения активов';record(d,'bank','Запрошено подтверждение происхождения активов','docs',t+60000);continue}
     record(d,'bank','Проверки пройдены, отправлен запрос на сверку','reconcile',t+=45000);
     if(stage==='done')record(d,'bank','Обе записи совпали. Расчёт завершён','done',t+30000);
   }
   return s;
 }
 function account(s,role){
   const bankSide=role==='provider';
   let rub=bankSide?225000000:92300000,usdt=bankSide?3750000:784000,hold=0,held=0;
   for(const d of s.orders){
     if(!bankSide&&d.company!==client)continue;
     const buy=(d.side==='buy')!==bankSide;
     const value=bankSide?rnd(d.qty*d.cost):total(d);
     if(d.status==='done'){rub+=buy?-value:value;usdt+=buy?d.qty:-d.qty}
     else if(locked(d)){if(buy)hold+=value;else held+=d.qty}
   }
   return {rub:rnd(rub-hold),usdt:usdt-held,hold:rnd(hold),held};
 }
 function check(test,msg){if(!test)throw new Error(msg)}
 function validate(s,d){
   const a=account(s,'company'),p=account(s,'provider');
   if(d.company===client)check(d.side==='buy'?a.rub>=total(d):a.usdt>=d.qty,'Недостаточно свободных средств у компании. Уменьшите объём новой заявки.');
   check(d.side==='buy'?p.usdt>=d.qty:p.rub>=rnd(d.cost*d.qty),'Недостаточно доступной ликвидности поставщика.');
 }
 const reasons=['Подтверждение происхождения активов','Выписка по рублёвому счёту','Подтверждение полномочий подписанта'];
 function apply(s,cmd,by,id,p={},now=Date.now()){
    if(cmd==='new'){
      check(by==='company'&&['buy','sell'].includes(p.side),'Создать заявку может только компания.');
      check(Number.isInteger(p.qty)&&p.qty>=1000&&p.qty<=500000,'Введите целое число от 1 000 до 500 000 USDT.');
      const draft={side:p.side,qty:p.qty,company:client};quote(draft,p.side==='buy'?89.3:89.16,now,15);
      validate(s,draft);
      return create(s,p.side,p.qty,now);
    }
    const d=s.orders.find(o=>o.id===id);
    check(d,'Заявка не найдена.');
    check(by!=='company'||d.company===client,'Заявка другой компании.');
    const state=status(d,now);
    const set=(msg,stage)=>record(d,by,msg,stage,now);
    if(cmd==='cancel'){
      check(by==='company'&&['request','quoted','expired','docs','review'].includes(state),'Отмена недоступна.');
      set('Компания отменила заявку'+(locked(d)?'. Резерв снят':''),'cancel');return d;
    }
    check(!(state==='expired'&&cmd==='accept'),'Время истекло. Запросите новую котировку у поставщика.');
    check(next(d,now)===by,'Действие недоступно для этой роли.');
    if(cmd==='quote'&&['request','expired'].includes(state)){
       check(Number.isFinite(p.rate)&&p.rate>=80&&p.rate<=99&&Math.abs(rnd(p.rate)-p.rate)<1e-7,'Курс от 80 до 99 ₽, не более двух знаков после запятой.');
       check([5,15,30,60].includes(p.minutes),'Выберите срок действия.');
       const c={...d};quote(c,p.rate,now,p.minutes);validate(s,c);Object.assign(d,c);
       set('Котировка предоставлена на '+p.minutes+' мин. Курс клиента '+d.price.toFixed(2).replace('.',',')+' ₽','quoted');
    }else if(state==='quoted'&&cmd==='accept'){
       validate(s,d);set('Курс согласован, средства зарезервированы','review');
    }else if(state==='review'&&cmd==='ask'){
       check(reasons.includes(p.reason),'Выберите документ.');d.reason=p.reason;d.sent=false;set('Запрос документов · '+p.reason,'docs');
    }else if(state==='docs'&&cmd==='send'){
       d.sent=true;set('Тестовый документ передан в банк · '+d.reason,'review');
    }else if(state==='review'&&cmd==='deny'){
       check(['Расхождение реквизитов','Не подтверждён источник средств','Не пройдена проверка допуска'].includes(p.reason),'Выберите причину отказа.');
       set('Отказ банка · '+p.reason+'. Резерв снят','cancel');
    }else if(state==='review'&&cmd==='verify'){
       check(p.identity===true&&p.source===true&&p.terms===true,'Подтвердите три проверки.');
       set('Проверки пройдены. Рублёвая запись получена, ожидается цифровая','reconcile');
    }else if(state==='reconcile'&&cmd==='delay'){
       check(!d.delayed,'Расхождение уже зарегистрировано.');d.delayed=true;set('Задержка цифровой записи. Средства остаются в резерве','reconcile');
    }else if(state==='reconcile'&&cmd==='settle'){
       set('Обе записи совпали. Расчёт завершён','done');
    }else throw Error('Этап уже изменился. Проверьте историю сделки.');
    return d;
 }
 return {client,supplier,actor,names,account,seed,apply,next,status,locked,gross,total,margin,reasons,rnd};
})();


// Синтетические сделки. Дни считаются по Москве независимо от часового пояса браузера.
function demoHistory(now) {
  const hour = 3600000, day = 24 * hour, cutoff = now - 2 * hour;
  const midnight = Math.floor((cutoff + 3 * hour) / day) * day - 3 * hour;
  const names = ['Вектор Плюс','Гранит Северо-Запад','Альта Логистик','Полюс Трейд',
    'Меридиан Групп','Волна Сервис','Кедр Тех','Атлас Регион','Нева Проект','Линия Восток'];
  let seed = 19817;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const rows = [];
  for (let d = 399; d >= 0; d--) {
    const date = midnight - d * day;
    const end = Math.min(date + 20 * hour, cutoff);
    const start = date + Math.min(8 * hour, (end - date) / 3);
    const n = 3 + Math.floor(rand() * 8), step = (end - start) / n;
    const turnover = 1e6 * (29 + 13 * Math.exp(-d / 150) + 15 * Math.exp(-d / 18)
      + 6.5 * Math.cos(d * .81) + 4 * Math.sin(d * 1.47 + .4) + 6 * Math.cos(d * .32 + .3) + 5 * (rand() - .5));
    const weights = Array.from({length:n}, () => .25 + rand() * 1.5);
    const sum = weights.reduce((a,b) => a+b, 0);
    for (let i = 0; i < n; i++) {
      const created = Math.floor(start + (i + .8 * rand()) * step);
      const updated = created + Math.floor(Math.min(.18 * step, 60000 + 540000 * rand()));
      const company = rows.length % 5 ? names[Math.floor(rand() * names.length)] : 'Север';
      const side = rand() < .6 ? 'buy' : 'sell';
      const cents = 8945 + Math.round(200 * Math.sin(d * .073) + 71 * Math.sin(d * .59) + 34 * (rand() - .5));
      const price = cents / 100, spread = 9 + Math.floor(rand() * 15);
      const cost = (cents + (side === 'buy' ? -spread : spread)) / 100;
      const qty = Math.round(turnover * weights[i] / sum / (price * 2000)) * 2000;
      const fee = Math.round(qty * cents / 400) / 100;
      rows.push({id:'M-' + (10001 + rows.length), created, updated, company:'ООО «' + company + '»',
        side, qty, price, cost, fee, status:'done'});
    }
  }
  return rows.reverse();
}


window.ChartMost = (() => {
  'use strict';
  const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 });
  const money = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
  const escapeText = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const round = n => Math.round(n * 100) / 100;
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  let series, observer;

  // Choose a zero-based scale with 4–6 ticks and a little space over the peak.
  function scale(max) {
    const unit = max >= 1e6 ? 1e6 : max >= 1e3 ? 1e3 : 1;
    const suffix = unit === 1e6 ? ' млн' : unit === 1e3 ? ' тыс.' : '';
    const base = 10 ** Math.floor(Math.log10(max / 4));
    let best = Infinity, intervals, step;
    for (let n = 3; n <= 5; n++) {
      for (const k of [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 7.5, 8, 10, 12.5, 15]) {
        const s = k * base, ratio = n * s / max;
        if (ratio < 1) continue;
        const score = Math.abs(ratio - 1.09) + Math.abs(4 - n) * .03 + (Number.isInteger(s / unit) ? 0 : .05);
        if (score < best) { best = score; intervals = n; step = s; }
      }
    }
    const labels = Array.from({ length: intervals + 1 }, (_, i) => i ? number.format(i * step / unit) + suffix : '0');
    return { ceiling: intervals * step, labels };
  }

  // Monotone cubic interpolation keeps extrema at actual observations.
  function curve(points) {
    const deltas = points.slice(1).map((p, i) => p.y - points[i].y);
    const slope = points.map((_, i) => {
      if (!i) return deltas[0];
      if (i === points.length - 1) return deltas[i - 1];
      const a = deltas[i - 1], b = deltas[i];
      return a * b > 0 ? 2 * a * b / (a + b) : 0;
    });
    return points.map(({ x, y }, i) => {
      if (!i) return 'M' + x + ' ' + y;
      const prev = points[i - 1], dx = (x - prev.x) / 3;
      return `C${round(prev.x + dx)} ${round(prev.y + slope[i - 1] / 3)} ${round(x - dx)} ${round(y - slope[i] / 3)} ${x} ${y}`;
    }).join('');
  }

  function render(bins) {
    series = bins.map(b => ({ label: String(b.label), value: Math.max(0, Number(b.value) || 0) }));
    if (!series.length || !series.some(b => b.value)) return '<div class="mc-chart mc-empty">За этот период оборота нет</div>';
    return `<div class="mc-chart" tabindex="0" role="slider" aria-label="Оборот в рублях по датам" aria-valuemin="1"
        aria-valuemax="${series.length}" aria-valuenow="${series.length}" aria-orientation="horizontal">
      <svg class="mc-svg" aria-hidden="true"></svg>
      <div class="mc-tip" aria-hidden="true" hidden><span></span><strong></strong></div>
    </div>`;
  }

  function bind() {
    const root = document.querySelector('.mc-chart:not(.mc-empty)');
    if (root?.dataset.bound) return;
    observer?.disconnect();
    if (!root) return;
    root.dataset.bound = '1';
    const data = series, last = data.length - 1;
    const svg = root.querySelector('.mc-svg'), tip = root.querySelector('.mc-tip');
    const axis = scale(Math.max(...data.map(d => d.value)));
    const margin = Math.max(...axis.labels.map(l => l.length)) * 6.6 + 12;
    const labelWidth = Math.max(33, ...data.map(d => d.label.length * 6.6));
    let width, top, bottom, left, right, points, guide, index = last;

    function hide() {
      tip.hidden = true;
      if (guide) guide.setAttribute('visibility', 'hidden');
    }

    function select(i, visible = true) {
      index = clamp(i, 0, last);
      const { label, value } = data[index];
      const amount = money.format(value) + ' ₽';
      root.setAttribute('aria-valuenow', String(index + 1));
      root.setAttribute('aria-valuetext', label + ', ' + amount);
      if (!visible || !points) return;
      const { x, y } = points[index];
      guide.setAttribute('visibility', 'visible');
      guide.setAttribute('transform', 'translate(' + x + ',0)');
      guide.lastElementChild.setAttribute('transform', 'translate(0,' + y + ')');
      tip.firstElementChild.textContent = label;
      tip.lastElementChild.textContent = amount;
      tip.hidden = false;
      const h = tip.offsetHeight, w = tip.offsetWidth;
      tip.style.left = clamp(x - w / 2, 0, width - w) + 'px';
      tip.style.top = (y > h + 14 ? y - h - 12 : y + 12) + 'px';
    }

    function draw() {
      if (!root.isConnected) { observer?.disconnect(); return; }
      const w = root.clientWidth, h = root.clientHeight;
      if (!w || !h) return;
      width = w;
      left = margin;
      right = Math.max(left + 1, width - labelWidth / 2 - 2);
      top = 12;
      bottom = h - 29;
      const length = right - left, height = bottom - top;
      points = data.map((d, i) => ({
        x: round(last ? left + i / last * length : (left + right) / 2),
        y: round(bottom - d.value / axis.ceiling * height)
      }));
      const count = Math.min(data.length, 7, Math.max(2, Math.floor(length / (labelWidth + 17)) + 1));
      const dates = Array.from({ length: count }, (_, t) => {
        const i = count === 1 ? 0 : Math.round(t * last / (count - 1));
        return `<text x="${points[i].x}" y="${h - 5}" text-anchor="middle">${escapeText(data[i].label)}</text>`;
      });
      const grid = axis.labels.map((label, i) => {
        const y = round(bottom - height * i / (axis.labels.length - 1));
        return `<line class="mc-rule" x1="${left}" y1="${y}" x2="${right}" y2="${y}"${i ? ' stroke-dasharray="3 4"' : ''}/>
          <text x="0" y="${y + 3.8}">${label}</text>`;
      });
      const line = curve(points), end = points[last];
      svg.setAttribute('viewBox', `0 0 ${width} ${h}`);
      svg.innerHTML = `<defs>
        <linearGradient id="mc-fill" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stop-color="currentColor" stop-opacity=".22"/>
          <stop offset="66%" stop-color="currentColor" stop-opacity=".07"/>
          <stop offset="100%" stop-color="currentColor" stop-opacity="0"/>
        </linearGradient></defs>
        ${grid.join('')}${dates.join('')}
        <path fill="url(#mc-fill)" d="${line}L${end.x} ${bottom}H${points[0].x}Z"/>
        <path fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" d="${line}"/>
        <g transform="translate(${end.x},${end.y})">
          <circle r="10" fill="currentColor" opacity=".14"/><circle class="mc-marker" r="5.2"/>
        </g>
        <g class="mc-guide" visibility="hidden">
          <line y1="${top}" y2="${bottom}" stroke="currentColor" stroke-opacity=".55" stroke-dasharray="4 4"/>
          <g><circle r="9" fill="currentColor" opacity=".16"/><circle class="mc-marker" r="5.2"/></g>
        </g>`;
      guide = svg.querySelector('.mc-guide');
      select(index, !tip.hidden);
    }
    function point(e) {
      const x = e.clientX - root.getBoundingClientRect().left;
      select(Math.round((x - left) / (right - left) * last));
    }
    root.addEventListener('pointermove', point);
    root.addEventListener('pointerdown', point);
    root.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch') hide(); });
    root.addEventListener('pointercancel', hide);
    root.addEventListener('blur', hide);
    root.addEventListener('focus', () => select(index));
    root.addEventListener('keydown', e => {
      const keys = { ArrowRight: index + 1, ArrowUp: index + 1, ArrowLeft: index - 1, ArrowDown: index - 1, Home: 0, End: last };
      if (e.key === 'Escape') { hide(); return; }
      if (!Object.hasOwn(keys, e.key)) return;
      e.preventDefault();
      select(keys[e.key]);
    });
    draw();
    if (window.ResizeObserver) {
      observer = new ResizeObserver(() => {
        if (width !== root.clientWidth || bottom !== root.clientHeight - 29) draw();
      });
      observer.observe(root);
    }
  }
  return { render, bind };
})();



const $=q=>document.querySelector(q);
const modal=$('#dialog'), shell=$('#shell');
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ic=(name,n=18)=>`<svg class="ic" width="${n}" height="${n}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const btn=(a,txt,i='',type='soft',val='')=>`<button type="button" class="btn ${type}" data-act="${a}" data-val="${esc(val)}">${i?ic(i,17):''}${txt}</button>`;
const ico=(a,txt,i,extra='')=>`<button class="sq ${extra}" type="button" data-act="${a}" aria-label="${txt}" title="${txt}">${ic(i,20)}</button>`;
const nf=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2});
const dec=new Intl.NumberFormat('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2});
const n=x=>nf.format(x).replace(/^(-?)(\d)(\d{3})(?=,|$)/,'$1$2 $3');
const rub=x=>n(x)+' ₽', usdt=x=>n(x)+' USDT', rate=x=>dec.format(x)+' ₽';
function compact(x){
  const a=Math.abs(x);return (a>=1e9?n(x/1e9)+' млрд':a>=1e6?n(x/1e6)+' млн':a>=1e4?n(x/1e3)+' тыс.':n(x))+' ₽';
}
const DAY=86400000,MSK=10800000;
const day=t=>Math.floor((t+MSK)/DAY)*DAY-MSK;
const months='янв фев мар апр мая июн июл авг сен окт ноя дек'.split(' ');
const pad=x=>String(x).padStart(2,'0');
function dt(t,fmt='both'){
 const d=new Date(t+MSK),date=d.getUTCDate()+' '+months[d.getUTCMonth()],time=pad(d.getUTCHours())+':'+pad(d.getUTCMinutes());
 return fmt==='day'?date:fmt==='time'?time:fmt==='full'?date+' '+d.getUTCFullYear():fmt==='file'?d.toISOString().replace('T',' ').slice(0,19):date+', '+time;
}
const key='most-business-demo-v1',themeKey=key+'-theme';
let noStorage=false;
function read(k){try{return localStorage.getItem(k)}catch{noStorage=true;return null}}
function write(k,v){try{localStorage.setItem(k,v)}catch{noStorage=true}}
function loadDemo(){
 try{const v=JSON.parse(read(key));if(v?.version===1&&Array.isArray(v.orders)&&Number.isFinite(v.base)&&Number.isInteger(v.seq))return v}catch{}
 const s=Desk.seed();write(key,JSON.stringify(s));return s;
}
let store=loadDemo(),historyRows=demoHistory(store.base),period=30,activeModal='',focused='',unread=true;
let page=1,query='',sideFilter='',stateFilter='',timeFilter=0,tab='all',region='director',sortDir=1;
const themes=t=>{document.documentElement.dataset.theme=t==='dark'?'dark':'light'};
themes(read(themeKey));
const roles={
 director:['Руководитель','LayoutDashboard','Алексей Ким','АК'],
 bank:['Сотрудник ВТБ','Landmark','Анна Соколова','АС'],
 provider:['Поставщик','Layers','Илья Орлов','ИО'],
 company:['Юридическое лицо','Building2','Мария Волкова','МВ']
};
const toolsMenu={deals:['Все сделки','ArrowLeftRight'],reports:['Отчёты','ChartColumn'],events:['Журнал событий','History']};
const menu={...roles,...toolsMenu};
const current=()=>Object.hasOwn(menu,location.hash.slice(1))?location.hash.slice(1):'director';
const newPage=k=>{page=1;query='';sideFilter='';stateFilter='';timeFilter=0;tab='all';sortDir=1;if(roles[k])region=k};
const list=()=>[...store.orders.slice().sort((a,b)=>b.updated-a.updated),...historyRows];
const getDeal=id=>store.orders.find(x=>x.id===id)||historyRows.find(x=>x.id===id);
const own=(d,r)=>r!=='company'||d.company===Desk.client;
const pending=()=>store.orders.filter(d=>Desk.next(d));
const eventsOf=d=>d.log||[{who:'company',what:'Заявка зарегистрирована',state:'request',at:d.created},{who:'bank',what:'Записи по двум счетам совпали. Расчёт завершён',state:'done',at:d.updated}];
const events=()=>store.orders.flatMap(d=>eventsOf(d).map(e=>({...e,id:d.id}))).reverse().sort((a,b)=>b.at-a.at);
const statusTag=d=>`<span class="tag ${Desk.status(d)}">${Desk.names[Desk.status(d)]}</span>`;
const operation=d=>d.side==='buy'?'Покупка':'Продажа';
const operationTag=d=>`<span class="side ${d.side}">${ic(d.side==='buy'?'ArrowDownLeft':'ArrowUpRight',15)}${operation(d)}</span>`;
const top=(title,actions='',sub='')=>`<div class="pageHead"><div><h1>${title}</h1>${sub?`<p>${sub}</p>`:''}</div><div class="actions">${actions}</div></div>`;
const noRows=(str='Сделок по этим условиям нет',reset=false)=>`<div class="empty">${ic('Inbox',26)}<strong>${str}</strong>${reset?btn('clear','Сбросить фильтры'):''}</div>`;
function nav(){
 const counts=store.orders.reduce((a,d)=>{const r=Desk.next(d);if(r)a[r]=(a[r]||0)+1;return a},{});
 const links=items=>Object.entries(items).map(([k,[name,icon]])=>`<a href="#${k}" ${k===current()?'aria-current="page"':''}>${ic(icon,19)}<span>${k==='company'?'Компания':name}</span>${counts[k]?`<b>${counts[k]}</b>`:''}</a>`).join('');
 return `<aside id="left"><div class="brandrow"><a class="brand" href="#director"><img alt="" width="44" height="44" src="logo.webp"><span>MOST</span></a>${ico('menu','Закрыть меню','X','narrow')}</div>
   <nav aria-label="Навигация"><h3>Рабочие места</h3>${links(roles)}<hr><h3>Платформа</h3>${links(toolsMenu)}</nav>
   <div class="foot-nav"><img class="bridge" alt="" src="bridge.svg"><button data-act="guide">${ic('CirclePlay',20)}Сценарий сделки${ic('ArrowUpRight',15)}</button>
   <button data-act="reset">${ic('RotateCcw',17)}Сбросить демо</button></div>
 </aside><button class="veil" aria-label="Закрыть меню" data-act="menu"></button>`;
}
function header(){
 const k=current(),[label,icon,name,initials]=roles[region],dark=document.documentElement.dataset.theme==='dark';
 return `<header class="bar"><div class="crumbs">${ico('menu','Открыть меню','Menu','narrow')}<span>${roles[k]?'Рабочие места':'Платформа'}</span>${ic('ChevronRight',14)}<strong>${k==='provider'?'Поставщик ликвидности':menu[k][0]}</strong></div>
 <div class="tools"><button data-act="demo" class="demo">Демо-режим</button>${ico('theme',dark?'Светлая тема':'Тёмная тема',dark?'Sun':'Moon')}${ico('bell','Уведомления','Bell',unread?'alert':'')}<div class="sep"></div>
 <button class="profile" data-act="profile"><span class="avatar">${initials}</span><span>${name}<small>${label}</small></span>${ic('ChevronDown',15)}</button></div></header>`;
}
function table(rows,short=false){
 if(!rows.length)return noRows('Подходящих сделок нет',current()==='deals');
 return `<div class="scroll"><table><thead><tr><th>Сделка</th><th>Компания</th><th>Операция</th><th class="num">Объём, USDT</th><th class="num">Курс, ₽</th><th class="num">Сумма, ₽</th><th>Статус</th><th></th></tr></thead><tbody>${rows.map(d=>`<tr data-act="details" data-val="${esc(d.id)}"><td><button data-act="details" class="id" data-val="${esc(d.id)}">${esc(d.id)}</button><small>${dt(d.updated)}</small></td><td>${esc(d.company)}</td><td>${operationTag(d)}</td><td class="num">${n(d.qty)}</td><td class="num">${d.price?dec.format(d.price):'—'}</td><td class="num emph">${d.price?n(Desk.gross(d)):'—'}</td><td>${statusTag(d)}</td><td>${ic('ChevronRight',16)}</td></tr>`).join('')}</tbody></table></div>`;
}
function pager(count,per=10){
 const last=Math.max(1,Math.ceil(count/per));
 return `<div class="pager"><span>${count?`${(page-1)*per+1}–${Math.min(count,page*per)} из ${n(count)}`:'Нет результатов'}</span><div>${btn('page','','ChevronLeft','outline',page-1).replace('<button',page<=1?'<button disabled':'<button')}${page} / ${last}${btn('page','','ChevronRight','outline',page+1).replace('<button',page>=last?'<button disabled':'<button')}</div></div>`;
}
function toast(t){
 const el=$('#toast');el.textContent=t;el.hidden=false;clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.hidden=true,3600)
}
function render(){
 const y=window.scrollY, x=$('#left')?.scrollTop||0, k=current();
 document.title=menu[k][0]+' · MOST Бизнес';
 shell.innerHTML=nav()+`<main>${header()}<div class="body">${noStorage?'<div class="note warn">Браузер запретил локальное сохранение. Изменения доступны до перезагрузки.</div>':''}${k==='director'?overview():k==='deals'?registry():k==='events'?journal():k==='reports'?reports():workplace(k)}
 <footer><span>MOST · Демонстрационные данные</span><span>Время указано по Москве</span></footer></div></main>`;
 $('#left').scrollTop=x;
 if(k==='director')ChartMost.bind();
 if(k==='company')preview();
 window.scrollTo(0,y);
}




const sum=(ds,f)=>Desk.rnd(ds.reduce((a,d)=>a+f(d),0));
const metrics=ds=>[sum(ds,Desk.gross),ds.length,sum(ds,d=>d.fee),sum(ds,d=>d.fee+Desk.margin(d))];
const periodStart=()=>day(Date.now())-(period-1)*DAY;
const rangeLabel=()=>dt(periodStart(),'day')+' — '+dt(Date.now(),'full');
const selectPeriod=()=>`<label class="dateSelect">${ic('CalendarDays',17)}<span>${rangeLabel()}</span>${ic('ChevronDown',15)}<select aria-label="Период отчёта" id="period">${[7,30,90].map(v=>`<option value="${v}" ${period===v?'selected':''}>Последние ${v} дней</option>`).join('')}</select></label>`;
function calc(){
 const start=periodStart(),all=list().filter(d=>d.status==='done'),ds=all.filter(d=>d.updated>=start),prev=all.filter(d=>d.updated<start&&d.updated>=start-DAY*period);
 const bins=Array.from({length:period},(_,i)=>{const t=start+i*DAY,rows=ds.filter(d=>day(d.updated)===t);return {label:dt(t,'day'),value:sum(rows,Desk.gross),metrics:metrics(rows)}});
 return {start,ds,bins,current:metrics(ds),prev:metrics(prev),buy:sum(ds.filter(d=>d.side==='buy'),Desk.gross)};
}
function spark(data,i){
 const min=Math.min(...data),max=Math.max(...data);
 const pts=data.map((v,j)=>[j*96/(data.length-1),26-(v-min)*22/Math.max(1,max-min)]);
 let path='M'+pts[0].join(',');
 pts.slice(1).forEach(([x,y],j)=>{const [a,b]=pts[j];path+=' C'+[(x+a)/2,b,(x+a)/2,y,x,y].join(',')});
 return `<svg class="spark s${i}" viewBox="-2 0 100 30" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="s${i}" x1="0%" x2="0%" y1="0%" y2="100%"><stop stop-color="currentColor" stop-opacity=".2"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs><path d="${path} L96,30 H0Z" fill="url(#s${i})"/><path d="${path}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`;
}
function kpis(a){
 const labels=['Оборот','Сделки','Комиссии','Доход банка'],icons=['ChartNoAxesCombined','ArrowLeftRight','BadgePercent','Wallet'];
 return `<div class="kpis">${a.current.map((v,i)=>{
   const pct=a.prev[i]?100*(v/a.prev[i]-1):null;
   const display=i===1?n(v):compact(v);
   return `<button class="paper metric" data-act="metric" data-val="${i}" title="${labels[i]} · ${i===1?display:rub(v)}"><span class="mlabel">${labels[i]}${ic(icons[i],18)}</span><strong>${display}</strong><span class="trendrow"><span class="change ${pct<0?'minus':''}">${pct===null?'—':ic(pct<0?'ArrowDownRight':'ArrowUpRight',14)+n(Math.abs(Math.round(pct*10)/10))+'%'}</span>${spark(a.bins.slice(-Math.min(period,17)).map(b=>b.metrics[i]),i)}</span></button>`
 }).join('')}</div>`;
}
function ring(a){
 const all=a.current[0],buy=all?100*a.buy/all:0;
 return `<section class="paper structure"><h2>Структура оборота</h2>
 <div class="ringwrap"><svg viewBox="0 0 194 194" class="ring" aria-hidden="true">
 <circle class="bgRing" cx="97" cy="97" r="80" pathLength="100"/>
 ${all?`<circle class="buyRing" cx="97" cy="97" r="80" pathLength="100" stroke-dasharray="${Math.max(0,buy-.6)} 100" stroke-dashoffset="-.3"/>
 <circle class="sellRing" cx="97" cy="97" r="80" pathLength="100" stroke-dasharray="${Math.max(0,100-buy-.6)} 100" stroke-dashoffset="-${buy+.3}"/>`:''}</svg>
 <div><span>Всего сделок</span><strong>${n(a.ds.length)}</strong></div></div>
 ${[a.buy,Desk.rnd(all-a.buy)].map((value,i)=>`<button data-act="segment" data-val="${i?'sell':'buy'}" class="legend"><i></i>${i?'Продажа':'Покупка'}<b>${compact(value)}</b><span>${n(Math.round((all?value/all:0)*1000)/10)}%</span></button>`).join('')}</section>`;
}
function overview(){
 const a=calc();
 return top('Обзор платформы',selectPeriod()+btn('new','Новая сделка','Plus','main'))+kpis(a)+
 `<div class="graphs"><section class="paper graph"><div class="between"><h2>Динамика оборота <span>₽</span></h2><div class="switch">${[7,30,90].map(v=>btn('period',v+' дн.','',period===v?'active':'',v)).join('')}</div></div>${ChartMost.render(a.bins)}</section>${ring(a)}</div>
 <section class="paper"><div class="ht"><h2>Последние сделки</h2>${btn('all','Все сделки '+ic('ArrowRight',15),'','link')}</div>${table(list().slice(0,6),true)}</section>${oversight(a)}`;
}
const choices=(pairs,selected)=>Object.entries(pairs).map(([v,t])=>`<option value="${esc(v)}" ${v===String(selected)?'selected':''}>${esc(t)}</option>`).join('');
function filtered(){
 const q=query.trim().toLowerCase(),start=timeFilter?day(Date.now())-(timeFilter-1)*DAY:0;
 const ds=list().filter(d=>(!q||(d.id+' '+d.company).toLowerCase().includes(q))&&(!sideFilter||sideFilter===d.side)&&(!stateFilter||stateFilter===Desk.status(d))&&d.updated>=start);
 return sortDir===1?ds:ds.reverse();
}
function tablePage(rows,per=10){return table(rows.slice((page-1)*per,page*per))+pager(rows.length,per)}
function registry(){
 return top('Все сделки',btn('csv','Экспорт CSV','Download','outline','filtered')+btn('new','Новая сделка','Plus','main'))+`<section class="paper"><div class="filters">
 <label class="search">${ic('Search',17)}<input id="search" type="search" placeholder="Номер или компания" aria-label="Поиск по номеру или компании" value="${esc(query)}"></label>
 <select id="side" aria-label="Операция">${choices({'':'Все операции',buy:'Покупка',sell:'Продажа'},sideFilter)}</select>
 <select id="state" aria-label="Статус">${choices({'':'Все статусы',...Desk.names},stateFilter)}</select>
 <select id="range" aria-label="Даты">${choices({0:'За всё время',7:'За 7 дней',30:'За 30 дней',90:'За 90 дней'},timeFilter)}</select>
 ${ico('sort',sortDir===1?'Сначала ранние':'Сначала новые','ArrowUpDown')}
 ${btn('clear','Сбросить','','link')}</div>
 <div id="records">${tablePage(filtered())}</div></section>`
}
function journal(){
 const rows=events().filter(e=>!stateFilter||e.who===stateFilter);
 return top('Журнал событий',btn('csv','Экспорт CSV','Download','main','events'),'Действия участников с начала демонстрации')+`<section class="paper"><div class="ht"><h2>События <span class="count">${rows.length}</span></h2><select id="state" aria-label="Фильтр ролей">${choices({'':'Все участники',bank:Desk.actor.bank,provider:Desk.actor.provider,company:Desk.actor.company},stateFilter)}</select></div>
 <div class="eventlist">${rows.slice((page-1)*12,page*12).map(e=>`<button data-act="details" data-val="${e.id}"><span class="doticon">${ic(roles[e.who][1])}</span><span><strong>${esc(e.what)}</strong><small>${Desk.actor[e.who]} · ${dt(e.at)}</small></span><b>${e.id}</b>${ic('ChevronRight',16)}</button>`).join('')||noRows('Нет событий')}</div>${pager(rows.length,12)}</section>`;
}
function reports(){
 const a=calc(),m=a.current,margin=sum(a.ds,Desk.margin);
 return top('Отчёты',selectPeriod()+btn('csv','Скачать CSV','Download','main','report'))+kpis(a)+
 `<section class="paper report"><div class="ht"><h2>Сводка за период</h2>${btn('print','Печать','Printer','outline')}</div><div class="reportgrid">
 ${[['Исполненные сделки',n(m[1])],['Покупки',rub(a.buy)],['Продажи',rub(Desk.rnd(m[0]-a.buy))],['Объём USDT',usdt(sum(a.ds,d=>d.qty))],['Средняя сделка',rub(Desk.rnd(m[0]/(m[1]||1)))],['Доход от спреда',rub(margin)],['Комиссии',rub(m[2])],['Доход до расходов',rub(m[3])]].map(([l,v])=>`<div>${l}<strong>${v}</strong></div>`).join('')}</div>
 <p class="note">Оборот указан без комиссии. Доход банка складывается из комиссий и разницы курсов. Налоги и расходы в расчёт не входят.</p></section>${profitability(a)}
 <section class="paper"><div class="ht"><h2>Исполненные сделки</h2>${btn('csv','Реестр CSV','FileDown','link','done')}</div>${tablePage(a.ds)}</section>`;
}
function companyForm(isModal=false){
 return `<form id="${isModal?'dialog-order':'order'}" class="form"><div class="switch big"><label><input type="radio" name="direction" value="buy" checked>Купить USDT</label><label><input type="radio" name="direction" value="sell">Продать USDT</label></div>
 <label class="field">Объём сделки<div class="amount"><input name="qty" inputmode="numeric" value="50 000" aria-label="Объём сделки в USDT" maxlength="8" required autocomplete="off"><span>USDT</span></div></label>
 <span class="hint">От 1 000 до 500 000 USDT</span><div class="estimate"></div>
 <p class="hint">Поставщик предложит курс после заявки. Средства будут зарезервированы после вашего согласия.</p>
 <div class="err" role="alert"></div><button class="btn main wide">Запросить котировку ${ic('ArrowRight',17)}</button></form>`;
}
function preview(form=$('#dialog-order')||$('#order')){
 if(!form)return;
 const buy=form.direction.value==='buy',v=Number(form.qty.value.replace(/\s/g,'')),price=buy?89.45:89.01;
 const amount=Desk.rnd(price*v),fee=Desk.rnd(v*Math.round(price*100)/40000);
 form.querySelector('.estimate').innerHTML=Number.isInteger(v)&&v>=1000&&v<=500000?facts([['Примерный курс',rate(price)],['Комиссия 0,25%',rub(fee)],[buy?'К списанию ≈':'К зачислению ≈',rub(Desk.rnd(amount+(buy?fee:-fee)))] ]):'<div class="hint">Укажите целое число в пределах лимита.</div>'
}
function accountCards(role){
 const a=Desk.account(store,role);
 return `<div class="balances"><section class="paper cash"><span>${ic('WalletCards')}Доступно в рублях</span><strong>${rub(a.rub)}</strong><small>В резерве · ${rub(a.hold)}</small></section>
 <section class="paper cash"><span>${ic('Coins')}Доступно в USDT</span><strong>${usdt(a.usdt)}</strong><small>В резерве · ${usdt(a.held)}</small></section></div>`;
}
function queue(role){
 const ds=pending().filter(d=>Desk.next(d)===role);
 return `<section class="paper queue"><div class="ht"><h2>${role==='provider'?'Запросы котировок':'Требуют внимания'}<span class="count">${ds.length}</span></h2></div>
 ${ds.map(d=>`<button data-act="details" data-val="${d.id}" class="task"><span class="doticon">${ic(({quoted:'Timer',request:'Send',review:'ShieldCheck',docs:'FileText',reconcile:'Scale',expired:'Clock'})[Desk.status(d)])}</span>
 <span class="tasktext"><strong>${operation(d)} ${usdt(d.qty)}</strong><small>${d.id} · ${role==='company'?dt(d.updated):d.company}</small></span>${statusTag(d)}${ic('ChevronRight',17)}</button>`).join('')||noRows('Нет задач. Все заявки обработаны')}</section>`;
}
function workplace(role){
 const isBank=role==='bank',company=role==='company';
 const h=top(company?'Кабинет компании':isBank?'Операции ВТБ':'Поставщик ликвидности',
 btn('csv','Реестр CSV','Download','outline','role')+btn('new','Новая сделка','Plus','main'),
 company?Desk.client+' · Корпоративный клиент':isBank?'Финансовый мониторинг и сверка расчётов':Desk.supplier+' · Котировки USDT / RUB · Лимит на сделку до 500 000 USDT');
 const ds=list().filter(d=>own(d,role)),rows=ds.filter(d=>tab==='all'||(tab==='active'?Desk.next(d):d.status===tab));
 const tabs=[['all','Все'],['active','В работе'],['done','Исполнены'],['cancel','Отменены']];
 const info=isBank?`<div class="bankstats">${[['review','На проверке','ShieldCheck'],['docs','Ждём документы','FileText'],['reconcile','На сверке','Scale']].map(([s,t,i])=>`<button class="paper" data-act="state" data-val="${s}"><span class="doticon">${ic(i,21)}</span>${t}<strong>${pending().filter(d=>d.status===s).length}</strong></button>`).join('')}</div>`:accountCards(role);
 const q=company?`<div class="companygrid"><div>${info}${queue(role)}${receiptCard(ds)}</div><section class="paper order"><h2>Заявка на обмен</h2>${companyForm()}</section></div>`:info+queue(role);
 return h+q+`<section class="paper"><div class="ht"><h2>${company?'Сделки компании':isBank?'Банковский реестр':'Сделки поставщика'}</h2><div class="switch">${tabs.map(([k,v])=>btn('tab',v,'',tab===k?'active':'',k)).join('')}</div></div>${tablePage(rows,8)}</section>`
}


function oversight(a){
 const byCompany=new Map();
 for(const d of a.ds)byCompany.set(d.company,Desk.rnd((byCompany.get(d.company)||0)+Desk.gross(d)));
 const companies=[...byCompany.entries()].sort((a,b)=>b[1]-a[1]).slice(0,4);
 const control=[['review','Проверка клиента'],['docs','Запрос документов'],['reconcile','Сверка записей'],['expired','Истёкшие котировки']];
 return `<div class="oversight"><section class="paper"><div class="ht"><h2>Клиенты по обороту<span class="count">${byCompany.size}</span></h2></div>${companies.map(([name,value])=>`<button data-act="client" data-val="${esc(name)}"><span>${esc(name)}</span><b>${compact(value)}</b>${ic('ChevronRight',15)}</button>`).join('')||noRows('Нет сделок за период')}</section>
 <section class="paper"><div class="ht"><h2>Контроль операций</h2><small>Сейчас</small></div>${control.map(([status,item])=>`<button data-act="state" data-val="${status}"><span>${item}</span><b>${pending().filter(d=>Desk.status(d)===status).length}</b>${ic('ChevronRight',15)}</button>`).join('')}</section></div>`;
}
function receiptCard(ds){
 const d=ds.find(row=>row.status==='done');if(!d)return '';
 return `<button class="paper receipt" data-act="details" data-val="${d.id}"><span class="doticon">${ic('FileCheck2',20)}</span><span><strong>Выписка по последней сделке</strong><small>${d.id} · ${operation(d)} ${usdt(d.qty)}</small></span>${ic('ChevronRight',17)}</button>`
}
function estimateNet(){
 const f=$('#costCalc');if(!f)return;
 const p=Number(f.value.replace(/\s/g,'').replace(',','.')),m=calc().current;
 const result=Desk.rnd(m[3]-p);
 $('#net').textContent=p>=0&&p<=1e11&&Number.isFinite(p)?rub(result):'Проверьте сумму';
 $('#net').classList.toggle('negative',result<0||!(p>=0&&p<=1e11));
}
function profitability(a){
 return `<section class="paper profit"><div><h2>Оценка прибыли до налогов</h2><p class="hint">Укажите расходы за выбранный период. Расчёт не меняет отчёт.</p></div>
 <label class="field">Расходы, ₽<input id="costCalc" maxlength="16" inputmode="decimal" placeholder="0" autocomplete="off"></label>
 <div>Результат<strong id="net">${rub(a.current[3])}</strong></div></section>`;
}




function facts(rows){return `<dl class="facts">${rows.map(([label,value])=>`<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>`}
function closeDialog(){
 if(modal.open)modal.close();
 modal.innerHTML='';activeModal='';focused='';document.body.classList.remove('locked');
}
function openBox(key,title,body,drawer=false){
 activeModal=key;
 if(key!=='details')focused='';
 modal.className=drawer?'drawer':'box';
 modal.innerHTML=`<div class="mh"><h2 id="dialog-title">${title}</h2>${ico('close','Закрыть','X')}</div><div class="mb">${body}</div>`;
 if(!modal.open){modal.showModal();document.body.classList.add('locked')}
 modal.scrollTop=0;modal.querySelector('.mb').scrollTop=0;
 if($('#order'))preview();
 if($('#quote'))previewRate();
}
function previewRate(){
 const f=$('#quote'),d=getDeal(focused);if(!d||!f)return;
 const c=Number(f.elements.rate.value.replace(',','.')),p=Desk.rnd(c+(d.side==='buy'?.15:-.15));
 $('#quoteCost').innerHTML=c>=80&&c<=99?facts([['Курс клиента',rate(p)],['Объём поставщика',rub(Desk.rnd(c*d.qty))],['Спред банка',rub(Desk.rnd(d.qty*.15))]]):'<p class="hint">Введите курс от 80 до 99 ₽.</p>';
}
function newOrder(){
 navigate('company');
 openBox('new','Новая сделка',`<p class="intro">${Desk.client} · Тестовая заявка на обмен</p>${companyForm(true)}`);
}
function dealActions(d){
 const s=Desk.status(d),who=Desk.next(d);
 const action=(name,txt,i='',kind='main wide')=>btn('do',txt,i,kind,name);
 if(!who)return (s==='done'?`<div class="note ok">${ic('CheckCheck',18)}Обе записи совпадают. Сделка включена в отчёт.</div>`:'')+`<div class="pair">${btn('csv','Выписка CSV','Download','outline','receipt')}${btn('showReport','К отчётам','ChartColumn','main')}</div>`;
 const r=current();
 const cancel=r==='company'&&['request','quoted','expired','review','docs'].includes(s)?btn('cancel','Отменить заявку','','link danger'):'';
 if(r!==who){
   const text={company:s==='docs'?'Передать документы':'Согласовать курс',provider:'Предложить курс',bank:s==='review'?'Проверить заявку':'Сверить две записи'}[who];
   return `<div class="handoff"><small>Следующий шаг · ${Desk.actor[who]}</small>${btn('handoff',text+' '+ic('ArrowRight',17),'','main wide',who)}${cancel}</div>`;
 }
 if(s==='request'||s==='expired')return `<form class="form" id="quote"><h3>Котировка поставщика</h3><p class="hint">Цена поставщика от 80 до 99 ₽. Банк учитывает спред 0,15 ₽ за USDT.</p>
 ${s==='expired'?'<div class="note warn">Срок предложения истёк. Выдайте новый курс.</div>':''}
 <div class="pair"><label class="field">Курс за 1 USDT, ₽<input name="rate" value="${d.side==='buy'?'89,30':'89,16'}" inputmode="decimal" required maxlength="6"></label>
 <label class="field">Срок действия<select name="minutes">${choices({5:'5 минут',15:'15 минут',30:'30 минут',60:'60 минут'},15)}</select></label></div>
 <div id="quoteCost"></div><button class="btn main wide">Отправить котировку ${ic('Send',16)}</button></form>`;
 if(s==='quoted')return `<div class="note">${ic('Timer',17)}Курс действителен до ${dt(d.until,'time')} МСК</div>
 <p class="hint">После подтверждения тестовые средства обеих сторон будут зарезервированы до завершения проверки.</p>
 ${action('accept','Подтвердить курс','Check')}${cancel}`;
 if(s==='review')return `<form class="form" id="verification"><h3>Проверка заявки</h3>
 ${d.sent?`<div class="note ok">Получен тестовый документ · ${esc(d.reason)}</div>`:''}
 ${[['identity','Клиент допущен, реквизиты совпадают'],['source','Происхождение средств проверено'],['terms','Сумма и курс соответствуют заявке']].map(([k,t])=>`<label class="check"><input type="checkbox" name="${k}" required>${t}</label>`).join('')}
 <button class="btn main wide">Передать на сверку ${ic('ArrowRight',16)}</button>
 <div class="pair">${btn('ask','Запросить документ','','outline')}${btn('deny','Отклонить','','danger outline')}</div></form>`;
 if(s==='docs')return `<p class="note warn">Запрос банка · ${esc(d.reason)}</p><p class="hint">Вместо загрузки реального файла будет отправлен образец документа.</p>${action('send','Передать тестовый документ','FileCheck2')}${cancel}`;
 return `<h3>Сверка расчётов</h3>${facts([['Рублёвая запись',rub(Desk.total(d))+' · получена'],['Цифровая запись',d.delayed?'Задержка':'Ожидается']])}
 <div class="note ${d.delayed?'warn':''}">${d.delayed?'Задержка зарегистрирована. До получения второй записи средства останутся в резерве.':'Получите подтверждение депозитария для сверки обеих записей. Можно смоделировать задержку.'}</div>
 ${action('settle',d.delayed?'Повторить сверку и завершить':'Подтвердить обе записи','CheckCheck')}
 ${!d.delayed?action('delay','Смоделировать задержку','Clock','outline wide'):''}`;
}
function details(id){
 const d=getDeal(id);if(!d)return closeDialog();
 focused=id;
 const fields=[['Компания',esc(d.company)],['Операция',operation(d)+' USDT'],['Количество',usdt(d.qty)]];
 if(d.price){
    if(['bank','director','provider'].includes(current()))fields.push(['Курс поставщика',rate(d.cost)]);
    fields.push(['Курс клиента',rate(d.price)],['Сумма обмена',rub(Desk.gross(d))],['Комиссия 0,25%',rub(d.fee)],[d.side==='buy'?'К списанию':'К зачислению',rub(Desk.total(d))]);
 }
 const log=eventsOf(d).slice().reverse();
 openBox('details','Сделка '+esc(d.id),`<div class="row meta">${statusTag(d)}<small>${dt(d.created)} МСК</small></div>
 <div class="detailblock">${facts(fields)}${Desk.locked(d)?`<div class="hold">${ic('LockKeyhole',14)}В резерве клиента · ${d.side==='buy'?rub(Desk.total(d)):usdt(d.qty)}</div>`:''}</div>
 <div class="err" role="alert"></div><div class="next">${dealActions(d)}</div>
 <div class="timeline"><h3>История сделки</h3>${log.map(e=>`<section><span>${esc(e.what)}</span><small>${Desk.actor[e.who]} · ${dt(e.at)}</small></section>`).join('')}</div>`,true);
}
function reasonForm(which){
 const opts=which==='ask'?Desk.reasons:['Расхождение реквизитов','Не подтверждён источник средств','Не пройдена проверка допуска'];
 const isCancel=which==='cancel';
 const t={ask:'Запросить документ',deny:'Отклонить заявку',cancel:'Отменить заявку'}[which];
 const area=$('.next');area.innerHTML=`<form class="form" id="reason" data-cmd="${which}"><h3>${t}?</h3>
 ${isCancel?'<p class="hint">Резервы по этой заявке будут освобождены. Вернуть её в работу будет нельзя.</p>':`<label class="field">${which==='ask'?'Документ':'Причина отказа'}<select name="reason">${opts.map(o=>`<option>${o}</option>`).join('')}</select></label>`}
 <div class="pair">${btn('details','Назад','','outline',focused)}<button class="btn ${which==='ask'?'main':'red'}">${which==='ask'?'Отправить':'Подтвердить'}</button></div></form>`;
}
function guide(){
 const steps=[['company','Создайте заявку','Укажите направление и количество USDT.'],['provider','Предложите курс','Выберите цену и срок действия котировки.'],['company','Подтвердите условия','Сумма и комиссия станут видны до резервирования.'],['bank','Проверьте и исполните','Проверьте клиента и сверьте обе записи. Можно запросить документ или задержать одну запись.'],['director','Откройте отчёт','Проверьте оборот, доход и историю действий.']];
 openBox('guide','Сценарий сделки',`<p class="intro">Пройдите путь одной заявки. Карточка сделки подскажет, когда сменить роль.</p><div class="steps">${steps.map(([k,t,x],i)=>`<div><span>${i+1}</span><div><small>${Desk.actor[k]}</small><strong>${t}</strong><p>${x}</p></div></div>`).join('')}</div>${btn('new','Начать с новой сделки '+ic('ArrowRight',17),'','main wide')}`)
}
function metric(i){
 const a=calc(),titles=['Оборот','Исполненные сделки','Комиссии','Доход банка'],desc=['Сумма всех исполненных покупок и продаж в рублях без комиссий.','Число сделок, в которых совпали рублёвая и цифровая записи.','В демо комиссия клиента составляет 0,25% от рублёвой суммы обмена.','Комиссии плюс разница между курсом клиента и поставщика. Налоги и расходы не учтены.'];
 const fmt=v=>i===1?n(v):rub(v);
 openBox('metric',titles[i],`<p class="intro">${desc[i]}</p>${facts([[rangeLabel(),fmt(a.current[i])],[dt(a.start-period*DAY,'day')+' — '+dt(a.start-DAY,'full'),fmt(a.prev[i])],['Изменение',fmt(Desk.rnd(a.current[i]-a.prev[i]))]])}
 ${btn('showReport','Открыть отчёт','ChartColumn','main wide')}`);
}
function auxiliary(k){
 if(k==='profile')openBox(k,'Сменить рабочее место',`<div class="profiles">${Object.entries(roles).map(([key,[,i,name]])=>`<button data-act="goto" data-val="${key}">${ic(i,19)}<span>${Desk.actor[key]}<small>${name}</small></span>${ic(region===key?'Check':'ChevronRight',17)}</button>`).join('')}</div>`);
 if(k==='bell'){unread=false;$('.alert')?.classList.remove('alert');openBox(k,'Уведомления',`<div class="profiles">${pending().sort((a,b)=>b.updated-a.updated).map(d=>`<button data-act="details" data-val="${d.id}">${ic('Clock3',18)}<span>${d.id} · ${Desk.names[Desk.status(d)]}<small>${Desk.actor[Desk.next(d)]} · ${dt(d.updated)}</small></span>${ic('ChevronRight',17)}</button>`).join('')||noRows('Нет ожидающих задач')}</div>`)}
 if(k==='reset')openBox(k,'Сбросить демонстрацию?',`<p class="intro">Созданные в этом браузере заявки и изменения в MOST Бизнес будут удалены. Начальные примеры восстановятся. Другие версии MOST останутся без изменений.</p><div class="pair">${btn('close','Отмена','','outline')}${btn('confirmReset','Сбросить','','red')}</div>`);
 if(k==='demo')openBox(k,'Демонстрация MOST',`<p class="intro">Это независимый прототип для обсуждения пилота с ВТБ. Все курсы, остатки, участники и операции вымышлены. Подключения к банку, биржам и блокчейну нет.</p><p class="intro">Все четыре роли используют одни данные в этом браузере. Сменить роль можно через меню. После перезагрузки изменения сохраняются, если разрешено локальное хранилище.</p>${btn('guide','Как проходит сделка','CirclePlay','main wide')}`)
}




function navigate(k,params={}){
 closeDialog();document.body.classList.remove('nav-open');
 if(!Object.hasOwn(menu,k))k='director';
 if(location.hash!=='#'+k)history.pushState(null,'','#'+k);
 newPage(k);
 if(params.search)query=params.search;
 if(params.side)sideFilter=params.side;
 if(params.status)stateFilter=params.status;
 if(params.time)timeFilter=params.time;
 render();window.scrollTo(0,0);
}
function route(){
 closeDialog();document.body.classList.remove('nav-open');newPage(current());render();window.scrollTo(0,0);
}
function errorMsg(msg){
 const el=modal.open?modal.querySelector('.err'):$('#order .err');
 if(!el)toast(msg);else{el.textContent=msg;el.scrollIntoView({block:'nearest'})}
}
function commit(cmd,p){
 const transact=()=>{
   const before=read(key);
   if(before&&JSON.parse(before).rev!==store.rev){
     store=JSON.parse(before);historyRows=demoHistory(store.base);closeDialog();render();toast('В другой вкладке обновились данные. Проверьте сделку ещё раз.');return;
   }
   const next=JSON.parse(JSON.stringify(store));
   const d=Desk.apply(next,cmd,current(),focused,p);
   next.rev++;store=next;write(key,JSON.stringify(store));unread=true;
   closeDialog();tab='all';page=1;render();details(d.id);
 };
 const applyOnce=()=>{try{transact()}catch(e){errorMsg(e.message)}};
 if(navigator.locks&&location.protocol!=='file:')navigator.locks.request(key,applyOnce);else applyOnce();
}
function exportCsv(mode){
 let rows=[],file=mode,ds=[];
 const num=v=>Number.isFinite(v)?String(Desk.rnd(v)).replace('.',','):'';
 if(mode==='events'){
   rows=[['Дата МСК','Сделка','Участник','Событие','Статус'],...events().filter(e=>!stateFilter||e.who===stateFilter).map(e=>[dt(e.at,'file'),e.id,Desk.actor[e.who],e.what,Desk.names[e.state]])];
 }else if(mode==='report'){
   const a=calc();
   rows=[['МОСТ · Демо',rangeLabel()],['День','Оборот RUB','Исполнено','Комиссия RUB','Доход до расходов RUB'],...a.bins.map((b,i)=>[dt(a.start+i*DAY,'full'),...b.metrics.map(num)]),['Всего',...a.current.map(num)]];
 }else{
   if(mode==='receipt'){ds=[getDeal(focused)];file=focused}
   else if(mode==='filtered')ds=filtered();
   else if(mode==='done')ds=calc().ds;
   else ds=list().filter(d=>own(d,current())&&(tab==='all'||(tab==='active'?Desk.next(d):d.status===tab)));
   if(!ds.length)return toast('Нет сделок для экспорта');
   rows=[['Сделка','Дата обновления МСК','Компания','Операция','Количество USDT','Курс RUB','Сумма RUB','Комиссия RUB','Итого RUB','Статус'],
     ...ds.map(d=>[d.id,dt(d.updated,'file'),d.company,operation(d),d.qty,num(d.price),num(Desk.gross(d)),num(d.fee),num(Desk.total(d)),Desk.names[Desk.status(d)]])];
   if(mode==='receipt')rows.push([],['Время МСК','Участник','Действие'],...eventsOf(ds[0]).map(e=>[dt(e.at,'file'),Desk.actor[e.who],e.what]));
 }
 const safe=c=>'"'+String(c).replace(/^[=+@\-\t\r]/,"'$&").replaceAll('"','""')+'"';
 const data='\ufeff'+rows.map(row=>row.map(safe).join(';')).join('\r\n');
 const url=URL.createObjectURL(new Blob([data],{type:'text/csv;charset=utf-8;'}));
 const a=document.createElement('a');a.href=url;a.download='MOST-demo-'+file+'-'+dt(Date.now(),'file').slice(0,10)+'.csv';
 document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
 toast('CSV подготовлен');
}
document.addEventListener('click',e=>{
 const a=e.target.closest('a[href^="#"]');
 if(a&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey){e.preventDefault();navigate(a.hash.slice(1));return}
 if(e.target===modal){
   const r=modal.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeDialog();return;
 }
 const el=e.target.closest('[data-act]');if(!el)return;
 const {act:k,val:v}=el.dataset;
 if(k!=='menu')document.body.classList.remove('nav-open');
 switch(k){
   case 'menu':document.body.classList.toggle('nav-open');break;
   case 'theme':themes(document.documentElement.dataset.theme==='dark'?'light':'dark');write(themeKey,document.documentElement.dataset.theme);$('.bar').outerHTML=header();break;
   case 'new':newOrder();break;
   case 'details':details(v);break;
   case 'guide':guide();break;
   case 'period':period=Number(v);page=1;render();break;
   case 'metric':metric(Number(v));break;
   case 'tab':tab=v;page=1;render();break;
   case 'page':page=Number(v);render();break;
   case 'state':navigate('deals',{status:v});break;
   case 'client':navigate('deals',{search:v,status:'done',time:period});break;
   case 'segment':navigate('deals',{status:'done',side:v,time:period});break;
   case 'sort':sortDir*=-1;page=1;render();break;
   case 'close':closeDialog();break;
   case 'all':case 'clear':navigate('deals');break;
   case 'showReport':region='director';navigate('reports');break;
   case 'goto':navigate(v);break;
   case 'handoff':{const id=focused;navigate(v);details(id);break}
   case 'do':commit(v,{});break;
   case 'ask':case 'deny':case 'cancel':reasonForm(k);break;
   case 'csv':exportCsv(v);break;
   case 'print':window.print();break;
   case 'confirmReset':{const fresh=Desk.seed();fresh.rev=store.rev+1;store=fresh;historyRows=demoHistory(store.base);write(key,JSON.stringify(store));period=30;unread=true;navigate('director');toast('Начальные данные восстановлены');break}
   default:auxiliary(k);
 }
});
document.addEventListener('input',e=>{
 const t=e.target;
 if(t.closest('#order,#dialog-order')){t.form.querySelector('.err').textContent='';preview(t.form)}
 if(t.closest('#quote'))previewRate();
 if(t.id==='costCalc')estimateNet();
 if(t.id==='search'){query=t.value;page=1;$('#records').innerHTML=tablePage(filtered())}
});
document.addEventListener('change',e=>{
 const {id,value}=e.target;
 switch(id){
 case 'state':stateFilter=value;break;
 case 'side':sideFilter=value;break;
 case 'period':period=Number(value);break;
 case 'range':timeFilter=Number(value);break;
 default:return;
 }
 page=1;render();
});
document.addEventListener('submit',e=>{
 e.preventDefault();const f=e.target,fd=new FormData(f);
 if(f.id==='order'||f.id==='dialog-order'){
   const val=fd.get('qty').replace(/\s/g,'');
   if(!/^\d+$/.test(val))return errorMsg('Введите целое количество USDT цифрами.');
   commit('new',{side:fd.get('direction'),qty:Number(val)});
 }
 if(f.id==='quote')commit('quote',{rate:Number(fd.get('rate').replace(',','.')),minutes:Number(fd.get('minutes'))});
 if(f.id==='verification')commit('verify',{identity:fd.has('identity'),source:fd.has('source'),terms:fd.has('terms')});
 if(f.id==='reason')commit(f.dataset.cmd,{reason:fd.get('reason')});
});
modal.addEventListener('cancel',e=>{e.preventDefault();closeDialog()});
document.addEventListener('keydown',e=>{if(e.key==='Escape')document.body.classList.remove('nav-open')});
window.addEventListener('hashchange',route);
window.addEventListener('storage',e=>{
 if(e.key===themeKey){themes(e.newValue);$('.bar').outerHTML=header()}
 if(e.key===key&&e.newValue){
   const id=focused;store=loadDemo();historyRows=demoHistory(store.base);
   closeDialog();page=1;unread=true;render();if(id&&getDeal(id))details(id);
   toast('Данные обновлены в другой вкладке');
 }
});
const expiredIds=new Set();
setInterval(()=>{
 for(const d of store.orders)if(Desk.status(d)==='expired'&&!expiredIds.has(d.id)){
    expiredIds.add(d.id);
    if(focused===d.id)details(d.id);
    if(!modal.open&&!document.activeElement?.matches('input,select'))render();
 }
},1000);
route();


})();
