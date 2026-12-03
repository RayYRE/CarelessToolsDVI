import { useMemo, useState } from 'react'
import { MARKET_FEE_BP } from '../cheapest/costs.js'
import { mergePrices, useFeedPrices } from '../cheapest/priceFeed.js'
import { fmt, formatDuration, num } from '../core/format.js'
import { usePersistentState } from '../core/storage.js'
import { clampLevel, levelForXp, xpForLevel } from '../core/xp.js'
import {
  coinCost,
  compareProtectLevels,
  enhanceOdds,
  enhanceOddsSources,
  simulateRuns,
  successChance,
  voidshardCost,
} from './enhance.js'
import ItemPicker from './ItemPicker.jsx'
import { DEFAULT_ITEM_ID, itemById, tierInfo } from './items.js'

const SECONDS_PER_ATTEMPT = 2.4
const MAX_TARGET_LEVEL = 20 // the game stops at +20
const MAX_LECTERN_LEVEL = 50
const MAX_MASTERY_RANKS = 200
const MAX_ENHANCING_LEVEL = 99
const MIN_PROTECTION_THRESHOLD = 2

// Coin cost multiplier per rarity (separate from the XP and collection multipliers)
const RARITY_OPTIONS = [
  [1, 'Common'],
  [3, 'Uncommon'],
  [8, 'Rare'],
  [20, 'Epic'],
  [50, 'Legendary'],
]
// Short rarity names for the rarity buttons
const RARITY_SHORT = { Common: 'Com', Uncommon: 'Unc', Legendary: 'Leg' }

// Rarity name in lower case for a multiplier, e.g. 20 -> "epic"
const rarityKey = (multiplier) =>
  RARITY_OPTIONS.find(([value]) => value === +multiplier)[1].toLowerCase()

// sortedValues must already be sorted; fraction is 0.5 for the median, 0.9 for the 90th percentile
const percentile = (sortedValues, fraction) =>
  sortedValues[Math.min(sortedValues.length - 1, Math.floor(fraction * sortedValues.length))]

const DEFAULT_FORM = {
  currentLevel: 0,
  targetLevel: 10,
  itemId: DEFAULT_ITEM_ID,
  rarityMultiplier: 1,
  protectAt: '',
  // Blank (or 0) = the market's ask price
  voidshardPrice: '',
  scrollPrice: '',
  // Blank (or 0) = the market's ask for the chosen item at +0 in the chosen rarity
  itemPrice: '',
  // Blank = the game's market fee
  marketTax: '',
  profitMargin: 0,
  coinBudget: '',
  voidshardBudget: '',
  scrollBudget: '',
}

// Enhancing level, lectern and Enhance odds live in the shared profile so imports can fill them
export default function Enhancing({ profile, setProfile }) {
  const [saved, set] = usePersistentState('enhancing-calculator-form', DEFAULT_FORM)
  // Fall back if a saved rarity no longer exists
  const form = RARITY_OPTIONS.some(([value]) => value === +saved.rarityMultiplier)
    ? saved
    : { ...saved, rarityMultiplier: DEFAULT_FORM.rarityMultiplier }
  const [simulation, setSimulation] = useState(null)

  const updateField = (key) => (event) => set({ [key]: event.target.value })

  const numberFrom = (key, fallback = 0) => parseFloat(form[key]) || fallback

  // Voidshard and Protection scroll prices: the market's ask (lowest sell order) unless one is typed
  // in. Imported prices win; the public price feed fills in when nothing is imported.
  const feed = useFeedPrices(true)
  const imported = Object.keys(profile.prices?.items ?? {}).length > 0
  const prices = useMemo(
    () => mergePrices(imported ? profile.prices : null, feed.prices),
    [imported, profile.prices, feed.prices],
  )
  const askFor = (item, rarity = 'Common') => prices?.items[item]?.[rarity]?.[0] || null
  // The base item: the chosen item at +0, in the chosen rarity (rarity names match the price data)
  const rarityName = RARITY_OPTIONS.find(([value]) => value === +form.rarityMultiplier)[1]
  const marketPrice = {
    voidshardPrice: askFor('Voidshard'),
    scrollPrice: askFor('Protection scroll'),
    itemPrice: askFor(itemById(form.itemId).name, rarityName),
  }
  // Only a blank box means "use the market"; 0 is a real price. Saves from before this (no
  // `blankPrices` flag) stored 0 for "no price", so those zeros still count as blank.
  const MARKET_KEYS = Object.keys(marketPrice)
  const isBlank = (key) =>
    form[key] === '' || form[key] == null || (!form.blankPrices && Number(form[key]) === 0)
  const priceFrom = (key) => (isBlank(key) ? marketPrice[key] || 0 : Math.max(0, num(form[key])))
  const setPrice = (key) => (event) =>
    set({
      // Turn the old zeros into blanks once, so they keep using the market after the flag is set
      ...Object.fromEntries(MARKET_KEYS.filter((k) => k !== key && isBlank(k)).map((k) => [k, ''])),
      [key]: event.target.value,
      blankPrices: true,
    })
  const marketField = (label, key) => (
    <label title={marketPrice[key] ? `Blank uses the market's ask: ${fmt(marketPrice[key])}` : 'No market price loaded'}>
      {label}
      <input
        type="number"
        min={0}
        value={isBlank(key) ? '' : form[key]}
        placeholder={marketPrice[key] ? fmt(marketPrice[key]) : '0'}
        onChange={setPrice(key)}
      />
    </label>
  )
  const budgetFrom = (key) => (form[key] === '' ? Infinity : parseFloat(form[key]))

  const numberField = (label, key, props = {}) => (
    <label>
      {label}
      <input type="number" value={form[key]} onChange={updateField(key)} {...props} />
    </label>
  )

  const enhancingLevel = levelForXp(profile.skillXp.Enhancing ?? 0)
  const profileField = (label, value, onChange, props = {}) => (
    <label>
      {label}
      <input type="number" value={value} onChange={(e) => onChange(e.target.value)} {...props} />
    </label>
  )

  // Cleaned-up values the calculator actually uses
  const user = {
    start: Math.min(MAX_TARGET_LEVEL - 1, Math.max(0, Math.floor(numberFrom('currentLevel')))),
    target: Math.min(MAX_TARGET_LEVEL, Math.floor(numberFrom('targetLevel'))),
    tierPrice: tierInfo(itemById(form.itemId).tier).price,
    rarityMultiplier: +form.rarityMultiplier,
    enhancingLevel: Math.min(MAX_ENHANCING_LEVEL, enhancingLevel),
    lecternLevel: Math.min(MAX_LECTERN_LEVEL, profile.lecternLevel),
    masteryPoints: Math.min(MAX_MASTERY_RANKS, profile.enhanceMastery),
    // Only the simulation uses these; the comparison table tries every protect level itself
    protectionOn: form.protectAt !== '',
    protectionThreshold: +form.protectAt,
  }

  const isValid = user.target >= 1 && user.start < user.target

  const stepLevels = isValid
    ? Array.from({ length: user.target - user.start }, (_, i) => user.start + i)
    : []
  const noMissChance = stepLevels.reduce((chance, level) => chance * successChance(level, user), 1)
  const noMissCoins = stepLevels.reduce((total, level) => total + coinCost(level, user), 0)
  const noMissVoidshards = stepLevels.reduce((total, level) => total + voidshardCost(level), 0)

  // Selling the finished item: the market fee (blank = the game's) and the profit wanted on top
  const defaultTax = (prices?.taxBp ?? MARKET_FEE_BP) / 100
  const taxPct = form.marketTax === '' || form.marketTax == null ? defaultTax : Math.min(99, Math.max(0, num(form.marketTax)))
  const marginPct = numberFrom('profitMargin')

  // Material cost = priced Voidshards and protection scrolls; total cost = item + coins + materials.
  // List at = what to list the finished item for so the sale, after the market fee, pays back the
  // total cost plus the profit margin.
  const withCosts = (totals) => {
    const hours = (totals.attempts * SECONDS_PER_ATTEMPT) / 3600
    const materialCost =
      totals.voidshards * priceFrom('voidshardPrice') + totals.scrolls * priceFrom('scrollPrice')
    const totalCost = priceFrom('itemPrice') + totals.coins + materialCost
    const listPrice = (totalCost * (1 + marginPct / 100)) / (1 - taxPct / 100)
    return { ...totals, hours, materialCost, totalCost, listPrice }
  }

  // One row per protect-at choice
  const protectRows = isValid
    ? compareProtectLevels(user, MIN_PROTECTION_THRESHOLD).map(withCosts)
    : []
  const lowestTotal = Math.min(...protectRows.map((row) => row.totalCost))

  const runSimulation = () =>
    setSimulation(
      simulateRuns(user, {
        coinBudget: budgetFrom('coinBudget'),
        voidshardBudget: budgetFrom('voidshardBudget'),
        scrollBudget: budgetFrom('scrollBudget'),
      }),
    )

  // [label, sorted values, formatter] per column; costs are worked out per run, then sorted
  const simulationColumns = (() => {
    if (!simulation) return []
    const runCosts = simulation.runs.map(withCosts)
    const sortedBy = (key) => runCosts.map((run) => run[key]).sort((a, b) => a - b)
    return [
      ['Attempts', simulation.attempts, fmt],
      ['Time', simulation.attempts.map((n) => n * SECONDS_PER_ATTEMPT), formatDuration],
      ['Coins', simulation.coins, fmt],
      ['Voidshards', simulation.voidshards, fmt],
      ['Scrolls', simulation.scrolls, fmt],
      ['Mat cost', sortedBy('materialCost'), fmt],
      ['Total cost', sortedBy('totalCost'), fmt],
      ['List at', sortedBy('listPrice'), fmt],
    ]
  })()

  const best = protectRows.find((row) => row.totalCost === lowestTotal)
  const odds = enhanceOddsSources(user)
  const rarityButtons = RARITY_OPTIONS.map(([multiplier, name]) => ({
    id: String(multiplier),
    name,
  }))

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Enhancing</h1>
          <p className="lead">What it costs to reach a +, and where protection scrolls pay off.</p>
        </div>
      </div>

      <div className="layout">
        <aside className="sidebar">
          <section className="panel side-card">
            <h3 className="label">Item</h3>
            <ItemPicker
              selectedId={form.itemId}
              rarity={rarityKey(form.rarityMultiplier)}
              onSelect={(itemId) => set({ itemId })}
            />
            <div className="seg" role="group" aria-label="Rarity">
              {rarityButtons.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  className={r.id === String(form.rarityMultiplier) ? 'on' : undefined}
                  aria-pressed={r.id === String(form.rarityMultiplier)}
                  title={r.name}
                  onClick={() => set({ rarityMultiplier: r.id })}
                >
                  <span className={`rarity-${r.name.toLowerCase()}`}>{RARITY_SHORT[r.name] ?? r.name}</span>
                </button>
              ))}
            </div>
            <div className="pair">
              {numberField('Current +', 'currentLevel', { min: 0, max: MAX_TARGET_LEVEL - 1 })}
              {numberField('Target +', 'targetLevel', { min: 1, max: MAX_TARGET_LEVEL })}
            </div>
          </section>

          <section className="panel side-card">
            <h3 className="label">Enhance odds</h3>
            <div className="trio">
              {profileField(
                'Level',
                enhancingLevel,
                (v) =>
                  setProfile({
                    skillXp: { ...profile.skillXp, Enhancing: xpForLevel(clampLevel(v)) },
                  }),
                { min: 1, max: MAX_ENHANCING_LEVEL, title: 'Enhancing level' },
              )}
              {profileField(
                'Lectern',
                profile.lecternLevel,
                (v) => setProfile({ lecternLevel: Math.min(MAX_LECTERN_LEVEL, Math.max(0, num(v))) }),
                { min: 0, max: MAX_LECTERN_LEVEL, step: 1, title: 'Rune lectern level' },
              )}
              {profileField(
                'Mastery',
                profile.enhanceMastery,
                (v) => setProfile({ enhanceMastery: Math.min(MAX_MASTERY_RANKS, Math.max(0, num(v))) }),
                { min: 0, max: MAX_MASTERY_RANKS, step: 1, title: 'Enhancing mastery points' },
              )}
            </div>
            <div className="stat">
              <span>Total, as on the stats screen</span>
              <strong>+{+enhanceOdds(user).toFixed(2)}%</strong>
              <small>
                {Object.entries(odds)
                  .map(([label, value]) => `${label} +${+value.toFixed(2)}%`)
                  .join(' × ')}
              </small>
            </div>
          </section>

          <section className="panel side-card">
            <h3 className="label">Prices (coins)</h3>
            <div className="pair">
              {marketField('Voidshard', 'voidshardPrice')}
              {marketField('Protection scroll', 'scrollPrice')}
            </div>
            <p>Blank = the market's ask price. Type a price to use your own.</p>
            {marketField(`Base item (${rarityName} +0)`, 'itemPrice')}
          </section>

          <section className="panel side-card">
            <h3 className="label">Selling the result</h3>
            <div className="pair">
              <label title="Fee the market takes from a sale. Blank uses the game's fee.">
                Market tax %
                <input
                  type="number"
                  min={0}
                  max={99}
                  step="any"
                  value={form.marketTax ?? ''}
                  placeholder={String(defaultTax)}
                  onChange={updateField('marketTax')}
                />
              </label>
              {numberField('Profit margin %', 'profitMargin', { min: 0, step: 'any' })}
            </div>
            <p>List at = total cost plus your margin, after the market tax.</p>
          </section>
        </aside>

        <div className="content">
          {!isValid ? (
            <section className="panel">
              <span className="warn">Target must be higher than the current +.</span>
            </section>
          ) : (
            <>
              <section className="tiles">
                <div className="stat">
                  <span>Best protection</span>
                  <strong>{best?.protectAt == null ? 'None' : `+${best.protectAt}`}</strong>
                  <small>lowest total cost</small>
                </div>
                <div className="stat">
                  <span>Expected total cost</span>
                  <strong>{fmt(best?.totalCost ?? 0)}</strong>
                  <small>{fmt(best?.coins ?? 0)} coins + materials</small>
                </div>
                <div className="stat">
                  <span>Expected attempts</span>
                  <strong>{fmt(best?.attempts ?? 0)}</strong>
                  <small>about {formatDuration((best?.hours ?? 0) * 3600)}</small>
                </div>
                <div className="stat">
                  <span>List at</span>
                  <strong>{fmt(best?.listPrice ?? 0)}</strong>
                  <small>
                    {marginPct}% profit after {taxPct}% tax
                  </small>
                </div>
                <div className="stat">
                  <span>No-miss chance</span>
                  <strong>{(noMissChance * 100).toFixed(1)}%</strong>
                  <small>
                    {fmt(noMissCoins)} coins, {fmt(noMissVoidshards)} Voidshards
                  </small>
                </div>
              </section>

              <section className="panel flush">
                <div className="card-head">
                  <h2>
                    Protect at: +{user.start} → +{user.target}
                  </h2>
                  <span>Highlighted = lowest total cost</span>
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Protect</th>
                        <th>Attempts</th>
                        <th>Time</th>
                        <th>Coins</th>
                        <th>Voidshards</th>
                        <th>Scrolls</th>
                        <th>Mat cost</th>
                        <th>Total cost</th>
                        <th>List at</th>
                      </tr>
                    </thead>
                    <tbody>
                      {protectRows.map((row) => (
                        <tr
                          key={row.protectAt ?? 'none'}
                          className={`static${row.totalCost === lowestTotal ? ' selected' : ''}`}
                        >
                          <td>
                            {row.protectAt === null ? 'None' : `+${row.protectAt}`}
                            {row.totalCost === lowestTotal && <span className="badge">best</span>}
                          </td>
                          <td>{fmt(row.attempts)}</td>
                          <td>{formatDuration(row.hours * 3600)}</td>
                          <td>{fmt(row.coins)}</td>
                          <td>{fmt(row.voidshards)}</td>
                          <td>{fmt(row.scrolls)}</td>
                          <td>{fmt(row.materialCost)}</td>
                          <td>{fmt(row.totalCost)}</td>
                          <td>{fmt(row.listPrice)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="panel flush">
                <div className="card-head">
                  <h2>Each step</h2>
                  <span>With your current odds. Check these match the game.</span>
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Step</th>
                        <th>Chance</th>
                        <th>Coins</th>
                        <th>Voidshards</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stepLevels.map((level) => (
                        <tr key={level} className="static">
                          <td>
                            +{level} → +{level + 1}
                          </td>
                          <td>
                            <span className="chance-cell">
                              <span className="progress" aria-hidden="true">
                                <i style={{ width: `${successChance(level, user) * 100}%` }} />
                              </span>
                              {(successChance(level, user) * 100).toFixed(1)}%
                            </span>
                          </td>
                          <td>{fmt(coinCost(level, user))}</td>
                          <td>{fmt(voidshardCost(level))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}

          <section className="panel side-card">
            <h2 style={{ margin: 0, fontSize: 16 }}>Simulate {fmt(10000)} runs</h2>
            <div className="sim-controls">
              <label>
                Protect at
                <select value={form.protectAt} onChange={updateField('protectAt')}>
                  <option value="">None</option>
                  {protectRows
                    .filter((row) => row.protectAt !== null)
                    .map((row) => (
                      <option key={row.protectAt} value={row.protectAt}>
                        +{row.protectAt}
                      </option>
                    ))}
                </select>
              </label>
              {numberField('Coins available', 'coinBudget', { placeholder: 'unlimited' })}
              {numberField('Voidshards available', 'voidshardBudget', { placeholder: 'unlimited' })}
              {numberField('Scrolls owned', 'scrollBudget', { placeholder: 'unlimited' })}
              <button type="button" className="run-simulation" disabled={!isValid} onClick={runSimulation}>
                Run
              </button>
            </div>

            {simulation && (
              <div className="simulation">
                <p style={{ margin: 0 }}>
                  Reached +{user.target} in{' '}
                  <strong>{+((simulation.reachedTarget / simulation.runCount) * 100).toFixed(1)}%</strong> of runs
                </p>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Luckiest</th>
                        {simulationColumns.map(([label]) => (
                          <th key={label}>{label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {[0.25, 0.5, 0.75, 0.8, 0.9, 0.95, 0.99].map((fraction) => (
                        <tr key={fraction} className="static">
                          <td>{fraction * 100}%</td>
                          {simulationColumns.map(([label, sortedValues, format]) => (
                            <td key={label}>{format(percentile(sortedValues, fraction))}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </>
  )
}
