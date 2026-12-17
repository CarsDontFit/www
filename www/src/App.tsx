import { useCallback, useEffect } from 'react'
import {
  HotkeysProvider,
  LookupModal,
  Omnibar,
  ShortcutsModal,
  SpeedDial,
  useActions,
  type SpeedDialAction,
} from 'use-kbd'
import { useUrlState } from 'use-prms'
import { PlotlyProvider } from 'pltly/react'
import 'use-kbd/styles.css'
import Counters from './components/Counters'
import Explorer from './components/Explorer'
import { GeoOmnibar } from './components/GeoOmnibar'
import MapExplorer from './components/MapExplorer'
import { GitHubIcon, ThemeIcon } from './components/SDIcons'
import { themeParam } from './lib/params'
import type { Theme } from './lib/params'
import { Link, navigate, usePath } from './lib/route'
import ElectedPage from './pages/ElectedPage'
import ElectedsIndex from './pages/ElectedsIndex'
import RegionPage from './pages/RegionPage'
import SourcesPage from './pages/SourcesPage'
import { useDocTitle } from './pages/shared'
import './App.scss'

const THEMES: Theme[] = ['dark', 'light', 'system']

function Home() {
  useDocTitle(null)
  return (
    <>
      <section>
        <MapExplorer />
      </section>
      <section>
        <Counters />
      </section>
      <section>
        <Explorer />
      </section>
    </>
  )
}

/** `/` map + explorer; `/e` officials; `/e/<slug>` one official;
 *  `/sources`; `/nj/…` a region (resolved via `juris_34.json`). */
function Page({ path }: { path: string }) {
  if (path === '/' || path === '') return <Home />
  if (path === '/sources') return <SourcesPage />
  if (path === '/e' || path === '/e/') return <ElectedsIndex />
  const e = path.match(/^\/e\/([^/]+)\/?$/)
  if (e) return <ElectedPage slug={e[1]} />
  return <RegionPage path={path} />
}

function AppShell() {
  const [theme, setTheme] = useUrlState('T', themeParam)
  const path = usePath()

  // Sync theme to <html data-theme> so the SCSS tokens swap.
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
  }, [theme])

  const cycleTheme = useCallback(() => {
    setTheme(THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length])
  }, [theme, setTheme])

  useActions({
    'theme:cycle': {
      label: 'Cycle theme',
      group: 'View',
      defaultBindings: ['shift+t'],
      handler: cycleTheme,
    },
    'nav:home': {
      label: 'Map',
      group: 'Go to',
      defaultBindings: ['g h'],
      handler: () => navigate('/'),
    },
    'nav:nj': {
      label: 'New Jersey',
      group: 'Go to',
      defaultBindings: ['g n'],
      handler: () => navigate('/nj'),
    },
    'nav:electeds': {
      label: 'Elected officials',
      group: 'Go to',
      defaultBindings: ['g e'],
      handler: () => navigate('/e'),
    },
    'nav:sources': {
      label: 'Sources and methods',
      group: 'Go to',
      defaultBindings: ['g s'],
      handler: () => navigate('/sources'),
    },
  })

  const sdActions: SpeedDialAction[] = [
    {
      key: 'github',
      label: 'GitHub',
      icon: <GitHubIcon />,
      href: 'https://github.com/hudcostreets/household-vehicles',
    },
    {
      key: 'theme',
      label: 'Cycle theme (Shift+T)',
      icon: <ThemeIcon />,
      onClick: cycleTheme,
    },
  ]

  const clean = new URLSearchParams(location.search).has('clean')

  return (
    <>
      <div className="app">
        <header>
          <h1><Link href="/">Household Vehicles</Link></h1>
          <p>
            US Census ACS B08201 — household vehicle ownership across years,
            geographies, and household sizes.
          </p>
          <nav className="site-nav">
            <Link href="/">Map</Link>
            <Link href="/nj">New Jersey</Link>
            <Link href="/e">Elected officials</Link>
            <Link href="/sources">Sources</Link>
            <span className="muted">⌘K to search places, districts and people</span>
          </nav>
        </header>
        <main>
          <Page path={path} />
        </main>
        <footer>
          <p>
            Data: <a href="https://www.census.gov/data/developers/data-sets/acs-5year.html">US Census ACS</a> table B08201
            via the <a href="https://www.census.gov/data/developers.html">Census Data API</a>;
            boundaries from Census TIGER and Hudson County GIS; officials from the sources <Link href="/sources">listed here</Link>.
          </p>
          <p>
            <a href="https://hudcostreets.org">Hudson County Complete Streets</a>
          </p>
        </footer>
      </div>
      <GeoOmnibar />
      <Omnibar />
      <ShortcutsModal editable />
      <LookupModal />
      {!clean && <SpeedDial actions={sdActions} chevronMode="badge" />}
    </>
  )
}

export default function App() {
  return (
    <PlotlyProvider
      loader={() => import('plotly.js/lib/index-basic.js').then((m) => ((m as { default?: unknown }).default ?? m) as typeof import('plotly.js'))}
    >
      <HotkeysProvider config={{ storageKey: 'household-vehicles' }}>
        <AppShell />
      </HotkeysProvider>
    </PlotlyProvider>
  )
}
