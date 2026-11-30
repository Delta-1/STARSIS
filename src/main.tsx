import React,{useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App';
import Login from './Login';
import {EmployeeApp} from './SupportBoard';
import {BoardReminders} from './Whiteboard';
import {json,hasToken,setToken,clearMedia} from './api';
import './styles.css';
import './messenger.css';
import './mobile.css';
import './onboarding.css';
export default function Root(){
 const [user,setUser]=useState<any>(null),[checking,setChecking]=useState(hasToken()),[trialEnded,setTrialEnded]=useState(false);
 useEffect(()=>{
  if(hasToken())json('auth/me').then(setUser).catch(()=>setToken('')).finally(()=>setChecking(false));
  const expired=()=>{setToken('');setUser(null);};
  const endTrial=()=>{clearMedia();setTrialEnded(true);};
  window.addEventListener('startsys-session-expired',expired);
  window.addEventListener('startsys-trial-ended',endTrial);
  return()=>{
   window.removeEventListener('startsys-session-expired',expired);
   window.removeEventListener('startsys-trial-ended',endTrial);
  };
 },[]);
 useEffect(()=>{
  if(!user?.trialEndsAt)return;
  const timer=setTimeout(()=>{clearMedia();setTrialEnded(true);},Math.max(0,Date.parse(user.trialEndsAt)-Date.now()));
  return()=>clearTimeout(timer);
 },[user?.trialEndsAt]);
 async function logout(){try{await json('auth/logout','POST',{});}finally{setToken('');sessionStorage.removeItem('startsys-trial');setUser(null);setTrialEnded(false);}}
 function loggedIn(value:any){setTrialEnded(false);setUser(value);}
 if(checking)return <div className="loading"><img src={`${import.meta.env.BASE_URL}starsis-compass.svg`} width="40" alt="STARSIS"/><p>Abrindo seu espaço…</p></div>;
 if(user&&(trialEnded||(user.trialEndsAt&&Date.parse(user.trialEndsAt)<=Date.now())))return (
  <main className="wa-entry starsis-onboarding">
   <header className="entry-brand"><img src={`${import.meta.env.BASE_URL}starsis-compass.svg`} alt=""/><strong>STARSIS</strong></header>
   <section className="entry-welcome entry-trial-ended">
    <h1>Seus 7 dias grátis terminaram</h1>
    <p>Seu espaço e suas conversas foram preservados. O acesso ao chat está suspenso.</p>
    <button className="btn secondary" onClick={logout}>Sair da conta</button>
   </section>
  </main>
 );
 if(!user&&(new URLSearchParams(location.search).has('invite')||new URLSearchParams(location.search).has('empresa')))return <Login onLogin={loggedIn}/>;
 return <>{user?.role==='employee'?<EmployeeApp key={user.id} user={user} onLogout={logout}/>:<App key={user?.id||'guest'} user={user} onLogin={loggedIn} onLogout={logout}/>} {user&&<BoardReminders user={user}/>}</>;
}
const updateHeight=()=>document.documentElement.style.setProperty('--app-height',`${window.visualViewport?.height||window.innerHeight}px`);
updateHeight();window.visualViewport?.addEventListener('resize',updateHeight);window.addEventListener('resize',updateHeight);
createRoot(document.getElementById('root')!).render(<Root/>);
