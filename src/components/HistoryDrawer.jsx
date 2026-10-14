import { useState, useEffect } from 'react'
import { formatBDT } from '../utils/format'
import { motion, AnimatePresence } from 'framer-motion'
import { supabase } from '../lib/supabase'
import { X, Clock, FileText } from 'lucide-react'

export default function HistoryDrawer({ claim, onClose }) {
  const [history, setHistory] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    async function load() {
      if (!claim) return
      const { data } = await supabase
        .from('claim_edits')
        .select('*')
        .eq('claim_id', claim.id)
        .order('created_at', { ascending: false })
      if (data) setHistory(data)
      setLoading(false)
    }
    load()
  }, [claim])

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 60, display: 'flex', justifyContent: 'flex-end' }}>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        style={{ position: 'absolute', inset: 0, background: 'rgba(15,23,42,0.4)', backdropFilter: 'blur(3px)' }}
        onClick={onClose}
      />
      <motion.div initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} transition={{ type: 'spring', damping: 25, stiffness: 200 }}
        style={{ position: 'relative', width: '100%', maxWidth: 450, background: 'var(--surface)', borderLeft: '1px solid var(--border)', display: 'flex', flexDirection: 'column', height: '100%' }}
      >
        <div style={{ padding: '24px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Clock size={18} color="var(--primary)" />
            <h2 style={{ fontSize: '1.1rem', fontWeight: 600 }}>Edit History</h2>
          </div>
          <button className="btn btn-ghost" onClick={onClose} style={{ padding: 6 }}><X size={16} /></button>
        </div>
        
        <div style={{ padding: 24, flex: 1, overflowY: 'auto' }}>
          <p className="text-muted text-sm" style={{ marginBottom: 24 }}>
            Timeline of changes for claim: <span style={{ color: 'var(--text)', fontWeight: 500 }}>{claim.purpose}</span>
          </p>

          {loading ? (
            <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}><div className="spinner" /></div>
          ) : history.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 40 }}>
              <FileText size={32} color="var(--text-muted)" style={{ margin: '0 auto 12px', display: 'block' }} />
              <p style={{ fontWeight: 500 }}>No edits recorded</p>
              <p className="text-muted text-sm">This claim hasn't been modified since it was created.</p>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
              {history.map((edit, i) => (
                <div key={edit.id} style={{ position: 'relative', paddingLeft: 20 }}>
                  {i !== history.length - 1 && (
                    <div style={{ position: 'absolute', left: 4, top: 12, bottom: -20, width: 2, background: 'var(--border)' }} />
                  )}
                  <div style={{ position: 'absolute', left: 0, top: 2, width: 10, height: 10, borderRadius: '50%', background: 'var(--primary)', border: '2px solid var(--surface)' }} />
                  
                  <div style={{ background: 'var(--bg-subtle)', padding: 14, borderRadius: 8, border: '1px solid var(--border)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}>
                      <div style={{ fontSize: '0.8rem', fontWeight: 600 }}>{edit.editor_email}</div>
                      <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                        {new Date(edit.created_at).toLocaleString('en-GB')}
                      </div>
                    </div>
                    <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                      {edit.changes_summary}
                    </div>
                    <div style={{ display: 'flex', gap: 12, marginTop: 10, fontSize: '0.8rem' }}>
                      <div style={{ background: 'rgba(244,63,94,0.1)', color: '#f43f5e', padding: '4px 8px', borderRadius: 4 }}>
                        Was {formatBDT(edit.previous_total)}
                      </div>
                      <div style={{ background: 'rgba(16,185,129,0.1)', color: '#10b981', padding: '4px 8px', borderRadius: 4 }}>
                        Now {formatBDT(edit.new_total)}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
              
              {/* Original Creation Note */}
              <div style={{ position: 'relative', paddingLeft: 20, opacity: 0.7, marginTop: 8 }}>
                <div style={{ position: 'absolute', left: 0, top: 2, width: 10, height: 10, borderRadius: '50%', background: 'var(--text-muted)', border: '2px solid var(--surface)' }} />
                <div style={{ fontSize: '0.85rem', fontWeight: 500 }}>Claim Created</div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                  {new Date(claim.created_at).toLocaleString('en-GB')}
                </div>
              </div>
            </div>
          )}
        </div>
      </motion.div>
    </div>
  )
}
