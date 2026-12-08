import ThemeToggle from './ThemeToggle'

// Centered card layout shared by Login, Forgot password and Reset password
export default function AuthShell({ banner, children }) {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-6">
      <div className="w-full max-w-md flex flex-col gap-4">
        {banner}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-[22px]" aria-hidden="true">📡</span>
            <span className="text-2xl font-semibold">APIWatch</span>
          </div>
          <ThemeToggle />
        </div>
        <main className="card card-indigo p-8 flex flex-col gap-6" style={{ boxShadow: 'var(--shadow-md)' }}>
          {children}
        </main>
      </div>
    </div>
  )
}
