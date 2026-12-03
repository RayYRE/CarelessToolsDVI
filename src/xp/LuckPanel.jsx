import { fmt, pct } from '../core/format.js'
import { xpPerAction } from '../core/xp.js'

// Chance of each rarity per action with the player's luck (set in the sidebar).
// rarityXp: false for Thieving stalls, where rarity only applies to the drop, not the XP
export default function LuckPanel({ xpGain, odds, chances, baseXp, rarityXp = true }) {
  return (
    <section className="panel flush">
      <div className="card-head">
        <h2>Rarity odds</h2>
        <span>Odds ×{odds.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
      </div>
      {!rarityXp && (
        <p className="hint" style={{ margin: 0, padding: '0 16px 8px' }}>
          Stalls always give the same XP; luck only rolls the rarity of the drop.
        </p>
      )}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Rarity</th>
              <th>Chance / action</th>
              <th>1 in</th>
              {rarityXp && <th>XP / action</th>}
            </tr>
          </thead>
          <tbody>
            {chances.map((r) => (
              <tr key={r.name} className="static">
                <td className={`rarity-${r.name.toLowerCase()}`}>{r.name}</td>
                <td>{pct(r.chance)}</td>
                <td>{r.chance > 0 ? fmt(1 / r.chance) : '—'}</td>
                {rarityXp && <td>{fmt(xpPerAction(baseXp, r.multiplier, xpGain))}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
