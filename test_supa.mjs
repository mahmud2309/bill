import { createClient } from '@supabase/supabase-js';

const supabaseUrl = 'https://wambddefseniqodzrweu.supabase.co';
const supabaseAnonKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndhbWJkZGVmc2VuaXFvZHpyd2V1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc2ODU1OTIsImV4cCI6MjA5MzI2MTU5Mn0.XZBPCl4J9WWgBw83oxyJk-BPFa39stEJkya4MmLTFgk';

const supabase = createClient(supabaseUrl, supabaseAnonKey);

async function test() {
  const { data, error } = await supabase.auth.signUp({
    email: 'rafi@gmail.com',
    password: 'password1234'
  });
  console.log('Data:', data);
  console.log('Error:', error);
}

test();
