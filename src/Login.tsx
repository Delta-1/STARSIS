import {useEffect,useRef,useState} from 'react';
import {ArrowLeft,ArrowRight,CheckCircle2,Eye,EyeOff,LoaderCircle,LockKeyhole,QrCode,RefreshCw,Users} from 'lucide-react';
import {json,setToken} from './api';
type Row=Record<string,any>;
let creatingTrial:Promise<Row>|null=null;
async function prepareTrial(){
 const saved=sessionStorage.getItem('startsys-trial');
 if(saved){try{const value=JSON.parse(saved);await json('auth/trial/status','GET',undefined,value.token);return value;}catch{sessionStorage.removeItem('startsys-trial');}}
 if(!creatingTrial)creatingTrial=json('auth/trial','POST',{},'').then(value=>{sessionStorage.setItem('startsys-trial',JSON.stringify(value));return value;}).finally(()=>creatingTrial=null);
 return creatingTrial;
}
export default function Login({onLogin,onDemo}:{onLogin:(v:any)=>void,onDemo?:()=>void}){
 const params=new URLSearchParams(window.location.search),invite=params.get('invite')||'',code=params.get('empresa')||'';
 const [section,setSection]=useState(invite||code?'employee':'qr');
 const [mode,setMode]=useState(invite||code?'join':'login'),[busy,setBusy]=useState(false),[error,setError]=useState(''),[visible,setVisible]=useState(false),[trial,setTrial]=useState<Row|null>(()=>{try{return JSON.parse(sessionStorage.getItem('startsys-trial')||'null');}catch{return null;}}),[status,setStatus]=useState<Row>({}),[companyName,setCompanyName]=useState('');
 const [paired,setPaired]=useState(false);
 const dialog=useRef<HTMLDialogElement>(null);
 const alive=useRef(true);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 useEffect(()=>{if(paired && !dialog.current?.open)dialog.current?.showModal();},[paired]);

 function resetPairing(message:string){
  sessionStorage.removeItem('startsys-trial');
  setTrial(null);
  setStatus({});
  setPaired(false);
  setMode('login');
  setSection('qr');
  setError(message);
 }
 async function begin(){setBusy(true);setError('');try{const value=await prepareTrial();if(alive.current)setTrial(value);}catch(e:any){if(alive.current)setError(e.message);}finally{if(alive.current)setBusy(false);}}
 useEffect(()=>{if(section==='qr'&&!trial)begin();},[section,trial?.token]);
 useEffect(()=>{
  if(!trial||(section!=='qr'&&!paired))return;
  let active=true,timer:ReturnType<typeof setTimeout>;
  const poll=async()=>{
   try{
    const value=await json('auth/trial/status','GET',undefined,trial.token);
    if(!active)return;
    setStatus(value);
    if(value.status==='connected'&&!paired){
     setError('');
     setMode('register');
     setPaired(true);
    }
   }catch(e:any){
    if(!active)return;
    if(e.status===401){resetPairing(e.message);return;}
    if(!paired)setError(e.message);
   }
   if(active)timer=setTimeout(poll,2200);
  };
  poll();
  return()=>{active=false;clearTimeout(timer);};
 },[trial?.token,section,paired]);
 useEffect(()=>{if(invite)json('auth/invite','POST',{invite},'').then(v=>setCompanyName(v.companyName)).catch(e=>setError(e.message));},[invite]);
 function account(next:string){setMode(next);setSection(next==='employee'||next==='join'?'employee':'account');setError('');}
 async function submit(e:React.FormEvent<HTMLFormElement>){e.preventDefault();const values=Object.fromEntries(new FormData(e.currentTarget));
  if(['register','join'].includes(mode)&&values.password!==values.confirm){setError('As senhas precisam ser iguais.');return;}
  setBusy(true);setError('');try{
   const result=await json(`auth/${mode==='join'?'employee/register':mode}`,'POST',{...values,...(mode==='join'&&invite?{invite}:{}),...(['register','login'].includes(mode)&&trial?{trialToken:trial.token}:{})},'');
   if(['join','employee'].includes(mode)&&trial)await json('auth/trial/discard','POST',{},trial.token).catch(()=>{});
   setToken(result.token,values.remember==='on');sessionStorage.removeItem('startsys-trial');
   if(invite||code){const url=new URL(window.location.href);url.searchParams.delete('invite');url.searchParams.delete('empresa');history.replaceState(null,'',url);}
   onLogin(result.user);
  }catch(e:any){if(mode==='register'&&e.status===401)resetPairing(e.message);else setError(e.message);}finally{setBusy(false);}
 }
 const accountForm=(
   <div className="entry-account">
    {paired?<><div className="entry-linked"><CheckCircle2 size={18}/> WhatsApp conectado</div>
     <h1 id="welcome-heading">{mode==='register'?'Boas-vindas ao STARSIS':'Entre na sua conta'}</h1>
     <p>{mode==='register'?'Crie sua conta para abrir o chat e começar seus 7 dias grátis.':'Use o e-mail e a senha do seu cadastro.'}</p>
    </>:<>
     <button className="text-btn" type="button" onClick={()=>{setSection('qr');setError('');}}><ArrowLeft size={16}/> Voltar ao QR Code</button>
     <h1>{mode==='join'?companyName?`Entre na equipe ${companyName}`:'Criar meu acesso de atendente':mode==='employee'?'Acessar minha equipe':'Entre na sua conta'}</h1>
     <p>{mode==='join'?'Crie sua senha individual para entrar no atendimento da empresa.':mode==='employee'?'Use o código da empresa e sua senha individual.':'Use o e-mail e a senha do seu cadastro.'}</p>
     {section==='employee'&&<div className="auth-tabs">{[['employee','Já tenho acesso'],['join','Criar acesso']].map(([id,name])=><button key={id} className={mode===id?'active':''} onClick={()=>{setMode(id);setError('');}}>{name}</button>)}</div>}
    </>}
    <form className="login-form" onSubmit={submit}>
     {['register','join'].includes(mode)&&<label className="field"><span>Nome completo</span><input name="name" required minLength={2} maxLength={120} autoComplete="name" placeholder="Seu nome"/></label>}
     {mode==='register'&&<label className="field"><span>Nome da empresa</span><input name="companyName" required minLength={2} maxLength={120} placeholder="Sua empresa"/></label>}
     {section==='employee'?(!invite||mode==='employee')&&<label className="field"><span>Código da empresa</span><input name="companyCode" inputMode="numeric" pattern="[0-9]{4}" minLength={4} maxLength={4} required defaultValue={code} placeholder="4 dígitos"/></label>:<label className="field"><span>E-mail</span><input name="email" type="email" required maxLength={254} autoComplete="email" placeholder="voce@empresa.com"/></label>}
     <label className="field"><span>{mode==='join'||mode==='register'?'Crie sua senha':'Senha'}</span><span className="password-field"><input name="password" type={visible?'text':'password'} minLength={10} maxLength={200} required autoComplete={['join','register'].includes(mode)?'new-password':'current-password'} placeholder="10 ou mais caracteres"/><button type="button" className="icon-btn" aria-label={visible?'Ocultar senha':'Mostrar senha'} onClick={()=>setVisible(!visible)}>{visible?<EyeOff size={17}/>:<Eye size={17}/>}</button></span></label>
     {['register','join'].includes(mode)&&<label className="field"><span>Confirme sua senha</span><input type={visible?'text':'password'} name="confirm" minLength={10} maxLength={200} required autoComplete="new-password"/></label>}
     <label className="check-field"><input name="remember" type="checkbox" defaultChecked/> Manter conectado neste aparelho</label>
     {error&&<p className="auth-error" role="alert">{error}</p>}
     <button className="btn primary full" disabled={busy}>{busy?<LoaderCircle size={18} className="spin"/>:mode==='join'?'Criar acesso e começar a trabalhar':mode==='register'?'Criar conta e iniciar teste':'Entrar'}<ArrowRight size={16}/></button>
    </form>
    {paired&&<button className="text-btn entry-switch" type="button" disabled={busy} onClick={()=>{setMode(mode==='register'?'login':'register');setError('');}}>{mode==='register'?'Já tenho conta':'Criar minha conta'}</button>}
   </div>
 );
 return <div className="wa-entry starsis-onboarding">
  <header className="entry-brand"><img src={`${import.meta.env.BASE_URL}starsis-compass.svg`} alt=""/><strong>STARSIS</strong></header>
  <main className="entry-card">
   {section==='qr'?<>
    <div className="entry-instructions">
     <h1>Conecte seu WhatsApp</h1>
     <ol>
      <li><b>1</b><span>Abra o <strong>WhatsApp</strong> no celular.</span></li>
      <li><b>2</b><span>No menu ou nas configurações, escolha <strong>Aparelhos conectados</strong>.</span></li>
      <li><b>3</b><span>Toque em <strong>Conectar um aparelho</strong> e leia o QR Code.</span></li>
     </ol>
     <div className="entry-test-note"><CheckCircle2 size={17}/><span>7 dias grátis a partir da criação da conta.</span></div>
    </div>
    <div className="entry-qr-side">
     <div className="entry-qr">{!paired&&status.qr?<img src={status.qr} alt="QR Code para conectar seu WhatsApp"/>:
      <div>{paired?<CheckCircle2 size={40}/>:busy||status.status==='connecting'?<LoaderCircle size={35} className="spin"/>:<QrCode size={48}/>}
       <span>{paired?'WhatsApp conectado':busy?'Preparando seu QR Code…':status.lastError||'Preparando QR Code…'}</span>
      </div>}
     </div>
     {!paired&&<><span className="entry-qr-caption">Leia com a câmera do WhatsApp</span>
      <button className="text-btn" disabled={busy} onClick={async()=>{
       if(!trial){begin();return;}
       setBusy(true);setError('');
       try{setStatus(await json('auth/trial/reconnect','POST',{},trial.token));}
       catch(e:any){if(e.status===401)resetPairing(e.message);else setError(e.message);}
       finally{setBusy(false);}
      }}><RefreshCw size={14}/> Atualizar QR Code</button>
     </>}
    </div>
    {!paired&&error&&<p className="entry-error auth-error" role="alert">{error}</p>}
   </>:!paired&&accountForm}
  </main>
  {!paired&&<div className="entry-bottom"><button onClick={()=>account('login')}>Já tenho conta</button><button onClick={()=>account('employee')}><Users size={15}/> Sou atendente · código ou convite</button>{onDemo&&<button onClick={onDemo}>Conhecer a demonstração</button>}</div>}
  <footer className="entry-security"><LockKeyhole size={13}/><span>O QR Code conecta o WhatsApp ao seu espaço no STARSIS.</span></footer>
  {paired&&<dialog ref={dialog} className="entry-welcome" aria-labelledby="welcome-heading" onCancel={event=>event.preventDefault()}>{accountForm}</dialog>}
 </div>;
}
