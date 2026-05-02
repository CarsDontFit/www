import { PlotlyProvider } from 'pltly/react'
import HudsonStackedPct from './components/HudsonStackedPct'
import './App.scss'

function App() {
  return (
    <PlotlyProvider
      loader={() => import('plotly.js/lib/index-basic.js').then((m) => ((m as { default?: unknown }).default ?? m) as typeof import('plotly.js'))}
      deferAutoMargin
    >
      <div className="app">
        <header>
          <h1>Household Vehicles</h1>
          <p>
            US Census ACS B08201 — household vehicle ownership across years,
            geographies, and household sizes.
          </p>
        </header>
        <main>
          <section>
            <h2>Hudson County, NJ — % of households by vehicle count (ACS 5Y 2023)</h2>
            <HudsonStackedPct year={2023} />
          </section>
        </main>
        <footer>
          <p>
            Data: <a href="https://www.census.gov/data/developers/data-sets/acs-5year.html">US Census ACS 5-Year</a> table B08201
            via the <a href="https://www.census.gov/data/developers.html">Census Data API</a>.
          </p>
          <p>
            <a href="https://hudcostreets.org">Hudson County Complete Streets</a>
          </p>
        </footer>
      </div>
    </PlotlyProvider>
  )
}

export default App
