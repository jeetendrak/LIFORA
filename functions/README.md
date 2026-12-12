# LIFORA Firebase Cloud Functions

This directory contains the trusted Cashfree checkout and payment-verification functions for the new Firebase project.

## Runtime and region

- Firebase project: `lifora-53cc3`
- Runtime: Node.js 22
- Region: `asia-south1`
- Functions:
  - `createCashfreeOrder`: validates the authenticated owner, patient, product and pending Firestore order before creating a Cashfree checkout session.
  - `verifyCashfreePayment`: retrieves the Cashfree order and payment records, checks ownership, merchant order ID, amount, currency, successful captured payment, and writes payment proof with the Firebase Admin SDK in a Firestore transaction.

## Configure secrets (manual, after reviewing the code)

Do not place Cashfree credentials in source files, GitHub, Vercel frontend variables, or Firestore documents.

From the repository root, after installing the Firebase CLI and selecting the new project explicitly:

```powershell
firebase functions:secrets:set CASHFREE_APP_ID --project lifora-53cc3
firebase functions:secrets:set CASHFREE_SECRET_KEY --project lifora-53cc3
firebase functions:secrets:set CASHFREE_ENV --project lifora-53cc3
```

For the first integration and end-to-end validation, set `CASHFREE_ENV` to `sandbox`. Use the Cashfree sandbox App ID and Secret Key. Do not configure production credentials until sandbox verification is approved.

Install and build the function package:

```powershell
cd functions
npm install
npm run build
cd ..
```

Deployment is intentionally not performed by this change. Only after code review, successful local build/emulator validation, and explicit approval should the functions be deployed:

```powershell
firebase deploy --only functions --project lifora-53cc3
```

## Important boundaries

- This code does not enable Firebase Storage.
- It does not create users or bootstrap the administrator.
- It does not deploy functions or publish Firestore rules.
- It does not modify Vercel configuration or the old Firebase project.
- The callable functions use the Firebase Admin SDK and therefore bypass Firestore rules for their own trusted writes.
- The existing Vercel Cashfree create/verify endpoints have been retired in the review branch; the browser now calls the regional Firebase callable functions.
- Cashfree return URLs are fixed to the canonical LIFORA application URL.
