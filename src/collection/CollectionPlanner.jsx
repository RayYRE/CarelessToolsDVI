import { useMemo, useState } from 'react'
import SkillChips from '../components/SkillChips.jsx'
import XpInput from '../components/XpInput.jsx'
import { num } from '../core/format.js'
import { usePersistentState } from '../core/storage.js'
import { levelForXp, oddsMultiplier, rarityChances } from '../core/xp.js'
import { MILESTONES, hasLogItem, itemName, nextMilestoneIndex } from '../game/collection.js'
import { JOBS, SKILL_GROUPS, isGathering } from '../game/jobs.js'
import { hasXpSources, skillXpGain } from '../profile/xpGain.js'
import CollectionLog from './CollectionLog.jsx'
import { RARITIES } from '../game/rarities.js'
import { expandGatherStep, maximisePoints, maximisePointsAll, runPlan } from './plan.js'
import SearchSettings from './SearchSettings.jsx'
import TierPlan from './TierPlan.jsx'

const DEFAULTS = {
  skill: 'Smithing',
}

// Stable empty plan so the memo below doesn't rerun every render
const NO_STEPS = []

// One skill's settings (sidebar), tier plan and collection log
function SkillPlanner({ skill, profile, setProfile, settings, set }) {
  const { logGroups, plans } = settings
  const { skillXp, speed, collection, luck, rareFind } = profile
  // XP gain that applies to this skill (stats total minus bonuses for other skill types)
  const xpGain = skillXpGain(profile, skill)
  const currentXp = skillXp[skill] ?? 0
  const currentLevel = levelForXp(currentXp)
  const hasCollection = Object.keys(collection).length > 0

  const skillSpeed = speed[skill] ?? 0
  // Gathering rolls each item's rarity with luck instead of picking it
  const gathering = isGathering(skill)
  const odds = oddsMultiplier(luck[skill] ?? 0, rareFind)
  const chances = useMemo(() => rarityChances(odds), [odds])

  // Planned tier steps for this skill, in the order they were added
  const steps = plans?.[skill] ?? NO_STEPS
  const setSteps = (next) => set({ plans: { ...plans, [skill]: next } })
  const plan = useMemo(
    () => runPlan({ steps, startXp: currentXp, xpGain, speed: skillSpeed, collection, chances }),
    [steps, currentXp, xpGain, skillSpeed, collection, chances],
  )

  // Build the plan that earns the most points from what's in storage
  const inventory = profile.inventory?.items ?? {}
  const hasInventory = Object.keys(inventory).length > 0
  const [maximiseNote, setMaximiseNote] = useState(null)
  // Item levels and rarities switched off for the search, per skill
  const searchOff = settings.searchOff?.[skill] ?? {}
  const setSearchOff = (next) => set({ searchOff: { ...settings.searchOff, [skill]: next } })
  // Gathering search depth (steps planned), per skill
  const searchRank = settings.searchRank?.[skill] ?? 'points'
  const setSearchRank = (r) => set({ searchRank: { ...settings.searchRank, [skill]: r } })
  const searchDepth = settings.searchDepth?.[skill] ?? 10
  const setSearchDepth = (n) => set({ searchDepth: { ...settings.searchDepth, [skill]: n } })
  const jobLevels = [
    ...new Set(JOBS.filter((j) => j.skill === skill && hasLogItem(j)).map((j) => j.level)),
  ].sort(
    (a, b) => a - b,
  )
  const maximise = () => {
    if (steps.length && !window.confirm(`Replace your ${steps.length} planned steps?`)) return
    const best = maximisePoints({
      skill,
      startXp: currentXp,
      xpGain,
      speed: skillSpeed,
      collection,
      inventory,
      off: searchOff,
      chances,
      depth: searchDepth,
      rank: searchRank,
    })
    setSteps(best)
    setMaximiseNote(
      best.length
        ? gathering
          ? `Planned ${best.length} steps, ${searchRank === 'points' ? 'most points per action' : 'fewest gathers'} first.`
          : `Planned ${best.length} steps using only what's in your storage.`
        : `Nothing in your storage completes a ${skill} tier with these settings.`,
    )
  }

  return (
    <div className="layout">
      <aside className="sidebar">
        <section className="panel side-card">
          <h3 className="label">Your {skill}</h3>
          <XpInput
            label="Current"
            xp={currentXp}
            onChange={(v) => setProfile({ skillXp: { ...skillXp, [skill]: v } })}
          />
          <div className="pair">
            <label>
              XP gain %
              <input type="number" value={profile.xpGain} onChange={(e) => setProfile({ xpGain: num(e.target.value) })} />
            </label>
            <label>
              Speed %
              <input
                type="number"
                min={0}
                value={skillSpeed}
                onChange={(e) => setProfile({ speed: { ...speed, [skill]: num(e.target.value) } })}
              />
            </label>
          </div>
          {gathering && (
            <div className="pair">
              <label title="Tool (Uncommon +25%, Rare +75%, Epic +200%, Legendary +500%) + amulet">
                Luck %
                <input
                  type="number"
                  min={0}
                  value={luck[skill] ?? 0}
                  onChange={(e) => setProfile({ luck: { ...luck, [skill]: num(e.target.value) } })}
                />
              </label>
              <label title="Hunter's brew, Vein Blessing, hot skill, town events, lucky shrine, Rare-find mastery">
                Rare-find %
                <input type="number" min={0} value={rareFind} onChange={(e) => setProfile({ rareFind: num(e.target.value) })} />
              </label>
            </div>
          )}
          {hasXpSources(profile) || !profile.xpGain ? (
            <p>{xpGain}% XP gain applies to {skill}.</p>
          ) : (
            <p className="warn">
              XP gain sources not imported, may be inaccurate. <a href="#import">Fix</a>
            </p>
          )}
        </section>

        <SearchSettings
          levels={jobLevels}
          playerLevel={currentLevel}
          off={searchOff}
          onChange={setSearchOff}
          gathering={gathering}
          depth={searchDepth}
          onDepth={setSearchDepth}
          rank={searchRank}
          onRank={setSearchRank}
        />
      </aside>

      <div className="content">
        <TierPlan
          plan={plan}
          startLevel={currentLevel}
          onRemove={(indices) => setSteps(steps.filter((_, j) => !indices.includes(j)))}
          onClear={() => setSteps([])}
          onReorder={(order) => setSteps(order.map((i) => steps[i]))}
          gathering={gathering}
          canMaximise={gathering || hasInventory}
          onMaximise={maximise}
          note={maximiseNote}
        />

        {!hasCollection && (
          <p className="hint">
            No collection imported yet. <a href="#import">Import your character</a> to see your real collection log.
          </p>
        )}

        <CollectionLog
          skill={skill}
          level={currentLevel}
          collection={collection}
          shown={logGroups?.[skill] ?? {}}
          onShown={(groups) => set({ logGroups: { ...logGroups, [skill]: groups } })}
          plan={plan}
          xpGain={xpGain}
          speed={skillSpeed}
          chances={chances}
          // The step is pinned to the tier it aims for now, so reordering never changes it
          onPlan={(job, rarity) => {
            const j = JOBS.find((x) => x.name === job)
            const next = MILESTONES[nextMilestoneIndex(plan.have(itemName(j), rarity))]
            if (gathering) {
              // Same as Calculate points: the other rarities this tier fills come first as steps
              const { steps: added } = expandGatherStep({
                job: j,
                rarity: RARITIES.find((r) => r.name === rarity),
                rarities: RARITIES,
                chances,
                xpGain,
                speed: skillSpeed,
                have: plan.have,
                xp: plan.xp,
              })
              setSteps([...steps, ...added])
              return
            }
            setSteps([...steps, { job, rarity, to: next }])
          }}
          onUnplan={(job, rarity) => setSteps(steps.filter((s) => s.job !== job || s.rarity !== rarity))}
        />
      </div>
    </div>
  )
}

// All: one tier plan and one search across every processing skill, with each skill's XP and
// speed in the sidebar and each skill's collection log below.
const ALL = 'All'

function AllPlanner({ profile, setProfile, settings, set }) {
  const skills = SKILL_GROUPS.Processing
  const { skillXp, speed, collection } = profile
  const [note, setNote] = useState(null)
  const gains = Object.fromEntries(skills.map((s) => [s, skillXpGain(profile, s)]))
  const levels = Object.fromEntries(skills.map((s) => [s, levelForXp(skillXp[s] ?? 0)]))

  const steps = settings.plans?.[ALL] ?? NO_STEPS
  const setSteps = (next) => set({ plans: { ...settings.plans, [ALL]: next } })
  const perSkill = useMemo(
    () => Object.fromEntries(skills.map((s) => [s, { startXp: skillXp[s] ?? 0, speed: speed[s] ?? 0, xpGain: gains[s] }])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [skillXp, speed, profile.xpGain, profile.xpGainSources],
  )
  const plan = useMemo(() => runPlan({ steps, collection, skills: perSkill }), [steps, collection, perSkill])

  const inventory = profile.inventory?.items ?? {}
  const hasInventory = Object.keys(inventory).length > 0
  const searchOff = settings.searchOff?.[ALL] ?? {}
  const searchDepth = settings.searchDepth?.[ALL] ?? 100
  const jobLevels = [
    ...new Set(JOBS.filter((j) => skills.includes(j.skill) && hasLogItem(j)).map((j) => j.level)),
  ].sort((a, b) => a - b)

  const maximise = () => {
    if (steps.length && !window.confirm(`Replace your ${steps.length} planned steps?`)) return
    // Skills switched off in Settings are left out of the search, but still run in the plan
    const enabled = Object.fromEntries(Object.entries(perSkill).filter(([s]) => !searchOff.skills?.includes(s)))
    const best = maximisePointsAll({ skills: enabled, collection, inventory, off: searchOff, maxSteps: searchDepth })
    setSteps(best)
    setNote(
      best.length
        ? `Planned ${best.length} steps across all processing skills using only what's in your storage.`
        : 'Nothing in your storage completes a tier with these settings.',
    )
  }
  const planStep = (job, rarity) => {
    const j = JOBS.find((x) => x.name === job)
    const to = MILESTONES[nextMilestoneIndex(plan.have(itemName(j), rarity))]
    setSteps([...steps, { job, rarity, to }])
  }
  const unplanStep = (job, rarity) => setSteps(steps.filter((s) => s.job !== job || s.rarity !== rarity))

  return (
    <div className="layout">
      <aside className="sidebar">
        <section className="panel side-card">
          <h3 className="label">Your processing skills</h3>
          <label>
            XP gain %
            <input type="number" value={profile.xpGain} onChange={(e) => setProfile({ xpGain: num(e.target.value) })} />
          </label>
          {hasXpSources(profile) || !profile.xpGain ? (
            <p>Applies to every skill, minus any source that doesn't apply to it.</p>
          ) : (
            <p className="warn">
              XP gain sources not imported, may be inaccurate. <a href="#import">Fix</a>
            </p>
          )}
          {skills.map((s) => (
            <XpInput
              key={s}
              label={s}
              xp={skillXp[s] ?? 0}
              onChange={(v) => setProfile({ skillXp: { ...skillXp, [s]: v } })}
            >
              <label>
                Speed %
                <input
                  type="number"
                  min={0}
                  value={speed[s] ?? 0}
                  onChange={(e) => setProfile({ speed: { ...speed, [s]: num(e.target.value) } })}
                />
              </label>
            </XpInput>
          ))}
        </section>

        <SearchSettings
          levels={jobLevels}
          playerLevel={Math.max(...Object.values(levels))}
          off={searchOff}
          onChange={(next) => set({ searchOff: { ...settings.searchOff, [ALL]: next } })}
          gathering={false}
          skills={skills}
          depth={searchDepth}
          onDepth={(n) => set({ searchDepth: { ...settings.searchDepth, [ALL]: n } })}
        />
      </aside>

      <div className="content">
        <TierPlan
          plan={plan}
          startLevel={0}
          onRemove={(indices) => setSteps(steps.filter((_, j) => !indices.includes(j)))}
          onClear={() => setSteps([])}
          onReorder={(order) => setSteps(order.map((i) => steps[i]))}
          gathering={false}
          canMaximise={hasInventory}
          onMaximise={maximise}
          note={note}
        />

        {!Object.keys(collection).length && (
          <p className="hint">
            No collection imported yet. <a href="#import">Import your character</a> to see your real collection log.
          </p>
        )}

        {skills.map((s) => (
          <CollectionLog
            key={s}
            skill={s}
            level={levels[s]}
            collection={collection}
            shown={settings.logGroups?.[s] ?? {}}
            onShown={(groups) => set({ logGroups: { ...settings.logGroups, [s]: groups } })}
            plan={plan}
            xpGain={gains[s]}
            speed={speed[s] ?? 0}
            onPlan={planStep}
            onUnplan={unplanStep}
          />
        ))}
      </div>
    </div>
  )
}

export default function CollectionPlanner({ profile, setProfile }) {
  const [settings, set] = usePersistentState('collection-planner', DEFAULTS)
  const { skill } = settings
  const common = { profile, setProfile, settings, set }
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Collection log Planner</h1>
          <p className="lead">Pick tiers from your log to build a plan, or let Calculate points find the most points for you.</p>
        </div>
      </div>
      <section className="panel toolbar">
        <SkillChips
          options={[...SKILL_GROUPS.Gathering, { value: ALL, label: 'All processing' }, ...SKILL_GROUPS.Processing]}
          value={skill}
          onChange={(s) => set({ skill: s })}
        />
      </section>
      {skill === ALL ? <AllPlanner {...common} /> : <SkillPlanner key={skill} skill={skill} {...common} />}
    </>
  )
}
