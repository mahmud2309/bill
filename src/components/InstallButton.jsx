import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import { t } from '../i18n'

// Shows "Install app" when the browser offers PWA installation.
let deferred = null
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; window.dispatchEvent(new Event('billflow:installable')) })
}

export default function InstallButton() {
  const [can, setCan] = useState(!!deferred)
  useEffect(() => {
    const on = () => setCan(true); const off = () => { deferred = null; setCan(false) }
    window.addEventListener('billflow:installable', on); window.addEventListener('appinstalled', off)
    return () => { window.removeEventListener('billflow:installable', on); window.removeEventListener('appinstalled', off) }
  }, [])
  if (!can) return null
  return (
    <button className="btn btn-secondary btn-sm" onClick={async () => { deferred?.prompt(); await deferred?.userChoice; deferred = null; setCan(false) }}>
      <Download size={13} />{t('Install app')}
    </button>
  )
}
