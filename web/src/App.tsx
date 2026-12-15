import { useCallback, useEffect, useLayoutEffect, useState } from 'react'
import { api, setUnauthenticatedHandler, type User } from './api'
import { Modal } from './components/Dialogs'
import { Logo } from './components/Logo'
import { ReauthDialog } from './components/Reauth'
import { Page } from './components/Shell'
import { Toast } from './components/Toast'
import { detectLocale, LocaleContext, useT, type Locale } from './i18n'
import { fadeIn, setFolderSession } from './motion'
import { Account } from './pages/Account'
import { Browser } from './pages/Browser'
import { HomeAssistantLogin } from './pages/HomeAssistant'
import { LinkPage } from './pages/LinkPage'
import { Login } from './pages/Login'
import { Save } from './pages/Save'
import { Setup } from './pages/Setup'
import { Users } from './pages/Users'
import { Welcome } from './pages/Welcome'
import { navigate, parseRoute, useHomeGuard, useNavigation, usePath } from './router'

export function App() {
  const route = parseRoute(usePath())
  // undefined while the session is being checked, null when signed out.
  const [user, setUserState] = useState<User | null | undefined>(undefined)
  const navigation = useNavigation()
  const setUser = useCallback((next: User | null) => {
    setFolderSession(next?.id ?? null)
    setUserState(next)
  }, [])

  useEffect(() => {
    setUnauthenticatedHandler(() => setUser(null))
    api.me().then(setUser, () => setUser(null))
  }, [setUser])

  useLayoutEffect(() => {
    if (navigation?.kind !== 'tab' || !user?.id) return
    const main = document.querySelector<HTMLElement>('.app main')
    if (!main) return
    main.classList.add('tab-motion')
    const animation = fadeIn(main)
    return () => {
      animation?.cancel()
      main.classList.remove('tab-motion')
    }
  }, [navigation, user?.id])

  const locale: Locale = user?.locale === 'nl' || user?.locale === 'en' ? user.locale : detectLocale()
  useEffect(() => {
    document.documentElement.lang = locale
  }, [locale])
  useEffect(() => {
    if (user && (route.name === 'login' || route.name === 'homeassistantLogin')) navigate('/', true)
  }, [user, route.name])

  function signedIn(u: User) {
    setUser(u)
    if (['login', 'homeassistantLogin', 'setup', 'recover', 'welcome'].includes(route.name)) navigate('/', true)
  }

  async function signOut() {
    setFolderSession(null)
    await api.logout().catch(() => {})
    setUser(null)
    navigate('/login', true)
  }

  let page
  if (route.name === 'link') page = <LinkPage key={route.token} token={route.token} nodeId={route.nodeId} />
  else if (route.name === 'setup') page = <Setup onSignedIn={signedIn} />
  else if (route.name === 'recover') page = <Setup mode="recover" onSignedIn={signedIn} />
  else if (route.name === 'welcome') page = <Welcome onSignedIn={signedIn} />
  else if (user === undefined) {
    page = (
      <div className="splash">
        <Logo size={48} />
      </div>
    )
  } else if (user === null) {
    page = route.name === 'homeassistantLogin' ? <HomeAssistantLogin onSignedIn={signedIn} /> : <Login onSignedIn={signedIn} />
  } else if (route.name === 'login' || route.name === 'homeassistantLogin') page = null
  else if (route.name === 'save') {
    page = (
      <Page user={user} onSignOut={signOut}>
        <Save />
      </Page>
    )
  } else if (route.name === 'account') {
    page = (
      <Page user={user} onSignOut={signOut}>
        <Account user={user} onUser={setUser} />
      </Page>
    )
  } else if (route.name === 'users' && user.role === 'admin') {
    page = (
      <Page user={user} onSignOut={signOut}>
        <Users me={user} />
      </Page>
    )
  } else page = <Browser key={user.id} user={user} route={route} onSignOut={signOut} />

  return (
    <LocaleContext value={locale}>
      {page}
      <ReauthDialog haOnly={!!user?.haOnly} />
      <Toast />
      <HomeGuard />
    </LocaleContext>
  )
}

function HomeGuard() {
  const t = useT()
  const { visible, stay } = useHomeGuard()
  if (!visible) return null
  return (
    <Modal title={t('home.closeTitle')} onClose={stay} backLayer={false}>
      <p className="modal__body">{t('home.closeBody')}</p>
      <div className="modal__foot">
        <button type="button" className="btn btn--primary" onClick={stay}>{t('home.stay')}</button>
      </div>
    </Modal>
  )
}
