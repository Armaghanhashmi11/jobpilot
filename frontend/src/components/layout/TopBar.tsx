'use client'

import { signOut } from 'next-auth/react'
import Image from 'next/image'
import { Bell, LogOut, ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { cn } from '@/lib/utils'

interface Props {
  user: { name?: string | null; email?: string | null; image?: string | null }
}

export default function TopBar({ user }: Props) {
  const [menuOpen, setMenuOpen] = useState(false)

  return (
    <header className="h-16 border-b border-dark-700/50 bg-dark-900/50 backdrop-blur flex items-center justify-between px-6">
      <div />
      <div className="flex items-center gap-3">
        {/* Notifications bell */}
        <button className="relative p-2 text-dark-400 hover:text-white hover:bg-dark-800 rounded-lg transition-colors">
          <Bell className="w-5 h-5" />
          <span className="absolute top-1.5 right-1.5 w-2 h-2 bg-brand-500 rounded-full" />
        </button>

        {/* User menu */}
        <div className="relative">
          <button
            onClick={() => setMenuOpen(o => !o)}
            className="flex items-center gap-2.5 p-1.5 pr-3 rounded-lg hover:bg-dark-800 transition-colors"
          >
            {user.image ? (
              <Image src={user.image} alt="avatar" width={32} height={32} className="rounded-full" />
            ) : (
              <div className="w-8 h-8 rounded-full bg-brand-700 flex items-center justify-center text-sm font-bold text-white">
                {user.name?.[0] ?? user.email?.[0] ?? '?'}
              </div>
            )}
            <div className="text-left hidden sm:block">
              <p className="text-sm font-medium text-white leading-none">{user.name ?? 'User'}</p>
              <p className="text-xs text-dark-400 leading-none mt-0.5">{user.email}</p>
            </div>
            <ChevronDown className="w-4 h-4 text-dark-400" />
          </button>

          {menuOpen && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
              <div className={cn(
                'absolute right-0 top-full mt-2 w-48 card py-1 z-20 shadow-xl',
                'animate-fade-in'
              )}>
                <button
                  onClick={() => { setMenuOpen(false); signOut({ callbackUrl: '/' }) }}
                  className="flex items-center gap-2 w-full px-3 py-2 text-sm text-dark-300 hover:text-red-400 hover:bg-dark-800 transition-colors"
                >
                  <LogOut className="w-4 h-4" />
                  Sign out
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </header>
  )
}
