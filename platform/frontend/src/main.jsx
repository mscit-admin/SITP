import '@fontsource-variable/inter';
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/500.css';
import '@fontsource/ibm-plex-sans-arabic/600.css';
import '@fontsource/ibm-plex-sans-arabic/700.css';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import { ToastProvider } from './components/ui.jsx';
import { I18nProvider } from './i18n/index.jsx';
import { BrandingProvider } from './lib/branding.jsx';
import { SessionProvider } from './lib/session.jsx';
import './styles/app.css';

createRoot(document.getElementById('root')).render(
  <BrandingProvider><I18nProvider><SessionProvider><ToastProvider><BrowserRouter><App /></BrowserRouter></ToastProvider></SessionProvider></I18nProvider></BrandingProvider>,
);
