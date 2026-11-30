import {randomBytes,createHash,scrypt as rawScrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
const scrypt=promisify(rawScrypt);
const isTrial=a=>String(a?.email||'').endsWith('@trial.startsys.invalid');
export const tokenHash=t=>createHash('sha256').update(t).digest('hex');
export const newToken=()=>randomBytes(32).toString('base64url');
export async function hashPassword(password){if(typeof password!=='string'||password.length<10||password.length>200)throw Error('Use uma senha de 10 a 200 caracteres.');const salt=randomBytes(16).toString('hex'),derived=await scrypt(password,salt,64);return `${salt}:${Buffer.from(derived).toString('hex')}`;}
export async function verifyPassword(password,encoded){if(typeof password!=='string'||password.length>200||!encoded)return false;const [salt,hash]=encoded.split(':');const key=Buffer.from(await scrypt(password,salt,64)),stored=Buffer.from(hash,'hex');return key.length===stored.length&&timingSafeEqual(key,stored);}
export function installAuth(app,db,options={}){const attempts=new Map();setInterval(()=>{const cutoff=Date.now()-900000;for(const [k,v]of attempts)if(v.since<cutoff)attempts.delete(k);},60000).unref();
const limit=(req,res,next)=>{const key=String(req.ip||'unknown'),now=Date.now();let v=attempts.get(key);if(!v||now-v.since>900000)v={since:now,count:0};v.count++;attempts.set(key,v);if(v.count>20)return res.status(429).json({error:'Muitas tentativas. Aguarde 15 minutos e tente novamente.'});next();};
async function describe(account,member) {
  const trialEndsAt = options.trial && !isTrial(account)
    ? await options.trial.accessEndsAt(member?.company.owner_id ?? account.id)
    : null;
  if(member) return {id:member.employee.id,name:member.employee.name,role:'employee',companyId:member.company.id,companyName:member.company.name,companyCode:await options.team.codeFor(member.company.id),trialEndsAt};
  return {id:account.id,name:account.full_name,email:account.email,role:isTrial(account)?'trial':'owner',trialEndsAt};
}
async function issue(account,request,expiresAt) {
  const member=options.team && !isTrial(account) ? await options.team.identify(account) : null;
  const user=await describe(account,member);
  const token=newToken();
  const {error}=await db.from('startsys_sessions').insert({token_hash:tokenHash(token),account_id:account.id,expires_at:expiresAt||new Date(Date.now()+30*86400000).toISOString()});
  if(error) throw Object.assign(Error('Não foi possível abrir sua sessão.'),{status:503});
  if(request){const attempt=attempts.get(String(request.ip||'unknown'));if(attempt)attempt.count=Math.max(0,attempt.count-1);}
  return {token,user};
}
if(options.trial){
const trialAttempts=new Map();const trialLimit=(req,res,next)=>{const now=Date.now(),key=String(req.ip),old=trialAttempts.get(key);for(const [ip,v] of trialAttempts)if(now-v.since>900000)trialAttempts.delete(ip);const v=old&&now-old.since<900000?old:{since:now,count:0};v.count++;trialAttempts.set(key,v);if(v.count>3)return res.status(429).json({error:'Você já solicitou três QR Codes. Retome o QR aberto ou aguarde 15 minutos.'});next();};
app.post('/auth/trial',limit,trialLimit,async(req,res)=>{const result=await options.trial.create();res.json({...await issue(result.account,req,result.expiresAt),expiresAt:result.expiresAt});});
app.get('/auth/trial/status',async(req,res)=>res.json(await options.trial.status(String(req.get('authorization')||'').replace(/^Bearer /,''))));
app.post('/auth/trial/reconnect',limit,async(req,res)=>res.json(await options.trial.status(String(req.get('authorization')||'').replace(/^Bearer /,''),true)));
app.post('/auth/trial/discard',async(req,res)=>{await options.trial.discard(String(req.get('authorization')||'').replace(/^Bearer /,''));res.json({ok:true});});
}
if(options.team){
app.post('/auth/invite',limit,async(req,res)=>res.json(await options.team.inviteInfo(req.body)));
app.post('/auth/employee/register',limit,async(req,res)=>res.json(await issue(await options.team.enroll(req.body),req)));
}
app.post('/auth/register',limit,async(req,res)=>{const email=String(req.body.email||'').trim().toLowerCase(),name=String(req.body.name||'').trim();if(email.endsWith('.startsys.invalid')||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||name.length<2||name.length>120)throw Object.assign(Error('Informe seu nome e um e-mail válido.'),{status:400});let passwordHash;try{passwordHash=await hashPassword(req.body.password);}catch(e){throw Object.assign(e,{status:400});}if(options.trial){if(!req.body.trialToken)throw Object.assign(Error('Conecte o WhatsApp pelo QR Code para criar sua conta.'),{status:409});const account=await options.trial.upgrade(String(req.body.trialToken),{email,full_name:name,password_hash:passwordHash,companyName:String(req.body.companyName||'Minha empresa').trim().slice(0,120)});return res.json(await issue(account,req));}const {data,error}=await db.from('startsys_accounts').insert({email,full_name:name,password_hash:passwordHash}).select().single();if(error)throw Object.assign(Error('Não foi possível criar a conta. Se este e-mail já está cadastrado, entre na sua conta.'),{status:409});res.json(await issue(data,req));});
app.post('/auth/login',limit,async(req,res)=>{const email=String(req.body.email||'').trim().toLowerCase();const {data,error}=await db.from('startsys_accounts').select('*').eq('email',email).maybeSingle();const valid=await verifyPassword(req.body.password,data?.password_hash||'a6907f2ee639112a:9f'.repeat(1));if(error||!data||!valid||isTrial(data))throw Object.assign(Error('E-mail ou senha incorretos.'),{status:401});if(req.body.trialToken&&options.trial)await options.trial.adopt(data,String(req.body.trialToken));res.json(await issue(data,req));});
if(options.team)app.post('/auth/employee',limit,async(req,res)=>res.json(await issue(await options.team.login(req.body),req)));
app.use(async(req,res,next)=>{const token=String(req.get('authorization')||'').replace(/^Bearer /,'');if(!/^[A-Za-z0-9_-]{43}$/.test(token))return res.status(401).json({error:'Entre na sua conta STARSIS.'});const {data,error}=await db.from('startsys_sessions').select('account_id,expires_at,startsys_accounts(id,email,full_name)').eq('token_hash',tokenHash(token)).maybeSingle();if(error||!data?.startsys_accounts||Date.parse(data.expires_at)<=Date.now())return res.status(401).json({error:'Sua sessão expirou. Entre novamente.'});req.owner=data.account_id;req.account=data.startsys_accounts;if(isTrial(req.account))return res.status(401).json({error:'Crie uma conta para acessar o chat.'});if(options.team){const member=await options.team.identify(req.account);if(member){req.employee=member.employee;req.employeeCompany=member.company;req.owner=member.company.owner_id;}}req.sessionHash=tokenHash(token);next();});
app.get('/auth/me',async(req,res)=>res.json(await describe(req.account,req.employee?{employee:req.employee,company:req.employeeCompany}:null)));
app.post('/auth/logout',async(req,res)=>{const {error}=await db.from('startsys_sessions').delete().eq('token_hash',req.sessionHash).eq('account_id',req.account.id);if(error)throw Object.assign(Error('Não foi possível encerrar sua sessão no servidor.'),{status:503});res.json({ok:true});});
if(options.trial)app.use(async(req,res,next)=>{
  const endsAt=req.employeeCompany
    ? req.employeeCompany.settings.trialAccessEndsAt
    : await options.trial.accessEndsAt(req.owner);
  if(endsAt && Date.parse(endsAt)<=Date.now()){
    return res.status(403).json({error:'Seus sete dias grátis terminaram.',code:'TRIAL_ENDED'});
  }
  next();
});
app.post('/auth/password',async(req,res)=>{if(req.employee)throw Object.assign(Error('Use a troca de senha do funcionário.'),{status:403});const {data}=await db.from('startsys_accounts').select('*').eq('id',req.owner).single();if(!await verifyPassword(req.body.current,data.password_hash))throw Object.assign(Error('Senha atual incorreta.'),{status:400});let hash;try{hash=await hashPassword(req.body.password);}catch(e){throw Object.assign(e,{status:400});}const {error}=await db.from('startsys_accounts').update({password_hash:hash}).eq('id',req.owner);if(error)throw Object.assign(Error('Não foi possível alterar a senha.'),{status:503});await db.from('startsys_sessions').delete().eq('account_id',req.owner).neq('token_hash',req.sessionHash);res.json({ok:true});});
}
