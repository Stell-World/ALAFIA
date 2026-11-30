import { useCallback, useEffect, useState } from 'react';
import {
  Activity, ArrowDownToLine, ArrowRight, Bell, CalendarDays, Check, CheckCircle2,
  ChevronDown, ClipboardList, FileText, Heart, Home as HomeIcon, Leaf, LogOut, Menu,
  MessageCircle, Plus, Search, Settings, ShieldCheck, Stethoscope, Trash2,
  Upload, UserRound, Wallet, X
} from 'lucide-react';
import './App.css';

const API_ORIGIN = import.meta.env.VITE_ALAFIA_API_URL;
const API_CONFIG_ERROR = import.meta.env.PROD && !API_ORIGIN;
const API = (API_ORIGIN || 'http://localhost:3000').replace(/\/$/, '');
const NAV = [
  ['home', 'Accueil', HomeIcon], ['assistant', 'Assistant santé', MessageCircle],
  ['followup', 'Mon suivi', Activity], ['appointments', 'Rendez-vous', CalendarDays],
  ['reminders', 'Rappels', Bell], ['professionals', 'Professionnels', Stethoscope],
  ['subscription', 'Mon offre', Wallet], ['account', 'Mon compte', Settings]
];
const EMPTY = { measurements: [], medications: [], pregnancy: null, appointments: [], reminders: [], notifications: [], conversations: [], documents: [], profile: null, preferences: null, subscription: null };
const date = (value) => value ? new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium' }).format(new Date(value)) : '—';
const dateTime = (value) => value ? new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '—';
const localDateTime = () => { const d = new Date(Date.now() - new Date().getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };
const TODAY = new Date();

async function api(path, options = {}) {
  const { body, headers = {}, ...rest } = options;
  const requestHeaders = new Headers(headers);
  let requestBody = body;
  if (body !== undefined && !(body instanceof FormData)) {
    requestHeaders.set('Content-Type', 'application/json');
    requestBody = JSON.stringify(body);
  }
  let response;
  try { response = await fetch(API + path, { credentials: 'include', ...rest, headers: requestHeaders, body: requestBody }); }
  catch { throw new Error('Impossible de joindre le serveur. Vérifiez que le backend est démarré.'); }
  if (response.status === 204) return null;
  const type = response.headers.get('content-type') || '';
  const result = type.includes('application/json') ? await response.json() : null;
  if (!response.ok) throw new Error(result?.error?.message || result?.error || result?.message || 'Une erreur est survenue.');
  return result;
}

async function download(path, filename) {
  const response = await fetch(API + path, { credentials: 'include' });
  if (!response.ok) { const result = await response.json().catch(() => null); throw new Error(result?.error?.message || result?.error || 'Téléchargement impossible.'); }
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a'); link.href = url; link.download = filename; link.click(); URL.revokeObjectURL(url);
}

function Field({ label, hint, children }) { return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>; }
function Panel({ title, subtitle, action, children, className = '' }) { return <section className={'panel ' + className}><div className="panel-heading"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>{action}</div>{children}</section>; }
function PageHeading({ title, description, action }) { return <div className="page-heading"><div><span className="eyebrow">SANTÉ+ · VOTRE ESPACE</span><h1>{title}</h1><p>{description}</p></div>{action}</div>; }
function Empty({ children }) { return <div className="empty">✧ &nbsp;{children}</div>; }
function Pill({ children, success }) { return <span className={'pill ' + (success ? 'pill-success' : '')}>{children}</span>; }

function Auth({ onLogin }) {
  const [mode, setMode] = useState(() => new URLSearchParams(window.location.search).has('resetToken') || new URLSearchParams(window.location.search).has('token') ? 'reset' : 'login'); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    const values = Object.fromEntries(new FormData(event.currentTarget).entries());
    try {
      if (mode === 'reset') {
        const token = values.token || new URLSearchParams(window.location.search).get('resetToken') || new URLSearchParams(window.location.search).get('token');
        await api('/api/auth/reset-password', { method: 'POST', body: { token, password: values.password } });
        setMode('login'); setNotice('Mot de passe modifié. Vous pouvez vous connecter.'); return;
      }
      if (mode === 'register') await api('/api/auth/register', { method: 'POST', body: { role: 'PATIENT', firstName: values.firstName, lastName: values.lastName, email: values.email, phone: values.phone, password: values.password } });
      else await api('/api/auth/login', { method: 'POST', body: { email: values.email, password: values.password } });
      onLogin((await api('/api/auth/me')).user);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function forgot() {
    const email = document.querySelector('#auth-email')?.value;
    if (!email) { setError('Saisissez votre adresse e-mail.'); return; }
    try { const result = await api('/api/auth/forgot-password', { method: 'POST', body: { email } }); setNotice(result.message + (import.meta.env.DEV ? ' En local, le jeton apparaît dans le terminal du backend.' : '')); setMode('reset'); setError(''); }
    catch (e) { setError(e.message); }
  }
  return <main className="auth-shell"><section className="auth-visual"><div className="brand brand-large"><span className="brand-mark"><Leaf size={24} /></span>Alafia<span className="brand-plus">+</span></div><div><span className="eyebrow light">SANTÉ · BIEN-ÊTRE · ACCOMPAGNEMENT</span><h1>Votre santé mérite une attention sereine.</h1><p>Un espace simple pour suivre vos informations et poser vos questions de santé générale.</p><div className="auth-points"><span><ShieldCheck size={17} /> Vos données restent privées</span><span><Heart size={17} /> Un accompagnement bienveillant</span></div></div><small className="auth-disclaimer">Alafia fournit des informations générales et ne remplace pas un professionnel de santé.</small></section>
    <section className="auth-card"><div className="demo-warning" role="note">Version de démonstration : saisissez uniquement des données fictives. Les paiements et notifications sont simulés.</div><span className="eyebrow">VOTRE ESPACE SANTÉ</span><h2>{mode === 'login' ? 'Bon retour' : mode === 'register' ? 'Créer un compte' : 'Réinitialiser le mot de passe'}</h2><p>{mode === 'login' ? 'Connectez-vous pour retrouver votre suivi.' : mode === 'register' ? 'Inscrivez-vous gratuitement en quelques instants.' : 'Saisissez le jeton reçu et choisissez un nouveau mot de passe.'}</p>{error && <div className="alert alert-error">{error}</div>}{notice && <div className="alert alert-success">{notice}</div>}
      <form onSubmit={submit} className="form-stack">{mode === 'register' && <div className="form-grid"><Field label="Prénom"><input name="firstName" autoComplete="given-name" maxLength="80" required /></Field><Field label="Nom"><input name="lastName" autoComplete="family-name" maxLength="80" required /></Field></div>}{mode !== 'reset' && <Field label="Adresse e-mail"><input id="auth-email" name="email" type="email" autoComplete="email" required /></Field>}{mode === 'reset' && <Field label="Jeton de réinitialisation"><input name="token" autoComplete="one-time-code" defaultValue={new URLSearchParams(window.location.search).get('resetToken') || new URLSearchParams(window.location.search).get('token') || ''} minLength="32" maxLength="128" required /></Field>}{mode === 'register' && <Field label="Téléphone"><input name="phone" type="tel" placeholder="+221 77 000 00 00" autoComplete="tel" required /></Field>}<Field label={mode === 'reset' ? 'Nouveau mot de passe' : 'Mot de passe'}><input name="password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength="12" maxLength="72" required /></Field>{mode === 'login' && <button type="button" className="text-button forgot-link" onClick={forgot}>Mot de passe oublié ?</button>}<button className="button button-primary button-wide" disabled={busy}>{busy ? 'Traitement…' : mode === 'login' ? 'Se connecter' : mode === 'register' ? 'Créer mon compte' : 'Enregistrer le nouveau mot de passe'}<ArrowRight size={17} /></button></form>
      <div className="auth-switch">{mode === 'login' ? 'Vous n’avez pas encore de compte ?' : mode === 'register' ? 'Vous avez déjà un compte ?' : 'Vous avez retrouvé votre mot de passe ?'} <button className="text-button" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); setNotice(''); }}>{mode === 'login' ? 'Inscrivez-vous' : 'Se connecter'}</button></div><small className="auth-footnote">Les informations de santé sont enregistrées uniquement dans le cadre des services que vous choisissez.</small>
    </section></main>;
}

export default function App() {
  const [user, setUser] = useState(null); const [checking, setChecking] = useState(!API_CONFIG_ERROR); const [page, setPage] = useState('home');
  const [data, setData] = useState(EMPTY); const [error, setError] = useState(''); const [toast, setToast] = useState(''); const [busy, setBusy] = useState(false); const [mobileNav, setMobileNav] = useState(false);
  const [chat, setChat] = useState([{ role: 'assistant', content: 'Bonjour ! Je suis votre assistant d’information générale. Quelle question santé souhaitez-vous poser ?' }]); const [conversationId, setConversationId] = useState(null);
  const [professionals, setProfessionals] = useState([]); const [professionalRequest, setProfessionalRequest] = useState(null);
  const refresh = useCallback(async () => {
    const endpoints = [['measurements','/api/patients/me/measurements?limit=25'],['medications','/api/patients/me/medications'],['pregnancy','/api/patients/me/pregnancy'],['appointments','/api/patients/me/appointments'],['reminders','/api/patients/me/reminders?limit=30'],['notifications','/api/notifications?limit=20'],['conversations','/api/conversations'],['profile','/api/patients/me/health-profile'],['preferences','/api/patients/me/notification-preferences'],['subscription','/api/subscriptions/me'],['documents','/api/patients/me/documents?limit=30'],['professionalRequest','/api/professionals/me']];
    const results = await Promise.allSettled(endpoints.map(([, url]) => api(url)));
    setData((current) => { const next = { ...current }; results.forEach((result, i) => { if (result.status !== 'fulfilled') return; const key = endpoints[i][0]; const r = result.value;
      if (key === 'measurements') next.measurements = r.measurements || []; else if (key === 'medications') next.medications = r.medications || []; else if (key === 'pregnancy') next.pregnancy = r.pregnancy || null; else if (key === 'appointments') next.appointments = r.appointments || []; else if (key === 'reminders') next.reminders = r.reminders || []; else if (key === 'notifications') next.notifications = r.notifications || []; else if (key === 'conversations') next.conversations = r.conversations || []; else if (key === 'profile') next.profile = r.healthProfile || null; else if (key === 'preferences') next.preferences = r.preferences || null; else if (key === 'subscription') next.subscription = r.subscription || null; else if (key === 'documents') next.documents = r.documents || [];
    }); return next; });
    const professional = results[endpoints.findIndex(([key]) => key === 'professionalRequest')];
    if (professional?.status === 'fulfilled') setProfessionalRequest(professional.value.request || null);
  }, []);
  useEffect(() => {
    if (API_CONFIG_ERROR) return;
    let active = true;
    api('/api/auth/me').then(async (r) => {
      if (!active) return;
      setUser(r.user);
      await refresh();
    }).catch(() => {}).finally(() => { if (active) setChecking(false); });
    return () => { active = false; };
  }, [refresh]);
  async function act(work, message) { setError(''); setBusy(true); try { await work(); if (message) setToast(message); await refresh(); return true; } catch (e) { setError(e.message); return false; } finally { setBusy(false); } }
  async function onLogin(nextUser) { setUser(nextUser); await refresh(); }
  async function logout() { try { await api('/api/auth/logout', { method: 'POST' }); } finally { setUser(null); setData(EMPTY); } }
  function go(id) { setPage(id); setError(''); setMobileNav(false); }
  if (checking) return <div className="loading-screen"><span className="spinner" /> Chargement de votre espace…</div>;
  if (API_CONFIG_ERROR) return <main className="config-error"><div className="brand"><span className="brand-mark"><Leaf size={20} /></span>Alafia<span className="brand-plus">+</span></div><h1>Configuration requise</h1><p>Ajoutez la variable <code>VITE_ALAFIA_API_URL</code> à l’environnement de build avec l’URL HTTPS du backend, puis reconstruisez le site.</p></main>;
  if (!user) return <Auth onLogin={onLogin} />;
  const unread = data.notifications.filter((n) => !n.readAt && n.status !== 'READ').length; const title = NAV.find(([id]) => id === page)?.[1] || 'Accueil';
  return <div className="app-layout"><aside className={'sidebar ' + (mobileNav ? 'sidebar-open' : '')}><div className="brand"><span className="brand-mark"><Leaf size={20} /></span>Alafia<span className="brand-plus">+</span></div><div className="sidebar-caption">ESPACE PATIENT</div><nav>{NAV.map(([id, label, Icon]) => <button key={id} className={'nav-item ' + (page === id ? 'active' : '')} onClick={() => go(id)}><Icon size={18} /><span>{label}</span>{id === 'reminders' && unread > 0 && <b className="nav-badge">{unread}</b>}</button>)}</nav><div className="sidebar-bottom"><div className="privacy-note"><ShieldCheck size={17} />Vos informations de santé sont privées.</div><button className="nav-item" onClick={logout}><LogOut size={17} />Déconnexion</button><small className="sidebar-version">SANTÉ+ · Démonstration</small></div></aside>{mobileNav && <button className="nav-backdrop" aria-label="Fermer le menu" onClick={() => setMobileNav(false)} />}
    <div className="main-column"><header className="topbar"><button className="icon-button mobile-menu" onClick={() => setMobileNav(!mobileNav)} aria-label="Menu"><Menu size={21} /></button><div className="breadcrumb">Mon espace <span>/</span> <b>{title}</b></div><div className="topbar-actions"><button className="top-icon" aria-label="Notifications" onClick={() => go('reminders')}><Bell size={19} />{unread > 0 && <i />}</button><button className="account-chip" onClick={() => go('account')}><span className="avatar">{user.firstName?.[0] || 'A'}</span><span className="account-name">{user.firstName || 'Mon compte'}</span><ChevronDown size={14} /></button></div></header>
      <main className="page-content"><div className="demo-warning" role="note">Version de démonstration : utilisez uniquement des données fictives. Paiements et notifications externes simulés.</div>{error && <div className="alert alert-error global-alert" role="alert"><span>{error}</span><button onClick={() => setError('')} aria-label="Fermer"><X size={16} /></button></div>}
        {page === 'home' && <Home user={user} data={data} go={go} />}
        {page === 'assistant' && <Assistant chat={chat} setChat={setChat} conversationId={conversationId} setConversationId={setConversationId} conversations={data.conversations} refresh={refresh} setError={setError} />}
        {page === 'followup' && <Followup data={data} act={act} busy={busy} />}
        {page === 'appointments' && <Appointments items={data.appointments} act={act} busy={busy} />}
        {page === 'reminders' && <Reminders data={data} act={act} busy={busy} />}
        {page === 'professionals' && <Professionals act={act} busy={busy} results={professionals} setResults={setProfessionals} request={professionalRequest} setRequest={setProfessionalRequest} />}
        {page === 'subscription' && <Subscription subscription={data.subscription} act={act} busy={busy} />}
        {page === 'account' && <Account user={user} data={data} act={act} busy={busy} deleted={() => { setUser(null); setData(EMPTY); }} />}
      </main><footer className="page-footer"><span>© {TODAY.getFullYear()} Alafia Santé+</span><span>Les informations affichées ne constituent pas un diagnostic médical.</span></footer></div>{toast && <div key={toast} className="toast" role="status" onAnimationEnd={(event) => { if (event.animationName === 'toast-dismiss') setToast(''); }}><CheckCircle2 size={18} />{toast}</div>}</div>;
}

function Home({ user, data, go }) {
  const next = data.appointments.find((item) => new Date(item.startsAt) > TODAY); const latest = data.measurements[0];
  return <><PageHeading title={'Bonjour ' + (user.firstName || '')} description="Retrouvez vos informations et les prochaines étapes de votre suivi." action={<span className="date-chip"><CalendarDays size={16} />{new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full' }).format(TODAY)}</span>} />
    <div className="welcome-banner"><div><span className="welcome-label">PRENDRE SOIN DE SOI, UN JOUR À LA FOIS</span><h2>Comment vous sentez-vous aujourd’hui ?</h2><p>Posez une question générale ou mettez à jour votre suivi.</p><button className="button button-light" onClick={() => go('assistant')}>Parler à l’assistant <ArrowRight size={17} /></button></div><div className="welcome-art"><Heart size={48} /></div></div>
    <div className="section-row"><div><span className="eyebrow">VUE D’ENSEMBLE</span><h2>Mon suivi</h2></div><button className="text-button" onClick={() => go('followup')}>Voir le suivi <ArrowRight size={15} /></button></div>
    <div className="stat-grid"><Stat icon={Activity} label="Mesures enregistrées" value={data.measurements.length} note={latest ? 'Dernière : ' + date(latest.measuredAt) : 'Aucune mesure'} tone="mint" /><Stat icon={ClipboardList} label="Médicaments suivis" value={data.medications.length} note="Saisis par vos soins" tone="lavender" /><Stat icon={Bell} label="Rappels à venir" value={data.reminders.filter((r) => r.status === 'SCHEDULED').length} note="Notifications plateforme" tone="peach" /><Stat icon={Wallet} label="Mon offre" value={data.subscription?.status === 'ACTIVE' ? 'Standard' : 'Free'} note={data.subscription?.status === 'ACTIVE' ? 'Offre active' : 'Accès essentiel'} tone="blue" /></div>
    <div className="home-grid"><Panel title="Prochain rendez-vous" subtitle="Votre agenda personnel" action={<button className="text-button" onClick={() => go('appointments')}>Agenda <ArrowRight size={14} /></button>}>{next ? <div className="appointment-feature"><span className="calendar-tile"><b>{new Date(next.startsAt).getDate()}</b><small>{new Intl.DateTimeFormat('fr-FR', { month: 'short' }).format(new Date(next.startsAt))}</small></span><div><b>{next.reason}</b><p>{dateTime(next.startsAt)} · {next.location || 'Lieu à préciser'}</p></div></div> : <Empty>Aucun rendez-vous programmé.</Empty>}</Panel>
      <Panel title="Mon profil santé" subtitle="Informations déclarées par vous" action={<button className="text-button" onClick={() => go('followup')}>Modifier <ArrowRight size={14} /></button>}><p className="profile-line"><b>Allergies</b>{data.profile?.allergies?.join(', ') || 'Aucune information'}</p><p className="profile-line"><b>Antécédents</b>{data.profile?.medicalHistory?.join(', ') || 'Aucune information'}</p>{!data.profile?.healthDataConsent && <p className="muted-note"><ShieldCheck size={15} /> Données enregistrées uniquement avec votre accord.</p>}</Panel></div>
    <div className="quick-actions"><button onClick={() => go('followup')}><span className="quick-icon quick-mint"><Plus size={19} /></span><span><b>Ajouter une mesure</b><small>Mettre à jour mon suivi</small></span><ArrowRight size={16} /></button><button onClick={() => go('reminders')}><span className="quick-icon quick-peach"><Bell size={19} /></span><span><b>Créer un rappel</b><small>Ne pas oublier une échéance</small></span><ArrowRight size={16} /></button><button onClick={() => go('professionals')}><span className="quick-icon quick-blue"><Stethoscope size={19} /></span><span><b>Trouver un professionnel</b><small>Profils vérifiés</small></span><ArrowRight size={16} /></button></div></>;
}
function Stat({ icon: Icon, label, value, note, tone }) { return <div className="stat-card"><span className={'stat-icon tone-' + tone}><Icon size={20} /></span><span className="stat-label">{label}</span><strong className="stat-value">{value}</strong><small>{note}</small></div>; }

function Assistant({ chat, setChat, conversationId, setConversationId, conversations, refresh, setError }) {
  const [draft, setDraft] = useState(''); const [sending, setSending] = useState(false);
  async function select(id) { try { const r = await api('/api/conversations/' + id); setConversationId(id); setChat(r.conversation.messages.map(({ role, content }) => ({ role, content }))); } catch (e) { setError(e.message); } }
  async function send(event) { event.preventDefault(); const text = draft.trim(); if (!text || sending) return; const next = [...chat, { role: 'user', content: text }]; setChat(next); setDraft(''); setSending(true);
    try { const r = await api('/api/chat', { method: 'POST', body: { messages: next.slice(-20), preferredLanguage: 'fr', saveConversation: true, ...(conversationId ? { conversationId } : {}) } }); setChat((items) => [...items, { role: 'assistant', content: r.reply }]); if (r.conversationId) setConversationId(r.conversationId); await refresh(); }
    catch (e) { setError(e.message); setChat((items) => [...items, { role: 'assistant', content: 'Je ne peux pas répondre pour le moment. Réessayez plus tard.' }]); } finally { setSending(false); }
  }
  return <><PageHeading title="Assistant santé" description="Des réponses générales et éducatives, avec prudence et bienveillance." /><div className="assistant-layout"><Panel title="Conversation" subtitle="Votre échange est enregistré dans votre compte."><div className="chat-window" aria-live="polite">{chat.map((m, i) => <div className={'chat-line ' + (m.role === 'user' ? 'chat-user' : '')} key={i}><span className="chat-avatar">{m.role === 'user' ? <UserRound size={16} /> : <Leaf size={16} />}</span><div className="chat-bubble"><small>{m.role === 'user' ? 'Vous' : 'Assistant Alafia'}</small><p>{m.content}</p></div></div>)}{sending && <div className="typing">Alafia réfléchit…</div>}</div><form className="chat-compose" onSubmit={send}><textarea rows="2" maxLength="2000" aria-label="Votre question" placeholder="Écrivez votre question…" value={draft} onChange={(e) => setDraft(e.target.value)} /><button className="button button-primary" disabled={!draft.trim() || sending} aria-label="Envoyer"><ArrowRight size={18} /></button></form><div className="safety-note"><ShieldCheck size={16} /><span>En cas de signe grave, contactez les urgences. L’assistant ne pose pas de diagnostic et ne remplace pas un professionnel.</span></div></Panel>
    <Panel title="Mes conversations" subtitle="Historique du compte" action={<button className="text-button" onClick={() => { setConversationId(null); setChat([{ role: 'assistant', content: 'Bonjour ! Quelle question santé générale souhaitez-vous poser ?' }]); }}>Nouvelle <Plus size={15} /></button>}><div className="conversation-list">{conversations.length ? conversations.map((c) => <button key={c.id} className="conversation-item" onClick={() => select(c.id)}><MessageCircle size={16} /><span><b>{c.title || 'Conversation'}</b><small>{date(c.updatedAt)}</small></span></button>) : <Empty>Aucune conversation enregistrée.</Empty>}</div></Panel></div></>;
}

function HealthProfileForm({ profile, act, busy }) {
  const [allergies, setAllergies] = useState(() => (profile?.allergies || []).join(', '));
  const [history, setHistory] = useState(() => (profile?.medicalHistory || []).join(', '));
  const [consent, setConsent] = useState(() => Boolean(profile?.healthDataConsent));
  const split = (value) => value.split(',').map((item) => item.trim()).filter(Boolean);
  async function save(e) { e.preventDefault(); await act(() => api('/api/patients/me/health-profile', { method: 'PATCH', body: { healthDataConsent: consent, allergies: consent ? split(allergies) : [], medicalHistory: consent ? split(history) : [] } }), 'Profil santé enregistré.'); }
  return <Panel title="Profil santé" subtitle="Allergies et antécédents nécessitent votre accord."><form className="form-stack" onSubmit={save}><label className="consent-row"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /><span><b>J’accepte l’enregistrement de mes données santé.</b><small>En retirant l’accord, les listes seront effacées.</small></span></label><Field label="Allergies"><input value={allergies} onChange={(e) => setAllergies(e.target.value)} disabled={!consent} placeholder="Séparez les éléments par une virgule" /></Field><Field label="Antécédents"><input value={history} onChange={(e) => setHistory(e.target.value)} disabled={!consent} /></Field><button className="button button-primary" disabled={busy}>Enregistrer</button></form></Panel>;
}

function PregnancyForm({ pregnancy, act, busy }) {
  const [pregDate, setPregDate] = useState(() => pregnancy?.discoveryDate?.slice(0, 10) || '');
  const [visitDate, setVisitDate] = useState(() => pregnancy?.lastConsultationDate?.slice(0, 10) || '');
  const [pregNotes, setPregNotes] = useState(() => pregnancy?.followUpNotes || '');
  async function save(e) { e.preventDefault(); await act(() => api('/api/patients/me/pregnancy', { method: 'PUT', body: { discoveryDate: pregDate, lastConsultationDate: visitDate || null, followUpNotes: pregNotes || null } }), 'Suivi enregistré.'); }
  return <Panel title="Suivi de grossesse" subtitle="Informations déclarées, sans calcul automatique."><form className="form-stack" onSubmit={save}><Field label="Date de découverte"><input type="date" value={pregDate} onChange={(e) => setPregDate(e.target.value)} required /></Field><Field label="Dernière consultation"><input type="date" value={visitDate} onChange={(e) => setVisitDate(e.target.value)} /></Field><Field label="Notes"><textarea rows="3" maxLength="1000" value={pregNotes} onChange={(e) => setPregNotes(e.target.value)} /></Field><div className="button-row"><button className="button button-primary" disabled={busy}>Enregistrer</button>{pregnancy && <button type="button" className="button button-quiet" onClick={() => act(() => api('/api/patients/me/pregnancy', { method: 'DELETE' }), 'Suivi supprimé.')}>Supprimer</button>}</div></form></Panel>;
}

function legacyArray(value) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  for (const key of ['items', 'records', 'data', 'measurements', 'medications', 'appointments']) if (Array.isArray(value[key])) return value[key];
  return [];
}

function localIso(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.valueOf()) ? null : parsed.toISOString();
}

function localDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value ? null : value;
}

async function stableImportId(payload) {
  const serialized = JSON.stringify(payload);
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(serialized));
  const hash = [...new Uint8Array(bytes)].map((value) => value.toString(16).padStart(2, '0')).join('');
  const key = `alafia.local-import.v1.${hash}`;
  let id = localStorage.getItem(key);
  if (!id) {
    id = crypto.randomUUID?.() || 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });
    localStorage.setItem(key, id);
  }
  return id;
}

function collectLegacyLocalData() {
  const payload = { schemaVersion: 1, importId: '', measurements: [], medications: [], appointments: [] };
  let candidateKeys = 0; let ignoredEntries = 0;
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i) || ''; const normalized = key.toLowerCase().replace(/[^a-z]/g, '');
      const kind = /measure|mesure/.test(normalized) ? 'measurements' : /medication|medicine|medicament|traitement/.test(normalized) ? 'medications' : /appointment|rendezvous|rdv/.test(normalized) ? 'appointments' : /pregnan|grossesse/.test(normalized) ? 'pregnancy' : /healthprofile|profil(?:desante|sante)/.test(normalized) ? 'healthProfile' : null;
      if (!kind) continue;
      let value;
      try { value = JSON.parse(localStorage.getItem(key)); } catch { ignoredEntries += 1; continue; }
      candidateKeys += 1;
      if (kind === 'measurements' || kind === 'medications' || kind === 'appointments') {
        const records = legacyArray(value);
        for (const item of records) {
          if (!item || typeof item !== 'object' || Array.isArray(item)) { ignoredEntries += 1; continue; }
          if (kind === 'measurements') {
            const measuredAt = localIso(item.measuredAt ?? item.date ?? item.createdAt);
            const type = item.type ?? item.measurementType; const unit = item.unit ?? item.unite; const number = Number(item.value ?? item.amount);
            if (typeof type !== 'string' || typeof unit !== 'string' || !type.trim() || !unit.trim() || !measuredAt || !Number.isFinite(number) || number < 0) { ignoredEntries += 1; continue; }
            payload.measurements.push({ id: typeof item.id === 'string' ? item.id.slice(0, 128) : undefined, type: type.trim().slice(0, 50), value: number, unit: unit.trim().slice(0, 24), measuredAt, note: typeof item.note === 'string' ? item.note.slice(0, 500) : null });
          } else if (kind === 'medications') {
            const name = item.name ?? item.label; const rawTimes = item.reminderTimes ?? item.times ?? item.schedule;
            const reminderTimes = Array.isArray(rawTimes) ? rawTimes.map((time) => typeof time === 'string' ? time.slice(0, 5) : '').filter(Boolean) : [];
            if (typeof name !== 'string' || !name.trim() || name.trim().length > 120 || reminderTimes.length > 12 || reminderTimes.some((time) => !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))) { ignoredEntries += 1; continue; }
            payload.medications.push({ id: typeof item.id === 'string' ? item.id.slice(0, 128) : undefined, name: name.trim(), reminderTimes, note: typeof item.note === 'string' ? item.note.slice(0, 500) : null });
          } else {
            const startsAt = localIso(item.startsAt ?? item.date ?? item.datetime); const reason = item.reason ?? item.title ?? item.label;
            if (!startsAt || typeof reason !== 'string' || !reason.trim()) { ignoredEntries += 1; continue; }
            const candidateZone = typeof item.timezone === 'string' ? item.timezone : timeZone;
            let validZone = true; try { new Intl.DateTimeFormat('fr-FR', { timeZone: candidateZone }); } catch { validZone = false; }
            payload.appointments.push({ id: typeof item.id === 'string' ? item.id.slice(0, 128) : undefined, startsAt, timezone: validZone ? candidateZone : timeZone, reason: reason.trim().slice(0, 300), location: typeof item.location === 'string' ? item.location.slice(0, 180) : null, reminderChannels: [] });
          }
        }
      } else if (kind === 'pregnancy' && value && typeof value === 'object') {
        const pregnancy = value.pregnancy || value;
        const discoveryDate = localDate(String(pregnancy.discoveryDate ?? pregnancy.dateOfDiscovery ?? pregnancy.startDate ?? '').slice(0, 10));
        if (discoveryDate) payload.pregnancy = { discoveryDate, lastConsultationDate: localDate(String(pregnancy.lastConsultationDate ?? '').slice(0, 10)), followUpNotes: typeof pregnancy.followUpNotes === 'string' ? pregnancy.followUpNotes.slice(0, 1000) : null };
        else ignoredEntries += 1;
      } else if (kind === 'healthProfile' && value && typeof value === 'object') {
        const profile = value.healthProfile || value;
        if (profile.healthDataConsent === true) payload.healthProfile = { healthDataConsent: true, allergies: Array.isArray(profile.allergies) ? profile.allergies.filter((x) => typeof x === 'string').map((x) => x.slice(0, 160)).slice(0, 30) : [], medicalHistory: Array.isArray(profile.medicalHistory) ? profile.medicalHistory.filter((x) => typeof x === 'string').map((x) => x.slice(0, 160)).slice(0, 30) : [] };
        else if ((profile.allergies?.length || profile.medicalHistory?.length) && profile.healthDataConsent !== true) ignoredEntries += 1;
      }
    }
  } catch { throw new Error('Le stockage local du navigateur est inaccessible.'); }
  const count = payload.measurements.length + payload.medications.length + payload.appointments.length + (payload.pregnancy ? 1 : 0) + (payload.healthProfile ? 1 : 0);
  return { payload, candidateKeys, ignoredEntries, count };
}

function Followup({ data, act, busy }) {
  const [legacy, setLegacy] = useState(null); const [importResult, setImportResult] = useState(null); const [importError, setImportError] = useState('');
  const [medName, setMedName] = useState(''); const [times, setTimes] = useState('');
  async function addMeasure(e) { e.preventDefault(); const f = new FormData(e.currentTarget); await act(() => api('/api/patients/me/measurements', { method: 'POST', body: { type: f.get('type'), value: Number(f.get('value')), unit: f.get('unit'), measuredAt: new Date().toISOString(), note: f.get('note') || undefined } }), 'Mesure ajoutée.'); e.currentTarget.reset(); }
  async function addMedication(e) { e.preventDefault(); await act(() => api('/api/patients/me/medications', { method: 'POST', body: { name: medName, reminderTimes: times.split(',').map((t) => t.trim()).filter(Boolean) } }), 'Médicament ajouté au suivi.'); setMedName(''); setTimes(''); }
  async function upload(e) { e.preventDefault(); await act(() => api('/api/patients/me/documents', { method: 'POST', body: new FormData(e.currentTarget) }), 'Document ajouté.'); e.currentTarget.reset(); }
  function scanLegacy() { setImportError(''); setImportResult(null); try { setLegacy(collectLegacyLocalData()); } catch (e) { setImportError(e.message); } }
  async function importLegacy() {
    if (!legacy?.count || !window.confirm('Importer les éléments détectés vers votre compte ? Les données locales resteront intactes.')) return;
    setImportError('');
    await act(async () => {
      const aggregate = { alreadyImported: true, summary: { created: { measurements: 0, medications: 0, appointments: 0, pregnancy: 0, healthProfile: 0 }, skipped: { measurements: 0, medications: 0, appointments: 0, pregnancy: 0, healthProfile: 0 } } };
      const maxItems = Math.max(legacy.payload.measurements.length, legacy.payload.medications.length, legacy.payload.appointments.length, 0);
      const chunkSize = 8;
      const offsets = maxItems ? Array.from({ length: Math.ceil(maxItems / chunkSize) }, (_, i) => i * chunkSize) : [0];
      for (const offset of offsets) {
        const part = { schemaVersion: 1, measurements: legacy.payload.measurements.slice(offset, offset + chunkSize), medications: legacy.payload.medications.slice(offset, offset + chunkSize), appointments: legacy.payload.appointments.slice(offset, offset + chunkSize) };
        if (offset === 0) { if (legacy.payload.pregnancy) part.pregnancy = legacy.payload.pregnancy; if (legacy.payload.healthProfile) part.healthProfile = legacy.payload.healthProfile; }
        const importId = await stableImportId(part);
        const result = await api('/api/patients/me/import', { method: 'POST', body: { ...part, importId } });
        aggregate.alreadyImported = aggregate.alreadyImported && result.alreadyImported;
        for (const group of ['created', 'skipped']) for (const [key, count] of Object.entries(result.summary?.[group] || {})) aggregate.summary[group][key] += count;
        setImportResult({ ...aggregate, summary: { created: { ...aggregate.summary.created }, skipped: { ...aggregate.summary.skipped } } });
      }
    }, 'Import terminé. Les données locales ont été conservées.');
  }
  return <><PageHeading title="Mon suivi santé" description="Vos saisies sont conservées sans calcul de diagnostic ni recommandation de traitement." /><div className="content-grid">
    <HealthProfileForm key={`${data.profile?.updatedAt || ''}:${data.profile?.healthDataConsent}:${(data.profile?.allergies || []).join('|')}:${(data.profile?.medicalHistory || []).join('|')}`} profile={data.profile} act={act} busy={busy} />
    <Panel title="Ajouter une mesure" subtitle="Type, valeur et unité saisis par vous."><form className="form-stack" onSubmit={addMeasure}><div className="form-grid"><Field label="Type"><select name="type"><option value="weight">Poids</option><option value="height">Taille</option><option value="temperature">Température</option><option value="blood_pressure">Tension artérielle</option><option value="other">Autre</option></select></Field><Field label="Valeur"><input name="value" type="number" step="0.01" min="0" required /></Field></div><div className="form-grid"><Field label="Unité"><input name="unit" maxLength="24" required placeholder="kg, cm…" /></Field><Field label="Note"><input name="note" maxLength="500" /></Field></div><button className="button button-primary" disabled={busy}><Plus size={16} />Ajouter</button></form></Panel>
    <Panel title="Mesures récentes" subtitle={data.measurements.length + ' entrée(s)'}>{data.measurements.length ? <div className="record-list">{data.measurements.map((m) => <div className="record-row" key={m.id}><span className="record-icon tone-mint"><Activity size={17} /></span><span className="record-main"><b>{m.type.replace('_',' ')} · {m.value} {m.unit}</b><small>{dateTime(m.measuredAt)} {m.note ? '· ' + m.note : ''}</small></span><button className="icon-button danger-hover" aria-label="Supprimer" onClick={() => act(() => api('/api/patients/me/measurements/' + m.id, { method: 'DELETE' }), 'Mesure supprimée.')}><Trash2 size={16} /></button></div>)}</div> : <Empty>Aucune mesure enregistrée.</Empty>}</Panel>
    <Panel title="Médicaments suivis" subtitle="Saisis par vous; aucun conseil de dose."><form className="form-stack" onSubmit={addMedication}><Field label="Nom"><input value={medName} onChange={(e) => setMedName(e.target.value)} required maxLength="120" /></Field><Field label="Horaires (optionnels)" hint="HH:mm, séparés par des virgules; aucune notification automatique."><input value={times} onChange={(e) => setTimes(e.target.value)} placeholder="08:00, 20:00" /></Field><button className="button button-primary" disabled={busy}><Plus size={16} />Ajouter</button></form><div className="record-list spaced-list">{data.medications.map((m) => <div className="record-row" key={m.id}><span className="record-icon tone-lavender"><ClipboardList size={17} /></span><span className="record-main"><b>{m.name}</b><small>{m.reminderTimes?.join(' · ') || 'Aucun horaire'}</small></span><button className="icon-button danger-hover" aria-label="Supprimer" onClick={() => act(() => api('/api/patients/me/medications/' + m.id, { method: 'DELETE' }), 'Élément supprimé.')}><Trash2 size={16} /></button></div>)}</div></Panel>
    <PregnancyForm key={data.pregnancy?.updatedAt || data.pregnancy?.discoveryDate || 'empty'} pregnancy={data.pregnancy} act={act} busy={busy} />
    <Panel title="Documents privés" subtitle="PDF, JPEG ou PNG · 10 Mo maximum · chiffrés."><form className="form-stack" onSubmit={upload}><Field label="Type"><select name="type"><option value="MEDICAL_REPORT">Compte rendu</option><option value="PRESCRIPTION">Ordonnance</option><option value="EXAM_RESULT">Résultat</option><option value="OTHER">Autre</option></select></Field><Field label="Fichier"><input type="file" name="file" accept="application/pdf,image/jpeg,image/png" required /></Field><label className="consent-row"><input type="checkbox" name="consent" value="true" required /><span><b>J’accepte le traitement sécurisé du document.</b><small>En démonstration locale, utilisez uniquement des fichiers fictifs.</small></span></label><button className="button button-primary" disabled={busy}><Upload size={16} />Déposer le document</button></form><div className="record-list spaced-list">{data.documents.map((doc) => <div className="record-row" key={doc.id}><span className="record-icon tone-blue"><FileText size={17} /></span><span className="record-main"><b>{doc.type || doc.documentType || 'Document'}</b><small>{Math.round((doc.size || doc.byteSize || 0) / 1024)} Ko · {date(doc.createdAt)}</small></span><button className="icon-button" aria-label="Télécharger" onClick={() => download('/api/patients/me/documents/' + doc.id, 'document-' + doc.id)}><ArrowDownToLine size={16} /></button><button className="icon-button danger-hover" aria-label="Supprimer" onClick={() => act(() => api('/api/patients/me/documents/' + doc.id, { method: 'DELETE' }), 'Document supprimé.')}><Trash2 size={16} /></button></div>)}</div></Panel>
    <Panel title="Importer vos anciennes données" subtitle="Lecture locale déclenchée manuellement et aperçu avant envoi."><div className="form-stack"><p className="panel-copy">Recherche uniquement les clés de navigateur dont le nom évoque mesures, médicaments, grossesse, rendez-vous ou profil santé. Aucun élément local n’est supprimé; le profil santé ne migre que si son consentement explicite est déjà enregistré.</p><div className="button-row"><button className="button button-secondary" type="button" onClick={scanLegacy}>Analyser ce navigateur</button>{legacy?.count > 0 && <button className="button button-primary" type="button" onClick={importLegacy} disabled={busy}>Importer {legacy.count} élément(s)</button>}</div>{importError && <div className="alert alert-error">{importError}</div>}{legacy && <div className="import-preview"><b>{legacy.count} élément(s) compatibles détectés</b><small>{legacy.candidateKeys} clé(s) examinée(s) · {legacy.ignoredEntries} élément(s) ignoré(s) car leur format n’est pas reconnu.</small>{legacy.count === 0 && <small>Aucune donnée compatible détectée sur cette origine. Les autres clés n’ont pas été lues.</small>}</div>}{importResult && <div className="import-preview import-success"><b>{importResult.alreadyImported ? 'Import déjà confirmé' : 'Import confirmé par le serveur'}</b><small>Créés : {Object.values(importResult.summary?.created || {}).reduce((a, b) => a + b, 0)} · Déjà présents : {Object.values(importResult.summary?.skipped || {}).reduce((a, b) => a + b, 0)}.</small><small>Conservez cette origine locale jusqu’à vérification de vos données côté serveur.</small></div>}</div></Panel>
  </div></>;
}

function Appointments({ items, act, busy }) {
  const [validationError, setValidationError] = useState('');
  async function create(e) { e.preventDefault(); const form = e.currentTarget; setValidationError(''); const f = new FormData(form); const start = new Date(f.get('startsAt')); const createReminder = f.get('remind') === 'on'; if (createReminder && start.getTime() <= Date.now() + 60 * 60 * 1000) { setValidationError('Choisissez un rendez-vous dans plus d’une heure pour recevoir un rappel une heure avant.'); return; } const saved = await act(() => api('/api/patients/me/appointments', { method: 'POST', body: { startsAt: start.toISOString(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', reason: f.get('reason'), location: f.get('location') || null, reminderChannels: [], ...(createReminder ? { createReminder: true } : {}) } }), createReminder ? 'Rendez-vous et rappel enregistrés.' : 'Rendez-vous enregistré.'); if (saved) form.reset(); }
  return <><PageHeading title="Rendez-vous" description="Organisez vos prochains rendez-vous et choisissez un rappel dans Alafia." /><div className="content-grid"><Panel title="Ajouter un rendez-vous" subtitle="Date et heure futures."><form className="form-stack" onSubmit={create}><Field label="Date et heure"><input name="startsAt" type="datetime-local" min={localDateTime()} required /></Field><Field label="Motif"><input name="reason" maxLength="300" required /></Field><Field label="Lieu"><input name="location" maxLength="180" /></Field><label className="consent-row"><input type="checkbox" name="remind" onChange={() => setValidationError('')} /><span><b>Me rappeler une heure avant</b><small>Notification plateforme uniquement.</small></span></label>{validationError && <div className="alert alert-error" role="alert">{validationError}</div>}<button className="button button-primary" disabled={busy}><Plus size={16} />Enregistrer</button></form></Panel><Panel title="Mon agenda" subtitle={items.length + ' rendez-vous'}>{items.length ? <div className="record-list">{items.map((i) => <div className="record-row" key={i.id}><span className="record-icon tone-peach"><CalendarDays size={17} /></span><span className="record-main"><b>{i.reason}</b><small>{dateTime(i.startsAt)} · {i.location || 'Lieu non précisé'}</small></span><button className="icon-button danger-hover" aria-label="Supprimer" onClick={() => act(() => api('/api/patients/me/appointments/' + i.id, { method: 'DELETE' }), 'Rendez-vous supprimé.')}><Trash2 size={16} /></button></div>)}</div> : <Empty>Aucun rendez-vous programmé.</Empty>}</Panel></div></>;
}

function Toggle({ label, note, name, checked, disabled }) { return <label className="toggle-row"><span><b>{label}</b>{note && <small>{note}</small>}</span><input type="checkbox" name={name} defaultChecked={checked} disabled={disabled} /></label>; }
function Reminders({ data, act, busy }) {
  const prefs = data.preferences || {};
  async function create(e) { e.preventDefault(); const f = new FormData(e.currentTarget); const when = new Date(f.get('scheduledAt')); await act(() => api('/api/patients/me/reminders', { method: 'POST', body: { type: 'custom', label: f.get('label'), scheduledAt: when.toISOString(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', channels: ['platform'] } }), 'Rappel créé.'); e.currentTarget.reset(); }
  async function save(e) { e.preventDefault(); const f = new FormData(e.currentTarget); await act(() => api('/api/patients/me/notification-preferences', { method: 'PATCH', body: { platformEnabled: f.get('platformEnabled') === 'on', smsConsent: f.get('smsConsent') === 'on', smsEnabled: f.get('smsEnabled') === 'on', whatsappConsent: f.get('whatsappConsent') === 'on', whatsappEnabled: f.get('whatsappEnabled') === 'on' } }), 'Préférences enregistrées.'); }
  return <><PageHeading title="Rappels et notifications" description="Les rappels plateforme apparaissent ici. SMS et WhatsApp restent simulés." /><div className="content-grid"><Panel title="Créer un rappel" subtitle="Choisissez une échéance et un libellé neutre."><form className="form-stack" onSubmit={create}><Field label="Libellé"><input name="label" maxLength="120" required /></Field><Field label="Date et heure"><input name="scheduledAt" type="datetime-local" min={localDateTime()} required /></Field><div className="demo-explainer"><Bell size={16} />Aucun SMS ou WhatsApp réel ne sera envoyé.</div><button className="button button-primary" disabled={busy}><Plus size={16} />Créer</button></form></Panel>
    <Panel title="Mes préférences" subtitle={'Téléphone ' + (prefs.phoneNumber || 'non renseigné') + (prefs.phoneVerified ? ' · vérifié' : ' · non vérifié')}><form className="form-stack" onSubmit={save}><Toggle label="Notifications dans Alafia" name="platformEnabled" checked={prefs.platformEnabled !== false} /><div className="demo-explainer"><ShieldCheck size={16} />SMS et WhatsApp sont simulés dans cet environnement.</div><Toggle label="Consentement SMS" name="smsConsent" checked={Boolean(prefs.smsConsent)} /><Toggle label="Activer SMS (simulation)" name="smsEnabled" checked={Boolean(prefs.smsEnabled)} disabled={!prefs.phoneVerified || !prefs.smsConsent} /><Toggle label="Consentement WhatsApp" name="whatsappConsent" checked={Boolean(prefs.whatsappConsent)} /><Toggle label="Activer WhatsApp (simulation)" name="whatsappEnabled" checked={Boolean(prefs.whatsappEnabled)} disabled={!prefs.phoneVerified || !prefs.whatsappConsent} /><button className="button button-secondary" disabled={busy}>Enregistrer mes choix</button></form></Panel>
    <Panel title="Rappels programmés">{data.reminders.length ? <div className="record-list">{data.reminders.map((r) => <div className="record-row" key={r.id}><span className="record-icon tone-peach"><Bell size={16} /></span><span className="record-main"><b>{r.label}</b><small>{dateTime(r.scheduledAt)} · {r.status}</small></span>{r.status === 'SCHEDULED' && <button className="icon-button danger-hover" aria-label="Annuler" onClick={() => act(() => api('/api/patients/me/reminders/' + r.id, { method: 'DELETE' }), 'Rappel annulé.')}><X size={16} /></button>}</div>)}</div> : <Empty>Aucun rappel.</Empty>}</Panel>
    <Panel title="Boîte de notifications">{data.notifications.length ? <div className="record-list">{data.notifications.map((n) => <div className="record-row" key={n.id}><span className="record-icon tone-blue"><Bell size={16} /></span><span className="record-main"><b>{n.message}</b><small>{dateTime(n.createdAt)} · {n.status}</small></span>{n.status !== 'READ' && <button className="icon-button" aria-label="Marquer comme lue" onClick={() => act(() => api('/api/notifications/' + n.id + '/read', { method: 'POST' }), 'Notification lue.')}><Check size={16} /></button>}</div>)}</div> : <Empty>Votre boîte est vide.</Empty>}</Panel></div></>;
}

function Professionals({ act, busy, results, setResults, request, setRequest }) {
  const [city, setCity] = useState(''); const [specialty, setSpecialty] = useState(''); const [searchError, setSearchError] = useState('');
  async function search(e) { e.preventDefault(); setSearchError(''); try { const q = new URLSearchParams({ verified: 'true', limit: '20', ...(city ? { city } : {}), ...(specialty ? { specialty } : {}) }); setResults((await api('/api/professionals/search?' + q)).professionals || []); } catch (err) { setSearchError(err.message); setResults([]); } }
  async function submit(e) { e.preventDefault(); const f = new FormData(e.currentTarget); const body = new FormData(); body.append('profile', JSON.stringify({ profession:f.get('profession'), specialty:f.get('specialty') || null, registrationNumber:f.get('registrationNumber') || null, facilityName:f.get('facilityName') || null, city:f.get('city'), country:f.get('country') })); body.append('consent','true'); body.append('identityDocuments', f.get('identity')); body.append('diplomas', f.get('diploma')); await act(async () => setRequest(await api('/api/professionals/registration-requests', { method: 'POST', body })), 'Demande envoyée.'); e.currentTarget.reset(); }
  return <><PageHeading title="Professionnels de santé" description="Consultez les profils vérifiés ou demandez votre propre vérification." /><Panel title="Annuaire vérifié" subtitle="Seuls les profils approuvés apparaissent; les coordonnées privées sont masquées."><form className="search-form" onSubmit={search}><Field label="Ville"><input value={city} onChange={(e) => setCity(e.target.value)} /></Field><Field label="Spécialité"><input value={specialty} onChange={(e) => setSpecialty(e.target.value)} /></Field><button className="button button-primary"><Search size={16} />Rechercher</button></form>{searchError && <div className="alert alert-error top-space">{searchError}</div>}{results.length ? <div className="professional-grid">{results.map((p) => <div className="professional-card" key={p.id}><span className="record-icon tone-mint"><Stethoscope size={18} /></span><Pill success>Vérifié</Pill><h3>{p.specialty || p.profession}</h3><p>{p.profession}{p.facilityName ? ' · ' + p.facilityName : ''}</p><small>{p.city}, {p.country}</small></div>)}</div> : <Empty>Recherchez les professionnels disponibles.</Empty>}</Panel><div className="content-grid professional-lower"><Panel title="Demander la vérification" subtitle="Contacts vérifiés, pièce d’identité et diplôme requis.">{request && <div className="alert alert-success">Demande envoyée · {request.status}</div>}<form className="form-stack" onSubmit={submit}><div className="form-grid"><Field label="Profession"><input name="profession" maxLength="80" required /></Field><Field label="Spécialité"><input name="specialty" maxLength="120" /></Field></div><div className="form-grid"><Field label="Ville"><input name="city" maxLength="100" required /></Field><Field label="Pays"><input name="country" maxLength="100" required /></Field></div><Field label="Établissement"><input name="facilityName" maxLength="180" /></Field><Field label="Numéro professionnel"><input name="registrationNumber" maxLength="120" /></Field><div className="form-grid"><Field label="Pièce d’identité"><input type="file" name="identity" accept="application/pdf,image/jpeg,image/png" required /></Field><Field label="Diplôme"><input type="file" name="diploma" accept="application/pdf,image/jpeg,image/png" required /></Field></div><label className="consent-row"><input type="checkbox" required /><span><b>Je consens au traitement sécurisé de ces justificatifs.</b><small>En local, utilisez uniquement des documents fictifs.</small></span></label><button className="button button-primary" disabled={busy}><Upload size={16} />Envoyer ma demande</button></form></Panel><Panel title="À propos"><div className="demo-explainer"><ShieldCheck size={17} />Une demande ne donne pas automatiquement le rôle professionnel. Les coordonnées privées ne sont pas affichées dans l’annuaire.</div></Panel></div></>;
}

function Subscription({ subscription, act, busy }) {
  const [method, setMethod] = useState('mobile_money'); const [phone, setPhone] = useState(''); const active = subscription?.status === 'ACTIVE';
  async function checkout(e) { e.preventDefault(); const key = globalThis.crypto?.randomUUID?.() || String(Date.now()); await act(() => api('/api/subscriptions/checkout', { method: 'POST', headers: { 'Idempotency-Key': key }, body: { planId: 'standard', paymentMethod: method, ...(method === 'mobile_money' ? { phoneNumber: phone } : {}) } }), 'Paiement sandbox créé. Aucun débit réel.'); }
  return <><PageHeading title="Mon offre" description="Consultez votre statut et le parcours de paiement de démonstration." /><div className="subscription-hero"><div><span className="eyebrow">VOTRE FORMULE</span><h2>{active ? 'Standard' : 'Free'}</h2><p>{active ? 'Votre abonnement est actif.' : 'Vous utilisez les fonctionnalités essentielles.'}</p></div><div className="subscription-price"><strong>{active ? '15 000' : '0'} <small>FCFA</small></strong><span>{active ? 'Fin prévue le ' + date(subscription.expiresAt) : 'Offre Standard en démonstration'}</span></div></div><div className="content-grid"><Panel title="Statut de l’abonnement"><div className="subscription-details"><span>État<Pill success={active}>{subscription?.status || 'FREE'}</Pill></span><span>Formule<b>{subscription?.planName || 'Free'}</b></span><span>Devise<b>{subscription?.currency || 'XOF'}</b></span>{subscription?.expiresAt && <span>Expiration<b>{date(subscription.expiresAt)}</b></span>}</div>{active && <button className="button button-secondary" onClick={() => act(() => api('/api/subscriptions/cancel', { method: 'POST' }), 'Annulation enregistrée.')} disabled={busy}>Annuler l’abonnement</button>}</Panel>
    {!active && <Panel title="Passer à Standard" subtitle="Tarif fixé côté serveur à 15 000 XOF."><div className="demo-explainer"><ShieldCheck size={17} />Sandbox : aucun débit réel. La durée de 30 jours est provisoire.</div><form className="form-stack top-space" onSubmit={checkout}><Field label="Moyen de paiement"><select value={method} onChange={(e) => setMethod(e.target.value)}><option value="mobile_money">Mobile Money (simulation)</option><option value="bank_card">Carte bancaire (simulation)</option></select></Field>{method === 'mobile_money' && <Field label="Téléphone international"><input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+221770000000" pattern="\+[1-9][0-9]{7,14}" required /></Field>}<button className="button button-primary" disabled={busy}>Continuer en démonstration <ArrowRight size={16} /></button></form></Panel>}</div></>;
}

function Account({ user, data, act, busy, deleted }) {
  const [channel, setChannel] = useState('email'); const [code, setCode] = useState(''); const [password, setPassword] = useState('');
  async function requestCode() { await act(() => api('/api/auth/verify-contact', { method: 'POST', body: { channel } }), 'Code demandé. En local, consultez le terminal du backend.'); }
  async function verify(e) { e.preventDefault(); await act(() => api('/api/auth/verify-contact', { method: 'POST', body: { channel, code } }), 'Contact vérifié.'); setCode(''); }
  async function remove(e) { e.preventDefault(); if (!window.confirm('Supprimer définitivement le compte et ses données ? Cette action est irréversible.')) return; await act(async () => { await api('/api/auth/account', { method: 'DELETE', body: { password } }); deleted(); }, 'Compte supprimé.'); }
  return <><PageHeading title="Mon compte" description="Gérez vos contacts vérifiés et vos données personnelles." /><div className="content-grid"><Panel title="Informations personnelles"><div className="account-details"><span>Nom<b>{user.firstName} {user.lastName}</b></span><span>E-mail<b>{user.email}</b></span><span>Rôle<b>{user.role}</b></span><span>Téléphone<b>{data.preferences?.phoneNumber || '—'}</b></span></div></Panel>
    <Panel title="Vérifier mes contacts" subtitle="En local, aucun e-mail ou SMS n’est envoyé."><div className="form-stack"><Field label="Canal"><select value={channel} onChange={(e) => setChannel(e.target.value)}><option value="email">E-mail</option><option value="phone">Téléphone</option></select></Field><button className="button button-secondary" onClick={requestCode} disabled={busy}>Demander un code</button><form className="inline-form" onSubmit={verify}><Field label="Code à six chiffres"><input value={code} onChange={(e) => setCode(e.target.value)} pattern="[0-9]{6}" maxLength="6" required /></Field><button className="button button-primary" disabled={busy}>Confirmer</button></form></div></Panel>
    <Panel title="Exporter mes données" subtitle="Téléchargez une copie de vos informations Alafia."><p className="panel-copy">L’export JSON comprend vos données et les métadonnées de vos documents privés.</p><button className="button button-secondary" disabled={busy} onClick={() => act(() => download('/api/auth/export', 'alafia-data-export.json'), 'Export téléchargé.')}><ArrowDownToLine size={16} />Télécharger mon export</button></Panel>
    <Panel title="Supprimer mon compte" subtitle="Cette suppression est irréversible." className="danger-panel"><form className="form-stack" onSubmit={remove}><Field label="Mot de passe actuel"><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" maxLength="72" required /></Field><button className="button button-danger" disabled={busy}><Trash2 size={16} />Supprimer définitivement mon compte</button></form></Panel></div></>;
}
