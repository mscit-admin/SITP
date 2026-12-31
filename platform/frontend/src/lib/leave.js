// Asks before a page is left while something on it would be lost: links and navigation inside the platform, the back button,
// and closing or reloading the tab (there the browser asks in its own words). Signing out is not held back.
import { useContext, useEffect, useState } from 'react';
import { UNSAFE_NavigationContext as NavigationContext } from 'react-router-dom';

// → { leave, stay } while an answer is awaited, otherwise null. The router has no such question of its own outside its data
// routers, so its navigator is wrapped for as long as `active`.
export function useLeaveGuard(active) {
  const { navigator } = useContext(NavigationContext), [go, setGo] = useState(null);
  useEffect(() => {
    if (!active) return;
    const { push, replace } = navigator, here = () => window.history.pushState(window.history.state, '');
    let left = false;
    const held = fn => (...args) => setGo(() => () => fn.apply(navigator, args));
    navigator.push = held(push); navigator.replace = held(replace);
    here();                                                 // one more entry of the same page, for the back button to use up
    const back = () => { if (left) return; here(); setGo(() => () => { left = true; window.history.go(-2); }); };
    const close = e => e.preventDefault();
    window.addEventListener('popstate', back); window.addEventListener('beforeunload', close);
    return () => { navigator.push = push; navigator.replace = replace; window.removeEventListener('popstate', back); window.removeEventListener('beforeunload', close); setGo(null); };
  }, [active, navigator]);
  return go && { leave: go, stay: () => setGo(null) };
}
