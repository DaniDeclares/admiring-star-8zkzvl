import React, {useEffect,useRef} from 'react';
import {useLocation,useNavigationType} from 'react-router-dom';
import Navbar from './Navbar';
import Footer from './Footer';
import InAppBrowserBanner from './InAppBrowserBanner.jsx';

export default function Layout({ children }) {
  const {pathname,hash}=useLocation();
  const navType=useNavigationType();
  const previousPath=useRef(pathname);
  useEffect(()=>{
    if(previousPath.current!==pathname&&!hash&&navType!=='POP'&&!pathname.startsWith('/portal'))window.scrollTo({top:0,left:0,behavior:'instant'});
    previousPath.current=pathname;
  },[pathname,hash,navType]);
  return (
    <div style={{ background: 'var(--dd-ivory, #fbf7ef)', minHeight: '100vh', color: 'var(--dd-ink, #2d2226)' }}>
      <InAppBrowserBanner />
      <Navbar />
      <main>{children}</main>
      <Footer />
    </div>
  );
}
