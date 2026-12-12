import { Component } from 'react'

// Shows the real error on screen instead of a blank white page.
// Pass resetKey (e.g. the current path) so moving to another page clears the error.
export default class ErrorBoundary extends Component {
  state = { error: null }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error, info) {
    console.error('Page crashed:', error, info?.componentStack)
  }

  componentDidUpdate(prev) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null })
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <section className="card card-pink flex flex-col gap-3">
        <h2 className="text-lg font-semibold">This page hit an error</h2>
        <p className="text-sm muted">Copy the message below. It tells exactly what failed.</p>
        <pre className="inset mono text-xs whitespace-pre-wrap" style={{ color: 'var(--err-fg)' }}>
          {String(error?.stack || error?.message || error).split('\n').slice(0, 8).join('\n')}
        </pre>
        <div>
          <button className="btn-ghost" onClick={() => window.location.reload()}>Reload page</button>
        </div>
      </section>
    )
  }
}
