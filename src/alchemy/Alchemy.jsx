import { useMemo, useState } from 'react'
import Icon from '../components/Icon.jsx'
import { fmt, formatDuration, num } from '../core/format.js'
import { readStorage, usePersistentState } from '../core/storage.js'
import { levelForXp } from '../core/xp.js'
import { MARKET_FEE_BP, housePointRates } from '../cheapest/costs.js'
import { mergePrices, useFeedPrices } from '../cheapest/priceFeed.js'
import { iconFor } from '../game/icons.js'
import { RARITIES } from '../game/rarities.js'
import { skillXpGain } from '../profile/xpGain.js'
import { DISSOLVES, ESSENCES, PRICE_OPTIONS, marketPrice, priceAt, storageRows, xpFactorFor } from './essence.js'

const LIMIT = 100

const VIEWS = [
  { id: 'items', label: 'All items' },
  { id: 'cheapest', label: 'Buy to dissolve' },
  { id: 'storage', label: 'My storage' },
]

// Up to two decimals: essence is often a fraction
const amount = (n) => (n === null || n === undefined ? '—' : n.toLocaleString(undefined, { maximumFractionDigits: 2 }))
const coins = (n) => (n === null ? '—' : fmt(n))
// Green for a gain, red for a loss
const tone = (gain) => (gain > 0 ? 'profit' : gain < 0 ? 'loss' : undefined)

// Columns per view: value() is what the column sorts by, show() what the cell says
const BASE = [
  { id: 'level', label: 'Level', value: (r) => r.level, show: (r) => r.level },
]
const COLUMNS = {
  items: [
    ...BASE,
    { id: 'essence', label: 'Essence', value: (r) => r.essence, show: (r) => amount(r.essence) },
    { id: 'xp', label: 'XP', value: (r) => r.xp, show: (r) => amount(r.xp) },
    { id: 'time', label: 'Seconds', value: (r) => r.time, show: (r) => amount(r.time) },
    { id: 'essenceHour', label: 'Essence / h', value: (r) => r.essenceHour, show: (r) => fmt(r.essenceHour) },
    { id: 'xpHour', label: 'XP / h', value: (r) => r.xpHour, show: (r) => fmt(r.xpHour) },
  ],
  cheapest: [
    ...BASE,
    { id: 'price', label: 'Buy price', value: (r) => r.price, show: (r) => coins(r.price) },
    { id: 'essence', label: 'Essence', value: (r) => r.essence, show: (r) => amount(r.essence) },
    { id: 'perEssence', label: 'Coins / essence', value: (r) => r.perEssence, show: (r) => amount(r.perEssence), ascending: true },
    { id: 'profit', label: 'Profit / item', value: (r) => r.profit, show: (r) => <span className={tone(r.profit)}>{amount(r.profit)}</span> },
    { id: 'goldDay', label: 'Gold / day', value: (r) => r.goldDay, show: (r) => (r.goldDay === null ? '—' : <span className={tone(r.goldDay)}>{fmt(r.goldDay)}</span>) },
    { id: 'essenceHour', label: 'Essence / h', value: (r) => r.essenceHour, show: (r) => fmt(r.essenceHour) },
    { id: 'xpHour', label: 'XP / h', value: (r) => r.xpHour, show: (r) => fmt(r.xpHour) },
  ],
  storage: [
    { id: 'qty', label: 'Owned', value: (r) => r.qty, show: (r) => fmt(r.qty) },
    { id: 'essenceTotal', label: 'Essence', value: (r) => r.essenceTotal, show: (r) => amount(r.essenceTotal) },
    { id: 'xpTotal', label: 'XP', value: (r) => r.xpTotal, show: (r) => fmt(r.xpTotal) },
    { id: 'sale', label: 'Sells for', value: (r) => r.sale, show: (r) => coins(r.sale) },
    { id: 'worth', label: 'Essence worth', value: (r) => r.worth, show: (r) => coins(r.worth) },
    { id: 'profit', label: 'Profit', value: (r) => r.profit, show: (r) => (r.profit === null ? '—' : <span className={tone(r.profit)}>{fmt(r.profit)}</span>) },
    {
      id: 'verdict',
      label: 'Better',
      value: (r) => (r.sellInstead ? 1 : 0),
      show: (r) => (r.sellInstead ? <span className="loss">Sell it</span> : <span className="profit">Dissolve</span>),
    },
  ],
}
const DEFAULT_SORT = { items: 'essenceHour', cheapest: 'goldDay', storage: 'profit' }

function Segmented({ options, value, onChange, label }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" className={o.id === value ? 'on' : undefined} aria-pressed={o.id === value} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export default function Alchemy({ profile, setProfile }) {
  const [settings, set] = usePersistentState('alchemy', {
    view: 'items',
    essence: 'house',
    rarity: 'Common',
    level: null,
    atMyLevel: true,
    profitOnly: false,
    buy: 'ask',
    // Selling from storage: raw materials have a market, processed items mostly go for house points
    rawSell: 'bid',
    processedSell: 'house',
    essenceAt: 'bid',
    // My storage lists every rarity unless narrowed
    storageRarity: 'All',
  })
  const [search, setSearch] = useState('')
  // Sort per view, only for this visit
  const [sorts, setSorts] = useState({})
  const { view, buy, rawSell, processedSell, essenceAt } = settings

  // My storage keeps its own rarity choice
  const rarityKey = view === 'storage' ? 'storageRarity' : 'rarity'
  const rarity = settings[rarityKey]
  const imported = profile.skillXp.Alchemy
  const level = num(settings.level) || (imported ? levelForXp(imported) : 1)
  const essence = ESSENCES.find((e) => e.id === settings.essence) ?? ESSENCES[0]
  // Dissolving speed from the stats screen, the level's own share included
  const speedPercent = profile.speed.Alchemy
  const speed = 1 + num(speedPercent) / 100
  const gain = skillXpGain(profile, 'Alchemy')
  const xpFactor = xpFactorFor(profile.flask ?? 0, profile.dissolveMastery ?? 0) * (1 + gain / 100)

  const feed = useFeedPrices(true)
  const hasImport = Object.keys(profile.prices?.items ?? {}).length > 0
  const prices = useMemo(() => mergePrices(hasImport ? profile.prices : null, feed.prices), [hasImport, profile.prices, feed.prices])
  // Coins per house point of each kind, with the same overrides and cap as the Cheapest clog page
  const rates = useMemo(() => {
    const clog = readStorage('cheapest-clog')
    return prices ? housePointRates(prices, clog?.pointRates ?? {}, undefined, clog?.capAtEssence ?? true) : null
  }, [prices])
  // What a unit of the essence sells for after the fee
  const feeBp = prices?.taxBp ?? MARKET_FEE_BP
  const essenceSale = marketPrice(prices, essence.name, 'Common', essenceAt === 'bid' ? 1 : 0)
  const essencePrice = essenceSale === null ? null : essenceSale * (1 - feeBp / 10000)

  const inventory = profile.inventory?.items
  const hasInventory = Object.keys(inventory ?? {}).length > 0

  const all = useMemo(() => {
    const source =
      view === 'storage'
        ? storageRows({ inventory: inventory ?? {}, prices, essencePrice, feeBp, rawMode: rawSell, processedMode: processedSell, rates })
        : DISSOLVES
    return source
      .filter((d) => essence.id !== 'boss' || d.boss)
      .map((d) => {
        const time = d.seconds / speed
        const price = priceAt(prices, rates, d.item, d.rarity, buy)
        // Buy the item, dissolve it and sell the essence; a day is non-stop dissolving
        // (storage rows come with their own profit, over selling the items instead)
        const profit = view === 'storage' ? d.profit : price && essencePrice !== null ? d.essence * essencePrice - price : null
        return {
          ...d,
          profit,
          xp: d.xp * xpFactor,
          ...(view === 'storage' && { xpTotal: d.xpTotal * xpFactor }),
          goldDay: view === 'storage' || profit === null ? null : (profit * 86400) / time,
          time,
          essenceHour: (d.essence * 3600) / time,
          xpHour: (d.xp * xpFactor * 3600) / time,
          price,
          perEssence: price && d.essence ? price / d.essence : null,
        }
      })
  }, [view, inventory, prices, essencePrice, feeBp, essence.id, speed, xpFactor, rates, buy, rawSell, processedSell])

  const columns = COLUMNS[view]
  const sort = sorts[view] ?? { id: DEFAULT_SORT[view], flip: false }
  const column = columns.find((c) => c.id === sort.id) ?? columns[0]
  const direction = (column.ascending ? 1 : -1) * (sort.flip ? -1 : 1)
  // Dissolving profits when the essence sells for more than the item costs; for storage, when it
  // sells for at least as much as the item itself would
  const profitable = (r) => (view === 'storage' ? !r.sellInstead : r.profit > 0)
  const listed = all
    .filter((r) => rarity === 'All' || r.rarity === rarity)
    .filter((r) => view !== 'cheapest' || r.price)
    .filter((r) => !settings.atMyLevel || r.level <= level)
    .filter((r) => r.item.toLowerCase().includes(search.trim().toLowerCase()))
  // With no essence price there is nothing to judge profit by, so nothing is filtered out
  const rows = listed
    .filter((r) => !settings.profitOnly || essencePrice === null || profitable(r))
    .sort((a, b) => {
      const x = column.value(a)
      const y = column.value(b)
      // Rows with no value stay at the bottom either way
      if (x === null || y === null) return (x === null) - (y === null)
      return (x - y) * direction || a.item.localeCompare(b.item)
    })
  const shown = rows.slice(0, LIMIT)

  // Storage totals: everything listed, and just what's better dissolved than sold
  const keep = view === 'storage' ? listed.filter((r) => !r.sellInstead) : []
  const total = (key) => keep.reduce((sum, r) => sum + r[key], 0)

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Alchemy</h1>
          <p className="lead">What each item dissolves into, what's worth buying to dissolve, and what to do with your storage. ONLY PROFIT PER ITEM IS ACCURATE, ANYTHING TIME RELATED IS WIP AND CAN ONLY BE USED AS REFERENCE</p>
        </div>
      </div>

      <section className="panel toolbar">
        <div className="field">
          <p className="label">Show</p>
          <Segmented label="Show" options={VIEWS} value={view} onChange={(id) => set({ view: id })} />
        </div>
        <div className="field">
          <p className="label">Essence</p>
          <Segmented
            label="Essence"
            options={ESSENCES.map((e) => ({ id: e.id, label: e.name.split(' ')[0] }))}
            value={essence.id}
            onChange={(id) => set({ essence: id })}
          />
        </div>
        <label style={{ width: 200 }}>
          Search
          <input type="search" placeholder="Item name" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
      </section>

      <div className="layout">
        <aside className="sidebar">
          <section className="panel side-card">
            <h3 className="label">Rarity</h3>
            <Segmented
              label="Rarity"
              options={['All', ...RARITIES.map((r) => r.name)].map((r) => ({
                id: r,
                label: <span className={r === 'All' || r === 'Common' ? undefined : `rarity-${r.toLowerCase()}`}>{r}</span>,
              }))}
              value={rarity}
              onChange={(id) => set({ [rarityKey]: id })}
            />
            <label className="check">
              <input type="checkbox" checked={settings.atMyLevel} onChange={() => set({ atMyLevel: !settings.atMyLevel })} />
              Only items at my level
            </label>
            <label
              className="check"
              title={
                essencePrice
                  ? 'Items whose essence sells for more than they cost; in My storage, stacks not worth selling instead'
                  : `There is no ${essence.name} price to compare against`
              }
            >
              <input
                type="checkbox"
                checked={settings.profitOnly}
                disabled={!essencePrice}
                onChange={() => set({ profitOnly: !settings.profitOnly })}
              />
              Only profitable dissolves
            </label>
          </section>

          <section className="panel side-card">
            {view === 'storage' ? (
              <>
                <h3 className="label" title="Ores, logs, fish, hides, crops, cloth and drops: anything you don't craft">
                  Raw at
                </h3>
                <Segmented label="Raw item price" options={PRICE_OPTIONS} value={rawSell} onChange={(id) => set({ rawSell: id })} />
                <h3 className="label" title="Anything made from a recipe or upgrade: bars, gear, potions">
                  Processed at
                </h3>
                <Segmented
                  label="Processed item price"
                  options={PRICE_OPTIONS}
                  value={processedSell}
                  onChange={(id) => set({ processedSell: id })}
                />
              </>
            ) : (
              <>
                <h3 className="label">Items at</h3>
                <Segmented label="Item buy price" options={PRICE_OPTIONS} value={buy} onChange={(id) => set({ buy: id })} />
              </>
            )}
            <h3 className="label">Essence at</h3>
            {/* Essence has no house points, so it only has market prices */}
            <Segmented
              label="Essence price"
              options={PRICE_OPTIONS.filter((o) => o.id !== 'house')}
              value={essenceAt}
              onChange={(id) => set({ essenceAt: id })}
            />
            {view === 'storage' && (
              <p>Selling at House pts is only realistic for My storage. Raw is anything you don't craft.</p>
            )}
            <p>
              House pts = an item's house points × its kind's coins per point, as set on the Cheapest clog page.
              Sales are after the market fee.
            </p>
          </section>

          <section className="panel side-card">
            <h3 className="label">Your speed</h3>
            <label>
              Alchemy level
              <input
                type="number"
                min={1}
                value={settings.level ?? ''}
                placeholder={String(level)}
                onChange={(e) => set({ level: e.target.value })}
              />
            </label>
            <label title="The Dissolving speed total on the game's stats screen">
              Dissolving speed %
              <input
                type="number"
                min={0}
                value={speedPercent ?? 0}
                onChange={(e) => setProfile({ speed: { ...profile.speed, Alchemy: num(e.target.value) } })}
              />
            </label>
            <p className={speedPercent === undefined ? 'warn' : undefined}>
              {speedPercent === undefined
                ? 'Not imported yet: import again, or type the figure from the stats screen.'
                : `×${amount(speed)} speed, ${gain}% XP gain. Filled by Import.`}
            </p>
          </section>
        </aside>

        <div className="content">
          {level < essence.level && <p className="hint warn">{essence.name} opens at Alchemy {essence.level}.</p>}
          {view !== 'items' && (
            <p className="hint">
              {!prices
                ? feed.error
                  ? `Could not load the price feed (${feed.error}). Import on the Import tab instead.`
                  : 'Loading market prices…'
                : essencePrice
                  ? `${essence.name} sells for ${amount(essencePrice)} coins each after the fee (${essenceAt === 'bid' ? 'bid' : 'ask'}). Gold / day assumes non-stop dissolving, with enough items and buyers at these prices.`
                  : `There is no ${essenceAt === 'bid' ? 'bid' : 'ask'} for ${essence.name} right now, so profit can't be worked out.`}
            </p>
          )}

          {view === 'storage' && !hasInventory && (
            <p className="hint warn">No storage imported: install the CarelessToolsImportStorage userscript and import on the Import tab.</p>
          )}

          {view === 'storage' && hasInventory && (
            <section className="tiles">
              <div className="stat">
                <span>Essence</span>
                <strong>{amount(total('essenceTotal'))}</strong>
                <small>from the {keep.length} stacks worth dissolving</small>
              </div>
              <div className="stat">
                <span>Profit</span>
                <strong className={essencePrice === null ? undefined : tone(total('profit'))}>
                  {essencePrice === null ? '—' : fmt(total('profit'))}
                </strong>
                <small>over selling those items</small>
              </div>
              <div className="stat">
                <span>XP</span>
                <strong>{fmt(total('xpTotal'))}</strong>
              </div>
              <div className="stat">
                <span>Time</span>
                <strong>{formatDuration(total('secondsTotal') / speed)}</strong>
              </div>
              <div className="stat">
                <span>Better sold</span>
                <strong>{listed.length - keep.length}</strong>
                <small>stacks left out above</small>
              </div>
            </section>
          )}

          <section className="panel flush">
            <div className="card-head">
              <h2>{VIEWS.find((v) => v.id === view).label}</h2>
              <span className="hint-inline">
                {rows.length > LIMIT ? `First ${LIMIT} of ${rows.length}` : `${rows.length} rows`} · click a column to sort
              </span>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Item</th>
                    {columns.map((c) => (
                      <th key={c.id} aria-sort={c.id === column.id ? (direction > 0 ? 'ascending' : 'descending') : undefined}>
                        <button
                          type="button"
                          className="row-toggle"
                          onClick={() => setSorts({ ...sorts, [view]: { id: c.id, flip: c.id === column.id && !sort.flip } })}
                        >
                          {c.label}
                          {c.id === column.id && (direction > 0 ? ' ▲' : ' ▼')}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => (
                    <tr key={r.key}>
                      <td>
                        <span className="with-icon">
                          <Icon src={iconFor(r.item)} />
                          <span className={r.rarity === 'Common' ? undefined : `rarity-${r.rarity.toLowerCase()}`} title={`${r.rarity} ${r.item}`}>
                            {r.item}
                          </span>
                        </span>
                      </td>
                      {columns.map((c) => (
                        <td
                          key={c.id}
                          className={c.id === 'perEssence' && essencePrice !== null && r.perEssence !== null ? tone(essencePrice - r.perEssence) : undefined}
                        >
                          {c.show(r)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!shown.length && <p className="hint">Nothing to list.</p>}
          </section>
        </div>
      </div>
    </>
  )
}
