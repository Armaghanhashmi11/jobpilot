'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { apiClient } from '@/lib/api-client'
import { cn } from '@/lib/utils'
import toast from 'react-hot-toast'
import { User, Briefcase, Zap, Bell, Shield, ClipboardList, Plus, Trash2 } from 'lucide-react'
import type { CandidateProfile, AutoApplySettings, SkillLevel } from '@/types'

type Tab = 'profile' | 'preferences' | 'auto-apply' | 'app-answers' | 'notifications' | 'account'
const TABS: { id: Tab; label: string; icon: React.ElementType }[] = [
  { id: 'profile',      label: 'Profile',           icon: User },
  { id: 'preferences',  label: 'Job Preferences',   icon: Briefcase },
  { id: 'auto-apply',   label: 'Auto-Apply',         icon: Zap },
  { id: 'app-answers',  label: 'Application Answers', icon: ClipboardList },
  { id: 'notifications', label: 'Notifications',    icon: Bell },
  { id: 'account',      label: 'Account',            icon: Shield },
]

const fetcher = (url: string) => apiClient.get(url).then(r => r.data)

function TagInput({ values, onChange, placeholder }: { values: string[]; onChange: (v: string[]) => void; placeholder?: string }) {
  const [input, setInput] = useState('')
  const add = () => {
    const v = input.trim()
    if (v && !values.includes(v)) onChange([...values, v])
    setInput('')
  }
  return (
    <div className="input flex flex-wrap gap-1.5 items-center min-h-[42px] h-auto py-1.5">
      {values.map(v => (
        <span key={v} className="flex items-center gap-1 bg-brand-900/40 text-brand-300 text-xs px-2 py-0.5 rounded">
          {v}
          <button onClick={() => onChange(values.filter(x => x !== v))} className="hover:text-red-400">×</button>
        </span>
      ))}
      <input
        value={input}
        onChange={e => setInput(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add() } }}
        placeholder={values.length === 0 ? placeholder : ''}
        className="bg-transparent outline-none text-sm flex-1 min-w-20 placeholder:text-dark-500"
      />
    </div>
  )
}

function ProfileTab() {
  const { data, mutate } = useSWR<CandidateProfile>('/user/profile', fetcher)
  const [form, setForm] = useState<Partial<CandidateProfile>>({})
  const merged = { ...data, ...form }
  const set = (k: keyof CandidateProfile, v: unknown) => setForm(f => ({ ...f, [k]: v }))

  const save = async () => {
    try {
      await apiClient.put('/user/profile', form)
      await mutate()
      setForm({})
      toast.success('Profile saved')
    } catch { toast.error('Failed to save') }
  }

  return (
    <div className="space-y-5 max-w-xl">
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="label">Full Name</label>
          <input className="input" value={merged.fullName ?? ''} onChange={e => set('fullName', e.target.value)} />
        </div>
        <div>
          <label className="label">Phone</label>
          <input className="input" value={merged.phone ?? ''} onChange={e => set('phone', e.target.value)} />
        </div>
      </div>
      <div>
        <label className="label">Location</label>
        <input className="input" value={merged.location ?? ''} onChange={e => set('location', e.target.value)} />
      </div>
      <div>
        <label className="label">LinkedIn URL</label>
        <input className="input" value={merged.linkedinUrl ?? ''} onChange={e => set('linkedinUrl', e.target.value)} />
      </div>
      <div>
        <label className="label">GitHub URL</label>
        <input className="input" value={merged.githubUrl ?? ''} onChange={e => set('githubUrl', e.target.value)} />
      </div>
      <div>
        <label className="label">Summary</label>
        <textarea className="input h-28 resize-none" value={merged.summary ?? ''} onChange={e => set('summary', e.target.value)} />
      </div>
      <button onClick={save} className="btn-primary">Save Profile</button>
    </div>
  )
}

function AutoApplyTab() {
  const { data, mutate } = useSWR<AutoApplySettings>('/user/preferences', fetcher)
  const [form, setForm] = useState<Partial<AutoApplySettings>>({})
  const merged = { ...data, ...form }
  const set = (k: keyof AutoApplySettings, v: unknown) => setForm(f => ({ ...f, [k]: v }))

  const save = async () => {
    try {
      await apiClient.put('/user/preferences', form)
      await mutate()
      setForm({})
      toast.success('Settings saved')
    } catch { toast.error('Failed to save') }
  }

  return (
    <div className="space-y-6 max-w-xl">
      <div className="card p-4 flex items-center justify-between">
        <div>
          <p className="font-medium text-white">Auto-Apply Master Switch</p>
          <p className="text-sm text-dark-400">Automatically apply to matching jobs</p>
        </div>
        <button
          onClick={() => set('isEnabled', !merged.isEnabled)}
          className={cn('relative w-12 h-6 rounded-full transition-all', merged.isEnabled ? 'bg-brand-600' : 'bg-dark-700')}
        >
          <span className={cn('absolute top-1 w-4 h-4 rounded-full bg-white transition-all', merged.isEnabled ? 'left-7' : 'left-1')} />
        </button>
      </div>

      <div>
        <label className="label">Minimum Relevance Score: {merged.minRelevanceScore ?? 70}</label>
        <input type="range" min={0} max={100} value={merged.minRelevanceScore ?? 70}
          onChange={e => set('minRelevanceScore', +e.target.value)} className="w-full accent-brand-500" />
      </div>

      <div>
        <label className="label">Daily Application Limit: {merged.dailyLimit ?? 10}</label>
        <input type="range" min={1} max={50} value={merged.dailyLimit ?? 10}
          onChange={e => set('dailyLimit', +e.target.value)} className="w-full accent-brand-500" />
      </div>

      <div>
        <label className="label">Excluded Companies</label>
        <TagInput values={merged.excludeCompanies ?? []} onChange={v => set('excludeCompanies', v)} placeholder="Add company to exclude..." />
      </div>

      <div>
        <label className="label">Must-Have Keywords</label>
        <TagInput values={merged.includeKeywords ?? []} onChange={v => set('includeKeywords', v)} placeholder="e.g. Kubernetes, AWS..." />
      </div>

      <div>
        <label className="label">Exclude Keywords</label>
        <TagInput values={merged.excludeKeywords ?? []} onChange={v => set('excludeKeywords', v)} placeholder="e.g. Junior, Internship..." />
      </div>

      <button onClick={save} className="btn-primary">Save Settings</button>
    </div>
  )
}

// ─── German skill level options ───────────────────────────────────────────────
const SKILL_LEVELS = ['Grundkenntnisse', 'Gute Kenntnisse', 'Fortgeschritten', 'Experte']
const GERMAN_LEVELS = [
  'Grundkenntnisse (A1, A2)',
  'Gute Kenntnisse (B1, B2)',
  'Verhandlungssicher (C1, C2)',
  'Muttersprache',
  'Keine Kenntnisse',
]
const COMMUTE_OPTIONS = [
  'Kein Problem',
  'Öffentliche Verkehrsmittel',
  'Auto',
  'Fahrrad',
  'Umzug ist eine Option',
  'Homeoffice bevorzugt',
]

function SkillLevelsEditor({
  value,
  onChange,
}: {
  value: SkillLevel[]
  onChange: (v: SkillLevel[]) => void
}) {
  const [newSkill, setNewSkill] = useState('')

  const add = () => {
    const s = newSkill.trim()
    if (!s || value.some(x => x.skill.toLowerCase() === s.toLowerCase())) return
    onChange([...value, { skill: s, level: 'Experte' }])
    setNewSkill('')
  }

  const updateLevel = (idx: number, level: string) => {
    const next = [...value]
    next[idx] = { ...next[idx], level }
    onChange(next)
  }

  const remove = (idx: number) => onChange(value.filter((_, i) => i !== idx))

  return (
    <div className="space-y-2">
      {value.map((sl, idx) => (
        <div key={sl.skill} className="flex items-center gap-2">
          <span className="text-sm text-white w-32 truncate">{sl.skill}</span>
          <select
            value={sl.level}
            onChange={e => updateLevel(idx, e.target.value)}
            className="input py-1 text-sm flex-1"
          >
            {SKILL_LEVELS.map(l => <option key={l} value={l}>{l}</option>)}
          </select>
          <button onClick={() => remove(idx)} className="text-dark-500 hover:text-red-400 p-1">
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
      <div className="flex gap-2 mt-1">
        <input
          value={newSkill}
          onChange={e => setNewSkill(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add() } }}
          placeholder="Add skill (e.g. Docker)..."
          className="input text-sm flex-1"
        />
        <button onClick={add} className="btn-primary py-1 px-3 flex items-center gap-1 text-sm">
          <Plus className="w-3.5 h-3.5" /> Add
        </button>
      </div>
    </div>
  )
}

function ApplicationAnswersTab() {
  const { data, mutate } = useSWR<CandidateProfile>('/user/profile', (url: string) => apiClient.get(url).then(r => r.data.profile ?? r.data))
  const [form, setForm] = useState<Partial<CandidateProfile>>({})
  const merged = { ...data, ...form }
  const set = (k: keyof CandidateProfile, v: unknown) => setForm(f => ({ ...f, [k]: v }))

  const save = async () => {
    try {
      await apiClient.put('/user/profile', form)
      await mutate()
      setForm({})
      toast.success('Application answers saved')
    } catch { toast.error('Failed to save') }
  }

  return (
    <div className="space-y-6 max-w-xl">
      <p className="text-sm text-dark-400">
        These answers are used by the Auto-Apply bot to fill StepStone Auswahlfragen screens automatically.
        Unknown questions are answered by AI using your profile context.
      </p>

      {/* ── Identity ── */}
      <div className="space-y-4">
        <h3 className="text-sm font-semibold text-white uppercase tracking-wide">Identity</h3>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="label">Nationality</label>
            <input
              className="input"
              value={merged.nationality ?? ''}
              onChange={e => set('nationality', e.target.value)}
              placeholder="e.g. Pakistani"
            />
          </div>
          <div>
            <label className="label">EU Work Permit</label>
            <select
              className="input"
              value={merged.euWorkPermit ?? 'Nein'}
              onChange={e => set('euWorkPermit', e.target.value)}
            >
              <option value="Ja">Ja</option>
              <option value="Nein">Nein</option>
            </select>
          </div>
        </div>
      </div>

      {/* ── Availability ── */}
      <div className="space-y-4">
        <h3 className="text-sm font-semibold text-white uppercase tracking-wide">Availability</h3>
        <div>
          <label className="label">Available From (Ab)</label>
          <input
            type="date"
            className="input"
            value={merged.availableFrom ? merged.availableFrom.toString().split('T')[0] : ''}
            onChange={e => set('availableFrom', e.target.value || null)}
          />
          <p className="text-xs text-dark-500 mt-1">Leave empty to use 1 month from today automatically</p>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="label">Hours/Week — Min (Von)</label>
            <input
              type="number" min={1} max={60}
              className="input"
              value={merged.hoursPerWeekMin ?? 40}
              onChange={e => set('hoursPerWeekMin', +e.target.value)}
            />
          </div>
          <div>
            <label className="label">Hours/Week — Max (Bis)</label>
            <input
              type="number" min={1} max={60}
              className="input"
              value={merged.hoursPerWeekMax ?? 40}
              onChange={e => set('hoursPerWeekMax', +e.target.value)}
            />
          </div>
        </div>
      </div>

      {/* ── Work preferences ── */}
      <div className="space-y-4">
        <h3 className="text-sm font-semibold text-white uppercase tracking-wide">Work Preferences</h3>
        <div>
          <label className="label">Office Commute Option</label>
          <select
            className="input"
            value={merged.officeCommute ?? 'Umzug ist eine Option'}
            onChange={e => set('officeCommute', e.target.value)}
          >
            {COMMUTE_OPTIONS.map(o => <option key={o} value={o}>{o}</option>)}
          </select>
        </div>
        <div>
          <label className="label">Remote / Presence Answer</label>
          <textarea
            className="input h-20 resize-none"
            value={merged.remoteAnswer ?? ''}
            onChange={e => set('remoteAnswer', e.target.value)}
            placeholder="e.g. Ich bin bereit, vor Ort zu arbeiten und kann umziehen"
          />
          <p className="text-xs text-dark-500 mt-1">Used for free-text questions about remote work or office presence</p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={() => set('willingToRelocate', !merged.willingToRelocate)}
            className={cn('relative w-10 h-5 rounded-full transition-all', merged.willingToRelocate ? 'bg-brand-600' : 'bg-dark-700')}
          >
            <span className={cn('absolute top-0.5 w-4 h-4 rounded-full bg-white transition-all', merged.willingToRelocate ? 'left-5' : 'left-0.5')} />
          </button>
          <span className="text-sm text-white">Willing to relocate</span>
        </div>
      </div>

      {/* ── Salary ── */}
      <div className="space-y-4">
        <h3 className="text-sm font-semibold text-white uppercase tracking-wide">Salary</h3>
        <div className="flex items-center gap-3">
          <button
            onClick={() => set('salaryNegotiable', !merged.salaryNegotiable)}
            className={cn('relative w-10 h-5 rounded-full transition-all', merged.salaryNegotiable ? 'bg-brand-600' : 'bg-dark-700')}
          >
            <span className={cn('absolute top-0.5 w-4 h-4 rounded-full bg-white transition-all', merged.salaryNegotiable ? 'left-5' : 'left-0.5')} />
          </button>
          <span className="text-sm text-white">Salary requirements are negotiable</span>
        </div>
      </div>

      {/* ── Languages ── */}
      <div className="space-y-4">
        <h3 className="text-sm font-semibold text-white uppercase tracking-wide">Languages</h3>
        <div>
          <label className="label">German Level (Deutsch)</label>
          <select
            className="input"
            value={merged.germanLevel ?? 'Gute Kenntnisse (B1, B2)'}
            onChange={e => set('germanLevel', e.target.value)}
          >
            {GERMAN_LEVELS.map(l => <option key={l} value={l}>{l}</option>)}
          </select>
        </div>
      </div>

      {/* ── Skills ── */}
      <div className="space-y-4">
        <h3 className="text-sm font-semibold text-white uppercase tracking-wide">Skill Levels</h3>
        <p className="text-xs text-dark-500">
          Add each skill the form might ask about. The bot picks the right dropdown answer automatically.
        </p>
        <SkillLevelsEditor
          value={merged.skillLevels ?? []}
          onChange={v => set('skillLevels', v)}
        />
      </div>

      <button onClick={save} className="btn-primary">Save Application Answers</button>
    </div>
  )
}

export default function SettingsPage() {
  const [tab, setTab] = useState<Tab>('profile')

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold text-white">Settings</h1>
        <p className="text-dark-400 text-sm mt-0.5">Manage your profile and preferences</p>
      </div>

      <div className="flex gap-1">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={cn(
              'flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-all',
              tab === id ? 'bg-brand-600/10 text-brand-400 border border-brand-600/20' : 'text-dark-400 hover:text-white hover:bg-dark-800'
            )}
          >
            <Icon className="w-4 h-4" />
            {label}
          </button>
        ))}
      </div>

      <div className="card p-6">
        {tab === 'profile'       && <ProfileTab />}
        {tab === 'auto-apply'    && <AutoApplyTab />}
        {tab === 'app-answers'   && <ApplicationAnswersTab />}
        {tab === 'preferences'   && <div className="text-dark-400 text-sm">Job preferences form — see onboarding for full form</div>}
        {tab === 'notifications' && <div className="text-dark-400 text-sm">Notification settings coming soon</div>}
        {tab === 'account'       && <div className="text-dark-400 text-sm">Account & security settings coming soon</div>}
      </div>
    </div>
  )
}
