import { useState } from 'react'
import { getTheme, applyTheme } from '../lib/theme'

export default function ThemeToggle({ className = '' }) {
  const [theme, setTheme] = useState(getTheme)

  function toggle() {
    const next = theme === 'dark' ? 'light' : 'dark'
    applyTheme(next)
    setTheme(next)
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label="Toggle light or dark mode"
      title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
      className={`icon-btn ${className}`}
    >
      <span className="material-symbols-outlined" style={{ fontSize: 18 }}>contrast</span>
    </button>
  )
}
