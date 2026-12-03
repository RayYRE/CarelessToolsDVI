import { useMemo } from 'react'
import Icon from '../components/Icon.jsx'
import IconSelect from '../components/IconSelect.jsx'
import SkillChips from '../components/SkillChips.jsx'
import XpInput from '../components/XpInput.jsx'
import { fmt, formatDuration, num, pct } from '../core/format.js'
import { usePersistentState } from '../core/storage.js'
import {
  actionTime,
  expectedMultiplier,
  failChance,
  fixedCountPlan,
  gatheringPlan,
  levelForXp,
  oddsMultiplier,
  rarityChances,
  xpForLevel,
  xpPerAction,
} from '../core/xp.js'
import { jobIcon, skillIcon } from '../game/icons.js'
import { FAILURES, JOBS, SKILL_GROUPS, isGathering } from '../game/jobs.js'
import { MAX_LEVEL } from '../game/levels.js'
import { hasXpSources, skillXpGain } from '../profile/xpGain.js'
import CountsPanel from './CountsPanel.jsx'
import DropPanel from './DropPanel.jsx'
import FailurePanel from './FailurePanel.jsx'
import LuckPanel from './LuckPanel.jsx'

// This tool's own settings; the player's stats live in the shared profile
const DEFAULTS = {
  skill: 'Mining',
  jobId: 0,
  targetXp: xpForLevel(99),
  // Processing: number of rarer actions in the mix
  counts: { Uncommon: 0, Rare: 0, Epic: 0, Legendary: 0 },
}

export default function XpCalculator({ profile, setProfile }) {
  const [settings, set] = usePersistentState('xp-calc-settings', DEFAULTS)
  const { skill, jobId, targetXp, counts } = settings
  const { skillXp, luck, speed, rareFind } = profile
  // XP gain that applies to this skill (stats total minus bonuses for other skill types)
  const xpGain = skillXpGain(profile, skill)
  const currentXp = skillXp[skill] ?? 0

  const gathering = isGathering(skill)
  const skillJobs = useMemo(() => JOBS.filter((j) => j.skill === skill), [skill])
  const job = skillJobs.find((j) => j.id === jobId) ?? skillJobs[0]
  const currentLevel = levelForXp(currentXp)
  const remaining = Math.max(0, targetXp - currentXp)

  const odds = oddsMultiplier(luck[skill] ?? 0, rareFind)
  const skillSpeed = speed[skill] ?? 0
  const chances = rarityChances(odds)
  const avgMultiplier = expectedMultiplier(chances)

  const failure = FAILURES[skill]
  const targetLevel = levelForXp(targetXp)

  // Average rarity XP multiplier for a gathering job; stalls get no rarity bonus
  const multiplierFor = (j) => (j.stall ? 1 : avgMultiplier)

  const rows = skillJobs.map((j) => {
    // Seconds per action right now; the plans recalculate it as the level (and its bonus) rises
    const time = actionTime(j.time, skillSpeed, currentLevel - j.level)
    const plan = gathering
      ? gatheringPlan(j, currentXp, targetXp, xpPerAction(j.xp, multiplierFor(j), xpGain), skillSpeed)
      : fixedCountPlan(j, currentXp, targetXp, xpGain, counts, skillSpeed)
    // Averages per attempt over the whole grind, failures and stuns included.
    // With nothing left to earn, fall back to the rate at the current level.
    const fail = failChance(j, currentLevel)
    const perAction = plan.actions
      ? plan.xpGained / plan.actions
      : xpPerAction(j.xp, gathering ? multiplierFor(j) : 1, xpGain) * (1 - fail)
    const xpPerHour = plan.seconds
      ? (plan.xpGained / plan.seconds) * 3600
      : (perAction / (time + fail * (j.fail?.stun ?? 0))) * 3600
    // Gathering worst case: no luck at all, every drop Common (×1)
    const maxPlan = gathering
      ? gatheringPlan(j, currentXp, targetXp, xpPerAction(j.xp, 1, xpGain), skillSpeed)
      : null
    return { ...j, time, plan, maxPlan, fail, perAction, xpPerHour, actions: plan.actions, seconds: plan.seconds }
  })
  const selected = rows.find((r) => r.id === job.id)
  const gain = (1 + xpGain / 100).toFixed(2)

  const changeSkill = (newSkill) => {
    const jobs = JOBS.filter((j) => j.skill === newSkill)
    const newLevel = levelForXp(skillXp[newSkill] ?? 0)
    // Default to the best unlocked job, and make sure the target is above the new skill's XP
    const best = jobs.filter((j) => j.level <= newLevel).at(-1) ?? jobs[0]
    const minTarget = xpForLevel(Math.min(newLevel + 1, MAX_LEVEL))
    set({ skill: newSkill, jobId: best.id, targetXp: Math.max(targetXp, minTarget) })
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>XP calculator</h1>
          <p className="lead">How many actions and how long to reach a level, and which job gets you there fastest.</p>
        </div>
      </div>

      <section className="panel toolbar">
        <SkillChips options={Object.values(SKILL_GROUPS).flat()} value={skill} onChange={changeSkill} />
        <div style={{ width: 240 }}>
          <IconSelect
            label="Job"
            value={job.id}
            onChange={(jobId) => set({ jobId })}
            options={skillJobs.map((j) => ({
              value: j.id,
              label: j.name,
              detail: `lvl ${j.level}`,
              icon: jobIcon(j),
            }))}
          />
        </div>
      </section>

      <div className="layout">
        <aside className="sidebar">
          <section className="panel side-card">
            <h3 className="label">Levels</h3>
            <XpInput
              label={`Current ${skill}`}
              xp={currentXp}
              onChange={(v) => setProfile({ skillXp: { ...skillXp, [skill]: v } })}
            />
            <XpInput label="Target" xp={targetXp} onChange={(v) => set({ targetXp: v })} />
            <p>Filled by Import. Type a level or an XP amount.</p>
          </section>

          <section className="panel side-card">
            <h3 className="label">Bonuses</h3>
            <div className="pair">
              <label>
                XP gain %
                <input
                  type="number"
                  value={profile.xpGain}
                  onChange={(e) => setProfile({ xpGain: num(e.target.value) })}
                />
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
            {hasXpSources(profile) || !profile.xpGain ? (
              <p>{xpGain}% XP gain applies to {skill}.</p>
            ) : (
              <p className="warn">
                XP gain sources not imported, may be inaccurate. <a href="#import">Fix</a>
              </p>
            )}
            {gathering && (
              <>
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
                    <input
                      type="number"
                      min={0}
                      value={rareFind}
                      onChange={(e) => setProfile({ rareFind: num(e.target.value) })}
                    />
                  </label>
                </div>
                <p>
                  Odds ×{odds.toLocaleString(undefined, { maximumFractionDigits: 2 })}. Luck = tool + amulet;
                  rare-find = brew, Vein Blessing, hot skill, events, shrine and mastery added together.
                </p>
              </>
            )}
          </section>
        </aside>

        <div className="content">
          <section className="tiles">
            <div className="stat">
              <span>{gathering ? 'Expected actions' : 'Actions needed'}</span>
              <strong>
                {gathering && '≈ '}
                {fmt(selected.actions)}
              </strong>
              <small>{formatDuration(selected.seconds)}, excluding movement</small>
            </div>
            {gathering && (
              <div className="stat">
                <span>Max actions (all Common)</span>
                <strong>{fmt(selected.maxPlan.actions)}</strong>
                <small>{formatDuration(selected.maxPlan.seconds)}</small>
              </div>
            )}
            <div className="stat">
              <span>XP to level {targetLevel}</span>
              <strong>{fmt(remaining)}</strong>
              <small>
                {currentLevel} → {targetLevel}
              </small>
            </div>
            <div className="stat">
              <span>Avg XP / action</span>
              <strong>{selected.perAction.toLocaleString(undefined, { maximumFractionDigits: 2 })}</strong>
              <small>
                {+selected.time.toFixed(2)}s / action
                {selected.time !== job.time &&
                  ` (base ${job.time}s${skillSpeed ? `, +${skillSpeed}% speed` : ''}${
                    currentLevel > job.level ? `, +${((currentLevel - job.level) * 0.5).toFixed(1)}% level` : ''
                  })`}
              </small>
            </div>
          </section>

          {job.level > currentLevel && (
            <p className="warn" style={{ margin: 0 }}>
              Requires level {job.level}: you are level {currentLevel}.
            </p>
          )}
          <details className="how">
            <summary>How this is worked out</summary>
            <p className="formula">
              {gathering
                ? `⌈ ${fmt(remaining)} ÷ (${job.xp}${job.stall ? '' : ` × avg ×${avgMultiplier.toFixed(4)}`} × ${gain}${job.fail ? ' × success' : ''}) ⌉ = ${fmt(selected.actions)}`
                : `${fmt(selected.plan.fixedActions)} rarer + ⌈ (${fmt(remaining)} − ${fmt(selected.plan.fixedXp)}) ÷ (${job.xp} × ${gain}${job.fail ? ' × success' : ''}) ⌉ Common = ${fmt(selected.actions)}`}
            </p>
            {gathering && !job.stall && <p className="hint">Average over many actions: actual luck will vary.</p>}
            {selected.plan.failed > 0 && (
              <p className="hint">
                Includes ≈{fmt(selected.plan.failed)} {failure.noun.toLowerCase()} attempts that give no XP. Success
                chance is recalculated at every level-up.
              </p>
            )}
          </details>

          {failure && job.fail && (
            <FailurePanel
              failure={failure}
              job={job}
              currentLevel={currentLevel}
              targetLevel={targetLevel}
              failed={selected.plan.failed}
            />
          )}

          <section className="panel flush">
            <div className="card-head">
              <h2 className="with-icon">
                <Icon src={skillIcon(skill)} size={20} />
                Every {skill} job
              </h2>
              <span>Click one to plan with it</span>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Job</th>
                    <th>Lvl</th>
                    {failure && <th>{failure.noun} now</th>}
                    <th>Avg XP/action</th>
                    <th>XP/hr</th>
                    <th>Actions</th>
                    {gathering && <th>Max (all Common)</th>}
                    <th>Time</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr
                      key={r.id}
                      className={[r.id === job.id && 'selected', r.level > currentLevel && 'locked']
                        .filter(Boolean)
                        .join(' ')}
                      onClick={() => set({ jobId: r.id })}
                    >
                      <td>
                        {r.category && <span className="cat">{r.category}</span>}
                        <span className="with-icon">
                          <Icon src={jobIcon(r)} />
                          {r.name}
                        </span>
                      </td>
                      <td>{r.level}</td>
                      {failure && <td>{pct(r.fail)}</td>}
                      <td>{r.perAction.toLocaleString(undefined, { maximumFractionDigits: 1 })}</td>
                      <td>{fmt(r.xpPerHour)}</td>
                      <td>{fmt(r.actions)}</td>
                      {gathering && <td>{fmt(r.maxPlan.actions)}</td>}
                      <td>{formatDuration(r.seconds)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {gathering ? (
            <LuckPanel xpGain={xpGain} odds={odds} chances={chances} baseXp={job.xp} rarityXp={!job.stall} />
          ) : (
            <CountsPanel
              counts={counts}
              setCounts={(c) => set({ counts: c })}
              xpGain={xpGain}
              plan={selected.plan}
              baseXp={job.xp}
              currentXp={currentXp}
              targetXp={targetXp}
            />
          )}

          {job.drop && <DropPanel drop={job.drop} plan={selected.plan} chances={chances} />}
        </div>
      </div>
    </>
  )
}
