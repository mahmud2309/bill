import { getLang, setLang } from '../i18n'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'

// EN / বাং switch. Saved to localStorage right away and to profiles.locale.
export default function LangToggle({ style }) {
  const { user } = useAuth() || {}
  const lang = getLang()
  const pick = async (l) => {
    if (l === lang) return
    setLang(l)
    if (user) await supabase.from('profiles').update({ locale: l }).eq('id', user.id)
  }
  return (
    <div className="seg lang-toggle" style={style} role="group" aria-label="Language">
      <button className={lang === 'en' ? 'on' : ''} onClick={() => pick('en')}>EN</button>
      <button className={lang === 'bn' ? 'on' : ''} onClick={() => pick('bn')} lang="bn">বাং</button>
    </div>
  )
}
