export const ADMIN_SECTIONS = [
  { key: 'overview', label: 'Overview', icon: '📊' },
  { key: 'users', label: 'Users', icon: '👥' },
  { key: 'apis', label: 'All APIs', icon: '🔌' },
  { key: 'incidents', label: 'Incidents', icon: '🚨' },
  { key: 'rules', label: 'Alert rules', icon: '🔔' },
]

export default function AdminSidebar({ active, onSelect, openIncidents = 0 }) {
  return (
    <aside className="w-60 shrink-0">
      <div
        className="bg-white rounded-xl shadow p-3 sticky top-20 flex flex-col gap-2"
        style={{ minHeight: '75vh' }}
      >
        <p className="text-xs uppercase tracking-wider text-gray-400 px-3 pt-2 pb-1">Menu</p>
        {ADMIN_SECTIONS.map((s) => (
          <button
            key={s.key}
            onClick={() => onSelect(s.key)}
            className={`flex items-center gap-3 px-4 py-4 rounded-lg text-base whitespace-nowrap text-left transition ${
              active === s.key
                ? 'admin-side-active font-semibold'
                : 'text-gray-600 hover:bg-gray-100'
            }`}
          >
            <span className="text-xl">{s.icon}</span>
            <span className="flex-1">{s.label}</span>
            {s.key === 'incidents' && openIncidents > 0 && (
              <span className="text-xs bg-red-100 text-red-700 rounded-full px-2 py-0.5">
                {openIncidents}
              </span>
            )}
          </button>
        ))}
      </div>
    </aside>
  )
}