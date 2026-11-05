export const ROLE_LABELS = {
  user: 'Employee',
  manager: 'Manager',
  finance: 'Finance / Accounts',
  admin: 'Company Admin',
}

export const TRIP_TYPES = {
  local: 'Local',
  outstation: 'Outstation',
}

export const CITY_TIERS = {
  1: 'Tier 1 (Dhaka, Chattogram)',
  2: 'Tier 2 (Divisional Cities)',
  3: 'Tier 3 (District / Upazila)',
}

export const PERMISSION_KEYS = [
  { key: 'can_create_bill',      label: 'Create Bills & Requests', desc: 'Can submit TA/DA bills and travel requests' },
  { key: 'can_approve_bill',     label: 'Approve Bills (Manager)', desc: 'Can approve or reject pending bills in queue' },
  { key: 'can_disburse_payment', label: 'Finance & Pay Bills',     desc: 'Can view all claims, verify, and mark as Paid' },
  { key: 'can_manage_advances',  label: 'Manage Cash Advances',    desc: 'Can issue and settle employee advances' },
  { key: 'can_view_analytics',   label: 'View Spend Analytics',    desc: 'Can view company budgets and spend reports' },
  { key: 'can_manage_policies',  label: 'Manage TA/DA Policies',   desc: 'Can configure rate caps and trip allowances' },
]

export const DEFAULT_ROLE_PERMISSIONS = {
  user: {
    can_create_bill: true,
    can_approve_bill: false,
    can_disburse_payment: false,
    can_manage_advances: false,
    can_view_analytics: false,
    can_manage_policies: false,
  },
  manager: {
    can_create_bill: true,
    can_approve_bill: true,
    can_disburse_payment: false,
    can_manage_advances: false,
    can_view_analytics: false,
    can_manage_policies: false,
  },
  finance: {
    can_create_bill: true,
    can_approve_bill: true,
    can_disburse_payment: true,
    can_manage_advances: true,
    can_view_analytics: true,
    can_manage_policies: true,
  },
  admin: {
    can_create_bill: false, // Strict: Admin cannot create bills
    can_approve_bill: true,
    can_disburse_payment: true,
    can_manage_advances: true,
    can_view_analytics: true,
    can_manage_policies: true,
  },
}

export const BD_TRANSPORTS = [
  'Rickshaw',
  'CNG',
  'Bus',
  'Metro Rail',
  'Pathao / Bike',
  'Uber / Car',
  'Train',
  'Launch / Ferry',
  'Air / Flight',
]

export const BD_PAYMENT_METHODS = {
  bkash: 'bKash',
  nagad: 'Nagad',
  rocket: 'Rocket',
  upay: 'Upay',
  bank: 'Bank Transfer',
  cash: 'Hand Cash',
}
