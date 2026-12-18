import { levelForXp } from '../core/xp.js'
import { hasLogItem, itemName } from '../game/collection.js'
import { JOBS, isGathering } from '../game/jobs.js'
import { RARITIES } from '../game/rarities.js'
import { HOUSE_POINTS } from '../game/housePoints.js'
import { RECIPES, materialsFor } from '../game/recipes.js'
import { skillXpGain } from '../profile/xpGain.js'
import { tierStep } from '../collection/plan.js'

// Draft of the Cheapest Clog maths. Prices are { items: { item: { Rarity: [ask, bid, avg7d, avg30d] } } }
// where ask is the lowest sell order, bid the highest buy order, and 0 (or missing) means no price.

// Which price buying a material is costed at
export const PRICE_MODES = [
  { id: 'ask', label: 'Ask', hint: 'Lowest sell order: buy now', index: 0 },
  { id: 'bid', label: 'Bid', hint: 'Highest buy order: list an order and wait', index: 1 },
  { id: 'avg7d', label: '7 day average', hint: 'Average trade price over 7 days', index: 2 },
  { id: 'avg30d', label: '30 day average', hint: 'Average trade price over 30 days', index: 3 },
]

// Selling at house points, and the market price each kind's coins per point come from by default
export const POINTS_MODE = 'points'
export const POINTS_RATE_BASIS = 'ask'

// Market fee on a sale, in basis points (3%). An import carries the game's own figure, which wins.
export const MARKET_FEE_BP = 300

// Selling the crafted items: off, one of the same prices (ask = list at the lowest sell order,
// bid = sell now to the highest buy order), or at house points
export const SELL_MODES = [
  { id: 'off', label: "Don't sell", hint: 'Count only what the materials cost' },
  ...PRICE_MODES,
  {
    id: POINTS_MODE,
    label: 'House points',
    hint: "List every crafted item at its house points × its kind's coins per point (set under House points)",
  },
]

// Market price at a mode, or for 'points' the item's house point price at `rates`
const priceOf = (prices, item, rarity, mode, rates = null) =>
  mode === POINTS_MODE
    ? pointsPrice(rates, item, rarity)
    : prices.items[item]?.[rarity]?.[PRICE_MODES.find((m) => m.id === mode)?.index ?? 0] || null

// House points: every item pays into one of these kinds, each rarity step worth 3 times more
export const HOUSE_KINDS = ['stone', 'wood', 'fish', 'crop', 'hide']
const HOUSE_RARITY_STEP = 3
// One House essence is spent as one point of any kind
export const HOUSE_ESSENCE = 'House essence'

// { kind, points } one item of this rarity converts to, rounded down as the game does for a
// single item, or null if it gives none
export function housePoints(item, rarity) {
  const entry = HOUSE_POINTS[item]
  const index = RARITIES.findIndex((r) => r.name === rarity)
  if (!entry || index < 0) return null
  return { kind: entry[0], points: Math.floor(entry[1] * HOUSE_RARITY_STEP ** index) }
}

// Coins per house point of each kind: the cheapest way to buy that kind's points on the market
// (ask price ÷ points, over every item and rarity with a price), unless `overrides` sets a number.
// With `capAtEssence`, no market rate is above the price of a House essence (typed numbers stand).
// Rates are rounded down to whole coins. Returns { kind: { rate, item, rarity, auto } }, plus the
// same under `essence` for House essence itself; rate is null when nothing prices it.
export function housePointRates(prices, overrides = {}, mode = POINTS_RATE_BASIS, capAtEssence = true) {
  const rates = Object.fromEntries(HOUSE_KINDS.map((kind) => [kind, { rate: null, auto: true }]))
  for (const [item, byRarity] of Object.entries(prices.items)) {
    for (const rarity of Object.keys(byRarity)) {
      const price = priceOf(prices, item, rarity, mode)
      const hp = housePoints(item, rarity)
      if (!price || !hp?.points || !rates[hp.kind]) continue
      const rate = price / hp.points
      if (rates[hp.kind].rate === null || rate < rates[hp.kind].rate) rates[hp.kind] = { rate, item, rarity, auto: true }
    }
  }
  for (const kind of HOUSE_KINDS) if (rates[kind].rate !== null) rates[kind].rate = Math.floor(rates[kind].rate)

  const typed = parseFloat(overrides.essence)
  const price = priceOf(prices, HOUSE_ESSENCE, 'Common', mode)
  const essence = typed > 0 ? { rate: Math.floor(typed), auto: false } : { rate: price, auto: true }
  if (essence.rate !== null) Object.assign(essence, { item: HOUSE_ESSENCE, rarity: 'Common' })
  rates.essence = essence
  if (capAtEssence && essence.rate !== null) {
    for (const kind of HOUSE_KINDS) {
      if (rates[kind].rate === null || essence.rate < rates[kind].rate) rates[kind] = { ...essence, auto: true }
    }
  }

  for (const kind of HOUSE_KINDS) {
    const set = parseFloat(overrides[kind])
    if (set > 0) rates[kind] = { rate: Math.floor(set), auto: false }
  }
  return rates
}

// An item's price from its house points at its kind's rate, or null
export function pointsPrice(rates, item, rarity) {
  const hp = housePoints(item, rarity)
  const rate = hp && rates?.[hp.kind]?.rate
  return hp?.points && rate ? Math.floor(hp.points * rate) : null
}

// Whether materials are bought, made from their own recipe, or whichever costs less
export const CRAFT_MODES = [
  { id: 'cheapest', label: 'Buy or craft, cheapest', hint: 'Make a material from its recipe when that costs less than buying it' },
  { id: 'buy', label: 'Buy only', hint: 'Always buy from the market; craft only when nobody is selling it at the chosen price' },
  { id: 'make', label: 'Craft only', hint: 'Always make from the recipe when there is one: the cost from raw materials' },
]

// What one unit of an item costs, buying it at the chosen price or making it from its own recipe
// (a Steel bar can be bought, or smelted from Iron and Coal), as `craft` allows.
// Returns { cost, how: 'buy' | 'make', noPrice, inputs } (`inputs`: what making one takes, each
// priced the same way) or null when it can't be had. `noPrice` is true when
// the item (or something it is made from) has no market price in this mode, so its craft price is
// used instead. `seen` stops recipe loops.
export function unitCost(prices, item, rarity, mode = 'ask', craft = 'cheapest', seen = new Set()) {
  const id = `${item}|${rarity}`
  if (seen.has(id)) return null
  const buy = priceOf(prices, item, rarity, mode)
  let make = null
  let makeNoPrice = false
  const inputs = []
  // Buy only still crafts when there is nothing to buy
  if (RECIPES[item] && (craft !== 'buy' || buy === null)) {
    seen.add(id)
    let total = 0
    for (const m of materialsFor(item, 1, rarity)) {
      const part = unitCost(prices, m.material, m.rarity, mode, craft, seen)
      if (!part) {
        total = null
        break
      }
      inputs.push({ ...m, unit: part.cost, how: part.how, noPrice: part.noPrice, inputs: part.inputs })
      total += part.cost * m.quantity
      makeNoPrice ||= part.noPrice
    }
    seen.delete(id)
    make = total
  }
  if (craft === 'make' && make !== null) return { cost: make, how: 'make', noPrice: makeNoPrice, inputs }
  if (buy !== null && (make === null || buy <= make)) return { cost: buy, how: 'buy', noPrice: false }
  if (make === null) return null
  return { cost: make, how: 'make', noPrice: buy === null || makeNoPrice, inputs }
}

// Which tiers each rarity lists when nothing is set: just the next one
export const DEFAULT_TIER_RANGE = { min: 1, max: 'next' }

// Every processing tier in each rarity's range, priced from the market (less what the crafted
// items sell for, if selling is on) and ranked by profit per point, best first.
// `tiers` is { Rarity: { min, max } }: rows are listed for tiers ending at or above `min` and at or
// below `max` (a milestone such as 1000, or 'next' for just the next tier); `off` lists none.
// Each tier of an item is its own row, starting where the one before it ends; tiers below `min`
// are still worked through (their XP and counts carry on), just not listed.
// Gathering uses no materials, so it isn't priced here (its cost is time).
// `sellRates` (housePointRates) prices crafted items from their house points: all of them when
// selling at House points, otherwise only those with no market price at the sell price.
export function cheapestSteps({ profile, mode = 'ask', craft = 'cheapest', sell = 'off', tiers = {}, sellRates = null }) {
  const prices = profile.prices ?? { items: {} }
  // Selling pays the market fee
  const feeBp = prices.taxBp ?? MARKET_FEE_BP
  const keep = 1 - feeBp / 10000
  // One unit's cost doesn't depend on how many are bought, so work each out once
  const unitCache = new Map()
  const unitOf = (material, rarity) => {
    const key = `${material}|${rarity}`
    if (!unitCache.has(key)) unitCache.set(key, unitCost(prices, material, rarity, mode, craft))
    return unitCache.get(key)
  }
  const rows = []
  for (const job of JOBS) {
    if (isGathering(job.skill) || !hasLogItem(job) || !RECIPES[job.name]) continue
    const startXp = profile.skillXp[job.skill] ?? 0
    if (job.level > levelForXp(startXp)) continue
    const xpGain = skillXpGain(profile, job.skill)
    const speed = profile.speed[job.skill] ?? 0
    const item = itemName(job)
    for (const rarity of RARITIES) {
      const { min, max, off } = tiers[rarity.name] ?? DEFAULT_TIER_RANGE
      if (off || max === null) continue
      let collected = profile.collection[item]?.[rarity.name] ?? 0
      // XP carries from tier to tier, so later tiers burn less
      let xp = startXp
      for (;;) {
        const step = tierStep(job, rarity, collected, xp, xpGain, speed)
        if (step.done || (max !== 'next' && step.to > max)) break
        collected = step.to
        xp += step.xpGained
        if (step.to >= min) {
          const row = priceStep(step)
          if (row) rows.push(row)
        }
        if (max === 'next') break
      }

      // Materials are priced one unit at a time, so a big step is only as accurate as the quote
      function priceStep(step) {
        if (!step.points) return null
        let cost = 0
        const parts = []
        for (const m of step.materials) {
          const unit = unitOf(m.material, m.rarity)
          if (!unit) return null
          cost += unit.cost * m.quantity
          parts.push({ ...m, unit: unit.cost, how: unit.how, noPrice: unit.noPrice, inputs: unit.inputs })
        }
        // Every item crafted can be sold; with no price in this mode the sale just isn't counted
        const marketSale = sell === 'off' || sell === POINTS_MODE ? null : priceOf(prices, item, rarity.name, sell)
        const unitSale = sell === 'off' ? null : (marketSale ?? pointsPrice(sellRates, item, rarity.name))
        const items = step.items * (job.makes ?? 1)
        const revenue = unitSale ? unitSale * keep * items : 0
        const profit = revenue - cost
        return {
          job: job.name,
          item,
          skill: job.skill,
          rarity: rarity.name,
          from: step.from,
          to: step.to,
          points: step.points,
          seconds: step.seconds,
          cost,
          items,
          attempts: step.attempts,
          xpGained: step.xpGained,
          unitSale,
          // Sale priced from house points: no market price for the crafted item
          saleFromPoints: marketSale === null && unitSale !== null,
          taxBp: feeBp,
          revenue,
          // What the sale leaves after the materials: negative when the materials cost more
          profit,
          noSale: sell !== 'off' && !unitSale,
          perPoint: profit / step.points,
          parts,
        }
      }
    }
  }
  return rows.sort((a, b) => b.perPoint - a.perPoint)
}

// The cheapest set of rows that adds up to at least `goal` points. Each item/rarity offers only
// its next listed tier, so a tier is never planned before the one under it. Greedy: take the best
// profit / point on offer until the goal is met. The last pick usually overshoots, so at every
// point along the way the plan could instead stop with the single row that covers all that is
// left; the most profitable (cheapest) of those finishes is the plan.
// Returns { rows (in pick order), points, profit, cost, revenue, attempts, parts, crafts, short },
// where `parts` is what to buy, `crafts` the materials to make from those first, and `short` is the points still missing when the rows run out before the goal.
export function planForGoal(rows, goal) {
  const chains = new Map()
  for (const r of rows) {
    const key = `${r.job}|${r.rarity}`
    if (!chains.has(key)) chains.set(key, [])
    chains.get(key).push(r)
  }
  for (const chain of chains.values()) chain.sort((a, b) => a.to - b.to)
  const next = new Map([...chains.keys()].map((key) => [key, 0]))
  const offered = () => [...chains].map(([key, chain]) => chain[next.get(key)]).filter(Boolean)
  const profitOf = (list) => list.reduce((sum, r) => sum + r.profit, 0)

  const picked = []
  let points = 0
  let best = null
  while (points < goal) {
    const offer = offered()
    if (!offer.length) break
    // Stop here with the cheapest row that finishes the goal on its own
    const finishers = offer.filter((r) => points + r.points >= goal)
    if (finishers.length) {
      const finish = finishers.reduce((a, b) => (b.profit > a.profit ? b : a))
      const candidate = [...picked, finish]
      if (!best || profitOf(candidate) > profitOf(best)) best = candidate
    }
    // Or carry on with the best profit / point
    const pick = offer.reduce((a, b) => (b.perPoint > a.perPoint ? b : a))
    picked.push(pick)
    points += pick.points
    next.set(`${pick.job}|${pick.rarity}`, next.get(`${pick.job}|${pick.rarity}`) + 1)
  }
  // Pure greedy reaching the goal is one of the candidates already; running out isn't
  const chosen = best ?? picked
  return summarise(chosen, goal)
}

// Shopping list: every row's materials merged by material and rarity, largest cost first. A
// material made rather than bought is listed under `crafts`, and what it takes joins the list.
// What `owned` ({ item: { Rarity: qty } }) already holds is left out: an owned crafted material
// also drops what making it would take.
// Returns { parts, crafts, cost (of the parts) }.
export function shoppingList(rows, owned = {}) {
  const used = new Map()
  const bought = new Map()
  const made = new Map()
  const add = (part, quantity) => {
    const list = part.how === 'make' ? made : bought
    const key = `${part.material}|${part.rarity}`
    const taken = used.get(key) ?? 0
    const fromStock = Math.min(quantity, Math.max(0, (owned[part.material]?.[part.rarity] ?? 0) - taken))
    used.set(key, taken + fromStock)
    quantity -= fromStock
    if (quantity <= 0) return
    const same = list.get(key)
    if (same) same.quantity += quantity
    else list.set(key, { ...part, quantity })
    if (part.how === 'make') for (const input of part.inputs) add(input, input.quantity * quantity)
  }
  for (const p of rows.flatMap((r) => r.parts)) add(p, p.quantity)
  const byCost = (list) => [...list.values()].sort((a, b) => b.quantity * b.unit - a.quantity * a.unit)
  const parts = byCost(bought)
  return { parts, crafts: byCost(made), cost: parts.reduce((sum, p) => sum + p.quantity * p.unit, 0) }
}

function summarise(rows, goal) {
  const total = (key) => rows.reduce((sum, r) => sum + r[key], 0)
  const points = total('points')
  const { parts, crafts } = shoppingList(rows)
  return {
    rows,
    points,
    profit: total('profit'),
    cost: total('cost'),
    revenue: total('revenue'),
    attempts: total('attempts'),
    parts,
    crafts,
    short: Math.max(0, goal - points),
  }
}
