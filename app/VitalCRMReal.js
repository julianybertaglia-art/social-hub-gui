'use client';
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import Icon from './ui/Icon';
import {api} from './operations/useOperations';
import css from './vital-crm-real.module.css';
import ThemeCustomizer from './ThemeCustomizer';
import VitalLeadDrawer from './VitalLeadDrawer';
import VitalRecoveryCenter from './VitalRecoveryCenter';
import VitalRemarketingCenter from './VitalRemarketingCenter';
import {getViviSalesCategory,getViviSalesLink,VIVI_SALES_CATEGORIES} from './lib/vivi-sales.mjs';

const OWNER={
 varejo_nv:'Juliany',pos_nv:'Juliany',afiliados:'Juliany',
 pos_shopee:'Andrey',pos_tiktok:'Andrey',
 atacado:'Vitor',vtx:'Vitor',bluetti:'Vitor',pos_ml:'Vitor',
};
const MINE=['varejo_nv','pos_nv','afiliados'];
const STATUS=[
 {code:'pending',label:'Aguardando resposta',color:'#da8740'},
 {code:'open',label:'Em andamento',color:'#3286c7'},
 {code:'closed',label:'Concluídas',color:'#259878'},
];
function date(value){
 const t=Date.parse(value||'');return Number.isFinite(t)?new Date(t).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'}):'Sem data';
}
function Donut({title,subtitle,segments,total,compact=false}){
 let offset=0;
 const parts=(segments||[]).filter(x=>x.count>0).map(x=>{
   const start=offset;offset+=x.count/Math.max(1,total)*100;
   return `${x.color} ${start}% ${offset}%`;
 });
 const gradient=parts.length?`conic-gradient(${parts.join(',')})`:'conic-gradient(#e9e4e7 0% 100%)';
 return <div className={css.chart}>
   <h3>{title}</h3><p>{subtitle}</p>
   <div className={compact?css.chartCompact:css.chartContent}>
    <div className={css.donut} style={{background:gradient}} role="img" aria-label={segments.map(x=>x.name+': '+x.count).join(', ')}>
      <div className={css.donutHole}><strong>{total}</strong><span>conversas</span></div>
    </div>
    <div className={css.legend}>{segments.map(x=><div key={x.name} className={css.legendRow}>
      <span className={css.legendLabel}><i style={{background:x.color}}/>{x.name}</span><strong>{x.count}</strong>
    </div>)}</div>
   </div>
 </div>;
}
const emptyCounts={total:0,pending:0,open:0,closed:0,link_no_return:0,unassigned:0,queues:{}};
const SPLIT_WIDTH_KEY='tideplace:crm-vital:split-width';
const DEFAULT_SPLIT_WIDTH=30;
const BOARD_HEIGHT_KEY='tideplace:crm-vital:board-height';
const clampSplitWidth=value=>Math.max(25,Math.min(70,Math.round(value)));
const clampBoardHeight=value=>Math.max(440,Math.min(1000,Math.round(value)));
export default function VitalCRMReal({embedded=false,onLogout}){
 const [page,setPage]=useState('dashboard'),[view,setView]=useState('all');
 const [data,setData]=useState(null),[selected,setSelected]=useState(null),[detail,setDetail]=useState(null);
 const [loading,setLoading]=useState(true),[opening,setOpening]=useState(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [revision,setRevision]=useState(0),[pageNumber,setPageNumber]=useState(0);
 const [queueFilter,setQueueFilter]=useState('all'),[statusFilter,setStatusFilter]=useState('all'),[search,setSearch]=useState('');
 const [destination,setDestination]=useState(''),[draft,setDraft]=useState('');
 const [leadPanelOpen,setLeadPanelOpen]=useState(false);
 const [leadProfile,setLeadProfile]=useState(null),[leadLoading,setLeadLoading]=useState(false),[leadError,setLeadError]=useState('');
 const [leadAi,setLeadAi]=useState(null),[leadAiLoading,setLeadAiLoading]=useState(false),[leadAiError,setLeadAiError]=useState('');
 const [shippingDetails,setShippingDetails]=useState({});
 const [notificationReadiness,setNotificationReadiness]=useState(null),[readinessError,setReadinessError]=useState(''),[readinessLoading,setReadinessLoading]=useState(false);
 const [splitWidth,setSplitWidth]=useState(DEFAULT_SPLIT_WIDTH);
 const [boardHeight,setBoardHeight]=useState(null);
 const splitBoard=useRef(null),splitDragging=useRef(false);
 const boardFrame=useRef(null),heightDragging=useRef(false),messagesRef=useRef(null);
 useEffect(()=>{
   // A marketing shortcut only chooses a conversation; the API still checks access.
   try{
     const contact=window.sessionStorage.getItem('tideplace:marketing:contact');
     window.sessionStorage.removeItem('tideplace:marketing:contact');
     if(/^\d{8,15}$/.test(contact||'')){setSelected(contact);setPage('inbox');}
   }catch{}
 },[]);
 useEffect(()=>{
   try {
     const saved=Number(window.localStorage.getItem(SPLIT_WIDTH_KEY));
     if(Number.isFinite(saved)&&saved>=25&&saved<=70)setSplitWidth(clampSplitWidth(saved));
     const savedHeight=Number(window.localStorage.getItem(BOARD_HEIGHT_KEY));
     if(Number.isFinite(savedHeight)&&savedHeight>=440&&savedHeight<=1000)setBoardHeight(clampBoardHeight(savedHeight));
   }catch{}
 },[]);
 const changeSplitWidth=useCallback(value=>{
   const next=clampSplitWidth(value);
   setSplitWidth(next);
   try{window.localStorage.setItem(SPLIT_WIDTH_KEY,String(next));}catch{}
 },[]);
 const startSplit=event=>{
   if(event.pointerType==='mouse'&&event.button!==0)return;
   splitDragging.current=true;
   event.currentTarget.setPointerCapture(event.pointerId);
   event.preventDefault();
 };
 const moveSplit=event=>{
   if(!splitDragging.current||!splitBoard.current)return;
   const bounds=splitBoard.current.getBoundingClientRect();
   if(bounds.width>0)changeSplitWidth((event.clientX-bounds.left)/bounds.width*100);
 };
 const stopSplit=()=>{splitDragging.current=false;};
 const splitKeyDown=event=>{
   if(event.key==='ArrowLeft'||event.key==='ArrowRight'){
     event.preventDefault();
     changeSplitWidth(splitWidth+(event.key==='ArrowLeft'?-3:3));
   }else if(event.key==='Home'){event.preventDefault();changeSplitWidth(25);}
   else if(event.key==='End'){event.preventDefault();changeSplitWidth(70);}
 };
 const changeBoardHeight=useCallback(value=>{
   const next=clampBoardHeight(value);
   setBoardHeight(next);
   try{window.localStorage.setItem(BOARD_HEIGHT_KEY,String(next));}catch{}
 },[]);
 const startHeight=event=>{
   if(event.pointerType==='mouse'&&event.button!==0)return;
   heightDragging.current=true;
   event.currentTarget.setPointerCapture(event.pointerId);
   event.preventDefault();
 };
 const moveHeight=event=>{
   if(!heightDragging.current||!boardFrame.current)return;
   const bounds=boardFrame.current.getBoundingClientRect();
   changeBoardHeight(event.clientY-bounds.top-24);
 };
 const stopHeight=()=>{heightDragging.current=false;};
 const heightKeyDown=event=>{
   if(event.key==='ArrowUp'||event.key==='ArrowDown'){
     event.preventDefault();
     changeBoardHeight((boardHeight||boardFrame.current?.querySelector('[data-crm-board]')?.offsetHeight||620)+(event.key==='ArrowUp'?-32:32));
   }else if(event.key==='Home'){event.preventDefault();changeBoardHeight(440);}
   else if(event.key==='End'){event.preventDefault();changeBoardHeight(1000);}
 };
 const resetBoardHeight=()=>{
   setBoardHeight(null);
   try{window.localStorage.removeItem(BOARD_HEIGHT_KEY);}catch{}
 };
 useEffect(()=>{
   if(detail&&messagesRef.current)messagesRef.current.scrollTop=messagesRef.current.scrollHeight;
 },[detail?.contact?.id,detail?.messages?.length]);
 const reload=useCallback(()=>setRevision(v=>v+1),[]);
 useEffect(()=>{
  let active=true;setLoading(true);setError('');
  api('/api/crm/vital/live?page='+pageNumber+(statusFilter==='link_no_return'?'&segment=link_no_return':''))
    .then(result=>{if(active)setData(result);})
   .catch(e=>{if(active)setError(e.message);})
   .finally(()=>{if(active)setLoading(false);});
  return()=>{active=false};
 },[revision,pageNumber,statusFilter==='link_no_return']);
 useEffect(()=>{
  if(!selected){setDetail(null);return;}
  let active=true;setOpening(true);setDetail(null);setDestination('');setDraft('');
  api('/api/crm/vital/live?contact='+encodeURIComponent(selected))
   .then(result=>{if(active)setDetail(result);})
   .catch(e=>{if(active){setSelected(null);setError(e.message);}})
   .finally(()=>{if(active)setOpening(false)});
  return()=>{active=false};
 },[selected,revision]);
 useEffect(()=>{
  if(!leadPanelOpen||!selected){setLeadProfile(null);setLeadLoading(false);setLeadError('');return;}
  let active=true;
  setLeadProfile(null);setLeadError('');setLeadLoading(true);setShippingDetails({});
  setLeadAi(null);setLeadAiError('');
  api('/api/crm/vital/lead-profile?contact='+encodeURIComponent(selected))
   .then(result=>{if(active)setLeadProfile(result);})
   .catch(e=>{if(active)setLeadError(e.message);})
   .finally(()=>{if(active)setLeadLoading(false);});
  return()=>{active=false};
 },[leadPanelOpen,selected]);
 useEffect(()=>{
  if(!leadPanelOpen)return;
  const onEscape=e=>{if(e.key==='Escape')setLeadPanelOpen(false)};
  window.addEventListener('keydown',onEscape);
  return()=>window.removeEventListener('keydown',onEscape);
 },[leadPanelOpen]);
 async function checkNotificationReadiness(){
  if(readinessLoading)return;
  setReadinessLoading(true);setReadinessError('');
  try{setNotificationReadiness(await api('/api/crm/vital/notification-readiness'));}
  catch(e){setReadinessError(e.message);}
  finally{setReadinessLoading(false);}
 }
 async function loadOrderShipping(orderId){
   if(!selected||!/^\\d{1,20}$/.test(String(orderId))||!leadPanelOpen)return;
   const contact=selected,key=String(orderId);
   setShippingDetails(prev=>({...prev,[key]:{state:'loading'}}));
   try{
     const result=await api('/api/crm/vital/order-shipping?contact='+encodeURIComponent(contact)+'&order='+encodeURIComponent(key));
     setShippingDetails(prev=>({...prev,[key]:{state:'ready',data:result}}));
   }catch(e){
     setShippingDetails(prev=>({...prev,[key]:{state:'error',message:e.message}}));
   }
 }
 async function analyzeLead(){
   if(!selected||leadAiLoading||leadLoading)return;
   const contact=selected;
   setLeadAi(null);setLeadAiError('');setLeadAiLoading(true);
   try{
     const response=await api('/api/crm/vital/lead-analysis',{method:'POST',body:JSON.stringify({contact})});
     if(response.status==='not_configured')setLeadAiError('A integração Gemini ainda não está disponível neste ambiente.');
     else if(response.status==='no_text')setLeadAiError(response.reason||'Sem mensagens para analisar.');
     else setLeadAi(response.analysis||null);
   }catch(e){setLeadAiError(e.message);}
   finally{setLeadAiLoading(false);}
 }
 const role=data?.role||'agent',manager=['owner','supervisor'].includes(role);
 const queues=data?.queues||[],counts=data?.counters||emptyCounts;
 const queueName=code=>(data?.transferDestinations||queues).find(q=>q.queue_code===code)?.display_name||(code===null?'Sem classificação':code);
 const queueColor=code=>queues.find(q=>q.queue_code===code)?.color||'#a5a0a5';
 const source=data?.conversations||[];
 const effective=source.filter(c=>{
  if(view==='mine'&&role==='owner'&&!MINE.includes(c.queue))return false;
  if(queueFilter!=='all' && (queueFilter==='unassigned'?c.queue!==null:c.queue!==queueFilter))return false;
  if(statusFilter==='link_no_return'&&!c.siteLinkNoReturn)return false;
  if(statusFilter!=='all'&&statusFilter!=='link_no_return'&&c.status!==statusFilter)return false;
  const term=search.trim().toLowerCase();
  return !term||[c.name,c.phone,c.preview,queueName(c.queue)].join(' ').toLowerCase().includes(term);
 });
 const responsible=Object.entries(OWNER).reduce((acc,[queue,owner])=>{
  if(!queues.some(q=>q.queue_code===queue))return acc;
  if(!acc[owner])acc[owner]=0;
  acc[owner]+=counts.queues?.[queue]||0;
  return acc;
 },{});
 const responsibleColors={Juliany:'#b54880',Andrey:'#e0783b',Vitor:'#009992'};
 const areaMap=[
   {name:'Pós-venda',codes:['pos_nv','pos_shopee','pos_tiktok','pos_ml'],color:'#dd843f'},
   {name:'Varejo',codes:['varejo_nv'],color:'#327fc2'},
   {name:'Atacado',codes:['atacado'],color:'#845bb8'},
   {name:'Produtos',codes:['vtx','bluetti'],color:'#009c96'},
   {name:'Afiliados',codes:['afiliados'],color:'#bb4f84'},
 ];
 const teamSegments=Object.entries(responsible).map(([name,count])=>({name,count,color:responsibleColors[name]||'#a5a0a5'}));
 const areaSegments=areaMap.map(a=>({...a,count:a.codes.reduce((n,q)=>n+(counts.queues?.[q]||0),0)}));
 const statusSegments=STATUS.map(s=>({name:s.label,count:counts[s.code]||0,color:s.color}));
 const canMove=Boolean(detail?.contact?.queue)||role==='owner';
 const replyBlockReason=!data?.canReply?'As respostas ainda não foram liberadas nesta instalação.':detail?.contact?.replyBlockedByExternal?'Conversa atribuída ao Argo. Resolva a atribuição antes de responder pelo Tide.':!detail?.contact?.replyWindowOpen?'A janela de 24 horas da Meta terminou. Aguarde uma nova mensagem ou use um modelo aprovado.':'';

 async function transfer(){
  if(!detail||!destination||busy)return;
  const from=detail.contact.queue, to=destination;
  if(from===to)return;
  if(!window.confirm('Transferir esta conversa de '+queueName(from)+' para '+queueName(to)+'? O acesso do setor anterior será retirado.'))return;
  setBusy(true);setError('');setNotice('');
  try{
   await api('/api/crm/vital/live',{method:'PATCH',body:JSON.stringify({contact:detail.contact.id,toQueue:to})});
   setNotice('Conversa encaminhada para '+queueName(to)+'.');
   setSelected(null);reload();
  }catch(e){setError(e.message);}
  finally{setBusy(false);}
 }
 async function reply(event){
  event.preventDefault();
  if(!detail||!draft.trim()||busy||replyBlockReason)return;
  setBusy(true);setError('');setNotice('');
  try{
   const result=await api('/api/crm/vital/reply',{method:'POST',body:JSON.stringify({to:detail.contact.id,text:draft.trim()})});
   setDraft('');setNotice(result.warning||'Mensagem enviada pelo WhatsApp da Vital.');reload();
  }catch(e){setError(e.message)}finally{setBusy(false)}
 }
 function prepareSalesReply(categoryId){
  const category=getViviSalesCategory(categoryId),link=getViviSalesLink(categoryId);
  if(!category||!link)return;
  setDraft(`Oi! 💜 Temos opções de ${category.title} no catálogo oficial da Vital Decor:\n\n🛍️ ${link}\n\nMe conte qual ambiente você quer transformar e as medidas aproximadas para eu te orientar melhor. Os preços e a disponibilidade estão atualizados na loja. 😊`);
 }
 async function setResolution(status){
  if(!detail||busy)return;
  setBusy(true);setError('');setNotice('');
  try{
   await api('/api/crm/vital/status',{method:'PATCH',
     body:JSON.stringify({contact:detail.contact.id,status})});
   setNotice(status==='resolved'?'Atendimento concluído.':'Atendimento reaberto.');
   reload();
  }catch(e){setError(e.message)}finally{setBusy(false)}
 }
 const statusName=c=>STATUS.find(s=>s.code===c)?.label||'—';
 const main=<>
  <header className={css.header}>
   <div>
    <span className={css.eyebrow}>TIDEPLACE / VITAL DECOR / CRM</span>
    <h1>{page==='dashboard'?'Visão geral da operação':page==='recovery'?'Recuperação de vendas':page==='remarketing'?'Remarketing':'Central de atendimento'}</h1>
    <p>{page==='recovery'?'Pedidos e checkouts acompanhados diretamente na Nuvemshop.':page==='remarketing'?'Automatize o relacionamento com os clientes da loja.':manager?'Distribuição, acompanhamento e transferências das conversas reais.':'Atendimentos das filas sob sua responsabilidade.'}</p>
   </div>
   <div className={css.topActions}>
    <span className={css.liveIndicator}><i/> DADOS REAIS</span>
    {!embedded&&<ThemeCustomizer />}
    <button type="button" onClick={reload}><Icon name="refresh" size={15}/> Atualizar</button>
   </div>
  </header>
  <nav className={css.tabs} aria-label="Navegação do CRM">
   <button className={page==='dashboard'?css.active:''} onClick={()=>setPage('dashboard')}><Icon name="chart" size={17}/> Dashboard</button>
   <button className={page==='inbox'?css.active:''} onClick={()=>setPage('inbox')}><Icon name="inbox" size={17}/> Atendimentos</button>
   {role==='owner'&&<button className={page==='recovery'?css.active:''} onClick={()=>setPage('recovery')}><Icon name="refresh" size={17}/> Recuperação de vendas</button>}
   {role==='owner'&&<button className={page==='remarketing'?css.active:''} onClick={()=>setPage('remarketing')}><Icon name="refresh" size={17}/> Remarketing</button>}
  </nav>
  {error&&<div className={css.alert} role="alert">{error}</div>}
  {notice&&<div className={css.notice} role="status">{notice}</div>}
  {data?.readOnly&&!data?.canReply&&<p className={css.smallNotice} role="status"><strong>CRM conectado, somente leitura:</strong> os dados e as mensagens são reais. As respostas serão habilitadas após os testes de segurança com a Meta e o Argo.</p>}
  {data?.readOnly&&data?.canReply&&<p className={css.smallNotice} role="status"><strong>Respostas disponíveis para a administradora:</strong> apenas na janela de 24 horas e em conversas não atribuídas ao Argo. {data?.canSetStatus?'Você pode concluir atendimentos.':'Encerramentos continuam desativados.'} Transferências ainda não estão disponíveis.</p>}
  {data?.sampled&&<p className={css.smallNotice}>Os indicadores consideram as conversas sincronizadas dentro do limite atual de consulta.</p>}
  {loading&&!data?<div className={css.loading}>Consultando conversas e permissões da Vital…</div>:null}
  {page==='recovery' && role==='owner' && <VitalRecoveryCenter />}
  {page==='remarketing' && role==='owner' && <VitalRemarketingCenter />}
  {data && page==='dashboard' && <div className={css.dashboardLayout}>
   <div className={css.dashboardPrimary}>
    <div className={css.cards}>
     {[
      ['Conversas acompanhadas',counts.total,'#9e4272'],
      ['Aguardando resposta',counts.pending,'#e38b40'],
      ['Em andamento',counts.open,'#3785c5'],
      ['Concluídas',counts.closed,'#259878'],
     ].map(([label,value,color])=><div className={css.stat} key={label} style={{'--accent':color}}>
       <span>{label}</span><strong>{value}</strong><small>Posição das conversas registradas</small>
      </div>)}
    </div>
    <section className={css.panel}>
     <div className={css.sectionTitle}><div><h2>Distribuição dos atendimentos</h2><p>Quem atende e quais áreas recebem mais conversas.</p></div></div>
     <div className={css.analyticsPair}>
      <Donut title={manager?'Conversas por responsável':'Conversas das minhas filas'} subtitle="Volume por responsável" segments={teamSegments} total={counts.total-counts.unassigned}/>
      <Donut title="Conversas por área" subtitle="Origem e assunto do atendimento" segments={areaSegments} total={counts.total-counts.unassigned}/>
     </div>
    </section>
    <section className={css.panel}>
     <div className={css.sectionTitle}><h2>Volume por fila</h2><p>Distribuição dos contatos conforme a Vivi e os encaminhamentos internos.</p></div>
     <div className={css.queueTiles}>{queues.map(q=><button key={q.queue_code} type="button" className={css.queueTile} style={{'--accent':q.color}}
       onClick={()=>{setPage('inbox');setQueueFilter(q.queue_code);}}>
       <div><strong>{q.display_name}</strong><span>{OWNER[q.queue_code]||'Equipe'}</span></div>
       <b>{counts.queues?.[q.queue_code]||0}</b>
      </button>)}</div>
    </section>
   </div>
   <aside className={css.dashboardAside}>
    <section className={css.panel}>
     <Donut title="Situação dos atendimentos" subtitle="Pendentes, em andamento e concluídas" segments={statusSegments} total={counts.total} compact/>
    </section>
    <section className={css.panel}>
     <h2>Prioridades do dia</h2>
     <div className={css.priority}><span style={{color:'#da8740'}}>●</span> {counts.pending} aguardando resposta</div>
     <div className={css.priority}><span style={{color:'#3286c7'}}>●</span> {counts.open} em andamento</div>
     <div className={css.priority}><span style={{color:'#259878'}}>●</span> {counts.closed} concluídas</div>
     {role==='owner'&&counts.unassigned>0&&<button className={css.unassigned} onClick={()=>{setPage('inbox');setQueueFilter('unassigned');}}>
       <Icon name="alert" size={16}/> {counts.unassigned} conversa(s) sem fila definida
     </button>}
    </section>
    <section className={css.panel}>
     <h2>Origem dos encaminhamentos</h2>
     <p className={css.explanation}>A classificação existente da Vivi identifica a fila quando o assunto é conhecido. Atendimentos sem classificação específica ficam para a Juliany distribuir.</p>
    </section>
   </aside>
  </div>}
  {data && page==='inbox' && <>
   <div className={css.inboxToolbar}>
   <div className={css.inboxSummary}>
    {STATUS.map(item=><button key={item.code} className={css.summaryPill} aria-pressed={statusFilter===item.code} style={{'--accent':item.color}} onClick={()=>{setStatusFilter(statusFilter===item.code?'all':item.code);setPageNumber(0);setSelected(null);}}>
     <strong>{counts[item.code]||0}</strong><span>{item.label}</span>
    </button>)}
    {role==='owner'&&<button type="button" className={css.summaryPill}
      aria-pressed={statusFilter==='link_no_return'} title="A Vivi enviou o link da loja e não houve nova resposta nesta conversa."
      style={{'--accent':'#8252ac'}} onClick={()=>{setStatusFilter(statusFilter==='link_no_return'?'all':'link_no_return');setPageNumber(0);setSelected(null);}}>
      <strong>{counts.link_no_return||0}</strong><span>Link enviado · sem retorno</span>
    </button>}
   </div>
   {role==='owner'&&<div className={css.scopeTabs}>
    <button className={view==='all'?css.active:''} onClick={()=>{setView('all');setQueueFilter('all');}}>Todas as filas</button>
    <button className={view==='mine'?css.active:''} onClick={()=>{setView('mine');setQueueFilter('all');}}>Minha operação</button>
   </div>}
   </div>
   <div ref={boardFrame} className={css.boardFrame} style={boardHeight?{'--vital-board-height':boardHeight+'px'}:undefined}>
   <div data-crm-board ref={splitBoard} className={`${css.board} ${selected?css.hasSelection:''}`} style={{'--vital-split-width':splitWidth+'%'}}>
    <section className={css.list}>
     <div className={css.listHeader}><h2>Atendimentos</h2><span>{effective.length} nesta página</span></div>
     <label className={css.search}><span>Buscar conversa</span><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Nome, número ou assunto…"/></label>
     <div className={css.filters}>
      <label><span>Fila</span><select value={queueFilter} onChange={e=>{setQueueFilter(e.target.value);setSelected(null)}}>
       <option value="all">Todas as filas permitidas</option>
       {role==='owner'&&<option value="unassigned">Sem classificação</option>}
       {queues.filter(q=>view==='all'||role!=='owner'||MINE.includes(q.queue_code)).map(q=><option key={q.queue_code} value={q.queue_code}>{q.display_name}</option>)}
      </select></label>
      <label><span>Status</span><select value={statusFilter} onChange={e=>{setStatusFilter(e.target.value);setPageNumber(0);setSelected(null);}}>
       <option value="all">Todos os status</option>
       {STATUS.map(item=><option key={item.code} value={item.code}>{item.label}</option>)}
       {role==='owner'&&<option value="link_no_return">Link enviado · sem retorno</option>}
      </select></label>
     </div>
     <div className={css.contacts}>
      {effective.map(c=><button className={selected===c.id?css.contactActive:css.contact} key={c.id} onClick={()=>{setSelected(c.id);setError('');}}>
       <span className={css.avatar}>{(c.name||'?')[0]?.toUpperCase()}</span>
       <span className={css.contactText}><strong>{c.name||c.phone}</strong>
        <small><i style={{background:queueColor(c.queue)}}/>{queueName(c.queue)} · {date(c.updatedAt)}</small>
        <span>{c.preview||'Sem mensagem'}</span>
        {c.siteLinkNoReturn&&<em className={css.leadFlag}>Link enviado · sem retorno</em>}</span>
       <Icon name="chevronRight" size={17}/>
      </button>)}
      {!effective.length&&<p className={css.noContacts}>Nenhum atendimento nesta seleção.</p>}
     </div>
     <div className={css.pagination}>
      <button disabled={pageNumber===0} onClick={()=>{setPageNumber(n=>Math.max(0,n-1));setSelected(null);}}>Anterior</button>
      <span>Página {pageNumber+1}</span>
      <button disabled={!data.hasMore} onClick={()=>{setPageNumber(n=>n+1);setSelected(null);}}>Próxima</button>
     </div>
    </section>
    <div className={css.splitter} role="separator" tabIndex={0}
      aria-label="Ajustar largura entre atendimentos e conversa"
      aria-orientation="vertical" aria-valuemin={25} aria-valuemax={70}
      aria-valuenow={splitWidth} title="Arraste para redimensionar · setas para ajustar · duplo clique para restaurar"
      onPointerDown={startSplit} onPointerMove={moveSplit} onPointerUp={stopSplit}
      onPointerCancel={stopSplit} onLostPointerCapture={stopSplit}
      onKeyDown={splitKeyDown} onDoubleClick={()=>changeSplitWidth(DEFAULT_SPLIT_WIDTH)}>
      <span className={css.splitterHandle} aria-hidden="true">↔</span>
    </div>
    <section className={css.thread}>
     {!selected?<div className={css.placeholder}><Icon name="chat" size={31}/><h2>Selecione uma conversa</h2><p>Seu WhatsApp da Vital, organizado por fila. Escolha um contato para visualizar o histórico.</p></div>:<>
      <div className={css.threadHeader}>
       <button type="button" className={css.mobileBack} aria-label="Voltar à lista de conversas" onClick={()=>setSelected(null)}><Icon name="arrowLeft" size={20}/></button>
       <div className={css.chatIdentity}>
        <span className={css.threadAvatar}>{(detail?.contact?.name||'?')[0]?.toUpperCase()}</span>
        <div><h2>{detail?.contact?.name||'Conversa'}</h2>
         <p>{detail?.contact?.phone||''} · {queueName(detail?.contact?.queue)}</p></div>
       </div>
       {detail&&role==='owner'&&<button type="button" className={css.openLeadPanel}
         aria-label="Ver carteira do cliente" onClick={()=>setLeadPanelOpen(true)}>
         <Icon name="users" size={17}/> Carteira do cliente
       </button>}
       <button type="button" className={css.desktopClose} aria-label="Fechar conversa" title="Fechar conversa" onClick={()=>setSelected(null)}><Icon name="close" size={18}/></button>
      </div>
      {detail&&data?.canSetStatus&&role==='owner'&&
       <div className={css.statusAction}>
        <span>Situação: {statusName(detail.contact.status)}</span>
        <button type="button" disabled={busy} onClick={()=>setResolution(detail.contact.status==='closed'?'open':'resolved')}>
         <Icon name={detail.contact.status==='closed'?'refresh':'check'} size={15}/>
         {detail.contact.status==='closed'?'Reabrir atendimento':'Concluir atendimento'}
        </button>
       </div>}
      {opening&&<p className={css.loading}>Carregando mensagens…</p>}
      {detail&&<div ref={messagesRef} className={css.messages} aria-label="Histórico de mensagens">
       {detail.messages.map(m=><article key={m.id} className={m.direction==='outbound'?css.sent:css.received}>
        <p>{m.body||'['+m.type+']'}</p><time>{date(m.at)}</time>
       </article>)}
       {!detail.messages.length&&<p className={css.noContacts}>Sem mensagens registradas.</p>}
      </div>}
      {detail&&<div className={css.threadBottom}>
       <details className={css.detailsPanel}>
        <summary><Icon name="info" size={15}/> Informações do atendimento <span>{statusName(detail.contact.status)}</span></summary>
        <div className={css.resolution}>
         <div><strong>Situação do atendimento</strong><small>{statusName(detail.contact.status)}</small></div>
        </div>
        {!data?.readOnly&&<div className={css.transfer}>
         <div><strong><Icon name="flow" size={15} inline/> Encaminhar conversa</strong><p>Escolha a fila que dará continuidade ao atendimento.</p></div>
         <div className={css.transferControls}>
          <select aria-label="Fila de destino" value={destination} onChange={e=>setDestination(e.target.value)} disabled={!canMove||busy}>
           <option value="">Escolha a fila de destino…</option>
           {(data.transferDestinations||[]).filter(q=>q.queue_code!==detail.contact.queue).map(q=><option key={q.queue_code} value={q.queue_code}>{q.display_name} · {OWNER[q.queue_code]||'Equipe'}</option>)}
          </select>
          <button type="button" disabled={!destination||busy||!canMove} onClick={transfer}>{busy?'Transferindo…':'Transferir'}</button>
         </div>
         <span>A transferência do Tide CRM não altera a atribuição do Argo.</span>
        </div>}
        {data?.readOnly&&<p className={css.restrictedInfo}>{data?.canSetStatus?'Transferências ainda não estão disponíveis.':'Transferências e encerramentos ainda estão desativados nesta etapa do CRM.'}</p>}
       </details>
       {detail.contact.queue==='varejo_nv'&&<details className={css.salesAssistant} aria-label="Apoio de vendas da Vivi">
        <summary className={css.salesAssistantHeading}>
         <strong>Vivi · apoio de vendas</strong>
         <span>Toque para mostrar ou ocultar os atalhos do catálogo</span>
        </summary>
        <div className={css.salesAssistantOptions}>
         {VIVI_SALES_CATEGORIES.map(category=><button type="button" key={category.id}
          onClick={()=>prepareSalesReply(category.id)} title={'Preparar resposta sobre '+category.title}>
          {category.title}
         </button>)}
        </div>
        <small>Escolher uma opção preenche o rascunho. Revise a resposta antes de enviar.</small>
       </details>}
       {role!=='supervisor'&&<form className={css.reply} onSubmit={reply}>
        <label className={css.visuallyHidden} htmlFor="vital-reply-text">Responder pelo WhatsApp da Vital</label>
        <div className={css.composeRow}>
         <textarea id="vital-reply-text" value={draft} maxLength={4096} rows={2}
          placeholder={replyBlockReason?'Resposta indisponível nesta conversa':'Digite uma mensagem…'}
          onChange={e=>setDraft(e.target.value)} disabled={busy||Boolean(replyBlockReason)}
          onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent?.isComposing){e.preventDefault();e.currentTarget.form?.requestSubmit();}}}/>
         <button type="submit" aria-label="Enviar mensagem" title="Enviar mensagem" disabled={!draft.trim()||busy||Boolean(replyBlockReason)}>
          {busy?'…':<Icon name="send" size={20}/>}
         </button>
        </div>
        <small className={replyBlockReason?css.replyBlocked:css.replyHint}>
         {replyBlockReason||'Enter envia · Shift + Enter quebra linha · a Vivi é pausada após o envio confirmado.'}
        </small>
       </form>}
      </div>}
     </>}
    </section>
   </div>
   <div className={css.heightSplitter} role="separator" tabIndex={0} aria-orientation="horizontal"
    aria-label="Ajustar altura da central de atendimento" aria-valuemin={440} aria-valuemax={1000}
    aria-valuenow={boardHeight||620} title="Arraste para ajustar a altura · setas para ajustar · duplo clique para restaurar"
    onPointerDown={startHeight} onPointerMove={moveHeight} onPointerUp={stopHeight}
    onPointerCancel={stopHeight} onLostPointerCapture={stopHeight}
    onKeyDown={heightKeyDown} onDoubleClick={resetBoardHeight}>
    <span className={css.heightSplitterHandle} aria-hidden="true"><Icon name="chevronDown" size={15}/> Ajustar altura</span>
   </div>
   </div>
  </>}
  {leadPanelOpen&&selected&&<VitalLeadDrawer
     profile={leadProfile} loading={leadLoading} error={leadError}
     ai={leadAi} aiLoading={leadAiLoading} aiError={leadAiError} onAnalyze={analyzeLead}
     shippingDetails={shippingDetails} onInspectShipping={loadOrderShipping}
     notificationReadiness={notificationReadiness} readinessLoading={readinessLoading}
     readinessError={readinessError} onCheckReadiness={checkNotificationReadiness}
     onClose={()=>setLeadPanelOpen(false)}
     canPrepare={Boolean(detail&&!replyBlockReason&&role==='owner'&&!busy)}
     onPrepare={text=>{setDraft(text);setLeadPanelOpen(false);}}/>}
 </>;
 if(embedded)return <main className={`${css.embedded} ${page==='inbox'?css.inboxFocus:''} ${page==='inbox'&&selected?css.inboxHasSelection:''}`}>{main}</main>;
 return <div className={css.shell}>
  <aside className={css.sidebar}>
   <div className={css.brand}><img src="/brand/tideplace-mark.svg" alt=""/><div><strong>TIDEPLACE</strong><span>Vital Decor · CRM</span></div></div>
   <div className={css.sidebarLabel}>CENTRAL DE ATENDIMENTO</div>
   <button className={page==='dashboard'?css.sidebarActive:css.sidebarButton} onClick={()=>setPage('dashboard')}><Icon name="chart" size={17}/> Dashboard</button>
   <button className={page==='inbox'?css.sidebarActive:css.sidebarButton} onClick={()=>setPage('inbox')}><Icon name="inbox" size={17}/> Atendimentos</button>
   {role==='owner'&&<button className={page==='recovery'?css.sidebarActive:css.sidebarButton} onClick={()=>setPage('recovery')}><Icon name="refresh" size={17}/> Recuperação de vendas</button>}
   {role==='owner'&&<button className={page==='remarketing'?css.sidebarActive:css.sidebarButton} onClick={()=>setPage('remarketing')}><Icon name="refresh" size={17}/> Remarketing</button>}
   <div className={css.sidebarBottom}><span>Acesso individual · Vital Decor</span>
    {onLogout&&<button onClick={onLogout} type="button"><Icon name="logout" size={16}/> Sair</button>}
   </div>
  </aside>
  <main className={`${css.main} ${page==='inbox'?css.inboxFocus:''} ${page==='inbox'&&selected?css.inboxHasSelection:''}`}>{main}</main>
 </div>;
}
