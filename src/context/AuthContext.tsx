import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { apiFetch, currentAccount, selectAccount } from '../lib/api'

interface Account {
    key: string
    address: string
    unread?: number
}

interface User {
    role: 'admin' | 'user' | 'guest' | 'mailbox'
    username: string
    mailboxAddress?: string
    can_send?: number
    mailbox_limit?: number
    id?: number
    userId?: number
    mailDomain?: string
    accountKey: string
    accounts: Account[]
    maxAccounts: number
}

interface AuthContextType {
    user: User | null
    isLoading: boolean
    login: (data: Record<string, unknown>) => Promise<void>
    logout: (all?: boolean) => Promise<void>
    checkSession: (key: string, added?: boolean) => Promise<void>
    refreshAccounts: () => Promise<void>
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)
const eventKey = 'hm-session-event'
function notifyTabs() {
    try { localStorage.setItem(eventKey, crypto.randomUUID()) } catch { /* revalidate on focus */ }
}
function unauthorized(error: unknown) {
    return error instanceof Error && 'status' in error && error.status === 401
}

export function AuthProvider({ children }: { children: ReactNode }) {
    const [user, setUser] = useState<User | null>(null)
    const [isLoading, setIsLoading] = useState(true)
    const queryClient = useQueryClient()
    const version = useRef(0)
    const switching = useRef(false)

    const apply = useCallback((data: User | null, remember = false) => {
        const key = data?.accountKey || ''
        if (key !== currentAccount()) queryClient.clear()
        selectAccount(key, remember)
        setUser(data)
    }, [queryClient])

    const refreshAccounts = useCallback(async () => {
        if (switching.current) return
        const n = ++version.current
        const key = currentAccount()
        try {
            const data = await apiFetch<User>('/api/session', {}, key)
            if (n === version.current) apply(data)
        } catch (error) {
            if (!unauthorized(error)) throw error
            if (n !== version.current) return
            // A closed/expired session must not keep rendering old mail.
            apply(null)
            if (!key) return
            try {
                const remaining = await apiFetch<User>('/api/session', {}, '')
                if (n === version.current) apply(remaining)
            } catch (fallback) {
                if (!unauthorized(fallback)) throw fallback
            }
        }
    }, [apply])

    useEffect(() => {
        const refresh = () => { void refreshAccounts().catch(() => undefined) }
        void refreshAccounts().catch(() => undefined).finally(() => setIsLoading(false))
        const storage = (e: StorageEvent) => { if (e.key === eventKey) refresh() }
        const visible = () => { if (!document.hidden) refresh() }
        const restored = (e: PageTransitionEvent) => { if (e.persisted) refresh() }
        window.addEventListener('storage', storage)
        window.addEventListener('hm-session-check', refresh)
        window.addEventListener('pageshow', restored)
        document.addEventListener('visibilitychange', visible)
        return () => {
            window.removeEventListener('storage', storage)
            window.removeEventListener('hm-session-check', refresh)
            window.removeEventListener('pageshow', restored)
            document.removeEventListener('visibilitychange', visible)
        }
    }, [refreshAccounts])

    const checkSession = async (key: string, added = false) => {
        if (!key || switching.current) throw new Error('Не удалось открыть ящик. Обновите страницу.')
        switching.current = true
        ++version.current
        try {
            const data = await apiFetch<User>('/api/session', {}, key)
            if (data.accountKey !== key) throw new Error('Не удалось подтвердить вход.')
            apply(data, true)
            if (added) notifyTabs()
        } finally {
            switching.current = false
        }
    }

    const login = async (data: Record<string, unknown>) => {
        const response = await apiFetch<{ success: boolean; accountKey: string; message?: string }>('/api/login', {
            method: 'POST', body: JSON.stringify(data)
        })
        if (!response.success) throw new Error(response.message || 'Ошибка входа')
        await checkSession(response.accountKey, true)
    }

    const logout = async (all = false) => {
        if (switching.current) return
        switching.current = true
        ++version.current
        try {
            await apiFetch('/api/logout', {method:'POST', headers: all ? {'X-Hoodak-Logout':'all'} : {}})
            apply(null, true)
            notifyTabs()
        } finally {
            switching.current = false
        }
        if (!all) await refreshAccounts()
    }

    return <AuthContext.Provider value={{user, isLoading, login, logout, checkSession, refreshAccounts}}>
        {children}
    </AuthContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
    const context = useContext(AuthContext)
    if (!context) throw new Error('useAuth must be used within an AuthProvider')
    return context
}
