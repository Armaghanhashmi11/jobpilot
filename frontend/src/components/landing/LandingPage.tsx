'use client'

import Link from 'next/link'
import { motion } from 'framer-motion'
import { Zap, Bot, FileText, Target, BarChart3, Globe, Check, ChevronDown } from 'lucide-react'
import { useState } from 'react'

const FEATURES = [
  { icon: Target,   title: 'AI Relevance Scoring',    desc: 'Every job scored 0–100 against your CV. Only apply where it matters.' },
  { icon: FileText, title: 'Auto CV Tailoring',        desc: 'Your CV rewritten for each role using Mistral AI. No API key needed.' },
  { icon: Bot,      title: 'Cover Letter Generation',  desc: 'Professional cover letters generated in seconds, personalised for each company.' },
  { icon: Zap,      title: 'Playwright Auto-Apply Bot',desc: 'Headless browser bot applies on LinkedIn, Indeed, StepStone and XING.' },
  { icon: BarChart3,title: 'Real-time Dashboard',      desc: 'Live activity feed, pipeline view and stats — all updating in real-time.' },
  { icon: Globe,    title: 'Multi-platform',           desc: 'Scrapes and applies across 6+ major job platforms simultaneously.' },
]

const STEPS = [
  { n: '01', title: 'Upload Your CV',     desc: 'AI parses and understands your background in seconds.' },
  { n: '02', title: 'AI Scores Jobs',     desc: 'Every scraped job is scored against your profile.' },
  { n: '03', title: 'CV Gets Tailored',   desc: 'Your resume is rewritten to match the job requirements.' },
  { n: '04', title: 'Bot Applies',        desc: 'Playwright automatically submits your applications.' },
]

const FAQS = [
  { q: 'Do I need an API key?',                     a: 'No. JobPilot runs Ollama locally with Mistral 7B. No OpenAI or Anthropic API key required.' },
  { q: 'Which job platforms are supported?',         a: 'LinkedIn Easy Apply, Indeed, StepStone, XING, Glassdoor, Monster, and Jobware.' },
  { q: 'How does the relevance scoring work?',       a: 'Mistral 7B compares your CV skills and experience against the job description and returns a 0–100 score with explanation.' },
  { q: 'Will my CV be altered?',                     a: 'The tailored CV preserves all your real experience — it only re-orders and emphasises skills relevant to each role.' },
  { q: 'Is it safe / will accounts get banned?',     a: 'We use human-like delays, stealth plugins, and persistent browser sessions to minimise detection risk.' },
  { q: 'What hardware do I need?',                   a: 'Any modern CPU can run Mistral 7B via Ollama. A dedicated GPU will make AI faster but is not required.' },
  { q: 'Can I review applications before they send?', a: 'Yes. Enable "Require my review" in settings to approve each application manually.' },
  { q: 'What is the free plan limit?',               a: 'Free plan allows 10 auto-applies per day and 2 platforms. Pro is unlimited.' },
]

function FAQ({ q, a }: { q: string; a: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="border border-dark-700 rounded-xl overflow-hidden">
      <button onClick={() => setOpen(o => !o)} className="w-full flex items-center justify-between p-5 text-left hover:bg-dark-800/50 transition-colors">
        <span className="font-medium text-white">{q}</span>
        <ChevronDown className={`w-5 h-5 text-dark-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div className="px-5 pb-5 text-dark-300 text-sm leading-relaxed">{a}</div>}
    </div>
  )
}

export default function LandingPage() {
  const [annual, setAnnual] = useState(false)

  return (
    <div className="min-h-screen bg-dark-950 text-dark-50">
      {/* Navbar */}
      <nav className="fixed top-0 inset-x-0 z-50 border-b border-dark-800/50 bg-dark-950/80 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2 font-bold text-xl">
            <div className="w-8 h-8 bg-brand-600 rounded-lg flex items-center justify-center">
              <Zap className="w-4 h-4 text-white" />
            </div>
            <span className="text-brand-400">Job</span>Pilot
          </Link>
          <div className="hidden md:flex items-center gap-8 text-sm text-dark-300">
            <a href="#features" className="hover:text-white transition-colors">Features</a>
            <a href="#how-it-works" className="hover:text-white transition-colors">How it works</a>
            <a href="#pricing" className="hover:text-white transition-colors">Pricing</a>
          </div>
          <div className="flex items-center gap-3">
            <Link href="/auth/login" className="btn-ghost text-sm hidden sm:flex">Log in</Link>
            <Link href="/auth/register" className="btn-primary text-sm">Start Free</Link>
          </div>
        </div>
      </nav>

      {/* Hero */}
      <section className="pt-32 pb-20 px-6 text-center relative overflow-hidden">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_80%_40%_at_50%_-20%,rgba(37,99,235,0.15),transparent)]" />
        <div className="max-w-4xl mx-auto relative">
          <motion.div initial={{ opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }}>
            <div className="badge bg-brand-900/40 text-brand-300 border border-brand-700/30 mb-6 mx-auto">
              <Zap className="w-3 h-3" />
              Powered by Mistral 7B — No API key needed
            </div>
            <h1 className="text-5xl sm:text-7xl font-black text-white leading-tight mb-6">
              Apply to 1000+ Jobs<br />
              <span className="text-brand-400">While You Sleep</span>
            </h1>
            <p className="text-xl text-dark-300 max-w-2xl mx-auto mb-10">
              JobPilot scrapes job listings, scores them with AI, tailors your CV, and automatically applies — 24/7, on autopilot.
            </p>
            <div className="flex flex-wrap gap-4 justify-center">
              <Link href="/auth/register" className="btn-primary text-base px-8 py-3">
                Start for Free
              </Link>
              <a href="#how-it-works" className="btn-secondary text-base px-8 py-3">
                See how it works
              </a>
            </div>
            <div className="flex justify-center gap-8 mt-10 text-sm text-dark-400">
              {[['50k+', 'Users'], ['2M+', 'Applications sent'], ['94%', 'Interview rate']].map(([n, l]) => (
                <div key={l} className="text-center">
                  <div className="text-2xl font-bold text-white">{n}</div>
                  <div>{l}</div>
                </div>
              ))}
            </div>
          </motion.div>
        </div>
      </section>

      {/* How it works */}
      <section id="how-it-works" className="py-20 px-6">
        <div className="max-w-5xl mx-auto">
          <div className="text-center mb-14">
            <h2 className="text-3xl font-bold text-white">How JobPilot Works</h2>
            <p className="text-dark-400 mt-2">Four steps from setup to hired</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {STEPS.map(({ n, title, desc }) => (
              <div key={n} className="card p-5 relative">
                <div className="text-5xl font-black text-dark-800 mb-3">{n}</div>
                <h3 className="font-semibold text-white mb-1">{title}</h3>
                <p className="text-sm text-dark-400">{desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Features */}
      <section id="features" className="py-20 px-6 bg-dark-900/30">
        <div className="max-w-6xl mx-auto">
          <div className="text-center mb-14">
            <h2 className="text-3xl font-bold text-white">Everything You Need</h2>
            <p className="text-dark-400 mt-2">A complete job automation stack in one platform</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {FEATURES.map(({ icon: Icon, title, desc }) => (
              <div key={title} className="card p-6 hover:border-brand-700/40 transition-colors group">
                <div className="w-10 h-10 rounded-xl bg-brand-600/10 flex items-center justify-center mb-4 group-hover:bg-brand-600/20 transition-colors">
                  <Icon className="w-5 h-5 text-brand-400" />
                </div>
                <h3 className="font-semibold text-white mb-1.5">{title}</h3>
                <p className="text-sm text-dark-400 leading-relaxed">{desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className="py-20 px-6">
        <div className="max-w-5xl mx-auto">
          <div className="text-center mb-10">
            <h2 className="text-3xl font-bold text-white">Simple Pricing</h2>
            <div className="flex items-center justify-center gap-3 mt-4">
              <span className={`text-sm ${!annual ? 'text-white' : 'text-dark-400'}`}>Monthly</span>
              <button onClick={() => setAnnual(a => !a)} className={`relative w-12 h-6 rounded-full transition-all ${annual ? 'bg-brand-600' : 'bg-dark-700'}`}>
                <span className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-all ${annual ? 'left-7' : 'left-1'}`} />
              </button>
              <span className={`text-sm ${annual ? 'text-white' : 'text-dark-400'}`}>Annual <span className="text-green-400 text-xs">−30%</span></span>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {[
              { name: 'Free', price: 0, features: ['10 auto-applies/day', '2 platforms', 'Basic AI scoring', 'Email support'] },
              { name: 'Pro', price: annual ? 20 : 29, featured: true, features: ['Unlimited auto-applies', 'All 6 platforms', 'Full AI tailoring', 'Cover letters', 'Priority support', 'Analytics dashboard'] },
              { name: 'Agency', price: annual ? 69 : 99, features: ['5 candidate profiles', 'Everything in Pro', 'Dedicated scraping', 'API access', 'SLA support'] },
            ].map(({ name, price, featured, features }) => (
              <div key={name} className={`card p-6 relative ${featured ? 'border-brand-600/50 bg-brand-900/10' : ''}`}>
                {featured && <div className="absolute -top-3 left-1/2 -translate-x-1/2 badge bg-brand-600 text-white text-xs">Most Popular</div>}
                <h3 className="font-bold text-white text-xl mb-1">{name}</h3>
                <div className="text-4xl font-black text-white mb-1">
                  {price === 0 ? 'Free' : `€${price}`}
                  {price > 0 && <span className="text-base font-normal text-dark-400">/mo</span>}
                </div>
                <ul className="space-y-2.5 mt-5 mb-6">
                  {features.map(f => (
                    <li key={f} className="flex items-center gap-2 text-sm text-dark-300">
                      <Check className="w-4 h-4 text-green-400 shrink-0" />
                      {f}
                    </li>
                  ))}
                </ul>
                <Link href="/auth/register" className={featured ? 'btn-primary w-full' : 'btn-secondary w-full'}>
                  Get started
                </Link>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section className="py-20 px-6 bg-dark-900/30">
        <div className="max-w-3xl mx-auto">
          <h2 className="text-3xl font-bold text-white text-center mb-10">Frequently Asked Questions</h2>
          <div className="space-y-3">
            {FAQS.map(faq => <FAQ key={faq.q} {...faq} />)}
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-dark-800 py-10 px-6">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2 font-bold text-lg">
            <Zap className="w-5 h-5 text-brand-400" />
            <span className="text-brand-400">Job</span>Pilot
          </div>
          <p className="text-dark-500 text-sm">© 2025 JobPilot. All rights reserved.</p>
          <div className="flex gap-6 text-sm text-dark-400">
            <Link href="/privacy" className="hover:text-white">Privacy</Link>
            <Link href="/terms" className="hover:text-white">Terms</Link>
          </div>
        </div>
      </footer>
    </div>
  )
}
