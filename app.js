const $=id=>document.getElementById(id);
const base='https://ags.cuzk.cz/arcgis/rest/services/RUIAN/MapServer/';
const api='https://api.github.com/repos/anlexcz/obce/contents/data/navstiveno.json';
const fmt=n=>n.toLocaleString('cs-CZ'), norm=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
let features=[], visited=new Set(), token='', ready=false, page=0, queue=Promise.resolve(), pending=0, mapLayer, route='mapa';
const map=L.map('map',{preferCanvas:true}).setView([49.8,15.5],7);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'}).addTo(map);
const message=s=>$('message').textContent=s;
async function json(url,opts){const r=await fetch(url,opts);if(!r.ok)throw Error('HTTP '+r.status);const j=await r.json();if(j.error)throw Error(j.error.message);return j}
async function query(id,params){return json(base+id+'/query?'+new URLSearchParams({where:'1=1',f:'json',returnGeometry:'false',...params}))}
async function lookup(id,fields){const r=await query(id,{outFields:fields});return new Map(r.features.map(f=>[String(f.attributes.kod),f.attributes]))}
async function loadFeatures(){
 try{const local=await json('./data/obce.geojson');if(local.type==='FeatureCollection'&&local.features.length>=6000&&local.features.every(f=>f.geometry&&f.properties.id))return local.features;}catch(e){console.info('Lokální data zatím nejsou dostupná',e.message)}
 try{const cache=await caches.open('obce-geometry-v1');const hit=await cache.match('https://anlexcz.github.io/obce/data/cache-v1.json');if(hit){const j=await hit.json();if(Date.now()-j.time<7*86400000&&j.features.length>=6000)return j.features}}catch(e){console.info('Cache nedostupná',e.message)}
 const where='statuskod <> 1';
 const [districts,pous,orps,regions,count]=await Promise.all([lookup(15,'kod,nazev,vusc'),lookup(13,'kod,orp'),lookup(14,'kod,nazev,vusc'),lookup(17,'kod,nazev'),query(12,{where,returnCountOnly:'true'})]);
 if(!Number.isInteger(count.count)||count.count<6000)throw Error('Neočekávaný počet obcí');
 let all=[]; const offsets=Array.from({length:Math.ceil(count.count/500)},(_,i)=>i*500);
 for(let start=0;start<offsets.length;start+=4){await Promise.all(offsets.slice(start,start+4).map(async offset=>{
  const r=await query(12,{where,f:'geojson',returnGeometry:'true',outFields:'kod,nazev,okres,pou',outSR:'4326',maxAllowableOffset:'0.00015',geometryPrecision:'5',orderByFields:'kod',resultOffset:String(offset),resultRecordCount:'500'});
  if(!Array.isArray(r.features))throw Error('Chybí geometrie obcí');
  all.push(...r.features); message('Načítám hranice: '+fmt(all.length)+' / '+fmt(count.count));
 }));}
 if(all.length!==count.count||new Set(all.map(f=>f.properties.kod)).size!==count.count||all.some(f=>!f.geometry))throw Error('Neúplná nebo duplicitní data obcí');
 for(const f of all){const p=f.properties,d=districts.get(String(p.okres)),o=orps.get(String(pous.get(String(p.pou))?.orp));p.id=String(p.kod);p.okres=d?.nazev??(p.id==='554782'?'Praha':'Nezařazeno');p.orp=o?.nazev??(p.id==='554782'?'Praha':'Nezařazeno');p.kraj=regions.get(String(o?.vusc??d?.vusc))?.nazev??(p.id==='554782'?'Hlavní město Praha':'Nezařazeno')}
 all.sort((a,b)=>a.properties.nazev.localeCompare(b.properties.nazev,'cs'));try{const cache=await caches.open('obce-geometry-v1');await cache.put('https://anlexcz.github.io/obce/data/cache-v1.json',new Response(JSON.stringify({time:Date.now(),features:all}),{headers:{'Content-Type':'application/json'}}))}catch(e){console.info('Cache se nepodařilo uložit',e.message)}return all;
}
function decode(s){return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g,'')),c=>c.charCodeAt(0))))}
function encode(a){return btoa(JSON.stringify(a)+'\n')}
const headers=()=>({Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'});
async function remote(){const j=await json(api+'?ref=main',{headers:headers(),cache:'no-store'});const a=decode(j.content);if(!Array.isArray(a))throw Error('Neplatná evidence');return {sha:j.sha,set:new Set(a.map(String))}}
function filters(){for(const k of ['kraj','okres','orp']){const el=$(k);el.replaceChildren(new Option({kraj:'Všechny kraje',okres:'Všechny okresy',orp:'Všechny ORP'}[k],''));for(const v of [...new Set(features.map(f=>f.properties[k]))].sort((a,b)=>a.localeCompare(b,'cs')))el.add(new Option(v,v))}}
function matches(f){const p=f.properties,s=$('state').value;return norm(p.nazev).includes(norm($('search').value))&&(!s||(s==='yes')===visited.has(p.id))&&['kraj','okres','orp'].every(k=>!$(k).value||$(k).value===p[k])}
function style(f){return {color:'#666',weight:.55,fillColor:visited.has(f.properties.id)?'#ff3600':'#aaa',fillOpacity:visited.has(f.properties.id)?.65:.32}}
function detail(f){const p=f.properties,div=document.createElement('div');div.textContent=p.nazev+' · '+p.okres+' · '+(visited.has(p.id)?'Navštíveno':'Nenavštíveno');return div}
function redrawMap(){if(mapLayer)mapLayer.remove();mapLayer=L.geoJSON(features.filter(matches),{style,onEachFeature:(f,l)=>{l.bindTooltip(()=>detail(f));l.on('click',()=>{if(token)toggle(f.properties.id);else l.bindPopup(detail(f)).openPopup()})}}).addTo(map)}
function cell(row,s){const td=row.insertCell();td.textContent=s;return td}
function renderTable(){const list=features.filter(matches);page=Math.max(0,Math.min(page,Math.ceil(list.length/100)-1));$('rows').replaceChildren();for(const f of list.slice(page*100,page*100+100)){const p=f.properties,row=$('rows').insertRow();cell(row,p.nazev);cell(row,p.kraj);cell(row,p.okres);cell(row,p.orp);const td=cell(row,'');const b=document.createElement('button');b.textContent=visited.has(p.id)?'Navštíveno':'Nenavštíveno';b.disabled=!token;b.onclick=()=>toggle(p.id);td.append(b)}$('page').textContent=fmt(list.length)+' obcí · '+(page+1)+' / '+Math.max(1,Math.ceil(list.length/100));$('prev').disabled=page===0;$('next').disabled=(page+1)*100>=list.length}
function renderStats(){const k=$('group').value,groups=new Map();for(const f of features.filter(matches)){const p=f.properties,key=p[k],g=groups.get(key)||[0,0];g[0]++;if(visited.has(p.id))g[1]++;groups.set(key,g)}$('stats').replaceChildren();for(const [name,[n,v]] of [...groups].sort((a,b)=>a[0].localeCompare(b[0],'cs'))){const row=document.createElement('div');row.className='statrow';const label=document.createElement('span');label.textContent=name;const bar=document.createElement('div');bar.className='progress';const fill=document.createElement('i');fill.style.width=(100*v/n)+'%';bar.append(fill);const num=document.createElement('span');num.textContent=v+' / '+n+' ('+(100*v/n).toFixed(1)+' %)';row.append(label,bar,num);$('stats').append(row)}}
function render(){if(!ready)return;const n=features.length,v=features.filter(f=>visited.has(f.properties.id)).length,p=n?100*v/n:0;$('done').textContent=fmt(v);$('left').textContent=fmt(n-v);$('pct').textContent=p.toLocaleString('cs-CZ',{maximumFractionDigits:2})+' %';$('progress').style.width=p+'%';if(route==='mapa')redrawMap();if(route==='seznam')renderTable();if(route==='statistiky')renderStats()}
async function save(id,value){for(let attempt=0;attempt<3;attempt++){const r=await remote();if(value)r.set.add(id);else r.set.delete(id);const response=await fetch(api,{method:'PUT',headers:{...headers(),'Content-Type':'application/json'},body:JSON.stringify({message:(value?'Navštíveno: ':'Odebrána návštěva: ')+id,content:encode([...r.set].sort()),sha:r.sha,branch:'main'})});if(response.ok)return r.set;if(response.status!==409&&response.status!==422)throw Error('HTTP '+response.status)}throw Error('Konflikt při ukládání')}
function toggle(id){if(!token||!ready||pending)return;const value=!visited.has(id);pending++;message('Ukládám změnu…');$('unlock').disabled=true;queue=queue.then(async()=>{try{visited=await save(id,value);message('Změna uložena na GitHub.');render()}catch(e){message('Změna nebyla uložena: '+e.message)}finally{pending--;$('unlock').disabled=false}})}
function navigate(){route=['mapa','seznam','statistiky'].includes(location.hash.slice(1))?location.hash.slice(1):'mapa';document.body.classList.toggle('map-view',route==='mapa');for(const k of ['mapa','seznam','statistiky'])$(k).hidden=k!==route;document.querySelectorAll('nav a').forEach(a=>a.classList.toggle('active',a.hash==='#'+route));if(route==='mapa')requestAnimationFrame(()=>map.invalidateSize());render()}
window.addEventListener('hashchange',navigate);
for(const k of ['search','state','kraj','okres','orp'])$(k).addEventListener(k==='search'?'input':'change',()=>{page=0;render()});
$('reset').onclick=()=>{for(const k of ['search','state','kraj','okres','orp'])$(k).value='';page=0;render()};
$('group').onchange=render;$('prev').onclick=()=>{page--;renderTable()};$('next').onclick=()=>{page++;renderTable()};
$('unlock').onclick=()=>{if(!ready)return;if(token){token='';$('unlock').textContent='Odemknout editaci';message('Režim prohlížení');render()}else $('auth').showModal()};
$('cancel').onclick=()=>{$('token').value='';$('auth').close()};
$('login').onclick=async()=>{token=$('token').value.trim();$('token').value='';$('login').disabled=true;try{if(!token)throw Error('Chybí token');visited=(await remote()).set;$('auth').close();$('unlock').textContent='Ukončit editaci';message('Editační režim aktivní. Změny se ukládají ihned.');render()}catch(e){token='';message('Odemknutí selhalo: '+e.message);$('auth').close()}finally{$('login').disabled=false}};
async function init(){try{$('unlock').disabled=true;const a=await json('https://raw.githubusercontent.com/anlexcz/obce/main/data/navstiveno.json?ts='+Date.now(),{cache:'no-store'});if(!Array.isArray(a))throw Error('Neplatná evidence');visited=new Set(a.map(String));features=await loadFeatures();filters();ready=true;$('unlock').disabled=false;message('Načteno '+fmt(features.length)+' obcí.');navigate()}catch(e){message('Načtení selhalo: '+e.message+' — obnov stránku.');$('unlock').disabled=true}}
new ResizeObserver(()=>{if(route==='mapa')map.invalidateSize({pan:false})}).observe($('map'));navigate();init();
