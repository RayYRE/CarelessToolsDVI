import { RARITIES } from '../game/rarities.js'

// Sidebar card for the greedy search (Calculate points): which item levels and rarities it may
// plan. `off` is { levels: [15, 30], rarities: ['Legendary'] }, listing what's switched off.
// Gathering also gets a depth: how many steps the search plans (nothing else limits it there)
export default function SearchSettings({
  levels,
  playerLevel,
  off,
  onChange,
  gathering,
  depth,
  onDepth,
  rank,
  onRank,
  skills,
}) {
  const toggle = (list, value) => {
    const current = off[list] ?? []
    const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value]
    onChange({ ...off, [list]: next })
  }
  // Gathering has a rank and a depth above the columns; "All" has just a depth
  const columns = skills ? 3 : 2
  const showDepth = onDepth && (gathering || skills)
  const controls = (gathering ? 1 : 0) + (showDepth ? 1 : 0)
  const maxDepth = gathering ? 100 : 1000
  const offCount = (off.levels?.length ?? 0) + (off.rarities?.length ?? 0) + (off.skills?.length ?? 0)

  return (
    <section className="panel side-card search-settings">
      <h3 className="label">Calculate points{offCount ? ` (${offCount} off)` : ''}</h3>
          <div className="popover-columns" style={{ gridTemplateColumns: `repeat(${columns}, auto)` }}>
            {gathering && (
              <label title="What the search picks first: the tier needing the fewest gathers, or the tier with the most points per gather">
                Search by
                <select value={rank} onChange={(e) => onRank(e.target.value)}>
                  <option value="gathers">Lowest gathers</option>
                  <option value="points">Points / action</option>
                </select>
              </label>
            )}
            {showDepth && (
              <label title={gathering ? 'Gathering uses no materials, so the search plans about this many rows, by-product rows included' : 'The most steps the search plans before it stops'}>
                Search depth (rows)
                <input
                  type="number"
                  min={1}
                  max={maxDepth}
                  value={depth}
                  onChange={(e) => onDepth(Math.min(maxDepth, Math.max(1, Math.floor(Number(e.target.value)) || 1)))}
                />
              </label>
            )}
            {Array.from({ length: columns - controls }, (_, i) => (
              <span key={i} />
            ))}
            {skills && (
              <fieldset>
                <legend>Skills</legend>
                {skills.map((skill) => (
                  <label key={skill} className="check">
                    <input
                      type="checkbox"
                      checked={!off.skills?.includes(skill)}
                      onChange={() => toggle('skills', skill)}
                    />
                    {skill}
                  </label>
                ))}
              </fieldset>
            )}
            <fieldset>
              <legend>Item levels</legend>
              {levels.map((level) => (
                <label key={level} className="check">
                  <input
                    type="checkbox"
                    checked={!off.levels?.includes(level)}
                    onChange={() => toggle('levels', level)}
                  />
                  Level {level}
                  {level > playerLevel && <small className="hint-inline"> (not unlocked yet)</small>}
                </label>
              ))}
            </fieldset>
            <fieldset>
              <legend>Rarities</legend>
              {RARITIES.map((r) => (
                <label key={r.name} className="check">
                  <input
                    type="checkbox"
                    checked={!off.rarities?.includes(r.name)}
                    onChange={() => toggle('rarities', r.name)}
                  />
                  <span className={`rarity-${r.name.toLowerCase()}`}>{r.name}</span>
                </label>
              ))}
            </fieldset>
          </div>
          <button
            type="button"
            className="chip"
            disabled={!offCount}
            onClick={() => onChange({ levels: [], rarities: [], skills: [] })}
          >
            Enable all
          </button>
    </section>
  )
}
