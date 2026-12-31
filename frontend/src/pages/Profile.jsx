import { useEffect, useState } from 'react'
import { updateEmail, changePassword, getRole, getQuota } from '../lib/api'
import WebhookCard from '../components/Webhookcard'
import EmailPrefsCard from '../components/EmailPrefsCard'
import QuietHoursCard from '../components/QuietHoursCard'
import SecurityCard from '../components/SecurityCard'
import SessionsCard from '../components/SessionsCard'
import ApiTokensCard from '../components/ApiTokensCard'
import ChannelsCard from '../components/ChannelsCard'
import AccountCard from '../components/AccountCard'
import SlaReportCard from '../components/SlaReportCard'
import TeamCard from '../components/TeamCard'
import DomainsCard from '../components/DomainsCard'

function Msg({ m }) {
  if (!m) return null
  return (
    <p className="text-sm" style={{ color: m.ok ? 'var(--ok-fg)' : 'var(--err-fg)' }}>{m.text}</p>
  )
}

export default function Profile() {
  const role = getRole()
  const [current, setCurrent] = useState(localStorage.getItem('email') || '')
  const [email, setEmail] = useState('')
  const [emailPw, setEmailPw] = useState('')
  const [emailMsg, setEmailMsg] = useState(null)

  const [oldPw, setOldPw] = useState('')
  const [newPw, setNewPw] = useState('')
  const [confirmPw, setConfirmPw] = useState('')
  const [pwMsg, setPwMsg] = useState(null)
  const [quota, setQuota] = useState(null)

  useEffect(() => {
    getQuota().then(setQuota).catch(() => {})
  }, [])

  async function onEmail(e) {
    e.preventDefault()
    setEmailMsg(null)
    try {
      const u = await updateEmail(email, emailPw)
      localStorage.setItem('email', u.email)
      setCurrent(u.email)
      setEmail('')
      setEmailPw('')
      setEmailMsg({ ok: true, text: 'Email updated.' })
    } catch (err) {
      setEmailMsg({ ok: false, text: err.message })
    }
  }

  async function onPassword(e) {
    e.preventDefault()
    setPwMsg(null)
    if (newPw !== confirmPw) {
      setPwMsg({ ok: false, text: 'New passwords do not match.' })
      return
    }
    try {
      await changePassword(oldPw, newPw)
      setOldPw(''); setNewPw(''); setConfirmPw('')
      setPwMsg({ ok: true, text: 'Password updated.' })
    } catch (err) {
      setPwMsg({ ok: false, text: err.message })
    }
  }

  const initials = (current[0] || '?').toUpperCase() + (current.split('@')[0][1] || '').toUpperCase()

  return (
    <div className="max-w-3xl mx-auto flex flex-col gap-6">
      <h1 className="text-3xl font-bold tracking-tight">Profile</h1>

      <section className="card card-indigo flex items-center justify-between gap-4" style={{ padding: 24 }}>
        <div className="flex items-center gap-4">
          <div className="brand-gradient w-12 h-12 rounded-full text-white flex items-center justify-center text-lg font-semibold">
            {initials}
          </div>
          <div>
            <p className="font-semibold">Signed in as {current}</p>
            <p className="text-[13px] muted capitalize">
              Role: {role}
              {quota && quota.quota != null && <> · Plan quota: {quota.used} / {quota.quota} APIs</>}
            </p>
          </div>
        </div>
        <span className="pill pill-ok">Active</span>
      </section>

      <section className="card card-pink flex flex-col gap-4" style={{ padding: 24 }}>
        <h2 className="font-semibold">Change email</h2>
        <form onSubmit={onEmail} className="flex flex-col gap-4">
          <label className="flex flex-col gap-1.5">
            <span className="label">New email address</span>
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)}
              className="field" placeholder="new.email@example.com" />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="label">Current password</span>
            <input type="password" required minLength={6} value={emailPw}
              onChange={(e) => setEmailPw(e.target.value)} className="field" />
          </label>
          <Msg m={emailMsg} />
          <div className="flex justify-end">
            <button className="btn-primary">Update email</button>
          </div>
        </form>
      </section>

      <section className="card card-teal flex flex-col gap-4" style={{ padding: 24 }}>
        <h2 className="font-semibold">Change password</h2>
        <form onSubmit={onPassword} className="flex flex-col gap-4">
          <label className="flex flex-col gap-1.5">
            <span className="label">Current password</span>
            <input type="password" required minLength={6} value={oldPw}
              onChange={(e) => setOldPw(e.target.value)} className="field" />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="label">New password</span>
            <input type="password" required minLength={6} maxLength={72} value={newPw}
              onChange={(e) => setNewPw(e.target.value)} className="field" />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="label">Confirm new password</span>
            <input type="password" required minLength={6} maxLength={72} value={confirmPw}
              onChange={(e) => setConfirmPw(e.target.value)} className="field" />
          </label>
          <Msg m={pwMsg} />
          <div className="flex justify-end">
            <button className="btn-primary">Update password</button>
          </div>
        </form>
      </section>

      <WebhookCard />

      <EmailPrefsCard />

      <QuietHoursCard />

      <SecurityCard />

      <SessionsCard />

      <ApiTokensCard />

      <ChannelsCard />

      <DomainsCard />

      <TeamCard />

      <SlaReportCard />

      <AccountCard />
    </div>
  )
}
