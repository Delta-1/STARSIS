import {randomUUID} from 'node:crypto';
import {hashPassword,newToken,tokenHash} from './auth.js';

export const isTrialAccount = account => String(account?.email || '').endsWith('@trial.startsys.invalid');
const pairingLifetime = 15 * 60 * 1000;
const trialLifetime = 7 * 24 * 60 * 60 * 1000;
export const trialHasEnded = (endsAt, now = Date.now()) => Boolean(endsAt) && Date.parse(endsAt) <= now;
export function createTrials({db,company,put,rows,start,stateFor,stop,serial,fail,onActivate = () => {}}) {
  async function accountForToken(token) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(String(token || ''))) throw fail(401,'Pareamento expirado. Gere outro QR Code.');
    const {data,error} = await db.from('startsys_sessions').select('account_id,expires_at,startsys_accounts(id,email,full_name)').eq('token_hash',tokenHash(token)).maybeSingle();
    if(error || !data || Date.parse(data.expires_at) <= Date.now() || !isTrialAccount(data.startsys_accounts)) throw fail(401,'Pareamento expirado. Gere outro QR Code.');
    const c = await company(data.account_id);
    if(!c?.settings.trial || !c.settings.trialExpiresAt || trialHasEnded(c.settings.trialExpiresAt)) throw fail(401,'Pareamento expirado. Gere outro QR Code.');
    return {account:data.startsys_accounts,company:c};
  }
  async function create() {
    const expiresAt = new Date(Date.now()+pairingLifetime).toISOString();
    const {data:account,error} = await db.from('startsys_accounts').insert({email:randomUUID()+'@trial.startsys.invalid',full_name:'Visitante',password_hash:await hashPassword(newToken())}).select().single();
    if(error) throw fail(503,'Não foi possível preparar o QR Code.');
    try {
      const {data:c,error} = await db.from('startsys_companies').insert({owner_id:account.id,name:'Meu WhatsApp',settings:{trial:true,trialExpiresAt:expiresAt,usageMode:'company',timezone:'America/Rio_Branco',autoReply:false,teamEnabled:false,workMode:'agents'}}).select().single();
      if(error) throw fail(503,'Não foi possível preparar seu espaço.');
      const n = await put(c.id,'number',{name:'WhatsApp principal',connectRequested:true,status:'disconnected'});
      start(c.id,n).catch(()=>{});
      return {account,expiresAt};
    } catch(e) {
      const c=await company(account.id).catch(()=>null);
      if(c) await db.from('startsys_companies').delete().eq('id',c.id);
      await db.from('startsys_accounts').delete().eq('id',account.id);
      throw e;
    }
  }
  async function status(token,reconnect=false) {
    const {company:c}=await accountForToken(token),numbers=await rows(c.id,'number');
    const n=numbers[0]; if(!n) throw fail(409,'Conexão temporária indisponível.');
    if(reconnect && stateFor(n.id).status!=='connected') await start(c.id,n);
    return {numberId:n.id,...stateFor(n.id),expiresAt:c.settings.trialExpiresAt};
  }
  async function assertPaired(c) {
    const [number]=await rows(c.id,'number',1);
    if(!number || stateFor(number.id).status!=='connected') {
      throw fail(409,'Conecte o WhatsApp pelo QR Code para continuar.');
    }
  }

  const accessEndsAt = async owner => (await company(owner))?.settings.trialAccessEndsAt ?? null;

  async function activate(guest,account,companyName) {
    const {company:c}=guest;
    const {trialExpiresAt,...settings}=c.settings;
    const trialAccessEndsAt=new Date(Date.now()+trialLifetime).toISOString();
    const {data,error}=await db.from('startsys_companies').update({
      owner_id:account.id,
      name:companyName||c.name,
      settings:{...settings,trial:false,trialAccessEndsAt,ownerName:account.full_name,autoReply:false,teamEnabled:true,workMode:'hybrid'},
    }).eq('id',c.id).eq('owner_id',guest.account.id).select('id').maybeSingle();
    if(error || !data) throw fail(503,'Não foi possível guardar a conexão. Tente novamente.');
    onActivate(c.id,trialAccessEndsAt);
    // The pairing token belongs to a separate account and never becomes a login token.
    await db.from('startsys_accounts').delete().eq('id',guest.account.id).eq('email',guest.account.email);
  }

  async function upgrade(token,values) {
    const initial=await accountForToken(token);
    return serial('trial-owner:'+initial.account.id,async()=>{
      const guest=await accountForToken(token);
      await assertPaired(guest.company);
      const {companyName,...accountValues}=values;
      const {data:account,error}=await db.from('startsys_accounts').insert(accountValues).select().single();
      if(error?.code==='23505') throw fail(409,'Este e-mail já está cadastrado. Entre na sua conta.');
      if(error || !account) throw fail(503,'Não foi possível criar sua conta. Tente novamente.');
      try {
        await activate(guest,account,companyName);
      } catch(e) {
        if(!(await company(account.id))) await db.from('startsys_accounts').delete().eq('id',account.id);
        else return account;
        throw e;
      }
      return account;
    });
  }
  async function removeGuest({account,company:c}) {
    for(const n of await rows(c.id,'number')) await stop(n.id);
    const removed=await db.from('startsys_companies').delete().eq('id',c.id).eq('owner_id',account.id);
    if(removed.error) throw fail(503,'Não foi possível encerrar o pareamento.');
    await db.from('startsys_accounts').delete().eq('id',account.id).eq('email',account.email);
  }
  async function discard(token) {
    const initial=await accountForToken(token);
    return serial('trial-owner:'+initial.account.id,async()=>removeGuest(await accountForToken(token)));
  }
  async function adopt(account,token) {
    if(!token) return;
    let initial;try{initial=await accountForToken(token);}catch(e){if(e.status===401)return;throw e;}
    await serial('trial-owner:'+initial.account.id,async()=>{
      const guest=await accountForToken(token);
      const [number]=await rows(guest.company.id,'number',1);
      if(await company(account.id) || !number || stateFor(number.id).status!=='connected') {
        await removeGuest(guest);
        return;
      }
      await activate(guest,account);
    });
  }
  async function cleanup() {
    const {data,error}=await db.from('startsys_companies').select('*').eq('settings->>trial','true').lt('settings->>trialExpiresAt',new Date().toISOString()).limit(100);
    if(error) return;
    for(const c of data||[]) await serial('trial-owner:'+c.owner_id,async()=>{
      const {data:a}=await db.from('startsys_accounts').select('*').eq('id',c.owner_id).maybeSingle();
      if(!isTrialAccount(a)) return;
      const current=await company(a.id);
      if(!current?.settings.trial || Date.parse(current.settings.trialExpiresAt)>=Date.now()) return;
      await removeGuest({account:a,company:current});
    });
  }

  return {create,status,accessEndsAt,upgrade,adopt,discard,cleanup};
}
