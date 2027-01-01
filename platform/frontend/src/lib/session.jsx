import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useI18n } from '../i18n/index.jsx';
import { api, setSignedOutHandler } from './api.js';

const Ctx = createContext(null);
export const useSession = () => useContext(Ctx);

export function SessionProvider({ children }) {
  const { setLang } = useI18n();
  const [state, setState] = useState({ stage: 'loading' });
  const refresh = useCallback(async () => {
    try {
      const me = await api.get('/auth/me');
      if (me.stage === 'done') setLang(me.user.language);
      setState(me);
    } catch (error) { setState({ stage: 'error', error }); }
  // setLang only writes state: the provider's identity change must not reload the session
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { refresh(); setSignedOutHandler(() => setState(s => ({ stage: 'signed_out', forgot: s.forgot, expired: true }))); }, [refresh]);
  const signOut = async () => { const r = await api.post('/auth/logout').catch(() => null); setState(s => ({ stage: 'signed_out', forgot: s.forgot, still: r?.still_present })); };
  return <Ctx.Provider value={{ ...state, refresh, signOut }}>{children}</Ctx.Provider>;
}
