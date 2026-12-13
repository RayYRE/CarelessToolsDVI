import { Fragment, useMemo, useState } from 'react'
import Icon from '../components/Icon.jsx'
import SkillChips from '../components/SkillChips.jsx'
import { fmt, formatDuration } from '../core/format.js'
import { usePersistentState } from '../core/storage.js'
import { MILESTONES, formatMilestone } from '../game/collection.js'
import { iconFor } from '../game/icons.js'
import { SKILL_GROUPS } from '../game/jobs.js'
import { RARITIES } from '../game/rarities.js'
import { CRAFT_MODES, DEFAULT_TIER_RANGE, MARKET_FEE_BP, POINTS_MODE, PRICE_MODES, SELL_MODES, HOUSE_KINDS, cheapestSteps, housePointRates, planForGoal, shoppingList } from './costs.js'
import { mergePrices, useFeedPrices } from './priceFeed.js'

const LIMIT = 50

// Green for a profit, red for a loss
const tone = (n) => (n > 0 ? 'profit' : n < 0 ? 'loss' : undefined)

// One line of a detail card: a label and a value
const Line = ({ label, children, strong }) => (
  <div className={`detail-line${strong ? ' strong' : ''}`}>
    <span>{label}</span>
    <span>{children}</span>
  </div>
)

// Materials as chips with how many of each
function MaterialList({ parts }) {
  return (
    <div className="mat-list">
      {parts.map((p) => (
        <span key={`${p.rarity}|${p.material}`} className="mat-chip">
          <Icon src={iconFor(p.material)} size={16} />
          <b>{fmt(p.quantity)}</b>
          <span className={p.rarity === 'Common' ? undefined : `rarity-${p.rarity.toLowerCase()}`} title={`${p.rarity} ${p.material}`}>
            {p.material}
          </span>
          {p.noPrice && <small>no price</small>}
        </span>
      ))}
    </div>
  )
}

// The cards shown when a row is opened: what the materials cost, what the crafted items sell
// for, and what the step gives
function Detail({ r, selling, sellInfo, modeInfo, onRemove }) {
  const gross = (r.unitSale ?? 0) * r.items
  return (
    <div className="detail-cards">
      <section className="detail-card">
        <h3>Materials ({r.parts.length})</h3>
        <p className="detail-sub">
          Costed at the {modeInfo.label.toLowerCase()} price, for {fmt(r.attempts)} actions
        </p>
        {r.parts.map((p) => (
          <Line
            key={`${p.rarity}|${p.material}`}
            label={
              <span className="with-icon">
                <Icon src={iconFor(p.material)} size={16} />
                <span className={p.rarity === 'Common' ? undefined : `rarity-${p.rarity.toLowerCase()}`} title={`${p.rarity} ${p.material}`}>
                  {p.material}
                </span>
                {p.how === 'make' && <small> (made)</small>}
                {p.noPrice && (
                  <span
                    className="price-flag"
                    role="img"
                    aria-label="No market price"
                    title={`No ${modeInfo.label.toLowerCase()} price on the market for this material (or something it is made from), so its craft price is used`}
                  >
                    {' ⓘ'}
                  </span>
                )}
              </span>
            }
          >
            <small>
              {fmt(p.quantity)} × {fmt(p.unit)} ={' '}
            </small>
            {fmt(p.quantity * p.unit)}
          </Line>
        ))}
        <Line label="Total cost" strong>
          {fmt(r.cost)}
        </Line>
      </section>

      <section className="detail-card">
        <h3>Sell</h3>
        {!selling ? (
          <p className="detail-sub">Selling is off.</p>
        ) : r.noSale ? (
          <p className="detail-sub">
            No {sellInfo.label.toLowerCase()} price on the market for this item, so the sale is not counted.
          </p>
        ) : (
          <>
            <p className="detail-sub">
              {sellInfo.id === POINTS_MODE
                ? "At its house points × its kind's coins per point"
                : r.saleFromPoints
                ? `No ${sellInfo.label.toLowerCase()} price on the market, so priced from its house points`
                : `At the ${sellInfo.label.toLowerCase()} price`}
            </p>
            <Line label="Price each">{fmt(r.unitSale)}</Line>
            <Line label="Items crafted">{fmt(r.items)}</Line>
            <Line label="Gross">{fmt(gross)}</Line>
            <Line label={`Market fee (${r.taxBp / 100}%)`}>-{fmt(gross - r.revenue)}</Line>
            <Line label="Sale" strong>
              {fmt(r.revenue)}
            </Line>
          </>
        )}
      </section>

      <section className="detail-card">
        <h3>Result</h3>
        {selling ? (
          <Line label="Profit" strong>
            <span className={tone(r.profit)}>{fmt(r.profit)}</span>
          </Line>
        ) : (
          <Line label="Cost" strong>
            {fmt(r.cost)}
          </Line>
        )}
        <Line label="Points">{r.points}</Line>
        <Line label="Profit / point" strong>
          <span className={tone(r.perPoint)}>{fmt(r.perPoint)}</span>
        </Line>
        <Line label="Actions">{fmt(r.attempts)}</Line>
        <Line label="XP gained">{fmt(r.xpGained)}</Line>
        <button type="button" className="chip detail-remove" onClick={onRemove}>
          Remove from list
        </button>
      </section>
    </div>
  )
}

// Tier ranges per rarity: { min, max, off }. Older saves are converted: the one "Go up to"
// (`upTo`, null = next tier) for every rarity, rarities switched off (`off`), and a max of null
// (the old "Off" choice) all become this shape.
function tiersFrom({ tiers, upTo = null, off = [] }) {
  const from = tiers ?? Object.fromEntries(
    RARITIES.map((r) => [r.name, { min: 1, max: upTo ?? 'next', off: off.includes(r.name) }]),
  )
  return Object.fromEntries(
    Object.entries(from).map(([name, t]) => [name, t.max === null ? { ...t, max: 'next', off: true } : t]),
  )
}

// <select> values are strings: 'next' = next tier, else a milestone
const parseMax = (v) => (v === 'next' ? 'next' : Number(v))

// One row per rarity: whether it's listed, and the lowest and highest tier it lists
function TierRanges({ tiers, onChange }) {
  const set = (rarity, patch) =>
    onChange({ ...tiers, [rarity]: { ...(tiers[rarity] ?? DEFAULT_TIER_RANGE), ...patch } })
  return (
    <section className="panel side-card">
      <h3 className="label">Tiers per rarity</h3>
      <div className="tier-grid">
        <span />
        <span title="Only list tiers that end at or above this count">From</span>
        <span title="List tiers up to this count; Next tier lists just the one after what you have">Up to</span>
        {RARITIES.map((r) => {
          const { min, max, off } = tiers[r.name] ?? DEFAULT_TIER_RANGE
          // A numeric max below min lists nothing
          const empty = typeof max === 'number' && max < min
          return (
            <Fragment key={r.name}>
              <label className="check" title={off ? `List ${r.name}` : `Stop listing ${r.name}`}>
                <input type="checkbox" checked={!off} onChange={() => set(r.name, { off: !off })} />
                <span className={`rarity-${r.name.toLowerCase()}${off ? ' muted' : ''}`}>{r.name}</span>
              </label>
              <select
                aria-label={`${r.name} lowest tier`}
                value={min}
                disabled={off}
                className={empty ? 'invalid' : undefined}
                onChange={(e) => set(r.name, { min: Number(e.target.value) })}
              >
                {MILESTONES.map((m) => (
                  <option key={m} value={m}>
                    {formatMilestone(m)}
                  </option>
                ))}
              </select>
              <select
                aria-label={`${r.name} highest tier`}
                value={String(max)}
                disabled={off}
                className={empty ? 'invalid' : undefined}
                title={empty ? 'Up to is below From, so nothing is listed for this rarity' : undefined}
                onChange={(e) => set(r.name, { max: parseMax(e.target.value) })}
              >
                <option value="next">Next tier</option>
                {MILESTONES.map((m) => (
                  <option key={m} value={m}>
                    {formatMilestone(m)}
                  </option>
                ))}
              </select>
            </Fragment>
          )
        })}
      </div>
      <p>Next tier lists one tier per item. Raise Up to for big points goals.</p>
    </section>
  )
}

// House points: sell crafted items with no market price at their house points, at each kind's
// cheapest coins per point (or a number typed in)
function HousePointSettings({ usePoints, capAtEssence, pointsMode, rates, overrides, onChange }) {
  return (
    <section className="panel side-card">
      <h3 className="label">House points</h3>
      <label className="check" title="Sell crafted items with no market price at their house points × their kind's coins per point">
        <input type="checkbox" checked={usePoints} onChange={() => onChange({ usePoints: !usePoints })} />
        Sell unpriced items at house points
      </label>
      <label className="check" title="House essence counts as a point of any kind, so no kind's market rate goes above its price">
        <input type="checkbox" checked={capAtEssence} onChange={() => onChange({ capAtEssence: !capAtEssence })} />
        Cap at House essence price
      </label>
      <div className="rate-grid">
        {[...HOUSE_KINDS, 'essence'].map((kind) => {
          const r = rates[kind]
          const from = r.auto && r.rate !== null ? `${r.rarity === 'Common' ? '' : `${r.rarity} `}${r.item}` : null
          const name = kind === 'essence' ? 'House essence' : kind[0].toUpperCase() + kind.slice(1)
          return (
            <Fragment key={kind}>
              <span>
                {name}
                {from && kind !== 'essence' && <small className="hint-inline"> · {from}</small>}
              </span>
              <input
                type="number"
                min={0}
                step="any"
                aria-label={`${name} coins per point`}
                title={
                  kind === 'essence'
                    ? 'Coins per House essence, one point of any kind. Blank uses its market ask'
                    : `Coins per ${kind} point. Blank uses the cheapest ${kind} points on the market${from ? `: ${r.rate} (${from})` : ''}`
                }
                disabled={!usePoints && !pointsMode}
                placeholder={r.auto && r.rate !== null ? String(r.rate) : 'no price'}
                value={overrides[kind] ?? ''}
                onChange={(e) => onChange({ pointRates: { ...overrides, [kind]: e.target.value } })}
              />
            </Fragment>
          )
        })}
      </div>
      <p>Coins per point. Blank = the cheapest ask per point on the market, rounded down. A typed number is used as it is.</p>
    </section>
  )
}

// Button group for one of a few choices
function Segmented({ options, value, onChange, label }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          className={o.id === value ? 'on' : undefined}
          aria-pressed={o.id === value}
          title={o.hint}
          onClick={() => onChange(o.id)}
        >
          {o.short ?? o.label}
        </button>
      ))}
    </div>
  )
}

// Shorter labels for the button groups
const SHORT = { avg7d: '7d avg', avg30d: '30d avg', off: "Don't sell", points: 'House pts' }
const withShort = (modes) => modes.map((m) => ({ ...m, short: SHORT[m.id] ?? m.label }))

// The sidebar: prices for buying and selling, buy or craft, house points and tier ranges
function SettingsSidebar({ mode, craft, sell, tiers, usePoints, capAtEssence, rates, overrides, taxBp, onChange }) {
  return (
    <aside className="sidebar">
      <section className="panel side-card">
        <h3 className="label">Buy materials at</h3>
        <Segmented label="Material price" options={withShort(PRICE_MODES)} value={mode} onChange={(id) => onChange({ mode: id })} />
        {CRAFT_MODES.map((m) => (
          <label key={m.id} className="check" title={m.hint}>
            <input type="radio" name="craft-mode" checked={m.id === craft} onChange={() => onChange({ craft: m.id })} />
            {m.label}
          </label>
        ))}
        <p>ⓘ marks a material with no price at this setting, costed at its craft price.</p>
      </section>

      <section className="panel side-card">
        <h3 className="label">Sell crafted items at</h3>
        <Segmented label="Sell price" options={withShort(SELL_MODES)} value={sell} onChange={(id) => onChange({ sell: id })} />
        <p>
          {sell === 'off'
            ? "Selling is off: profit / point is just the materials' cost per point."
            : `After the ${taxBp / 100}% market fee.`}
        </p>
      </section>

      <HousePointSettings
        usePoints={usePoints}
        capAtEssence={capAtEssence}
        pointsMode={sell === POINTS_MODE}
        rates={rates}
        overrides={overrides}
        onChange={onChange}
      />
      <TierRanges tiers={tiers} onChange={(next) => onChange({ tiers: next })} />
    </aside>
  )
}

// The next collection log tiers you could craft, cheapest coins per point first, or the cheapest
// set of tiers to a points goal, priced from the market (Import tab or the public feed)
export default function CheapestClog({ profile }) {
  const [settings, set] = usePersistentState('cheapest-clog', { skill: 'All', mode: 'ask', craft: 'cheapest', sell: 'bid', hidden: [], goal: '' })
  const { skill, craft, sell, hidden } = settings
  // A saved material price that no longer exists (House points moved to selling only) falls back to Ask
  const mode = PRICE_MODES.some((m) => m.id === settings.mode) ? settings.mode : PRICE_MODES[0].id
  const usePoints = settings.usePoints ?? true
  const capAtEssence = settings.capAtEssence ?? true
  const overrides = useMemo(() => settings.pointRates ?? {}, [settings.pointRates])
  // List the cheapest tiers, or plan to a points goal (older saves with a goal open on the plan)
  const view = settings.view ?? (Number(settings.goal) > 0 ? 'plan' : 'list')
  const goal = view === 'plan' ? Math.max(0, Math.floor(Number(settings.goal)) || 0) : 0
  // Lowest and highest tier listed per rarity (older saves are converted on the fly)
  const tiers = useMemo(() => tiersFrom(settings), [settings])
  // Rows opened to show their cost details
  const [open, setOpen] = useState(() => new Set())
  const toggle = (key) =>
    setOpen((s) => {
      const next = new Set(s)
      if (!next.delete(key)) next.add(key)
      return next
    })
  const modeInfo = PRICE_MODES.find((m) => m.id === mode) ?? PRICE_MODES[0]

  // The feed is always loaded: it is the only source of the averages, and the fallback when no
  // prices are imported. Imported prices (live from the market) win for Ask and Bid.
  const feed = useFeedPrices(true)
  const imported = Object.keys(profile.prices?.items ?? {}).length > 0
  // Live ask and bid from the import, with the feed's averages added
  const prices = useMemo(
    () => mergePrices(imported ? profile.prices : null, feed.prices),
    [imported, profile.prices, feed.prices],
  )
  const hasPrices = Boolean(prices)
  // Averages only exist in the feed
  const missingAverage = (mode.startsWith('avg') || sell.startsWith('avg')) && !feed.prices
  const selling = sell !== 'off'
  const sellInfo = SELL_MODES.find((m) => m.id === sell) ?? SELL_MODES[0]

  // Coins per house point of each kind, for pricing crafted items' sales
  const pointRates = useMemo(
    () => (prices ? housePointRates(prices, overrides, undefined, capAtEssence) : null),
    [prices, overrides, capAtEssence],
  )
  const rows = useMemo(
    () =>
      hasPrices && !missingAverage
        ? cheapestSteps({
            profile: { ...profile, prices },
            mode,
            craft,
            sell,
            tiers,
            // Selling at House points always uses the rates; other sell prices only for missing items
            sellRates: usePoints || sell === POINTS_MODE ? pointRates : null,
          })
        : [],
    [profile, prices, hasPrices, mode, craft, sell, tiers, missingAverage, usePoints, pointRates],
  )
  // Rows removed in their details, remembered per tier so the next tier of an item still shows up
  const rowKey = (r) => `${r.job}|${r.rarity}|${r.to}`
  const visible = rows.filter((r) => (skill === 'All' || r.skill === skill) && !hidden.includes(rowKey(r)))
  const plan = goal > 0 ? planForGoal(visible, goal) : null
  // With All skills, a plan can be grouped by skill; the sort is stable, so each skill keeps pick order
  const bySkill = Boolean(plan) && skill === 'All' && Boolean(settings.bySkill)
  const planRows = bySkill
    ? [...plan.rows].sort((a, b) => SKILL_GROUPS.Processing.indexOf(a.skill) - SKILL_GROUPS.Processing.indexOf(b.skill))
    : plan?.rows
  const shown = plan ? planRows : visible.slice(0, LIMIT)
  // The shopping list can leave out what's already in storage (imported with the userscript)
  const inventory = profile.inventory?.items ?? {}
  const hasInventory = Object.keys(inventory).length > 0
  const skipOwned = hasInventory && Boolean(settings.skipOwned)
  const shopping = plan ? shoppingList(plan.rows, skipOwned ? inventory : {}) : null
  // Running points total down a goal plan
  const runningPoints = plan ? planRows.reduce((list, r) => [...list, (list.at(-1) ?? 0) + r.points], []) : []
  const hiddenCount = rows.filter((r) => (skill === 'All' || r.skill === skill) && hidden.includes(rowKey(r))).length
  const seconds = plan ? plan.rows.reduce((sum, r) => sum + (r.seconds ?? 0), 0) : 0

  const head = (
    <div className="page-head">
      <div>
        <h1>Cheapest collection log</h1>
        <p className="lead">The cheapest collection points to craft, or the cheapest way to a points goal.</p>
      </div>
      {hasPrices && (
        <span className="status-pill" title={!imported ? 'No prices imported: see the Import tab' : undefined}>
          <span className={`dot${prices.source === 'market' ? ' ok' : ''}`} />
          {prices.source === 'market' ? 'Live market prices' : 'Public price feed'} ·{' '}
          {prices.capturedAt ? new Date(prices.capturedAt).toLocaleString() : 'unknown time'}
        </span>
      )}
    </div>
  )

  if (!hasPrices) {
    return (
      <>
        {head}
        <section className="panel">
          <p className="hint">
            {feed.error
              ? `Could not load the price feed (${feed.error}). Update the CarelessToolsImport userscript (1.7 or newer) and import on the Import tab instead.`
              : 'Loading market prices…'}
          </p>
        </section>
      </>
    )
  }

  return (
    <>
      {head}

      <section className="panel toolbar">
        <SkillChips
          options={[{ value: 'All', label: 'All' }, ...SKILL_GROUPS.Processing]}
          value={skill}
          onChange={(s) => set({ skill: s })}
        />
        <div className="field">
          <p className="label">Show</p>
          <Segmented
            label="Show"
            options={[
              { id: 'list', label: 'Cheapest tiers' },
              { id: 'plan', label: 'Plan to a goal' },
            ]}
            value={view}
            onChange={(id) => set({ view: id })}
          />
        </div>
        {view === 'plan' && (
          <label title="Plan the cheapest set of tiers that earns at least this many collection points" style={{ width: 160 }}>
            Points to gain
            <input
              type="number"
              min={1}
              placeholder="e.g. 500"
              value={settings.goal ?? ''}
              onChange={(e) => set({ goal: e.target.value })}
            />
          </label>
        )}
      </section>

      <div className="layout">
        <SettingsSidebar
          mode={mode}
          craft={craft}
          sell={sell}
          tiers={tiers}
          usePoints={usePoints}
          capAtEssence={capAtEssence}
          rates={pointRates}
          overrides={overrides}
          taxBp={prices.taxBp ?? MARKET_FEE_BP}
          onChange={set}
        />

        <div className="content">
          {missingAverage && <p className="hint warn">The averages come from the price feed, which has not loaded.</p>}
          {view === 'plan' && !goal && <p className="hint">Type how many points you want to gain to plan the cheapest way there.</p>}

          {plan && (
            <>
              <section className="tiles">
                <div className="stat">
                  <span>Points</span>
                  <strong>
                    +{fmt(plan.points)} <small>/ {fmt(goal)}</small>
                  </strong>
                  <div className="progress">
                    <i style={{ width: `${Math.min(100, (plan.points / goal) * 100)}%` }} />
                  </div>
                </div>
                <div className="stat">
                  <span>{selling ? 'Profit' : 'Cost'}</span>
                  <strong className={selling ? tone(plan.profit) : undefined}>
                    {fmt(selling ? plan.profit : plan.cost)}
                  </strong>
                  {selling && (
                    <small>
                      {fmt(plan.cost)} materials · {fmt(plan.revenue)} sales
                    </small>
                  )}
                </div>
                <div className="stat">
                  <span>Coins per point</span>
                  <strong>{plan.points ? fmt(-plan.profit / plan.points) : '—'}</strong>
                  <small>{selling ? 'after sales' : 'materials only'}</small>
                </div>
                <div className="stat">
                  <span>Actions</span>
                  <strong>{fmt(plan.attempts)}</strong>
                  {seconds > 0 && <small>about {formatDuration(seconds)}</small>}
                </div>
              </section>
              {plan.short > 0 && (
                <p className="hint warn">
                  {fmt(plan.short)} points short: every listed tier is in the plan. Raise Up to under Tiers per
                  rarity, switch rarities back on, or restore removed rows.
                </p>
              )}
              {plan.parts.length > 0 && (
                <section className="panel">
                  <div className="card-head">
                    <h2>Shopping list</h2>
                    <span>
                      {fmt(shopping.cost)} coins at the {modeInfo.label.toLowerCase()} price
                    </span>
                  </div>
                  <label
                    className="check"
                    title={
                      hasInventory
                        ? 'Subtract what your bank, pack, overflow and home bank held at the last import'
                        : 'No storage imported: install the latest userscript and import on the Import tab'
                    }
                  >
                    <input
                      type="checkbox"
                      checked={skipOwned}
                      disabled={!hasInventory}
                      onChange={() => set({ skipOwned: !skipOwned })}
                    />
                    Exclude what I already have
                  </label>
                  <MaterialList parts={shopping.parts} />
                  {skipOwned && !shopping.parts.length && <p className="hint">Nothing to buy: your storage covers it.</p>}
                  {shopping.crafts.length > 0 && (
                    <>
                      <h3 className="label mat-heading">Craft materials (raw materials included above)</h3>
                      <MaterialList parts={shopping.crafts} />
                    </>
                  )}
                </section>
              )}
            </>
          )}

          <section className="panel flush">
            <div className="card-head">
              <h2>{plan ? `Plan · ${shown.length} steps` : `Cheapest tiers · top ${Math.min(LIMIT, visible.length)}`}</h2>
              <span className="chips">
                <span className="hint-inline">
                  {plan
                    ? `${bySkill ? 'Grouped by skill' : 'Best value first'} · running points in brackets`
                    : 'Best profit per point first'}
                </span>
                {plan && skill === 'All' && (
                  <Segmented
                    label="Plan order"
                    options={[
                      { id: false, label: 'Best value first' },
                      { id: true, label: 'By skill' },
                    ]}
                    value={bySkill}
                    onChange={(id) => set({ bySkill: id })}
                  />
                )}
                {hiddenCount > 0 && (
                  <button type="button" className="chip" title="Show the rows you removed again" onClick={() => set({ hidden: [] })}>
                    Restore removed ({hiddenCount})
                  </button>
                )}
              </span>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Item</th>
                    <th>Tier</th>
                    <th>Points</th>
                    <th title="Profit divided by the points: negative is what each point costs">Profit / pt</th>
                    <th>{selling ? 'Profit' : 'Cost'}</th>
                    <th title="Crafting attempts the step takes, burned or failed ones included">Actions</th>
                    <th aria-label="Details" />
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r, i) => {
                    const key = rowKey(r)
                    const isOpen = open.has(key)
                    return (
                      <Fragment key={key}>
                        <tr className={`clickable${isOpen ? ' open' : ''}`} onClick={() => toggle(key)}>
                          <td>
                            <span className="with-icon">
                              <Icon src={iconFor(r.item)} />
                              <span
                                className={r.rarity === 'Common' ? undefined : `rarity-${r.rarity.toLowerCase()}`}
                                title={`${r.rarity} ${r.item}`}
                              >
                                {r.item}
                              </span>
                              <span className="tag">{r.skill}</span>
                            </span>
                          </td>
                          <td>
                            {formatMilestone(r.from)} → {formatMilestone(r.to)}
                          </td>
                          <td>
                            +{r.points}
                            {plan && <small className="hint-inline"> ({fmt(runningPoints[i])})</small>}
                          </td>
                          <td className={`strong-cell ${tone(r.perPoint) ?? ''}`}>{fmt(r.perPoint)}</td>
                          <td className={selling ? tone(r.profit) : undefined}>
                            {fmt(selling ? r.profit : r.cost)}
                            {selling && r.noSale && (
                              <span
                                className="price-flag"
                                role="img"
                                aria-label="No sell price"
                                title={`No ${sellInfo.label.toLowerCase()} price on the market for this item, so the sale is not counted`}
                              >
                                {' ⓘ'}
                              </span>
                            )}
                          </td>
                          <td>{fmt(r.attempts)}</td>
                          <td>
                            <button
                              type="button"
                              className="row-toggle"
                              aria-expanded={isOpen}
                              aria-label={`${isOpen ? 'Hide' : 'Show'} details for ${r.rarity} ${r.item}`}
                              onClick={(e) => {
                                e.stopPropagation()
                                toggle(key)
                              }}
                            >
                              {isOpen ? '▼' : '▶'}
                            </button>
                          </td>
                        </tr>
                        {isOpen && (
                          <tr className="detail-row">
                            <td colSpan={7}>
                              <Detail
                                r={r}
                                selling={selling}
                                sellInfo={sellInfo}
                                modeInfo={modeInfo}
                                onRemove={() => set({ hidden: [...hidden, key] })}
                              />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <p className="hint">
              {plan
                ? 'Picked by best profit per point, each item’s tiers in order. The last pick is the cheapest one that finishes the goal, so the total can run a little past it.'
                : 'Click a row for its materials, sale and result. Gathering is not priced yet.'}
            </p>
            {!shown.length && <p className="hint">Nothing priced for this skill yet.</p>}
          </section>
        </div>
      </div>
    </>
  )
}
