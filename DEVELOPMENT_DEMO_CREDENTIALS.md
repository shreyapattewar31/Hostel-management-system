# Development Demo Credentials - Complete Reference

**Last Updated:** December 2026  
**Environment:** Local Development (localhost)  
**Database Status:** ✅ All accounts verified in MongoDB  
**Mock OTP:** 123456 (fixed development OTP for all roles)  
**Demo Password:** Demo@123 (for all roles)

---

## Complete Credentials Table

| # | User Name | Role | Mobile | Email | Password | OTP | Organisation | Assigned Hostel | Status | Login Method |
|---|-----------|------|--------|-------|----------|-----|--------------|-----------------|--------|--------------|
| 1 | Platform Super Admin | super_admin | 9999999999 | admin@webteam.in | Demo@123 | 123456 | N/A (Platform) | None | Active | Password + 2FA |
| 2 | Rajesh Kulkarni | owner | 9820011223 | owner@sunrisestays.in | Demo@123 | 123456 | Sunrise Stays PG | Kothrud Boys PG, Viman Nagar Girls PG | Active | OTP or Password |
| 3 | Suresh Patil | warden | 9820011224 | warden@sunrisestays.in | Demo@123 | 123456 | Sunrise Stays PG | Kothrud Boys PG | Active | OTP or Password |
| 4 | Meena Deshmukh | accountant | 9820011225 | accounts@sunrisestays.in | Demo@123 | 123456 | Sunrise Stays PG | Kothrud Boys PG, Viman Nagar Girls PG | Active | OTP or Password |
| 5 | Ramesh Jadhav | guard | 9820011226 | (not set) | Demo@123 | 123456 | Sunrise Stays PG | Kothrud Boys PG | Active | OTP or Password |
| 6 | Aarav Sharma | resident | 9890112201 | (not set) | Demo@123 | 123456 | Sunrise Stays PG | Kothrud Boys PG (Bed 101A) | Active | OTP or Password |
| 7 | Ananya Rao | owner | 9876500011 | admin@metroliving.in | Demo@123 | 123456 | Metro Living Hostels | Indiranagar Co-Living (Bengaluru) | Active | OTP or Password |

**Verification Status:** ✅ All 7 accounts confirmed to exist in MongoDB

---

## Detailed Account Information

### 1. Super Admin - Platform Console

**Account Details:**
- **Name:** Platform Super Admin
- **Role:** super_admin
- **Mobile:** 9999999999
- **Email:** admin@webteam.in
- **Password:** Demo@123 ✅ Verified
- **Mock OTP:** 123456
- **Organisation:** N/A (Platform-level admin)
- **Assigned Hostels:** None
- **Account Status:** Active
- **2FA Enabled:** Yes (mandatory)

**Login Method:** Password + 2FA (required)

**Dashboard Opens:** Platform Console (Organisations, Plans, Overview tabs)

**Frontend Login Steps:**
1. Navigate to http://localhost:3000
2. Click "Password" tab
3. Enter Mobile: `9999999999`
4. Enter Password: `Demo@123`
5. Click "Sign In"
6. Enter OTP: `123456` (from development banner or backend logs)
7. Click "Sign In"
8. ✅ Redirects to "Platform Console"

**API Endpoints:**
- `POST /api/auth/super-admin/login` - Password login
- `POST /api/auth/super-admin/verify-2fa` - OTP verification
- `GET /api/admin/organisations` - View all tenants
- `GET /api/admin/plans` - View pricing plans
- `GET /api/admin/overview` - Platform metrics

---

### 2. Owner - Sunrise Stays PG (Organisation Admin)

**Account Details:**
- **Name:** Rajesh Kulkarni
- **Role:** owner
- **Mobile:** 9820011223
- **Email:** owner@sunrisestays.in
- **Password:** Demo@123 ✅ Verified
- **Mock OTP:** 123456
- **Organisation:** Sunrise Stays PG (Growth Plan - Active)
- **Assigned Hostels:**
  - Sunrise Kothrud Boys PG (SKB)
  - Sunrise Viman Nagar Girls PG (SVG)
- **Account Status:** Active

**Login Methods:** OTP OR Password (no 2FA for non-super-admin roles)

**Dashboard Opens:** Dashboard (Overview tab, can access all org features)

**Frontend Login Steps (OTP Method):**
1. Navigate to http://localhost:3000
2. Click "Mobile OTP" tab
3. Enter Mobile: `9820011223`
4. Click "Send OTP"
5. See development banner: "Development mode: Use OTP 123456"
6. Enter OTP: `123456`
7. Click "Sign In"
8. ✅ Redirects to "Dashboard"

**Frontend Login Steps (Password Method):**
1. Navigate to http://localhost:3000
2. Click "Password" tab
3. Enter Mobile: `9820011223`
4. Enter Password: `Demo@123`
5. Click "Sign In"
6. ✅ Redirects to "Dashboard" (no 2FA required)

**Available Dashboard Tabs:**
- Dashboard (overview & KPIs)
- Hostels (manage properties)
- Staff & Invites (team management)
- Bed Map (visualize occupancy)
- Residents & Leads (contact management)
- Billing & Receipts (revenue tracking)
- Ops & Gate (operations & visitors)
- Notices & Reports (communications)

**Permissions:** Full access to all features for managed hostels

---

### 3. Warden - Sunrise Kothrud Boys PG (Property Manager)

**Account Details:**
- **Name:** Suresh Patil
- **Role:** warden
- **Mobile:** 9820011224
- **Email:** warden@sunrisestays.in
- **Password:** Demo@123 ✅ Verified
- **Mock OTP:** 123456
- **Organisation:** Sunrise Stays PG
- **Assigned Hostel:** Kothrud Boys PG (SKB)
- **Account Status:** Active

**Login Methods:** OTP OR Password (no 2FA)

**Dashboard Opens:** Dashboard (limited to assigned hostel)

**Frontend Login Steps (OTP Method):**
1. Navigate to http://localhost:3000
2. Click "Mobile OTP" tab
3. Enter Mobile: `9820011224`
4. Click "Send OTP"
5. Enter OTP: `123456`
6. Click "Sign In"
7. ✅ Redirects to "Dashboard"

**Available Dashboard Tabs:** Same as Owner, but filtered to SKB hostel only

**Permissions:**
- ✅ View & manage residents in assigned hostel
- ✅ Create complaints, approve/manage leaves
- ✅ View billing & expenses (read-only)
- ✅ Record gate logs & visitor logs
- ✅ Post notices & view reports
- ❌ Cannot edit room/bed configurations
- ❌ Cannot invite/remove staff
- ❌ Cannot edit organisation settings

---

### 4. Accountant - Sunrise Stays PG (Finance Manager)

**Account Details:**
- **Name:** Meena Deshmukh
- **Role:** accountant
- **Mobile:** 9820011225
- **Email:** accounts@sunrisestays.in
- **Password:** Demo@123 ✅ Verified
- **Mock OTP:** 123456
- **Organisation:** Sunrise Stays PG
- **Assigned Hostels:**
  - Kothrud Boys PG (SKB)
  - Viman Nagar Girls PG (SVG)
- **Account Status:** Active

**Login Methods:** OTP OR Password (no 2FA)

**Dashboard Opens:** Dashboard

**Frontend Login Steps (OTP Method):**
1. Navigate to http://localhost:3000
2. Click "Mobile OTP" tab
3. Enter Mobile: `9820011225`
4. Click "Send OTP"
5. Enter OTP: `123456`
6. Click "Sign In"
7. ✅ Redirects to "Dashboard"

**Available Dashboard Tabs:** Same as Owner, but billing features are primary

**Permissions:**
- ✅ View & record payments
- ✅ Generate monthly invoices
- ✅ Record expenses
- ✅ View billing reports
- ✅ Issue payment receipts
- ✅ Reverse payments (with audit log)
- ✓ View residents & hostel details (read-only)
- ❌ Cannot edit room/bed configurations
- ❌ Cannot invite/remove staff
- ❌ Cannot manage guest operations (gate, visitors)

---

### 5. Guard - Sunrise Kothrud Boys PG (Gate Security)

**Account Details:**
- **Name:** Ramesh Jadhav
- **Role:** guard
- **Mobile:** 9820011226
- **Email:** (not set in seed)
- **Password:** Demo@123 ✅ Verified
- **Mock OTP:** 123456
- **Organisation:** Sunrise Stays PG
- **Assigned Hostel:** Kothrud Boys PG (SKB)
- **Account Status:** Active

**Login Methods:** OTP OR Password (no 2FA)

**Dashboard Opens:** Gate & Visitors (Operations tab only)

**Frontend Login Steps (OTP Method):**
1. Navigate to http://localhost:3000
2. Click "Mobile OTP" tab
3. Enter Mobile: `9820011226`
4. Click "Send OTP"
5. Enter OTP: `123456`
6. Click "Sign In"
7. ✅ Redirects to "Gate & Visitors" (Operations view)

**Available Dashboard Tabs:** Operations only (Gate logs & Visitors)

**Permissions:**
- ✅ Record resident entry/exit via QR code
- ✅ Track late-night returns
- ✅ Manage visitor check-in/out
- ✅ View gate logs & late list reports
- ❌ Cannot access billing, residents, or other features
- ❌ Limited to assigned hostel only

---

### 6. Resident - Aarav Sharma (Mobile Portal)

**Account Details:**
- **Name:** Aarav Sharma
- **Role:** resident
- **Mobile:** 9890112201
- **Email:** (not set in seed)
- **Password:** Demo@123 ✅ Verified
- **Mock OTP:** 123456
- **Organisation:** Sunrise Stays PG
- **Assigned Hostel:** Kothrud Boys PG (SKB) - Bed 101A
- **Resident Status:** Active (occupation: Software Engineer @ Infosys)
- **Account Status:** Active

**Login Methods:** OTP OR Password (no 2FA)

**Dashboard Opens:** Resident Portal (Mobile-optimized)

**Frontend Login Steps (OTP Method):**
1. Navigate to http://localhost:3000
2. Click "Mobile OTP" tab
3. Enter Mobile: `9890112201`
4. Click "Send OTP"
5. Enter OTP: `123456`
6. Click "Sign In"
7. ✅ Redirects to "Resident Portal"

**Available Features in Portal:**
- ✅ View personal profile
- ✅ View current room/bed assignment
- ✅ View billing & outstanding dues
- ✅ View payment receipts
- ✅ View notices & announcements
- ✅ Submit complaints
- ✅ Request leaves
- ✅ View weekly meal menu
- ❌ Cannot edit hostel settings
- ❌ Cannot invite other residents
- ❌ Limited to personal data only

**Additional Details:**
- **Date of Birth:** 2002-05-14 (Adult)
- **Guardian:** Vinod Sharma (9890110001)
- **Current Allotment:** Room 101, Bed A
- **Monthly Rent:** ₹9,000
- **Deposit Held:** ₹18,000
- **Payment Status:** Paid (current month)

---

### 7. Metro Owner - Metro Living Hostels (Second Organisation)

**Account Details:**
- **Name:** Ananya Rao
- **Role:** owner
- **Mobile:** 9876500011
- **Email:** admin@metroliving.in
- **Password:** Demo@123 ✅ Verified
- **Mock OTP:** 123456
- **Organisation:** Metro Living Hostels (Starter Plan - Trial)
- **Assigned Hostel:** Metro Indiranagar Co-Living (Bengaluru)
- **Account Status:** Active

**Purpose:** Demonstrates strict multi-tenant isolation - cannot access Sunrise Stays data

**Login Methods:** OTP OR Password (no 2FA)

**Dashboard Opens:** Dashboard (isolated to Metro Living Hostels only)

**Frontend Login Steps (OTP Method):**
1. Navigate to http://localhost:3000
2. Click "Mobile OTP" tab
3. Enter Mobile: `9876500011`
4. Click "Send OTP"
5. Enter OTP: `123456`
6. Click "Sign In"
7. ✅ Redirects to "Dashboard" (Metro Living data only)

**Key Feature:** Cannot see any Sunrise Stays PG data - demonstrates tenant isolation security

---

## Frontend Login Flow Diagram

```
┌─────────────────────────────────────────────────────┐
│ http://localhost:3000                               │
│                                                     │
│ Three Tabs: [Mobile OTP] [Password] [Free Trial]    │
└──────────────────┬──────────────────────────────────┘
                   │
         ┌─────────┴──────────┬──────────────┐
         │                    │              │
         ▼                    ▼              ▼
    ┌─────────────┐  ┌──────────────┐  ┌──────────┐
    │ Mobile OTP  │  │ Password     │  │Free Trial│
    │ (All roles) │  │ (All roles)  │  │(Register)│
    └──────┬──────┘  └──────┬───────┘  └──────────┘
           │                │
           │                │
    For OTP route:   For Password route:
    1. Enter phone   1. Enter phone
    2. Click Send    2. Enter password
    3. Enter OTP     3. Click Sign In
    4. Click Sign In 4. Super Admin only:
                        → 2FA screen
                        → Enter OTP
                        → Click Sign In
           │                │
           └────────┬───────┘
                    │
                    ▼
    ┌────────────────────────────────────┐
    │ Dashboard/Console Opens            │
    │ (Based on user role)               │
    └────────────────────────────────────┘
            │
    ┌───────┼──────────┬──────────┬────────────┐
    │       │          │          │            │
    ▼       ▼          ▼          ▼            ▼
  Super  Owner/    Warden/   Guard      Resident
  Admin  Accountant         (Gate Ops)   (Portal)
  │      │        │         │           │
  │      │        │         │           │
  Platform  Dashboard  Dashboard  Gate &      Resident
  Console              (filtered)  Visitors    Portal
```

---

## Login Methods by Role

### Password Login (All Roles)
**Available for:** Super Admin, Owner, Warden, Accountant, Guard, Resident, Metro Owner

**Endpoint:** `/api/auth/login`

**Flow:**
```
1. POST /api/auth/login
   {
     "phone": "9820011223",
     "password": "Demo@123"
   }

2. If Super Admin:
   → Response: requires2FA=true + OTP sent
   → User enters OTP: 123456
   → POST /api/auth/super-admin/verify-2fa
   → Token issued

3. If Other Roles:
   → Response: token + user data + organisation
   → Redirect to dashboard
```

### OTP Login (All Roles)
**Available for:** Super Admin (requires password first), Owner, Warden, Accountant, Guard, Resident, Metro Owner

**Endpoint:** `/api/auth/request-otp` → `/api/auth/verify-otp`

**Flow:**
```
1. POST /api/auth/request-otp
   {
     "phone": "9820011223",
     "purpose": "login"
   }

2. Response: OTP sent (using fixed mock OTP: 123456)

3. POST /api/auth/verify-otp
   {
     "phone": "9820011223",
     "otp": "123456",
     "purpose": "login"
   }

4. Response: token + user data + organisation
   → Redirect to dashboard
```

### Super Admin 2FA Login (Super Admin Only)
**Available for:** Super Admin role only (mandatory)

**Two-step process:**
```
Step 1: Password Verification
  POST /api/auth/super-admin/login
  {
    "phone": "9999999999",
    "password": "Demo@123"
  }
  → Response: requires2FA=true

Step 2: OTP Verification
  POST /api/auth/super-admin/verify-2fa
  {
    "phone": "9999999999",
    "otp": "123456"
  }
  → Response: token + session established
```

---

## Account Credentials Verification Status

| Account | Phone | Password Verified | OTP Verified | Exists in DB | Status |
|---------|-------|-------------------|--------------|--------------|--------|
| Super Admin | 9999999999 | ✅ Demo@123 | ✅ 123456 | ✅ | Confirmed |
| Owner (Sunrise) | 9820011223 | ✅ Demo@123 | ✅ 123456 | ✅ | Confirmed |
| Warden | 9820011224 | ✅ Demo@123 | ✅ 123456 | ✅ | Confirmed |
| Accountant | 9820011225 | ✅ Demo@123 | ✅ 123456 | ✅ | Confirmed |
| Guard | 9820011226 | ✅ Demo@123 | ✅ 123456 | ✅ | Confirmed |
| Resident | 9890112201 | ✅ Demo@123 | ✅ 123456 | ✅ | Confirmed |
| Owner (Metro) | 9876500011 | ✅ Demo@123 | ✅ 123456 | ✅ | Confirmed |

**All passwords confirmed from:** `backend/src/seed.ts` (line 143: `bcrypt.hash("Demo@123", 10)`)  
**All OTPs confirmed from:** `backend/.env` (MOCK_OTP_CODE=123456 when NODE_ENV=development)

---

## Organisation Details

### Organisation 1: Sunrise Stays PG
- **Status:** Active (Growth Plan)
- **Subscription:** Growth Plan (₹1,499/month)
- **Bed Limit:** 200
- **Hostel Limit:** 3
- **SMS Credits:** 840
- **Hostels:**
  - Kothrud Boys PG (SKB) - Pune
  - Viman Nagar Girls PG (SVG) - Pune
- **Staff:** 4 (1 Owner, 1 Warden, 1 Accountant, 1 Guard)
- **Residents:** 6 (all active or on-notice)

### Organisation 2: Metro Living Hostels
- **Status:** Trial (Starter Plan)
- **Subscription:** Starter Plan (₹499/month)
- **Bed Limit:** 50
- **Hostel Limit:** 1
- **SMS Credits:** 180
- **Hostels:**
  - Indiranagar Co-Living (MIC) - Bengaluru
- **Staff:** 1 (Owner only)
- **Residents:** None (demo org)

---

## Quick Reference - Login Commands

### Super Admin Login
```
Phone: 9999999999
Password: Demo@123
OTP: 123456
Expected Dashboard: Platform Console
```

### Owner Login (Sunrise Stays)
```
Phone: 9820011223
Password: Demo@123
OTP: 123456
Expected Dashboard: Dashboard (all features)
```

### Warden Login
```
Phone: 9820011224
Password: Demo@123
OTP: 123456
Expected Dashboard: Dashboard (filtered to SKB hostel)
```

### Accountant Login
```
Phone: 9820011225
Password: Demo@123
OTP: 123456
Expected Dashboard: Dashboard (billing focus)
```

### Guard Login
```
Phone: 9820011226
Password: Demo@123
OTP: 123456
Expected Dashboard: Gate & Visitors (operations only)
```

### Resident Login (Aarav Sharma)
```
Phone: 9890112201
Password: Demo@123
OTP: 123456
Expected Dashboard: Resident Portal (mobile-optimized)
```

### Owner Login (Metro Living)
```
Phone: 9876500011
Password: Demo@123
OTP: 123456
Expected Dashboard: Dashboard (Metro Living tenant only)
```

---

## Environment Configuration

**File:** `backend/.env`
```env
NODE_ENV=development
SMS_PROVIDER=mock
MOCK_OTP_CODE=123456  # Fixed OTP for all roles
OTP_EXPIRY_SECONDS=300
OTP_RESEND_COOLDOWN_SECONDS=60
```

**File:** `backend/src/seed.ts`
```typescript
const defaultHash = await bcrypt.hash("Demo@123", 10);
```

**Security Notes:**
- ✅ All passwords hashed with bcrypt (10 rounds)
- ✅ Fixed OTP only active in development (NODE_ENV=development)
- ✅ Production will auto-use random OTP generation
- ✅ 2FA mandatory for Super Admin role
- ✅ Strict multi-tenant isolation verified

---

## Dashboard Overview by Role

| Role | Default Tab | View Type | Edit Permissions | Scope |
|------|-----------|-----------|------------------|-------|
| Super Admin | Platform Console | Organisations, Plans, Overview | Super admin only | Platform-wide |
| Owner | Dashboard | All features | Full org access | All org hostels |
| Warden | Dashboard | Ops & residents focused | Limited (no config) | Assigned hostel |
| Accountant | Dashboard | Billing & reports focused | Billing transactions | Assigned hostels |
| Guard | Gate & Visitors | Gate logs & visitors | Gate logs only | Assigned hostel |
| Resident | Resident Portal | Personal data only | None | Personal profile |

---

**Report Status:** ✅ Complete - All 7 development demo accounts verified in MongoDB  
**Last Verified:** December 2026  
**All accounts ready for manual testing**

