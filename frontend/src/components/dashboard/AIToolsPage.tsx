'use client'

import { useState } from 'react'
import { aiClient } from '@/lib/api-client'
import toast from 'react-hot-toast'
import { cn } from '@/lib/utils'
import { Bot, FileText, Target, MessageSquare } from 'lucide-react'

type Tab = 'tailor' | 'cover-letter' | 'scorer' | 'form-answer'

const TABS: { id: Tab; label: string; icon: React.ElementType }[] = [
  { id: 'tailor',       label: 'CV Tailor',      icon: FileText },
  { id: 'cover-letter', label: 'Cover Letter',   icon: Bot },
  { id: 'scorer',       label: 'Job Scorer',     icon: Target },
  { id: 'form-answer',  label: 'Form Answers',   icon: MessageSquare },
]

function LoadingPulse() {
  return (
    <div className="space-y-3">
      {[...Array(4)].map((_, i) => (
        <div key={i} className={cn('h-4 bg-dark-700 rounded animate-pulse', i === 3 ? 'w-3/4' : 'w-full')} />
      ))}
    </div>
  )
}

function CVTailorTab() {
  const [cv, setCv] = useState('')
  const [jd, setJd] = useState('')
  const [result, setResult] = useState<{ tailored_cv: string; changes_made: string[] } | null>(null)
  const [loading, setLoading] = useState(false)

  const run = async () => {
    if (!cv || !jd) return toast.error('Please fill both fields')
    setLoading(true)
    try {
      const { data } = await aiClient.post('/tailor-cv', { cv_text: cv, job_description: jd, candidate_name: '' })
      setResult(data)
    } catch { toast.error('AI service error') }
    finally { setLoading(false) }
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="label">Your CV</label>
          <textarea className="input h-64 resize-none font-mono text-xs" placeholder="Paste your CV text here..." value={cv} onChange={e => setCv(e.target.value)} />
        </div>
        <div>
          <label className="label">Job Description</label>
          <textarea className="input h-64 resize-none text-xs" placeholder="Paste the job description here..." value={jd} onChange={e => setJd(e.target.value)} />
        </div>
      </div>
      <button onClick={run} disabled={loading} className="btn-primary">
        {loading ? 'Tailoring...' : 'Tailor My CV'}
      </button>
      {loading && <LoadingPulse />}
      {result && (
        <div className="card p-5 space-y-4">
          <div>
            <h4 className="text-sm font-semibold text-white mb-2">Changes Made</h4>
            <ul className="space-y-1">
              {result.changes_made.map((c, i) => (
                <li key={i} className="text-sm text-green-400 flex gap-2">
                  <span className="text-green-600">+</span>{c}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h4 className="text-sm font-semibold text-white mb-2">Tailored CV</h4>
            <pre className="text-xs text-dark-300 whitespace-pre-wrap font-mono bg-dark-800 p-4 rounded-lg max-h-80 overflow-y-auto">
              {result.tailored_cv}
            </pre>
          </div>
        </div>
      )}
    </div>
  )
}

function CoverLetterTab() {
  const [form, setForm] = useState({ candidate_name: '', target_role: '', company: '', job_description: '' })
  const [result, setResult] = useState<{ cover_letter: string; word_count: number } | null>(null)
  const [loading, setLoading] = useState(false)

  const run = async () => {
    setLoading(true)
    try {
      const { data } = await aiClient.post('/generate-cover-letter', { ...form, top_skills: [], experience_years: 3 })
      setResult(data)
    } catch { toast.error('AI service error') }
    finally { setLoading(false) }
  }

  return (
    <div className="space-y-4 max-w-2xl">
      {(['candidate_name', 'target_role', 'company'] as const).map(k => (
        <div key={k}>
          <label className="label capitalize">{k.replace('_', ' ')}</label>
          <input className="input" value={form[k]} onChange={e => setForm(f => ({ ...f, [k]: e.target.value }))} />
        </div>
      ))}
      <div>
        <label className="label">Job Description</label>
        <textarea className="input h-32 resize-none" value={form.job_description} onChange={e => setForm(f => ({ ...f, job_description: e.target.value }))} />
      </div>
      <button onClick={run} disabled={loading} className="btn-primary">
        {loading ? 'Generating...' : 'Generate Cover Letter'}
      </button>
      {loading && <LoadingPulse />}
      {result && (
        <div className="card p-5">
          <div className="flex justify-between items-center mb-3">
            <h4 className="text-sm font-semibold text-white">Cover Letter ({result.word_count} words)</h4>
            <button className="btn-ghost text-xs" onClick={() => navigator.clipboard.writeText(result.cover_letter)}>Copy</button>
          </div>
          <p className="text-sm text-dark-300 whitespace-pre-wrap">{result.cover_letter}</p>
        </div>
      )}
    </div>
  )
}

function ScorerTab() {
  const [jd, setJd] = useState('')
  const [cv, setCv] = useState('')
  const [result, setResult] = useState<{ score: number; verdict: string; matched_skills: string[]; missing_skills: string[]; reason: string } | null>(null)
  const [loading, setLoading] = useState(false)

  const run = async () => {
    if (!jd) return toast.error('Please enter a job description')
    setLoading(true)
    try {
      const { data } = await aiClient.post('/score-relevance', { cv_text: cv, job_description: jd })
      setResult(data)
    } catch { toast.error('AI service error') }
    finally { setLoading(false) }
  }

  return (
    <div className="space-y-4 max-w-2xl">
      <div>
        <label className="label">Your CV / Skills (optional)</label>
        <textarea className="input h-28 resize-none" placeholder="Paste CV text or leave blank to use default resume" value={cv} onChange={e => setCv(e.target.value)} />
      </div>
      <div>
        <label className="label">Job Description</label>
        <textarea className="input h-40 resize-none" placeholder="Paste the job description..." value={jd} onChange={e => setJd(e.target.value)} />
      </div>
      <button onClick={run} disabled={loading} className="btn-primary">
        {loading ? 'Scoring...' : 'Score This Job'}
      </button>
      {loading && <LoadingPulse />}
      {result && (
        <div className="card p-5 space-y-4">
          <div className="flex items-center gap-6">
            <div className="text-center">
              <div className={cn('text-5xl font-bold', result.score >= 80 ? 'text-green-400' : result.score >= 60 ? 'text-yellow-400' : 'text-red-400')}>
                {result.score}
              </div>
              <div className="text-sm text-dark-400 mt-1">Match Score</div>
            </div>
            <div>
              <p className="text-white font-semibold">{result.verdict}</p>
              <p className="text-sm text-dark-400 mt-1">{result.reason}</p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <h5 className="text-xs font-medium text-green-400 mb-2">Matched Skills</h5>
              <div className="flex flex-wrap gap-1.5">
                {result.matched_skills.map(s => <span key={s} className="badge bg-green-400/10 text-green-400">{s}</span>)}
              </div>
            </div>
            <div>
              <h5 className="text-xs font-medium text-red-400 mb-2">Missing Skills</h5>
              <div className="flex flex-wrap gap-1.5">
                {result.missing_skills.map(s => <span key={s} className="badge bg-red-400/10 text-red-400">{s}</span>)}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function FormAnswerTab() {
  const [question, setQuestion] = useState('')
  const [tone, setTone] = useState<'professional' | 'confident' | 'concise'>('professional')
  const [result, setResult] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const run = async () => {
    if (!question) return toast.error('Please enter a question')
    setLoading(true)
    try {
      const { data } = await aiClient.post('/fill-form-answer', { question, tone, candidate_profile: {}, job_description: '' })
      setResult(data.answer)
    } catch { toast.error('AI service error') }
    finally { setLoading(false) }
  }

  return (
    <div className="space-y-4 max-w-2xl">
      <div>
        <label className="label">Application Question</label>
        <textarea className="input h-24 resize-none" placeholder="e.g. Why do you want to work at our company?" value={question} onChange={e => setQuestion(e.target.value)} />
      </div>
      <div>
        <label className="label">Tone</label>
        <div className="flex gap-2">
          {(['professional', 'confident', 'concise'] as const).map(t => (
            <button
              key={t}
              onClick={() => setTone(t)}
              className={cn('px-3 py-1.5 rounded-lg text-sm capitalize transition-colors', tone === t ? 'bg-brand-600 text-white' : 'bg-dark-800 text-dark-300 hover:bg-dark-700')}
            >
              {t}
            </button>
          ))}
        </div>
      </div>
      <button onClick={run} disabled={loading} className="btn-primary">
        {loading ? 'Generating...' : 'Generate Answer'}
      </button>
      {loading && <LoadingPulse />}
      {result && (
        <div className="card p-5">
          <div className="flex justify-between items-center mb-3">
            <h4 className="text-sm font-semibold text-white">Generated Answer</h4>
            <button className="btn-ghost text-xs" onClick={() => navigator.clipboard.writeText(result)}>Copy</button>
          </div>
          <p className="text-sm text-dark-300">{result}</p>
        </div>
      )}
    </div>
  )
}

export default function AIToolsPage() {
  const [tab, setTab] = useState<Tab>('tailor')

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold text-white">AI Tools</h1>
        <p className="text-dark-400 text-sm mt-0.5">Use AI to supercharge your job applications</p>
      </div>

      <div className="flex gap-1 p-1 bg-dark-900 rounded-xl border border-dark-700 w-fit">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={cn(
              'flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all',
              tab === id ? 'bg-brand-600 text-white' : 'text-dark-400 hover:text-white hover:bg-dark-800'
            )}
          >
            <Icon className="w-4 h-4" />
            {label}
          </button>
        ))}
      </div>

      <div className="card p-6">
        {tab === 'tailor'       && <CVTailorTab />}
        {tab === 'cover-letter' && <CoverLetterTab />}
        {tab === 'scorer'       && <ScorerTab />}
        {tab === 'form-answer'  && <FormAnswerTab />}
      </div>
    </div>
  )
}
