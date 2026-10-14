import { createClient } from '@supabase/supabase-js'

const url = 'https://wambddefseniqodzrweu.supabase.co'
const key = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndhbWJkZGVmc2VuaXFvZHpyd2V1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc2ODU1OTIsImV4cCI6MjA5MzI2MTU5Mn0.XZBPCl4J9WWgBw83oxyJk-BPFa39stEJkya4MmLTFgk'

const supabase = createClient(url, key)

async function test() {
  const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
    email: 'admin@gmail.com',
    password: '12345678'
  })
  
  if (authError) {
    console.error('Auth ERROR:', authError.message)
    return
  }

  const { data: claims } = await supabase.from('claims').select('*').limit(1)
  const claim = claims[0]

  console.log('Testing insert for claim:', claim.id)
  
  const { data, error } = await supabase.from('claim_edits').insert([{
    claim_id: claim.id,
    edited_by: authData.user.id,
    editor_email: authData.user.email,
    previous_total: claim.total_amount,
    new_total: claim.total_amount + 10,
    changes_summary: 'Test summary from node script',
    previous_data: claim
  }])

  if (error) {
    console.error('INSERT ERROR:', JSON.stringify(error, null, 2))
  } else {
    console.log('SUCCESS: Inserted record into claim_edits!')
  }
}

test()
