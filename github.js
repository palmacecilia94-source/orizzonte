'use strict';
// No credentials or project records are shipped with the public site.
class GitHubArchive {
  constructor(config, token) {this.config=config;this.token=token;this.images={};this.branch='';}
  async request(path, options={}) {
    let r;
    try {r=await fetch('https://api.github.com'+path,{cache:'no-store',...options,headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+this.token,'X-GitHub-Api-Version':'2022-11-28',...options.headers},signal:AbortSignal.timeout(30000)});}
    catch(e){throw Error('Connessione a GitHub interrotta. Se stavi salvando, verifica lo stato ricaricando: il salvataggio potrebbe essere arrivato.');}
    if(!r.ok){const errors={401:'Chiave GitHub non valida o scaduta.',403:'Accesso negato o limite GitHub raggiunto. Controlla permessi e scadenza della chiave; se hai fatto molte richieste, attendi.',404:'Archivio non trovato. Controlla nome utente, repository e accesso della chiave.',409:'Dati modificati da un’altra scheda o computer. Ricarica prima di modificare ancora.',422:'GitHub non ha accettato il salvataggio. Ricarica e verifica i dati.'};throw Error(errors[r.status]||'GitHub non disponibile (HTTP '+r.status+').');}
    return r.json();
  }
  get base(){return '/repos/'+encodeURIComponent(this.config.owner)+'/'+encodeURIComponent(this.config.repo);}
  async connect(){
    const r=await this.request(this.base);
    if(r.private!==true)throw Error('L’archivio deve essere in un repository PRIVATO. Nessun dato è stato caricato.');
    if(r.archived)throw Error('Questo repository è archiviato e non può essere modificato.');
    if(r.permissions && !r.permissions.push)throw Error('Serve accesso in scrittura a questo archivio.');
    this.branch=r.default_branch;
  }
  async file(path,ref=this.branch){
    const f=await this.request(this.base+'/contents/'+path.split('/').map(encodeURIComponent).join('/')+'?ref='+encodeURIComponent(ref));
    if(f.type!=='file'||f.encoding!=='base64')throw Error('File non supportato o troppo grande (massimo 900 KB per l’archivio).');
    return f;
  }
  decode(f){return new TextDecoder().decode(Uint8Array.from(atob(f.content.replace(/\s/g,'')),c=>c.charCodeAt(0)));}
  async json(path,ref){return JSON.parse(this.decode(await this.file(path,ref)));}
  async read(){let f=await this.file('archivio.json');let data=JSON.parse(this.decode(f));validateArchive(data);return {data,revision:f.sha};}
  async save(data,sha){
    validateArchive(data);
    if(!/^[a-f0-9]{40,64}$/.test(sha))throw Error('Versione archivio non valida. Ricarica.');
    const bytes=new TextEncoder().encode(JSON.stringify(data,null,2));
    if(bytes.length>900000)throw Error('Archivio troppo grande (massimo 900 KB). Esporta una copia prima di continuare.');
    let s='';for(const b of bytes)s+=String.fromCharCode(b);
    const r=await this.request(this.base+'/contents/archivio.json',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:'Orizzonte: salvataggio archivio',content:btoa(s),sha,branch:this.branch})});
    return {data,revision:r.content.sha};
  }
  async history(){return this.request(this.base+'/commits?path=archivio.json&sha='+encodeURIComponent(this.branch)+'&per_page=100');}
  async restore(ref,sha){if(!/^[a-f0-9]{40,64}$/.test(ref))throw Error('Versione non valida.');return this.save(await this.json('archivio.json',ref),sha);}
  async loadImages(){
    for(const name of ['ai-ritmia-logo.png','buonmarrow-logo.png','ai-ritmia-gantt.png','buonmarrow-gantt.png']){
      const f=await this.file('assets/'+name);
      const bytes=Uint8Array.from(atob(f.content.replace(/\s/g,'')),c=>c.charCodeAt(0));
      this.images[name]=URL.createObjectURL(new Blob([bytes],{type:'image/png'}));
    }
  }
  close(){for(const url of Object.values(this.images))URL.revokeObjectURL(url);this.images={};this.token='';}
}
function validateArchive(d){
  const fail=m=>{throw Error('Archivio non valido: '+m);};
  const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
  const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
  const now=new Date(),today=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
  if(!obj(d)||d.version!==1||!Array.isArray(d.projects)||!d.projects.length||d.projects.length>500||d.projects.some(p=>typeof p!=='string'||!p.trim()||p.length>499))fail('progetti');
  if(!Array.isArray(d.tasks)||d.tasks.length>20000)fail('attività');
  const ids=new Set(),types=['Attività','Deliverable','Milestone','Reporting','Riunione','Sollecito'];
  for(const t of d.tasks){
    if(!obj(t))fail('attività');
    for(const [k,max] of Object.entries({id:200,title:180,date:10,status:30,type:30,owner:120,notes:4000}))if(typeof t[k]!=='string'||t[k].length>max)fail('campo '+k);
    if(!t.id||ids.has(t.id)||!t.title.trim())fail('titolo o identificativo');ids.add(t.id);
    if(!Number.isInteger(t.project)||t.project<0||t.project>=d.projects.length||!types.includes(t.type)||!['Da fare','Completata'].includes(t.status)||!date(t.date))fail('progetto, stato, tipo o data');
    if(t.completed_on!==undefined && typeof t.completed_on!=='string')fail('data completamento');
    if(t.completed_on&&(!date(t.completed_on)||t.completed_on>today||t.status!=='Completata'))fail('data completamento');
    if(t.parent_id!==undefined&&!d.tasks.some(p=>p.id===t.parent_id&&p.project===t.project&&['Deliverable','Milestone'].includes(p.type)))fail('scadenza collegata: rimuovi prima le azioni collegate');
    if(t.action_category!==undefined&&!['Meeting','Deliverable','Milestone','Altre attività'].includes(t.action_category))fail('categoria');
    if(t.absolute_number!==undefined&&(typeof t.absolute_number!=='string'||t.absolute_number&&(t.type!=='Deliverable'||!/^D[1-9]\d*$/.test(t.absolute_number))))fail('numero deliverable');
    if(t.meeting_month!==undefined){if(!date(t.meeting_month+'-01')||typeof t.meeting_held!=='boolean'||typeof t.meeting_date!=='string'||t.meeting_date&&!date(t.meeting_date)||t.meeting_held&&(!t.meeting_date||t.meeting_date>today))fail('meeting');}
    if(t.meeting_end_date!==undefined&&(typeof t.meeting_end_date!=='string'||t.meeting_end_date&&(!t.meeting_month||!date(t.meeting_end_date)||!t.meeting_date||t.meeting_end_date<t.meeting_date||t.meeting_held&&t.meeting_end_date>today)))fail('data finale meeting');
    if(t.reminders!==undefined){if(!obj(t.reminders))fail('promemoria');for(const [k,r] of Object.entries(t.reminders)){if(!['sollecito','circolazione','portale','action_group','executive_board','coordinator'].includes(k)||!obj(r))fail('promemoria');for(const f of ['completed_on','planned_on','override_on'])if(f in r&&!date(r[f]))fail('data promemoria');if(r.completed_on>today)fail('completamento futuro');}}
  }
  if(d.project_meta!==undefined){if(!obj(d.project_meta))fail('impostazioni progetto');for(const [k,m] of Object.entries(d.project_meta)){if(!/^(0|[1-9]\d*)$/.test(k)||+k>=d.projects.length||!obj(m)||!/^#[0-9a-f]{6}$/i.test(m.color))fail('impostazioni progetto');if(m.logo!==undefined&&(typeof m.logo!=='string'||m.logo!==''&&(m.logo.length>100000||!/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(m.logo))))fail('logo progetto');const s=m.start||'',e=m.end||'';if(!!s!==!!e||s&&(!date(s)||!date(e)||e<s))fail('date progetto');}}
  if(d.meetings!==undefined){if(!obj(d.meetings)||Object.keys(d.meetings).length>5000)fail('meeting');for(const [k,m] of Object.entries(d.meetings)){if(!/^\d+:\d{4}-\d{2}$/.test(k)||+k.split(':')[0]>=d.projects.length||!date(k.split(':')[1]+'-01')||!obj(m)||typeof m.date!=='string'||m.date&&!date(m.date)||!date(m.reminder)||typeof m.held!=='boolean'||m.held&&(!m.date||m.date>today))fail('meeting');}}
  return d;
}
