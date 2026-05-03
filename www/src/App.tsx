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
import Explorer from './components/Explorer'
import MapExplorer from './components/MapExplorer'
import Toggle from './components/Toggle'
import { GitHubIcon, ThemeIcon } from './components/SDIcons'
import { themeParam, appViewParam } from './lib/params'
import type { Theme, AppView } from './lib/params'
import './App.scss'

const THEMES: Theme[] = ['dark', 'light', 'system']

const APP_VIEW_OPTIONS = [
  { value: 'bar' as AppView, label: 'Bar' },
  { value: 'map' as AppView, label: 'Map' },
]

function AppShell() {
  const [theme, setTheme] = useUrlState('T', themeParam)
  const [appView, setAppView] = useUrlState('V', appViewParam)

  // Sync theme to <html data-theme> so the SCSS tokens swap.
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
  }, [theme])

  const cycleTheme = useCallback(() => {
    setTheme(THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length])
  }, [theme, setTheme])

  const toggleAppView = useCallback(() => {
    setAppView(appView === 'bar' ? 'map' : 'bar')
  }, [appView, setAppView])

  useActions({
    'theme:cycle': {
      label: 'Cycle theme',
      group: 'View',
      defaultBindings: ['shift+t'],
      handler: cycleTheme,
    },
    'view:toggle-app': {
      label: 'Toggle bar/map view',
      group: 'View',
      defaultBindings: ['m'],
      handler: toggleAppView,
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
          <h1>Household Vehicles</h1>
          <p>
            US Census ACS B08201 — household vehicle ownership across years,
            geographies, and household sizes.
          </p>
          <div className="app-view-toggle">
            <Toggle prefix="" options={APP_VIEW_OPTIONS} value={appView} onChange={setAppView} />
          </div>
        </header>
        <main>
          <section>
            {appView === 'bar' ? <Explorer /> : <MapExplorer />}
          </section>
        </main>
        <footer>
          <p>
            Data: <a href="https://www.census.gov/data/developers/data-sets/acs-5year.html">US Census ACS</a> table B08201
            via the <a href="https://www.census.gov/data/developers.html">Census Data API</a>.
          </p>
          <p>
            <a href="https://hudcostreets.org">Hudson County Complete Streets</a>
          </p>
        </footer>
      </div>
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
