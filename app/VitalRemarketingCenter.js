'use client';
import {useEffect,useState} from 'react';
import {api} from './operations/useOperations';
import css from './vital-remarketing.module.css';
const money=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
const statuses={draft:'Rascunho',submitted:'Enviado à Meta',approved:'Aprovado',rejected:'Rejeitado',paused:'Pausado'};
export default function VitalRemarketingCenter(){
 const [data,setData]=useState(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[selected,setSelected]=useState(''),[destination,setDestination]=useState(''),[preview,setPreview]=useState(null),[approve,setApprove]=useState(false),[confirmSend,setConfirmSend]=useState(false),[consent,setConsent]=useState({channel:'email',purpose:'marketing',destination:'',source:'',evidence:'',granted:true,confirm:false});
 const load=async()=>{try{setData(await api('/api/crm/vital/remarketing'));setError('');}catch(e){setError(e.message);}};
 useEffect(()=>{load();},[]);
 const rules=data?.rules||[],metrics=data?.metrics||[],chosen=rules.find(r=>r.id===selected);
 const totals=metrics.reduce((a,m)=>{for(const k of ['sent','delivered','opened','clicked','recovered','revenue','uncertain'])a[k]=(a[k]||0)+Number(m[k]||0);return a;},{});
 async function action(fn){setBusy(true);setError('');setNotice('');try{await fn();}catch(e){setError(e.message);}finally{setBusy(false);}}
 async function toggle(rule){
   if(!rule.enabled&&(!approve||selected!==rule.id)){setSelected(rule.id);setApprove(false);setNotice('Revise o texto e marque a autorização antes de ativar.');return;}
   await action(async()=>{await api('/api/crm/vital/remarketing',{method:'POST',body:JSON.stringify({action:'toggle',id:rule.id,enabled:!rule.enabled,approve})});setApprove(false);await load();setNotice('Configuração salva.');});
 }
 async function testMessage(real){
   if(!chosen)return;
   await action(async()=>{const out=await api('/api/crm/vital/remarketing/test',{method:'POST',body:JSON.stringify({id:chosen.id,destination,deliver:real})});setPreview(out);setConfirmSend(false);setNotice(real?'Teste confirmado pelo provedor.':'Prévia de simulação gerada. Nenhuma mensagem foi enviada.');});
 }
 async function refreshTemplate(){await action(async()=>{await api('/api/crm/vital/remarketing/templates',{method:'POST',body:JSON.stringify({id:chosen.template_id,action:'refresh'})});await load();setNotice('Status consultado na Meta.');});}
 function choose(id){setSelected(id);setApprove(false);setPreview(null);setConfirmSend(false);setDestination('');}
 return <section className={css.root}>
  <header className={css.hero}><div><h2>Remarketing Vital Decor</h2><p>Recuperação de compras e relacionamento por e-mail e WhatsApp.</p></div><span className={data?.mode==='live'?css.live:css.simulation}>{data?.mode==='live'?'Envios reais habilitados':'Simulação · sem envios'}</span></header>
  {error&&<p role="alert" className={css.error}>{error}</p>}{notice&&<p role="status" className={css.notice}>{notice}</p>}
  {!data?<p>Consultando configuração do remarketing…</p>:<>
   <div className={css.stats}>{[['Enviados','sent'],['Entregues','delivered'],['Abertos / lidos','opened'],['Cliques registrados','clicked'],['Pedidos recuperados','recovered'],['Receita atribuída','revenue']].map(([label,key])=><div key={key}><span>{label}</span><strong>{key==='revenue'?money.format(totals[key]||0):totals[key]||0}</strong><small>Últimos 30 dias</small></div>)}</div>
   <p className={css.note}>Receita bruta dos pedidos pagos vinculados a uma mensagem por pedido, token ou UTM; não representa causalidade. Aberturas, leituras e cliques dependem dos retornos do provedor. {totals.uncertain||0} envios aguardam reconciliação.</p>
   <div className={css.layout}><section className={css.panel}><div className={css.heading}><h3>Automações</h3><button onClick={load} disabled={busy}>Atualizar</button></div>
    {rules.map(r=>{const m=metrics.find(x=>x.automation_id===r.id)||{};return <div className={css.rule} key={r.id}><button className={css.ruleName} onClick={()=>choose(r.id)} aria-pressed={selected===r.id}><strong>{r.name}</strong><span>{r.channel==='email'?'E-mail':'WhatsApp'} · {r.category==='marketing'?'Marketing':'Utilidade'} · {m.sent||0} enviados · {m.recovered||0} recuperados</span>{r.blocked&&<small>Gatilho aguardando validação</small>}</button><button className={r.enabled?css.active:css.inactive} onClick={()=>toggle(r)} disabled={busy||!r.enabled&&r.blocked} aria-label={(r.enabled?'Desativar ':'Ativar ')+r.name}>{r.enabled?'Ativa':'Desativada'}</button></div>;})}
   </section><section className={css.panel}><h3>Texto e envio de teste</h3><label>Automação<select value={selected} onChange={e=>choose(e.target.value)}><option value="">Selecione uma automação</option>{rules.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
    {chosen&&<><p className={css.category}>{chosen.channel==='whatsapp'?'Meta: '+(statuses[chosen.copy?.status]||'Não submetido'):'Resend: '+(data.emailReady?'configurado':'aguardando configuração')}</p>
     {chosen.channel==='email'&&<strong>{chosen.copy?.subject}</strong>}
     <div className={css.copy}>{chosen.copy?.body||'Texto indisponível'}</div>
     {chosen.channel==='whatsapp'&&<button disabled={busy} onClick={refreshTemplate}>Consultar aprovação Meta</button>}
     <label className={css.check}><input type="checkbox" checked={approve} onChange={e=>setApprove(e.target.checked)}/> Revisei e aprovo este texto para ativação.</label>
     {!chosen.enabled&&<button disabled={busy||!approve||chosen.blocked} onClick={()=>toggle(chosen)}>Aprovar texto e ativar</button>}
     <label>{chosen.channel==='email'?'Meu e-mail de teste':'Meu WhatsApp de teste'}<input value={destination} onChange={e=>setDestination(e.target.value)} placeholder={chosen.channel==='email'?'voce@exemplo.com':'+55 11 99999-9999'}/></label>
     <button disabled={busy||!destination} onClick={()=>testMessage(false)}>Simular envio</button>
     {data.testSendEnabled&&<><label className={css.check}><input type="checkbox" checked={confirmSend} onChange={e=>setConfirmSend(e.target.checked)}/> Confirmo envio real somente para meu destino autorizado.</label><button disabled={busy||!destination||!confirmSend} onClick={()=>testMessage(true)}>Enviar teste real</button></>}
     {preview?.text&&<div className={css.preview}><strong>{preview.subject||'Prévia da mensagem'}</strong><pre>{preview.text}</pre>{preview.html&&<iframe title="Prévia HTML de teste" sandbox="" srcDoc={preview.html}/>}</div>}
    </>}
   </section></div>
   <section className={css.panel}><h3>Registrar consentimento</h3><p className={css.note}>Registre apenas autorizações reais e comprováveis. Não registre consentimento a partir de uma compra ou de um telefone coletado sem autorização.</p>
    <form className={css.consent} onSubmit={e=>{e.preventDefault();action(async()=>{await api('/api/crm/vital/remarketing',{method:'POST',body:JSON.stringify({action:'consent',...consent})});setConsent({...consent,destination:'',source:'',evidence:'',confirm:false});setNotice('Preferência registrada.');});}}>
     <label>Canal<select value={consent.channel} onChange={e=>setConsent({...consent,channel:e.target.value})}><option value="email">E-mail</option><option value="whatsapp">WhatsApp</option></select></label>
     <label>Finalidade<select value={consent.purpose} onChange={e=>setConsent({...consent,purpose:e.target.value})}><option value="marketing">Marketing</option><option value="utility">Avisos de compra</option></select></label>
     <label>Preferência<select value={String(consent.granted)} onChange={e=>setConsent({...consent,granted:e.target.value==='true'})}><option value="true">Autorizou</option><option value="false">Revogou</option></select></label>
     <label>Contato<input required value={consent.destination} onChange={e=>setConsent({...consent,destination:e.target.value})}/></label>
     <label>Origem<input required maxLength={100} value={consent.source} onChange={e=>setConsent({...consent,source:e.target.value})} placeholder="Ex.: formulário opt-in"/></label>
     <label>Referência da evidência<input required maxLength={300} value={consent.evidence} onChange={e=>setConsent({...consent,evidence:e.target.value})} placeholder="Referência, sem dados sensíveis"/></label>
     <label className={css.check}><input type="checkbox" checked={consent.confirm} onChange={e=>setConsent({...consent,confirm:e.target.checked})}/> Confirmo a autorização ou revogação registrada.</label>
     <button disabled={busy||!consent.confirm} type="submit">Salvar preferência</button>
    </form>
   </section>
  </>}
 </section>;
}
