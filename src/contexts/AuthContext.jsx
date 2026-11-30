import React, { createContext, useContext, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser]       = useState(null)
  const [profile, setProfile] = useState(null)
  const [org, setOrg]         = useState(null)
  const [loading, setLoading] = useState(true)
  const [profileLoading, setProfileLoading] = useState(false)
  const loadedUserIdRef = useRef(null)
  const [switchStack, setSwitchStack] = useState(() => {
    try {
      const saved = sessionStorage.getItem('billflow_switch_stack')
      return saved ? JSON.parse(saved) : []
    } catch {
      return []
    }
  })

  const fetchProfile = async (uid, { silent = false } = {}) => {
    if (!uid) { 
      loadedUserIdRef.current = null
      setProfile(null)
      setOrg(null)
      return null 
    }
    const isSameUser = loadedUserIdRef.current === uid
    if (!silent && !isSameUser) setProfileLoading(true)
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', uid)
        .maybeSingle()
      if (error) console.error('Failed to load profile:', error.message)
      loadedUserIdRef.current = uid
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
      if (!silent && !isSameUser) setProfileLoading(false)
    }
  }

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      const u = session?.user ?? null
      setUser(u)
      return fetchProfile(u?.id)
    }).catch((e) => {
      console.error('Failed to restore session:', e)
    }).finally(() => setLoading(false))

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      const u = session?.user ?? null
      const nextUid = u?.id ?? null
      const prevUid = loadedUserIdRef.current

      // Keep same user reference if the user ID hasn't changed on tab focus / token refresh
      setUser((prev) => (prev?.id === nextUid ? prev : u))

      if (!nextUid) {
        loadedUserIdRef.current = null
        setProfile(null)
        setOrg(null)
        return
      }

      // When returning to tab (SIGNED_IN / TOKEN_REFRESHED for already loaded user), do not unmount UI
      if (prevUid === nextUid && (event === 'TOKEN_REFRESHED' || event === 'SIGNED_IN' || event === 'INITIAL_SESSION')) {
        return
      }

      fetchProfile(nextUid, { silent: prevUid === nextUid }).catch((e) => console.error('Failed to load profile:', e))
    })

    return () => subscription.unsubscribe()
  }, [])

  const signIn  = (email, password) => supabase.auth.signInWithPassword({ email, password })
  const signUp  = (email, password) => supabase.auth.signUp({ email, password })
  const signOut = () => {
    sessionStorage.removeItem('billflow_switch_stack')
    sessionStorage.removeItem('billflow_claim_draft_active')
    setSwitchStack([])
    return supabase.auth.signOut()
  }

  const loginWithToken = async (token, redirectOverride = null, switchMeta = null) => {
    if (!token) throw new Error('Missing login token')
    setProfileLoading(true)

    try {
      // If switching from an existing session, preserve return link
      if (switchMeta && user) {
        let returnToken = null
        try {
          const { data: retTkn, error: retErr } = await supabase.rpc('create_self_return_link', {
            p_redirect: switchMeta.returnPath || '/dashboard'
          })
          if (!retErr && retTkn) returnToken = retTkn
        } catch (e) {
          console.warn('Failed to create self return token:', e)
        }

        const newEntry = {
          fromRole: switchMeta.fromRole || (isSuperAdmin ? 'SuperAdmin' : isAdmin ? 'Company Admin' : 'Admin'),
          fromName: switchMeta.fromName || profile?.employee_name || 'Admin',
          fromEmail: profile?.email || user.email,
          returnToken: returnToken,
          returnPath: switchMeta.returnPath || (isSuperAdmin ? '/platform' : '/team')
        }

        const nextStack = [...switchStack, newEntry]
        setSwitchStack(nextStack)
        sessionStorage.setItem('billflow_switch_stack', JSON.stringify(nextStack))
      }

      // Step 1: Consume login token
      const { data: creds, error: rpcErr } = await supabase.rpc('consume_login_link', { p_token: token.trim() })
      if (rpcErr) throw rpcErr
      if (!creds?.email || !creds?.secret) throw new Error('Invalid login credentials returned')

      // Step 2: Sign in with credentials
      const { data: authData, error: authErr } = await supabase.auth.signInWithPassword({
        email: creds.email,
        password: creds.secret
      })
      if (authErr) throw authErr

      // Step 3: If temporary handshake was used, finalize and restore original password
      if (creds.restore_needed) {
        try {
          await supabase.rpc('finalize_login_link', { p_token: token.trim() })
        } catch (e) {
          console.warn('Finalize login link warning:', e)
        }
      }

      // Step 4: Refresh target profile
      const targetUid = authData?.user?.id
      const p = await fetchProfile(targetUid)

      const targetPath = redirectOverride || creds.redirect_to || '/dashboard'
      return { success: true, redirectTo: targetPath, profile: p }
    } finally {
      setProfileLoading(false)
    }
  }

  const returnToPreviousAccount = async () => {
    if (!switchStack || switchStack.length === 0) return null
    setProfileLoading(true)

    try {
      const entry = switchStack[switchStack.length - 1]
      const nextStack = switchStack.slice(0, -1)
      setSwitchStack(nextStack)
      if (nextStack.length > 0) {
        sessionStorage.setItem('billflow_switch_stack', JSON.stringify(nextStack))
      } else {
        sessionStorage.removeItem('billflow_switch_stack')
      }

      if (entry.returnToken) {
        const { data: creds, error: rpcErr } = await supabase.rpc('consume_login_link', { p_token: entry.returnToken.trim() })
        if (rpcErr) throw rpcErr
        const { data: authData, error: authErr } = await supabase.auth.signInWithPassword({
          email: creds.email,
          password: creds.secret
        })
        if (authErr) throw authErr
        if (creds.restore_needed) {
          try {
            await supabase.rpc('finalize_login_link', { p_token: entry.returnToken.trim() })
          } catch (e) {
            console.warn('Finalize login link warning:', e)
          }
        }
        await fetchProfile(authData?.user?.id)
        return { redirectTo: entry.returnPath || '/dashboard' }
      } else {
        await signOut()
        return { redirectTo: '/login' }
      }
    } finally {
      setProfileLoading(false)
    }
  }

  const refreshProfile = () => fetchProfile(user?.id, { silent: true })

  const isSuperAdmin = !!profile?.is_super_admin
  const role = profile?.role || 'user'
  const isAdmin = role === 'admin'
  const isFinance = role === 'finance' || isAdmin
  const isManager = role === 'manager'
  
  // Strict rule: Admins & Super Admins cannot create any bills
  const perms = profile?.permissions || {}
  const canCreateBill = !isAdmin && !isSuperAdmin && (perms.can_create_bill ?? true)
  const canApprove = isAdmin || isSuperAdmin || role === 'finance' || isManager || !!perms.can_approve_bill
  const canDisburse = isAdmin || isSuperAdmin || role === 'finance' || !!perms.can_disburse_payment
  const canManageAdvances = isAdmin || isSuperAdmin || role === 'finance' || !!perms.can_manage_advances
  const canViewAnalytics = isAdmin || isSuperAdmin || role === 'finance' || !!perms.can_view_analytics
  const canManagePolicies = isAdmin || isSuperAdmin || role === 'finance' || !!perms.can_manage_policies
  
  const hasOrg = !!profile?.org_id || isSuperAdmin
  // SuperAdmin is master platform owner and is never suspended by a tenant's inactive status
  const isSuspended = !isSuperAdmin && ((profile && profile.is_active === false) || (org && org.is_active === false))
  const enabledModules = org?.enabled_modules || { travel_requests: true, advances: true, mileage: true }

  return (
    <AuthContext.Provider value={{
      user, profile, org, role,
      isSuperAdmin, isAdmin, isFinance, isManager,
      canCreateBill, canApprove, canDisburse, canManageAdvances, canViewAnalytics, canManagePolicies,
      hasOrg, isSuspended, enabledModules,
      switchStack, loginWithToken, returnToPreviousAccount,
      loading: loading || profileLoading,
      signIn, signUp, signOut, refreshProfile
    }}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)
