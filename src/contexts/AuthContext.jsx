import React, { createContext, useContext, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser]       = useState(null)
  const [profile, setProfile] = useState(null)
  const [org, setOrg]         = useState(null)
  const [loading, setLoading] = useState(true)
  const [profileLoading, setProfileLoading] = useState(false)

  const fetchProfile = async (uid) => {
    if (!uid) { 
      setProfile(null)
      setOrg(null)
      return null 
    }
    setProfileLoading(true)
    try {
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', uid)
      .maybeSingle()
    if (error) console.error('Failed to load profile:', error.message)
    setProfile(data || null)
    if (data?.org_id) {
      const { data: o, error: oErr } = await supabase.from('organizations').select('*').eq('id', data.org_id).maybeSingle()
      if (oErr) console.error('Failed to load organization:', oErr.message)
      setOrg(o || null)
    } else {
      setOrg(null)
    }
    return data
    } finally {
      setProfileLoading(false)
    }
    return data
  }

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      const u = session?.user ?? null
      setUser(u)
      return fetchProfile(u?.id)
    }).catch((e) => {
      console.error('Failed to restore session:', e)
    }).finally(() => setLoading(false))

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      const u = session?.user ?? null
      setUser(u)
      fetchProfile(u?.id).catch((e) => console.error('Failed to load profile:', e))
    })

    return () => subscription.unsubscribe()
  }, [])

  const signIn  = (email, password) => supabase.auth.signInWithPassword({ email, password })
  const signUp  = (email, password) => supabase.auth.signUp({ email, password })
  const signOut = () => supabase.auth.signOut()

  const refreshProfile = () => fetchProfile(user?.id)

  const role = profile?.role || 'user'
  const isAdmin = role === 'admin'
  const isFinance = role === 'finance' || isAdmin
  const isManager = role === 'manager'
  const canApprove = isAdmin || role === 'finance' || isManager
  const hasOrg = !!profile?.org_id

  return (
    <AuthContext.Provider value={{ user, profile, org, role, isAdmin, isFinance, isManager, canApprove, hasOrg, loading: loading || profileLoading, signIn, signUp, signOut, refreshProfile }}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)
