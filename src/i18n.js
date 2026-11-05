// Tiny i18n: English strings are the keys; Bangla translations below.
// The language is stored per user (profiles.locale) and in localStorage.
// Changing it re-renders the app (see App.jsx).
const BN = {
  'Dashboard': 'ড্যাশবোর্ড', 'New claim': 'নতুন দাবি', 'My claims': 'আমার দাবি', 'Approvals': 'অনুমোদন',
  'All claims': 'সব দাবি', 'Workspace': 'ওয়ার্কস্পেস', 'Team': 'টিম', 'Policies': 'নীতিমালা', 'Settings': 'সেটিংস',
  'Account': 'অ্যাকাউন্ট', 'Profile': 'প্রোফাইল', 'Travel requests': 'ভ্রমণ অনুরোধ', 'Cash advances': 'নগদ অগ্রিম',
  'My advances': 'আমার অগ্রিম', 'Analytics': 'বিশ্লেষণ', 'Audit log': 'অডিট লগ', 'Sign out': 'সাইন আউট',
  'Travel policies': 'ভ্রমণ নীতিমালা', 'Claim History': 'দাবির ইতিহাস', 'Approval queue': 'অনুমোদনের সারি',
  'Employee': 'কর্মী', 'Date': 'তারিখ', 'Status': 'অবস্থা', 'Purpose': 'উদ্দেশ্য', 'Time': 'সময়', 'Cancel': 'বাতিল',
  'Advance': 'অগ্রিম', 'Transport': 'যাতায়াত', 'Total Bill': 'মোট বিল', 'Remark': 'মন্তব্য', 'Amount': 'পরিমাণ',
  'Role': 'ভূমিকা', 'From': 'থেকে', 'To': 'পর্যন্ত', 'Due': 'বকেয়া', 'Actions': 'কার্যক্রম', 'Work email': 'অফিস ইমেইল',
  'Trip type': 'ভ্রমণের ধরন', 'Trip': 'ভ্রমণ', 'Staff ID': 'কর্মী আইডি', 'Reports to': 'রিপোর্ট করেন',
  'Reference': 'রেফারেন্স', 'Purpose of Visit': 'ভ্রমণের উদ্দেশ্য', 'No claims found': 'কোনো দাবি পাওয়া যায়নি',
  'Grade': 'গ্রেড', 'Extra Costs': 'অতিরিক্ত খরচ', 'Designation': 'পদবি', 'Department': 'বিভাগ', 'City tier': 'শহরের স্তর',
  'Any': 'যেকোনো', 'Amount (Tk)': 'পরিমাণ (টাকা)', 'Advance Bill': 'অগ্রিম বিল', 'AI Autofill': 'এআই অটোফিল',
  'Void': 'বাতিল করুন', 'Upload': 'আপলোড', 'Trip Subtotal': 'ভ্রমণ উপমোট', 'Trip Itinerary': 'ভ্রমণ সূচি',
  'Total Claim Bill': 'মোট দাবি বিল', 'Total': 'মোট', 'To Location': 'গন্তব্য', 'Time To': 'শেষ সময়', 'Time From': 'শুরুর সময়',
  'This exact file was uploaded before': 'এই ফাইলটি আগে আপলোড হয়েছে', 'Submit for approval': 'অনুমোদনের জন্য জমা দিন',
  'Stage': 'ধাপ', 'Settlement': 'নিষ্পত্তি', 'Save record': 'রেকর্ড সংরক্ষণ', 'Save policy': 'নীতি সংরক্ষণ',
  'Reject': 'প্রত্যাখ্যান', 'Record advance': 'অগ্রিম লিপিবদ্ধ করুন', 'Recent claims': 'সাম্প্রতিক দাবি', 'Receipts': 'রসিদ',
  'Policy': 'নীতি', 'Per-diem': 'দৈনিক ভাতা', 'Pending invites': 'অপেক্ষমাণ আমন্ত্রণ', 'Password': 'পাসওয়ার্ড',
  'Organization': 'প্রতিষ্ঠান', 'Oldest first': 'পুরোনো আগে', 'Oldest': 'পুরোনো', 'Notes': 'নোট',
  'Nothing is waiting for your approval.': 'আপনার অনুমোদনের জন্য কিছু অপেক্ষমাণ নেই।',
  'No travel requests yet': 'এখনো কোনো ভ্রমণ অনুরোধ নেই', 'No pre-approved trip': 'পূর্ব-অনুমোদিত ভ্রমণ নেই',
  'No cash advance': 'নগদ অগ্রিম নেই', 'No advances recorded': 'কোনো অগ্রিম লিপিবদ্ধ নেই', 'Newest': 'নতুন',
  'New request': 'নতুন অনুরোধ', 'New policy': 'নতুন নীতি', 'Net Payable Due': 'নিট প্রদেয়', 'Net Due': 'নিট বকেয়া',
  'Name': 'নাম', 'Mileage': 'মাইলেজ', 'Method': 'পদ্ধতি', 'Members': 'সদস্য', 'Member': 'সদস্য', 'Lunch': 'দুপুরের খাবার',
  'Dinner': 'রাতের খাবার', 'Breakfast': 'সকালের নাস্তা', 'Itinerary': 'ভ্রমণ সূচি', 'Issued on': 'প্রদানের তারিখ', 'Issued': 'প্রদান',
  'Invite a member': 'সদস্য আমন্ত্রণ', 'Flags': 'সতর্কতা', 'Estimate': 'আনুমানিক', 'Email': 'ইমেইল', 'Edit': 'সম্পাদনা',
  'Edit Claim': 'দাবি সম্পাদনা', 'Destination': 'গন্তব্য', 'Dates': 'তারিখ', 'Daily Meals': 'দৈনিক খাবার',
  'Claim Date': 'দাবির তারিখ', 'Approve': 'অনুমোদন', 'Approval routing': 'অনুমোদনের ধারা', 'Approval chain': 'অনুমোদন ধাপ',
  'Approval': 'অনুমোদন', 'All caught up': 'সব কাজ শেষ', 'Advance Received': 'প্রাপ্ত অগ্রিম', 'Add delegation': 'দায়িত্ব অর্পণ',
  'Delegate while away': 'অনুপস্থিতিতে দায়িত্ব অর্পণ', 'Approval progress': 'অনুমোদনের অগ্রগতি', 'Pre-trip': 'ভ্রমণপূর্ব',
  'Approval & flags': 'অনুমোদন ও সতর্কতা', 'Refresh': 'রিফ্রেশ', 'New Claim': 'নতুন দাবি', 'Export': 'এক্সপোর্ট',
  'Export Excel': 'এক্সেল এক্সপোর্ট', 'Export CSV': 'CSV এক্সপোর্ট', 'Save settings': 'সেটিংস সংরক্ষণ',
  'Manager approves first': 'প্রথমে ম্যানেজার অনুমোদন করবেন', 'Finance review from (৳)': 'ফাইন্যান্স পর্যালোচনা শুরু (৳)',
  'Travel spend analytics': 'ভ্রমণ ব্যয় বিশ্লেষণ', 'Total spend': 'মোট ব্যয়', 'Budget used': 'বাজেট ব্যবহৃত',
  'Avg. cost / claim': 'গড় খরচ / দাবি', 'Policy breaches': 'নীতি লঙ্ঘন', 'Monthly spend vs budget': 'মাসিক ব্যয় বনাম বাজেট',
  'Budget vs actual by department': 'বিভাগভিত্তিক বাজেট বনাম প্রকৃত', 'Spend by project': 'প্রকল্পভিত্তিক ব্যয়',
  'by category': 'খাতভিত্তিক', 'Top travellers': 'শীর্ষ ভ্রমণকারী', 'Budgets': 'বাজেট', 'Actual': 'প্রকৃত', 'Budget': 'বাজেট',
  'Hotel': 'হোটেল', 'Meals': 'খাবার', 'Other': 'অন্যান্য', 'Add budget': 'বাজেট যোগ করুন', 'Month': 'মাস', 'Project': 'প্রকল্প',
  'Whole organization': 'পুরো প্রতিষ্ঠান', 'All projects': 'সব প্রকল্প', 'trips': 'টি ভ্রমণ', 'Import CSV': 'CSV ইমপোর্ট',
  'Changes': 'পরিবর্তন', 'Who': 'কে', 'When': 'কখন', 'Table': 'টেবিল', 'Action': 'কাজ', 'Search': 'খুঁজুন',
  'Install app': 'অ্যাপ ইনস্টল', 'Pending': 'অপেক্ষমাণ', 'Approved': 'অনুমোদিত', 'Paid': 'পরিশোধিত', 'Rejected': 'প্রত্যাখ্যাত',
  'All': 'সব', 'Trips': 'ভ্রমণ', 'Manager step': 'ম্যানেজার ধাপ', 'Finance step': 'ফাইন্যান্স ধাপ', 'Flagged': 'চিহ্নিত',
  'Waiting on you': 'আপনার অপেক্ষায়', 'Total value': 'মোট মূল্য', 'Avg. time in queue': 'সারিতে গড় সময়',
  'Outstanding': 'অপরিশোধিত', 'Open advances': 'খোলা অগ্রিম', 'Settled': 'নিষ্পন্ন', 'Save': 'সংরক্ষণ', 'Delete': 'মুছুন',
  'Distance (km)': 'দূরত্ব (কিমি)', 'Rate (৳/km)': 'হার (৳/কিমি)', 'Trip & advance': 'ভ্রমণ ও অগ্রিম',
  'Review & Submit': 'পর্যালোচনা ও জমা', 'Trip & Expenses': 'ভ্রমণ ও খরচ', 'Remove': 'সরান',
  'Previous': 'পূর্ববর্তী', 'Next': 'পরবর্তী', 'No entries': 'কোনো এন্ট্রি নেই', 'Notifications': 'নোটিফিকেশন',
  'Email notifications': 'ইমেইল নোটিফিকেশন',
  'Good morning': 'শুভ সকাল', 'Good afternoon': 'শুভ অপরাহ্ন', 'Good evening': 'শুভ সন্ধ্যা',
  'Pending reimbursement': 'অপেক্ষমাণ পরিশোধ', 'Approved (awaiting payment)': 'অনুমোদিত (পরিশোধের অপেক্ষায়)',
  'Claims this month': 'এই মাসের দাবি', 'Open': 'চলমান', 'View all claims': 'সব দাবি দেখুন', 'Submitted': 'জমা দেওয়া হয়েছে',
  'Line manager': 'লাইন ম্যানেজার', 'Finance': 'ফাইন্যান্স', 'Flagged by policy': 'নীতিতে চিহ্নিত',
  'Team & Permissions': 'টিম ও পারমিশন', 'Platform SaaS': 'প্ল্যাটফর্ম সাস', 'Disburse Payment': 'পেমেন্ট প্রদান', 'Confirm Payment': 'পেমেন্ট নিশ্চিত করুন',
}
const DICTS = { bn: BN }
let lang = (typeof localStorage !== 'undefined' && localStorage.getItem('billflow.lang')) || 'en'
const subs = new Set()

export const getLang = () => lang
export function setLang(l) {
  if (l !== 'en' && l !== 'bn') return
  lang = l
  try { localStorage.setItem('billflow.lang', l) } catch { /* private mode */ }
  document.documentElement.lang = l
  subs.forEach(f => f(l))
}
export const onLangChange = (f) => { subs.add(f); return () => subs.delete(f) }
export function t(s, vars) {
  let out = (lang !== 'en' && DICTS[lang]?.[s]) || s
  if (vars) for (const [k, v] of Object.entries(vars)) out = out.replace(`{${k}}`, v)
  return out
}
// Bangla digits for display when lang = bn
const BN_DIGITS = '০১২৩৪৫৬৭৮৯'
export const digits = (s) => lang === 'bn' ? String(s).replace(/[0-9]/g, d => BN_DIGITS[d]) : String(s)
