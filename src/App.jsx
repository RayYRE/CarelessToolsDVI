import { useEffect, useState } from 'react'
import Alchemy from './alchemy/Alchemy.jsx'
import CheapestClog from './cheapest/CheapestClog.jsx'
import CollectionPlanner from './collection/CollectionPlanner.jsx'
import ImportPanel from './components/ImportPanel.jsx'
import Enhancing from './enhancing/Enhancing.jsx'
import { useProfile } from './profile/useProfile.js'
import XpCalculator from './xp/XpCalculator.jsx'
import './App.css'

const TABS = [
  { id: 'import', label: 'Import', Tool: ImportPanel },
  { id: 'xp', label: 'XP calculator', Tool: XpCalculator },
  { id: 'collection', label: 'Collection log Planner', Tool: CollectionPlanner },
  { id: 'cheapest-clog', label: 'Cheapest Collection log', Tool: CheapestClog },
  { id: 'enhancing', label: 'Enhancing', Tool: Enhancing },
  { id: 'alchemy', label: 'Alchemy (WIP)', Tool: Alchemy },
]

// Current tab comes from the URL hash (#xp, #collection, #cheapest-clog, #enhancing, #alchemy, #import) so each tool can be linked directly
function useHashTab() {
  const read = () => TABS.find((t) => `#${t.id}` === window.location.hash) ?? TABS[0]
  const [tab, setTab] = useState(read)
  useEffect(() => {
    const onHash = () => setTab(read())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  return tab
}

function App() {
  const { profile, setProfile, mergeImport } = useProfile()
  const { id, Tool } = useHashTab()

  return (
    <main>
      <header className="app-head">
        <span className="app-title">Careless Tools</span>
        <span className="app-note">Pls keep within the guild · times are WIP (movement isn't calculated)</span>
      </header>
      <nav className="tabs" aria-label="Tools">
        {TABS.map((t) => (
          <a key={t.id} href={`#${t.id}`} className={t.id === id ? 'active' : undefined} aria-current={t.id === id ? 'page' : undefined}>
            {t.label}
          </a>
        ))}
      </nav>

      <Tool profile={profile} setProfile={setProfile} mergeImport={mergeImport} />
    </main>
  )
}

export default App
