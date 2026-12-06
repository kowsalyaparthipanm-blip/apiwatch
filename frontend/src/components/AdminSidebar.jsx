export const ADMIN_SECTIONS = [
  { key: 'overview', label: 'Overview', icon: '📊' },
  { key: 'users', label: 'Users', icon: '👥' },
  { key: 'apis', label: 'All APIs', icon: '🔌' },
  { key: 'incidents', label: 'Incidents', icon: '🚨' },
  { key: 'rules', label: 'Alert rules', icon: '🔔' },
]

export default function AdminSidebar({ active, onSelect, openIncidents = 0 }) {
  return (
    <aside className="md:w-56 shrink-0">
      <div className="bg-white rounded-xl shadow p-2 md:sticky md:top-20 flex md:flex-col gap-1 overflow-x-auto">
        {ADMIN_SECTIONS.map((s) => (
          <button
            key={s.key}
            onClick={() => onSelect(s.key)}
            className={`flex items-center gap-3 px-3 py-2 rounded-lg text-sm whitespace-nowrap text-left transition ${
              active === s.key
                ? 'admin-side-active font-semibold'
                : 'text-gray-600 hover:bg-gray-100'
            }`}
          >
            <span>{s.icon}</span>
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