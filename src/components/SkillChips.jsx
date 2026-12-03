import Icon from './Icon.jsx'
import { skillIcon } from '../game/icons.js'

// One button per skill (plus optional extra choices such as "All"), the chosen one highlighted.
// options: [{ value, label, icon? }] or plain skill names
export default function SkillChips({ options, value, onChange, label = 'Skill' }) {
  const list = options.map((o) => (typeof o === 'string' ? { value: o, label: o, icon: skillIcon(o) } : o))
  return (
    <div className="toolbar-grow" role="group" aria-label={label}>
      <p className="label">{label}</p>
      <div className="chips">
        {list.map((o) => (
          <button
            key={o.value}
            type="button"
            className={`chip skill-chip${o.value === value ? ' active' : ''}`}
            aria-pressed={o.value === value}
            onClick={() => onChange(o.value)}
          >
            {o.icon && <Icon src={o.icon} size={16} />}
            {o.label}
          </button>
        ))}
      </div>
    </div>
  )
}
