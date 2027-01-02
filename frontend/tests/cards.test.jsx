// Renders the dashboard cards against a REAL running backend. Use a test database and test account only.
// @vitest-environment jsdom
// @vitest-environment-options {"url": "http://localhost:5173"}
import { describe, it, expect, beforeAll, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { API_BASE, setToken } from '../src/lib/api'
import AccountCard from '../src/components/AccountCard'
import ApiTokensCard from '../src/components/ApiTokensCard'
import ChannelsCard from '../src/components/ChannelsCard'
import TeamCard from '../src/components/TeamCard'
import DomainsCard from '../src/components/DomainsCard'
import SlaReportCard from '../src/components/SlaReportCard'
import FindMonitors from '../src/components/FindMonitors'
import MonitorTools from '../src/components/MonitorTools'
import AddNetworkForm from '../src/components/AddNetworkForm'
import StatusBranding from '../src/components/StatusBranding'

const env = import.meta.env
const show = (el) => render(<MemoryRouter>{el}</MemoryRouter>)
const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const press = (name) => fireEvent.click(screen.getByRole('button', { name }))

beforeAll(async () => {
  const res = await fetch(`${API_BASE}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: env.VITE_TEST_EMAIL, password: env.VITE_TEST_PASSWORD }),
  })
  const data = await res.json()
  const token = data.access_token || data.token
  if (!token) throw new Error(`Login failed (${res.status}). Check the test account, with 2FA off.`)
  setToken(token)
})
afterEach(cleanup)

describe('cards load from the backend', () => {
  const cases = [
    ['account', <AccountCard />, 'Download my data (JSON)'],
    ['tokens', <ApiTokensCard />, 'API tokens'],
    ['channels', <ChannelsCard />, 'More alert channels'],
    ['team', <TeamCard />, 'Team (read-only sharing)'],
    ['domains', <DomainsCard />, 'Domain expiry'],
    ['sla', <SlaReportCard />, 'Monthly SLA report'],
    ['find', <FindMonitors />, 'Find and tag monitors'],
    ['tools', <MonitorTools />, 'Group, compare and import'],
    ['branding', <StatusBranding publicKey="" />, 'Look of your status page'],
  ]
  it.each(cases)('%s', async (_, element, text) => {
    show(element)
    expect(await screen.findByText(text)).toBeTruthy()
  })
})

describe('actions', () => {
  it('creates a token and shows it once', async () => {
    show(<ApiTokensCard />)
    type('Token name', `vitest-${Date.now()}`)
    press('Create')
    expect(await screen.findByText(/^awk_/, { selector: 'code' })).toBeTruthy()
    // tidy up so repeated runs stay under the token limit
    const revoke = (await screen.findAllByRole('button', { name: 'Revoke' }))[0]
    fireEvent.click(revoke)
    press('Confirm revoke')
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Confirm revoke' })).toBeNull())
  })

  it('adds a TCP monitor', async () => {
    let added = false
    show(<AddNetworkForm onAdded={() => { added = true }} />)
    type('Name', 'vitest tcp')
    type('Host, e.g. db.example.com', 'example.com')
    type('Port', '443')
    press('Add monitor')
    await waitFor(() => expect(added).toBe(true))
  })
})
