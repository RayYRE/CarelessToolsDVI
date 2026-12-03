import { useState } from 'react'
import { SKILL_GROUPS } from '../game/jobs.js'
import { parseExport, parseSnapshot, parseStats } from '../import/parse.js'
import { readCharacterSnapshot } from '../import/userscript.js'
import { xpSourceScope } from '../game/xpSources.js'
import { skillXpGain } from '../profile/xpGain.js'

// One paste area inside the manual import: runs `parse` on the text and hands the result on
function PasteBox({ title, hint, placeholder, parse, fallbackError, onImport }) {
  const [text, setText] = useState('')
  const [message, setMessage] = useState(null)

  const runImport = () => {
    const { settings, found, error, warning } = parse(text)
    if (!found.length) {
      setMessage({ warn: true, text: error ?? fallbackError })
      return
    }
    onImport(settings)
    setMessage({ warn: false, text: `Imported ${found.join(', ')}.`, warning })
    setText('')
  }

  return (
    <div className="paste-box">
      <h3>{title}</h3>
      <p className="hint">{hint}</p>
      <textarea
        rows={8}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={placeholder}
      />
      <button type="button" onClick={runImport} disabled={!text.trim()}>
        Import
      </button>
      {message && <p className={message.warn ? 'warn' : 'hint'}>{message.text}</p>}
      {message?.warning && <p className="warn">{message.warning}</p>}
    </div>
  )
}

// Manual import: the character export and the stats page, side by side
function ManualImport({ onImport }) {
  return (
    <div className="paste-grid">
      <PasteBox
        title="Character export (JSON)"
        hint="Settings -> Privacy -> Export my character, or a userscript snapshot. Sets skill XP and collection log (a snapshot also sets lectern and mastery)."
        placeholder={`{
  "game": "Deep Vein Idle",
  "skills": { ... }
}`}
        parse={parseExport}
        fallbackError="No skills found in this export."
        onImport={onImport}
      />
      <PasteBox
        title="Stats"
        hint="Copy your Stat page starting from Your bonuses, with XP gain sources showing. Sets XP gain, rare-find, luck and speed."
        placeholder={`Your bonuses click for sources
XP gain
+71%
Home (combat)
+15%
Gatherer's brew
+10%
...`}
        parse={parseStats}
        fallbackError='No stats recognised — paste the "Your bonuses" section.'
        onImport={onImport}
      />
    </div>
  )
}

// Served from public/. Tampermonkey offers to install any link ending in .user.js
const USERSCRIPT_URL = `${import.meta.env.BASE_URL}CarelessToolsImport.user.js`

// One-click import from the CarelessToolsImport userscript
function UserscriptImport({ onImport }) {
  const [message, setMessage] = useState(null)
  const [busy, setBusy] = useState(false)

  const runImport = async () => {
    setBusy(true)
    try {
      const snapshot = await readCharacterSnapshot()
      const { settings, found, error, warning } = parseSnapshot(snapshot)
      if (!found.length) throw new Error(error)
      onImport(settings)
      const ages = [
        snapshot.capturedAt && `character ${timeAgo(snapshot.capturedAt)}`,
        snapshot.stats?.capturedAt && `stats ${timeAgo(snapshot.stats.capturedAt)}`,
      ].filter(Boolean)
      const age = ages.length ? ` Captured: ${ages.join(', ')}.` : ''
      // This app's userscript always sends `stats`, null until the in-game stats menu is opened
      const noStats =
        'stats' in snapshot && !snapshot.stats
          ? 'No bonuses captured yet. Open the stats menu in the game once, then import again.'
          : undefined
      setMessage({
        warn: false,
        text: `Imported ${found.join(', ')}.${age}`,
        warning: warning ?? noStats,
      })
    } catch (error) {
      setMessage({ warn: true, text: error.message })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel import-hero">
      <div>
        <h2>Import from the game</h2>
        <p className="hint">
          Sets skill XP, collection log, Rune lectern level, Enhancing mastery, your bonuses (XP gain,
          rare-find, luck, speed) and market prices.
        </p>
        {message && <p className={message.warn ? 'warn' : 'hint'}>{message.text}</p>}
        {message?.warning && <p className="warn">{message.warning}</p>}
      </div>
      <button type="button" className="primary" onClick={runImport} disabled={busy}>
        {busy ? 'Reading…' : 'Import now'}
      </button>
    </section>
  )
}

// "5 min ago" for a capture time in ms
function timeAgo(ms) {
  const minutes = Math.round((Date.now() - ms) / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`
}

// What the profile currently holds, so players can see what's been imported
function SavedSummary({ profile }) {
  const skills = Object.keys(profile.skillXp).length
  const luck = Object.keys(profile.luck).length
  const speed = Object.keys(profile.speed).length
  const items = Object.keys(profile.collection).length
  const prices = Object.keys(profile.prices?.items ?? {}).length
  return (
    <section className="tiles">
      <div className="stat">
        <span>Skill XP</span>
        <strong>{skills ? `${skills} skills` : '—'}</strong>
      </div>
      <div className="stat">
        <span>Collection log</span>
        <strong>{items ? `${items} items` : '—'}</strong>
      </div>
      <div className="stat">
        <span>XP gain</span>
        <strong>+{profile.xpGain}%</strong>
      </div>
      <div className="stat">
        <span>Rare-find</span>
        <strong>+{profile.rareFind}%</strong>
      </div>
      <div className="stat">
        <span>Luck</span>
        <strong>
          {luck} / {SKILL_GROUPS.Gathering.length}
        </strong>
        <small>gathering skills set</small>
      </div>
      <div className="stat">
        <span>Speed</span>
        <strong>
          {speed} / {SKILL_GROUPS.Gathering.length + SKILL_GROUPS.Processing.length}
        </strong>
        <small>skills set</small>
      </div>
      <div className="stat">
        <span>Market prices</span>
        <strong>{prices ? `${prices} items` : '—'}</strong>
        {profile.prices?.capturedAt && <small>{timeAgo(profile.prices.capturedAt)}</small>}
      </div>
    </section>
  )
}

// Breakdown of the XP gain total, showing which skills each source boosts
function XpGainSources({ profile }) {
  const sources = profile.xpGainSources ?? []
  const sum = sources.reduce((total, src) => total + src.value, 0)
  return (
    <section className="panel flush">
      <div className="card-head">
        <h2>XP gain sources</h2>
        <span>
          Total +{profile.xpGain}% · gathering +{skillXpGain(profile, 'Mining')}% · processing +
          {skillXpGain(profile, 'Smithing')}%
        </span>
      </div>
      {sources.length > 0 ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Source</th>
                <th>XP gain</th>
                <th>Applies to</th>
              </tr>
            </thead>
            <tbody>
              {sources.map((src) => (
                <tr key={src.label} className="static">
                  <td>{src.label}</td>
                  <td>+{src.value}%</td>
                  <td>
                    <span className="tag">{xpSourceScope(src.label).appliesTo}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="hint">No sources imported yet.</p>
      )}
      {sources.length > 0 && sum !== profile.xpGain && (
        <p className="hint warn">
          Sources add up to {sum}%, but the total is {profile.xpGain}%. Import again from the game or check the paste.
        </p>
      )}
    </section>
  )
}

export default function ImportPanel({ profile, mergeImport }) {
  const [manual, setManual] = useState(false)
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Import</h1>
          <p className="lead">Fill every tool from your character in one click. Nothing is sent to the game.</p>
        </div>
        <span className="status-pill">
          <span className="dot ok" />
          Saved in this browser · used by every tab
        </span>
      </div>

      <div className="layout">
        <aside className="sidebar">
          <section className="panel side-card">
            <h3 className="label">Userscript</h3>
            <ol className="steps">
              <li>Install Tampermonkey, then the userscript below.</li>
              <li>Open the game with it on. Open the stats menu once and wait for “stats captured” in the bottom-left corner.</li>
              <li>Come back here and press Import now.</li>
            </ol>
            <a className="button" href={USERSCRIPT_URL} target="_blank" rel="noreferrer">
              Download userscript
            </a>
          </section>

          <section className="panel side-card">
            <h3 className="label">No userscript?</h3>
            <p>Paste your character export and stats page instead.</p>
            <button type="button" className={`chip${manual ? ' active' : ''}`} aria-pressed={manual} onClick={() => setManual(!manual)}>
              {manual ? 'Back to userscript import' : 'Manual import'}
            </button>
          </section>
        </aside>

        <div className="content">
          {manual ? (
            <section className="panel import-box">
              <div className="card-head">
                <h2>Manual import</h2>
              </div>
              <ManualImport onImport={mergeImport} />
            </section>
          ) : (
            <UserscriptImport onImport={mergeImport} />
          )}
          <SavedSummary profile={profile} />
          <XpGainSources profile={profile} />
        </div>
      </div>
    </>
  )
}
