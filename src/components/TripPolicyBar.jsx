import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import { ShieldCheck, AlertTriangle } from 'lucide-react'
import { matchPolicy, evaluatePolicy } from '../utils/policy'
import { CITY_TIERS, TRIP_TYPES } from '../utils/roles'

// Trip type / city tier selectors + live policy check for the claim form.
export default function TripPolicyBar({ tripType, cityTier, onChange, rows, meals, extraCosts, totalBill, km = 0, rate = 0, onPolicy }) {
  const { profile } = useAuth()
  const [policies, setPolicies] = useState([])

  useEffect(() => {
    if (!profile?.org_id) return
    supabase.from('travel_policies').select('*').eq('org_id', profile.org_id).eq('active', true)
      .then(({ data, error }) => { if (!error) setPolicies(data || []) })
  }, [profile?.org_id])

  const policy = matchPolicy(policies, { grade: profile?.grade, cityTier, tripType })
  const flags = evaluatePolicy(policy, { rows, meals, extraCosts, totalBill, km, rate })
  const policyKm = policy?.per_km_rate ?? null
  useEffect(() => { onPolicy?.(policy) }, [policy?.id, policyKm])
  const sel = { height: 30, fontSize: '0.8rem', padding: '0 28px 0 8px', width: 'auto' }

  return (
    <div className="glass" style={{ padding: '8px 12px', display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginTop: 8 }}>
      <select className="form-select" style={sel} value={tripType || ''} onChange={e => onChange('tripType', e.target.value)} aria-label="Trip type">
        {Object.entries(TRIP_TYPES).map(([k, v]) => <option key={k} value={k}>{v} trip</option>)}
      </select>
      <select className="form-select" style={sel} value={cityTier || ''} onChange={e => onChange('cityTier', e.target.value)} aria-label="City tier">
        <option value="">City tier…</option>
        {Object.entries(CITY_TIERS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, minWidth: 0, flex: 1 }}>
        {!policy ? (
          <span className="text-muted">No travel policy applies{profile?.grade ? ` to grade ${profile.grade}` : ''}.</span>
        ) : flags.length === 0 ? (
          <><ShieldCheck size={14} color="#059669" /><span style={{ color: '#047857' }}>Within policy · {policy.name}</span></>
        ) : (
          <><AlertTriangle size={14} color="#D97706" style={{ flexShrink: 0 }} />
            <span style={{ color: '#92400E', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={flags.map(f => f.message).join('\n')}>
              {flags[0].message}{flags.length > 1 ? ` (+${flags.length - 1} more)` : ''} — will be flagged for approvers
            </span></>
        )}
      </div>
    </div>
  )
}
