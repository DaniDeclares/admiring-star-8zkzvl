import React,{useCallback,useEffect,useRef,useState} from 'react';
import { Link,NavLink,useLocation } from 'react-router-dom';
import { ChevronDown,Menu,X } from 'lucide-react';
import { supabase } from '../lib/supabaseClient.js';
import './Navbar.css';

const audiences=[
 ['Residents & households','/resident-concierge'],
 ['Property management','/services/property'],
 ['Real estate professionals','/real-estate'],
 ['Businesses','/services/business-solutions'],
 ['Government & institutions','/industries/government']
];
const serviceLinks=[['All services','/catalog'],['Service packages','/packages'],['Recurring support','/membership'],['Events & experiences','/services/events'],['Print & branding','/services/print-studio']];
const shopLinks=[['Browse merchandise','/shop'],['Custom apparel','/shop/apparel'],['Drinkware & gifts','/shop/drinkware'],['Accessories','/shop/accessories'],['Print & branding','/services/print-studio'],['Digital resources','/shop/digital']];
const companyLinks=[['About DANI','/about'],['Contact','/contact'],['Connect & join','/connect']];
export default function Navbar(){
 const [open,setOpen]=useState('');
 const [mobileOpen,setMobileOpen]=useState(false);
 const [mobileSection,setMobileSection]=useState('');
 const location=useLocation();
 const header=useRef(null),toggle=useRef(null),trigger=useRef({});
 const closeAll=useCallback(()=>{setOpen('');setMobileOpen(false);setMobileSection('')},[]);
 useEffect(()=>{setOpen('');setMobileOpen(false);setMobileSection('')},[location.pathname,location.search]);
 useEffect(()=>{
  const outside=e=>{if(!header.current?.contains(e.target))closeAll()};
  const escape=e=>{if(e.key==='Escape'){if(mobileOpen)toggle.current?.focus();else if(open)trigger.current[open]?.focus();closeAll()}};
  document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape);
  return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape)};
 },[open,mobileOpen,closeAll]);
  const [session,setSession]=useState(null);
  const [signOutBusy,setSignOutBusy]=useState(false);
  const [signOutError,setSignOutError]=useState('');
  useEffect(()=>{
    supabase.auth.getSession().then(({data})=>setSession(data.session)).catch(()=>{});
    const {data:listener}=supabase.auth.onAuthStateChange((_event,newSession)=>setSession(newSession));
    return ()=>{listener?.subscription?.unsubscribe();};
  },[]);
  const signOut=async()=>{
    if(signOutBusy)return;
    closeAll();setSignOutBusy(true);setSignOutError('');
    try {
      // Local scope is the intended current-computer logout; it avoids
      // unnecessarily revoking other devices and does not require global logout.
      const {error}=await Promise.race([
        supabase.auth.signOut({scope:'local'}),
        new Promise((_,reject)=>window.setTimeout(()=>reject(new Error('Sign-out timed out. Please retry.')),12000))
      ]);
      if(error)throw error;
      setSession(null);
      window.location.assign('/portal/login');
    } catch(e) {
      setSignOutError(e?.message||'Sign-out failed. Please retry.');
      setSignOutBusy(false);
    }
  };

 const dropdown=(key,label,links)=><div className="dd-nav-group">
   <button ref={e=>{trigger.current[key]=e}} type="button" className={'dd-top-link dd-nav-trigger '+(open===key?'is-open':'')} onClick={()=>setOpen(v=>v===key?'':key)} aria-expanded={open===key} aria-controls={'dd-nav-'+key}>{label}<ChevronDown size={14} aria-hidden="true"/></button>
   {open===key&&<div id={'dd-nav-'+key} className="dd-mega-menu">{links.map(([label,to])=><Link key={to} className="dd-mega-link" onClick={closeAll} to={to}>{label}</Link>)}</div>}
 </div>;
 const mobileGroup=(key,label,links)=><div className="dd-mobile-group">
  <button className="dd-mobile-home dd-mobile-disclosure" type="button" aria-expanded={mobileSection===key} aria-controls={'dd-mobile-'+key} onClick={()=>setMobileSection(v=>v===key?'':key)}>{label}<ChevronDown size={18} aria-hidden="true"/></button>
  {mobileSection===key&&<div id={'dd-mobile-'+key} className="dd-mobile-sublinks">{links.map(([label,to])=><Link key={to} to={to} onClick={closeAll}>{label}</Link>)}</div>}
 </div>;
 return <header className="dd-navbar-header" ref={header}>
  <div className="dd-navbar-container">
   <Link to="/" className="dd-navbar-brand-logo" onClick={closeAll} aria-label="DANI DECLARES home"><img src="/logo-script.png" alt="DANI DECLARES LLC" className="dd-primary-logo"/></Link>
   <nav className="dd-navbar-nav desktop-only" aria-label="Primary navigation">
    <NavLink end className="dd-top-link" to="/" onClick={closeAll}>Home</NavLink>
    <NavLink className="dd-top-link" to="/catalog" onClick={closeAll}>Services</NavLink>
    {dropdown('audience','Who We Serve',audiences)}
    <NavLink className="dd-top-link" to="/shop" onClick={closeAll}>Shop &amp; Merch</NavLink>
    {companyLinks.map(([label,to])=><NavLink className="dd-top-link" key={to} to={to} onClick={closeAll}>{label}</NavLink>)}

   </nav>
   <div className="dd-navbar-actions">
    {session?<><Link to="/portal" className="dd-top-link" onClick={closeAll}>Dashboard</Link><button type="button" className="dd-top-link dd-desktop-signout" onClick={signOut} disabled={signOutBusy}>{signOutBusy?'Signing out…':'Sign Out'}</button></>:<Link to="/portal/login" className="dd-top-link" onClick={closeAll}>Sign In</Link>}
    <Link to="/request-service" className="dd-project-cta" onClick={closeAll}>Request Service</Link>
    <button ref={toggle} type="button" className="dd-mobile-toggle" onClick={()=>{setOpen('');setMobileOpen(v=>!v);setMobileSection('')}} aria-label={mobileOpen?'Close menu':'Open menu'} aria-expanded={mobileOpen} aria-controls="dd-mobile-navigation">{mobileOpen?<X size={23}/>:<Menu size={23}/>}</button>
   </div>
  </div>
  {signOutError&&<p role="alert" className="dd-nav-error">{signOutError}</p>}
  {mobileOpen&&<nav id="dd-mobile-navigation" className="dd-mobile-menu" aria-label="Mobile navigation">
    <Link to="/request-service" onClick={closeAll} className="dd-mobile-project-cta">Request Service</Link>
    <NavLink end to="/" onClick={closeAll} className="dd-mobile-home">Home</NavLink>
    <NavLink to="/catalog" onClick={closeAll} className="dd-mobile-home">Services</NavLink>
    {mobileGroup('audience','Who We Serve',audiences)}
    <NavLink to="/shop" onClick={closeAll} className="dd-mobile-home">Shop &amp; Merch</NavLink>
    {mobileGroup('collections','Merchandise collections',shopLinks.slice(1))}
    {mobileGroup('more','Packages & more services',serviceLinks.slice(1))}
    {companyLinks.map(([label,to])=><NavLink key={to} to={to} onClick={closeAll} className="dd-mobile-home">{label}</NavLink>)}
    {session?<><Link to="/portal" onClick={closeAll} className="dd-mobile-home">My Dashboard</Link><button type="button" onClick={signOut} disabled={signOutBusy} className="dd-mobile-home">{signOutBusy?'Signing out…':'Sign Out'}</button></>:<Link to="/portal/login" onClick={closeAll} className="dd-mobile-home">Sign In</Link>}
  </nav>}
 </header>
}
