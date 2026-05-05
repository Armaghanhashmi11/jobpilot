'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'
import {
  LayoutDashboard, Briefcase, Bot, FileText, Settings, Zap, ChevronLeft, ChevronRight, Search
} from 'lucide-react'
import { useState } from 'react'

const navItems = [
  { href: '/dashboard',              icon: LayoutDashboard, label: 'Dashboard'        },
  { href: '/dashboard/jobs',         icon: Search,          label: 'Browse Jobs'      },
  { href: '/dashboard/applications', icon: Briefcase,       label: 'My Applications'  },
  { href: '/dashboard/ai-tools',     icon: Bot,             label: 'AI Tools'         },
  { href: '/dashboard/resumes',      icon: FileText,        label: 'My Resumes'       },
  { href: '/dashboard/settings',     icon: Settings,        label: 'Settings'         },
]

export default function Sidebar() {
  const pathname = usePathname()
  const [collapsed, setCollapsed] = useState(false)

  return (
    <aside className={cn(
      'relative flex flex-col bg-dark-900 border-r border-dark-700/50 transition-all duration-300',
      collapsed ? 'w-16' : 'w-60'
    )}>
      {/* Logo */}
      <div className="flex items-center gap-3 px-4 h-16 border-b border-dark-700/50">
        <div className="w-8 h-8 rounded-lg bg-brand-600 flex items-center justify-center shrink-0">
          <Zap className="w-4 h-4 text-white" />
        </div>
        {!collapsed && (
          <span className="font-bold text-white text-lg">
            <span className="text-brand-400">Job</span>Pilot
          </span>
        )}
      </div>

      {/* Nav */}
      <nav className="flex-1 p-3 space-y-1">
        {navItems.map(({ href, icon: Icon, label }) => {
          const active = pathname === href
          return (
            <Link
              key={href}
              href={href}
              className={cn(
                'flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all',
                active
                  ? 'bg-brand-600/10 text-brand-400 border border-brand-600/20'
                  : 'text-dark-400 hover:text-dark-100 hover:bg-dark-800'
              )}
            >
              <Icon className="w-5 h-5 shrink-0" />
              {!collapsed && label}
            </Link>
          )
        })}
      </nav>

      {/* Collapse toggle */}
      <button
        onClick={() => setCollapsed(c => !c)}
        className="absolute -right-3 top-20 w-6 h-6 rounded-full bg-dark-800 border border-dark-600 flex items-center justify-center text-dark-400 hover:text-white transition-colors"
      >
        {collapsed ? <ChevronRight className="w-3 h-3" /> : <ChevronLeft className="w-3 h-3" />}
      </button>

      {/* Upgrade CTA */}
      {!collapsed && (
        <div className="p-3 border-t border-dark-700/50">
          <div className="card p-3 bg-gradient-to-br from-brand-900/40 to-purple-900/20 border-brand-700/30">
            <p className="text-xs font-medium text-white mb-1">Upgrade to Pro</p>
            <p className="text-xs text-dark-400 mb-2">Unlimited auto-applies</p>
            <Link href="/pricing" className="btn-primary text-xs py-1.5 w-full text-center block">
              Upgrade
            </Link>
          </div>
        </div>
      )}
    </aside>
  )
}
