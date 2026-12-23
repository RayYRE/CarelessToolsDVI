import { pointsPrice } from '../cheapest/costs.js'
import { DISSOLVABLE } from '../game/alchemy.js'
import { RARITIES } from '../game/rarities.js'

export const ESSENCES = [
  { id: 'house', name: 'House essence', level: 1 },
  { id: 'boss', name: 'Boss essence', level: 15 },
  { id: 'enhance', name: 'Enhance essence', level: 30 },
]

// Bonus of a Common, unenhanced flask, as a fraction
export const FLASKS = [
  { id: 'none', name: 'No flask', bonus: 0 },
  { id: 'bronze', name: 'Bronze flask', bonus: 0.2 },
  { id: 'iron', name: 'Iron flask', bonus: 0.45 },
  { id: 'steel', name: 'Steel flask', bonus: 0.7 },
  { id: 'cobalt', name: 'Cobalt flask', bonus: 0.95 },
  { id: 'meteoric', name: 'Meteoric flask', bonus: 1.2 },
]

// Every item and rarity the Cauldron takes
export const DISSOLVES = DISSOLVABLE.flatMap(([item, level, boss, processed, byRarity]) =>
  RARITIES.flatMap((rarity, i) => {
    if (!byRarity[i]) return []
    const [essence, xp, seconds] = byRarity[i]
    return [{ key: `${item}|${rarity.name}`, item, rarity: rarity.name, level, boss: boss === 1, processed: processed === 1, essence, xp, seconds }]
  }),
)

// What an item's xp is multiplied by for the worn flask (an item ID, see parse.js) and the Craft
// speed mastery (%). Both speed dissolving up by more than they raise xp an hour.
export function xpFactorFor(flaskId, masteryPercent) {
  const flask = FLASKS[(flaskId % 1000) - 769]
  const mastery = masteryPercent / 100
  const fromFlask = flask ? flaskStats(flask, RARITIES[Math.floor((flaskId % 10000) / 1000)]?.name, Math.floor(flaskId / 10000)).xpFactor : 1
  return (fromFlask * (1 + 0.35 * mastery)) / (1 + mastery)
}

// A flask's rarity multiplies its bonus, and each + adds 6% of that (tools stop at +20)
const FLASK_RARITY = [1, 1.3, 1.6, 2.2, 3]
export const MAX_PLUS = 20

// { bonus: speed bonus as a fraction, xpFactor: what an item's xp is multiplied by }. A rarer
// flask raises xp an hour along with speed, but a + adds speed only, so each item pays less xp.
export function flaskStats(flask, rarity, plus) {
  const index = Math.max(0, RARITIES.findIndex((r) => r.name === rarity))
  const unenhanced = flask.bonus * FLASK_RARITY[index]
  const bonus = unenhanced * (1 + 0.06 * Math.min(MAX_PLUS, Math.max(0, plus)))
  return { bonus, xpFactor: (1 + unenhanced) / (1 + bonus) }
}

// Market price at 0 (ask) or 1 (bid), or null when there are no orders
export const marketPrice = (prices, item, rarity, index) => prices?.items[item]?.[rarity]?.[index] || null

// What an item can be bought or sold at: an order book price, or its house points × the coins
// per point of its kind
export const PRICE_OPTIONS = [
  { id: 'ask', label: 'Ask', index: 0 },
  { id: 'bid', label: 'Bid', index: 1 },
  { id: 'house', label: 'House pts' },
]

export const priceAt = (prices, rates, item, rarity, mode) =>
  mode === 'house' ? pointsPrice(rates, item, rarity) : marketPrice(prices, item, rarity, mode === 'bid' ? 1 : 0)

// Storage the Cauldron takes, with what dissolving each whole stack gives. `essencePrice` is what
// a unit of the chosen essence costs on the market: selling the item (raw ones at `rawMode`, processed ones
// at `processedMode`, after the fee) and buying essence instead is better when that buys more than dissolving gives.
export function storageRows({ inventory, prices, essencePrice, feeBp, rawMode = 'bid', processedMode = 'house', rates = null }) {
  return DISSOLVES.flatMap((d) => {
    const qty = inventory[d.item]?.[d.rarity] ?? 0
    if (!qty) return []
    const unit = priceAt(prices, rates, d.item, d.rarity, d.processed ? processedMode : rawMode)
    const sale = unit ? unit * (1 - feeBp / 10000) * qty : null
    const essenceTotal = d.essence * qty
    const worth = essencePrice ? essenceTotal * essencePrice : null
    return [
      {
        ...d,
        qty,
        essenceTotal,
        xpTotal: d.xp * qty,
        secondsTotal: d.seconds * qty,
        sale,
        worth,
        // What dissolving earns over selling the items; an item with no price gives nothing up
        profit: worth === null ? null : worth - (sale ?? 0),
        sellInstead: sale !== null && worth !== null && sale > worth,
      },
    ]
  })
}
