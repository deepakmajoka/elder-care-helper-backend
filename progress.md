# Project Progress Tracker — Care & Shopping Companion Service

> **Rule:** Always read this file before writing or modifying code. Update this file after completing every feature or prompt.

---

## Phase 1: Project Bootstrap & Core Infrastructure
- [x] Initialize Node.js CommonJS project (`package.json`) and install core dependencies (`express`, `mongoose`, `dotenv`, `cors`, `helmet`, `morgan`, `jsonwebtoken`, `bcryptjs`, `multer`, `socket.io`)
- [x] Create `AGENTS.md` and `progress.md`
- [x] Create `.env.example`, `.env`, and `.gitignore`
- [x] Configure MongoDB connection (`src/config/db.js`)
- [x] Create standardized response & error utilities (`src/utils/apiResponse.js`, `src/utils/appError.js`)
- [x] Create core middlewares:
  - [x] JWT Auth middleware (`src/middlewares/auth.middleware.js`)
  - [x] Centralized Error Handler & 404 middleware (`src/middlewares/error.middleware.js`)
  - [x] Multer file upload config (`src/middlewares/upload.middleware.js`)
- [x] Configure Express app (`src/app.js`) and HTTP + Socket.IO server (`server.js`)
- [x] Implement health check route (`GET /api/health`)
- [x] Verify server starts cleanly on `PORT` from `.env` and responds to `GET /api/health`

---

## Phase 2: Authentication & User Management
- [x] Create `User` Mongoose model (`src/models/User.js`) supporting `customer`, `companion`, and `admin` roles, address with `[lat, lng]` coordinates, and `companionProfile` (services offered, qualification, KYC status & docs, preferred customer gender, availability, rating, total trips)
- [x] Create JWT token helper (`src/utils/token.js`)
- [x] Extend `protect` middleware (`src/middlewares/auth.middleware.js`) to load authenticated `User` from MongoDB
- [x] Extend Multer upload middleware (`src/middlewares/upload.middleware.js`) for KYC (`kyc/`) and profile photo (`profiles/`) uploads + `buildUploadUrl` helper
- [x] Implement Auth controller (`src/controllers/authController.js`) & routes (`src/routes/authRoutes.js`)
- [x] Implement Admin controller (`src/controllers/adminController.js`) & routes (`src/routes/adminRoutes.js`)
- [x] Verify all Auth, Profile, KYC upload, and Admin verification endpoints end-to-end

---

## Phase 3: Booking & Pricing Module
- [x] Create transparent fare matrix and Haversine distance utility (`src/utils/pricing.js`)
- [x] Create `Booking` Mongoose model (`src/models/Booking.js`) with auto-generated `bookingCode` (`CARE-XXXX`), `bookedBy`, `beneficiaryDetails`, `serviceType`, `preferredCompanionGender`, `durationType`, schedule, pickup & destination locations, `specialInstructions`, `pricing` (with Razorpay fields), `assignedCompanion`, and lifecycle `status`
- [x] Implement Booking controller (`src/controllers/bookingController.js`) & routes (`src/routes/bookingRoutes.js`):
  - [x] `POST /api/bookings/calculate-fare`
  - [x] `POST /api/bookings`
  - [x] `GET /api/bookings/my-bookings`
  - [x] `GET /api/bookings/available-jobs` (KYC-verified companions, service & bidirectional gender preference & distance matching)
  - [x] `POST /api/bookings/:id/accept` (atomic `findOneAndUpdate` job acceptance)
- [x] Verify fare calculation, booking creation, filtering, and concurrent atomic acceptance end-to-end

---

## Phase 4: Real-Time Tracking, Activity Timeline & Proof Uploads
- [x] Extend `Booking` model (`src/models/Booking.js`) with `timelineUpdates` (`status`, `message`, `photoUrl`, `timestamp`, `updatedBy`) and progression statuses (`reached_hospital_or_market`, `consultation_or_shopping_done`)
- [x] Extend Multer upload middleware (`src/middlewares/upload.middleware.js`) to store proof photos (`photo`, `proof`) in `uploads/proofs/`
- [x] Integrate booking room support (`booking_<bookingId>`) in `server.js` (`join_booking`, `leave_booking`, `location_update` -> `companion_location`) and emit `booking_updated` from booking updates
- [x] Implement live tracking & proof APIs in `src/controllers/bookingController.js` & `src/routes/bookingRoutes.js`:
  - [x] `PATCH /api/bookings/:id/status`
  - [x] `POST /api/bookings/:id/upload-proof`
  - [x] `GET /api/bookings/:id/live-status`
- [x] Verify REST endpoints, file uploads, `totalTrips` increment, and real-time Socket.IO `booking_updated` delivery end-to-end

---

## Phase 5: Payments, Reviews/Ratings, Safety SOS & API Docs
- [x] Update `.env.example` with optional `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`
- [x] Create `Review` (`src/models/Review.js`) and `SosAlert` (`src/models/SosAlert.js`) Mongoose models and add `isReviewed` flag to `Booking`
- [x] Implement Razorpay Payment controller (`src/controllers/paymentController.js`) & routes (`src/routes/paymentRoutes.js`) with live + mock modes (`POST /api/payments/create-order`, `POST /api/payments/verify`)
- [x] Implement Review & Rating endpoint (`POST /api/bookings/:id/review`) with automatic average rating recalculation on `User.companionProfile.rating`
- [x] Implement Emergency SOS endpoint (`POST /api/bookings/:id/sos`) persisting high-priority GPS alerts and emitting `sos_alert` via Socket.IO
- [x] Generate comprehensive Flutter integration guide (`POSTMAN_API_DOCS.md`)
- [x] Verify payment, review rating recalculation, and SOS Socket.IO flows end-to-end

---

## Phase 6: Push Notifications, Cloud Storage & Security Hardening
- [x] Install `firebase-admin`, `cloudinary`, `express-rate-limit`, and `compression`
- [x] Add `fcmToken` field to `User` model (`src/models/User.js`) and implement `PATCH /api/auth/fcm-token`
- [x] Implement Firebase Admin (HTTP v1) push utility (`src/utils/sendNotification.js`) with safe fallback when credentials aren't configured, and trigger notifications on booking acceptance, status updates, proof uploads, and SOS alerts
- [x] Implement Cloudinary upload helper (`src/utils/cloudinary.js`) with local disk fallback and wire it into KYC, profile photo, and booking proof uploads
- [x] Add rate limiting (`src/middlewares/rateLimit.middleware.js` — 5 req / 15 min on `/api/auth/send-otp`, general limit on `/api`), `compression`, and hardened CORS in `src/app.js`
- [x] Update `.env.example` and verify FCM token saving, fallback notifications, Cloudinary local fallback, and OTP rate-limiting end-to-end

---

## Phase 7: Cancellation, Admin Management & Local Seeding Readiness
- [x] Extend `Booking` model (`src/models/Booking.js`) with `cancellationReason` and `cancelledBy`
- [x] Implement booking cancellation (`PATCH /api/bookings/:id/cancel`) with automatic `refunded` status update for paid bookings, socket broadcast, and companion notification
- [x] Implement companion reviews listing (`GET /api/bookings/companion/:companionId/reviews`)
- [x] Extend Admin APIs (`src/controllers/adminController.js`, `src/routes/adminRoutes.js`): `GET /api/admin/companions`, `GET /api/admin/sos-alerts`, `PATCH /api/admin/sos-alerts/:id`
- [x] Create local admin seed script (`src/scripts/seedAdmin.js` -> `npm run seed:admin`) and verify all new endpoints end-to-end

---

## Phase 8: Compulsory Online Payments, Platform Commission & Payout Ledger
- [x] Add `PLATFORM_COMMISSION_PERCENT=20` to `.env.example` and `src/config/commission.js` (`getPlatformCommissionPercent`, `calculateCommissionSplit`)
- [x] Create `Payment` Mongoose model (`src/models/Payment.js`) and update `src/controllers/paymentController.js` for pre-booking checkout (`POST /api/payments/create-order` -> `POST /api/payments/verify`)
- [x] Enforce compulsory verified online payment (`paymentStatus: 'paid'`, `paymentMethod: 'online'`) in `Booking` model (`src/models/Booking.js`) and `POST /api/bookings` (`src/controllers/bookingController.js`), rejecting `pay_later` or unpaid bookings
- [x] Store `platformCommissionAmount`, `companionEarningAmount`, and `payoutStatus` (`pending`, `paid`) on `Booking`, and include commission split in `calculateFare` (`src/utils/pricing.js`)
- [x] Add `upiId`, `bankAccountNumber`, `ifscCode`, and `accountHolderName` to `User.companionProfile` (`src/models/User.js`, `src/controllers/authController.js`)
- [x] Add Admin payout endpoints `GET /api/admin/payouts` and `PATCH /api/admin/payouts/:bookingId/mark-paid` (`src/controllers/adminController.js`, `src/routes/adminRoutes.js`)

---

## Phase 9: 8 km Geo-Matching, Live GPS Tracking, Automated Aadhaar OKYC & Trip Start PIN
- [x] Add GeoJSON `currentLocation` (`2dsphere` index), `city`, `state`, `pincode`, `isOnline`, `isAadhaarVerified`, `aadhaarVerifiedName`, and `aadhaarLast4` on `User` (`src/models/User.js`)
- [x] Add `PATCH /api/auth/location` (`src/controllers/authController.js`, `src/routes/authRoutes.js`) and Socket.IO `locationUpdate` / `join_partner` / `partner_location_update` handlers (`server.js`)
- [x] Add `pickupCoords`, `destinationCoords`, `matchRadiusPreference` (`pickup` | `destination`), `lastPartnerLocation`, `startPin`, and `isStartPinVerified` on `Booking` (`src/models/Booking.js`)
- [x] Implement 8 km (`$nearSphere`, 8000 m) geo-matching & real-time `new_job_available` Socket.IO dispatch in `createBooking` and 8 km radius filtering in `GET /api/bookings/available-jobs` (`src/controllers/bookingController.js`)
- [x] Implement modular Aadhaar OKYC verification (`src/services/aadhaarOkyc.service.js`, `src/controllers/kycController.js`, `src/routes/kycRoutes.js`) with `KYC_MODE=mock` (`POST /api/kyc/aadhaar/send-otp` & `/verify-otp`) auto-approving `kycStatus: 'approved'`
- [x] Auto-generate random 4-digit `startPin` on paid booking creation (visible to Customer, hidden from Companions) and require `startPin` validation in `PATCH /api/bookings/:id/status` before starting active trip from `reached_pickup`

---

## Phase 10: Online-Only FCM Push Notifications & 60-Second Priority Accept Window
- [x] Create safe Firebase Admin initializer (`src/config/firebase.js`) reading `FIREBASE_SERVICE_ACCOUNT_PATH` or `firebase-service-account.json` (graceful local dev skip) and wire `src/utils/sendNotification.js`
- [x] Set `User.fcmToken` default to `null` and update `PATCH /api/auth/fcm-token` (`src/controllers/authController.js`) to support saving on login / going online and clearing (`null`) on offline or logout
- [x] Add `offerExpiresAt` (`Date.now() + 60 * 1000`) to `Booking` (`src/models/Booking.js`), include it in `new_job_available` Socket.IO payloads, and send high-priority FCM push notifications (`NEW_JOB`) only to online KYC-approved companions within 8 km with non-null `fcmToken`

---

## Created Files
- `AGENTS.md` — Project coding standards and workflow rules
- `progress.md` — Module, file, model, and endpoint tracker
- `POSTMAN_API_DOCS.md` — Full REST & Socket.IO API documentation for Flutter integration
- `package.json` — CommonJS project manifest, scripts (`start`, `dev`, `seed:admin`), and dependencies
- `.env.example` — Environment variable template
- `.env` — Local development environment configuration (gitignored)
- `.gitignore` — Git ignore rules (`node_modules`, `.env`, `uploads`, logs)
- `server.js` — HTTP server, Socket.IO initialization & booking room handlers, DB connection, and graceful shutdown
- `src/app.js` — Express application setup, `trust proxy`, `helmet`, `compression`, CORS, `morgan`, body parsers, static uploads, rate-limited `/api` routes, and error handlers
- `src/config/db.js` — Mongoose MongoDB connection, disconnect, and status helpers
- `src/config/commission.js` — Configurable platform commission percent (`PLATFORM_COMMISSION_PERCENT`) and 20/80 split helper
- `src/config/firebase.js` — Safe Firebase Admin SDK initializer (`FIREBASE_SERVICE_ACCOUNT_PATH` / `firebase-service-account.json` with dev fallback)
- `src/scripts/seedAdmin.js` — Local admin user seed script (`+919999999999`)
- `src/models/User.js` — User & CompanionProfile Mongoose schema (including `fcmToken`, `upiId`, `bankAccountNumber`, `ifscCode`, `accountHolderName`) and enum constants
- `src/models/Payment.js` — Pre-booking Razorpay payment order & verification Mongoose schema
- `src/models/Booking.js` — Booking Mongoose schema with compulsory paid verification, commission/payout fields (`platformCommissionAmount`, `companionEarningAmount`, `payoutStatus`), atomic `bookingCode` generation, `timelineUpdates`, `isReviewed`, `cancellationReason`, and `cancelledBy`
- `src/models/Review.js` — Booking ratings (1–5) & feedback Mongoose schema
- `src/models/SosAlert.js` — High-priority SOS emergency alert Mongoose schema
- `src/services/aadhaarOkyc.service.js` — Modular Aadhaar OKYC OTP service supporting `KYC_MODE=mock` and Cashfree/Setu provider APIs
- `src/controllers/health.controller.js` — Health check request handler
- `src/controllers/authController.js` — OTP auth, FCM token update, live GPS location update, profile retrieval/update, and companion KYC submission handlers
- `src/controllers/kycController.js` — Automated Aadhaar OKYC OTP initiation & verification handlers
- `src/controllers/adminController.js` — Admin companion listing, KYC verification, payouts settlement, and SOS alert listing/resolution handlers
- `src/controllers/bookingController.js` — Fare calculator, booking creation with 8 km `$nearSphere` matching & 4-digit `startPin`, cancellation, customer history, job discovery, atomic acceptance, status progression with PIN guard, proof uploads, live tracking, review, companion reviews, SOS, and FCM notification triggers
- `src/controllers/paymentController.js` — Razorpay order creation & signature verification (live + mock mode)
- `src/routes/health.routes.js` — Health check router
- `src/routes/authRoutes.js` — Auth, FCM token, GPS location, profile, and companion KYC routes
- `src/routes/kycRoutes.js` — Automated Aadhaar OKYC routes (`/api/kyc/aadhaar/send-otp`, `/verify-otp`)
- `src/routes/adminRoutes.js` — Admin routes
- `src/routes/bookingRoutes.js` — Booking, pricing, live tracking, proof upload, cancel, review, and SOS routes
- `src/routes/paymentRoutes.js` — Razorpay payment order & verification routes
- `src/routes/index.js` — Central API router mounted at `/api`
- `src/middlewares/auth.middleware.js` — JWT verification (`protect` with DB user lookup) and role-based access (`authorizeRoles`)
- `src/middlewares/error.middleware.js` — `notFoundHandler` and centralized `errorHandler`
- `src/middlewares/upload.middleware.js` — Multer disk storage (`receipts`, `proofs`, `kyc`, `profiles`, `general`), MIME filter, size limit, and `buildUploadUrl`
- `src/middlewares/rateLimit.middleware.js` — `otpRateLimiter` (5/15m) and general `apiRateLimiter`
- `src/utils/apiResponse.js` — Standardized `sendSuccess` and `sendError` JSON helpers
- `src/utils/appError.js` — Custom operational `AppError` class
- `src/utils/token.js` — JWT access token signing helper
- `src/utils/pricing.js` — Service/duration fare matrix (`calculateFare`) and Haversine distance (`calculateDistanceKm`)
- `src/utils/sendNotification.js` — Firebase Admin SDK (HTTP v1) push notification helper with safe local fallback
- `src/utils/cloudinary.js` — Cloudinary uploader with automatic temp cleanup and local disk fallback

---

## Database Models (`src/models/`)
- `User` (`src/models/User.js`) — Core user account for `customer`, `companion`, and `admin` roles, address/coordinates, `fcmToken`, and embedded `companionProfile`.
- `Booking` (`src/models/Booking.js`) — Care/hospital/shopping bookings with `bookingCode`, `beneficiaryDetails`, `serviceType`, `durationType`, `preferredCompanionGender`, pickup/destination locations, `pricing`, `assignedCompanion`, `status`, `timelineUpdates`, `isReviewed`, `cancellationReason`, and `cancelledBy`.
- `Review` (`src/models/Review.js`) — Post-completion customer reviews (1–5 stars + feedback) linked uniquely to a booking.
- `SosAlert` (`src/models/SosAlert.js`) — High-priority SOS alert records with GPS coordinates, triggered user/role, and alert status.

---

## API Endpoints (`src/routes/`)
| Method | Endpoint | Auth | Description | Status |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Public | Server & database health check | Done |
| `POST` | `/api/auth/send-otp` | Public (5/15m IP limit) | Send/mock OTP to phone number | Done |
| `POST` | `/api/auth/verify-otp` | Public | Verify mock OTP (`123456`), create/fetch user, return JWT & profile | Done |
| `GET` | `/api/auth/me` | JWT (`protect`) | Get authenticated user's profile | Done |
| `PATCH` | `/api/auth/fcm-token` | JWT (`protect`) | Save or update user's FCM device token | Done |
| `PATCH` | `/api/auth/location` | JWT (`protect`) | Update partner GeoJSON `[lng, lat]`, city, state, online state & live trip broadcast | Done |
| `PUT` | `/api/auth/profile` | JWT (`protect`) | Update profile details, optional photo upload, and address | Done |
| `POST` | `/api/auth/companion/kyc` | JWT (`companion`) | Upload KYC docs (`aadhaar`, `idCard`, `selfie`) and select services | Done |
| `POST` | `/api/kyc/aadhaar/send-otp` | JWT (`companion`, `admin`) | Send Aadhaar OKYC OTP (`KYC_MODE=mock` returns `123456` hint) | Done |
| `POST` | `/api/kyc/aadhaar/verify-otp` | JWT (`companion`, `admin`) | Verify Aadhaar OKYC OTP & auto-approve `kycStatus: 'approved'` | Done |
| `GET` | `/api/admin/companions` | JWT (`admin`) | List companions (`?kycStatus=pending\|verified\|rejected`) | Done |
| `PATCH` | `/api/admin/companion/:id/verify` | JWT (`admin`) | Approve (`verified`) or reject (`rejected`) companion KYC | Done |
| `GET` | `/api/admin/sos-alerts` | JWT (`admin`) | List SOS alerts (`?status=active\|acknowledged\|resolved`) | Done |
| `PATCH` | `/api/admin/sos-alerts/:id` | JWT (`admin`) | Acknowledge or resolve an SOS alert | Done |
| `GET` | `/api/admin/payouts` | JWT (`admin`) | List completed trip commission & companion payouts (`?payoutStatus=pending\|paid`) | Done |
| `PATCH` | `/api/admin/payouts/:bookingId/mark-paid` | JWT (`admin`) | Mark a completed booking payout to a companion as paid | Done |
| `POST` | `/api/bookings/calculate-fare` | Public | Calculate transparent fare for `serviceType` & `durationType` | Done |
| `POST` | `/api/bookings` | JWT (`customer`, `admin`) | Create a new care/shopping booking | Done |
| `GET` | `/api/bookings/my-bookings` | JWT (`protect`) | List active & past bookings (`?type=active\|past`) | Done |
| `GET` | `/api/bookings/available-jobs` | JWT (`companion`) | List nearby open jobs matching verified companion's services & gender prefs | Done |
| `POST` | `/api/bookings/:id/accept` | JWT (`companion`) | Atomically accept an open booking | Done |
| `PATCH` | `/api/bookings/:id/cancel` | JWT (`customer`, `admin`) | Cancel booking before in-progress (marks paid booking as refunded) | Done |
| `PATCH` | `/api/bookings/:id/status` | JWT (`companion`) | Update booking progress step (`startPin` & `dropPin` verification, overtime calc) and append timeline log | Done |
| `POST` | `/api/bookings/:id/pay-overtime` | JWT (`customer`, `admin`) | Settle pending overtime payment (mock/Razorpay), recalculate 80/20 split, mark `completed`, emit `booking_updated` | Done |
| `POST` | `/api/bookings/:id/upload-proof` | JWT (`companion`) | Upload prescription, lab report, or shopping bill/bag proof to timeline | Done |
| `GET` | `/api/bookings/:id/live-status` | JWT (`protect`) | Fetch booking details and chronological `timelineUpdates` | Done |
| `POST` | `/api/payments/create-order` | JWT (`customer`, `admin`) | Create Razorpay order (live or mock mode) for a booking | Done |
| `POST` | `/api/payments/verify` | JWT (`customer`, `admin`) | Verify Razorpay payment signature and mark `paymentStatus: 'paid'` | Done |
| `POST` | `/api/bookings/:id/review` | JWT (`customer`, `admin`) | Submit 1–5 star rating & feedback and recalculate companion average rating | Done |
| `GET` | `/api/bookings/companion/:companionId/reviews` | JWT (`protect`) | Fetch paginated reviews & average rating for a companion | Done |
| `POST` | `/api/bookings/:id/sos` | JWT (`protect`) | Trigger high-priority SOS alert with GPS and emit `sos_alert` | Done |

---

## Real-Time Socket.IO Events (`server.js`)
- `join_booking` / `leave_booking`: Client joins or leaves room `booking_<bookingId>`
- `join_partner`: Companion joins `partner_<partnerId>` dispatch room (also auto-joined via JWT handshake)
- `new_job_available`: Emitted directly to `partner_<partnerId>` rooms for online/KYC-approved companions within 8 km (`$nearSphere`)
- `booking_updated`: Emitted to `booking_<bookingId>` on booking assignment, cancellation, payment verification, status updates, proof uploads, and SOS alerts
- `locationUpdate` / `location_update` -> `partner_location_update` & `companion_location`: Updates partner `[lng, lat]`, `city`, `state`, saves `Booking.lastPartnerLocation`, and relays live location to `booking_<bookingId>`
- `sos_alert`: Emitted to `booking_<bookingId>` and globally on emergency SOS trigger
- `booking:assigned`: Global broadcast on companion acceptance

---

## Partner App (`partner_app/`) Updates
- Added `firebase_core`, `firebase_messaging`, and `flutter_local_notifications`, plus Android `POST_NOTIFICATIONS` permission in `partner_app/android/app/src/main/AndroidManifest.xml`.
- Created `partner_app/lib/core/services/notification_service.dart` with safe Firebase initialization (`initializeFirebaseSafely`), permission/token helpers (`requestPermissionAndGetToken`), foreground/background/terminated listeners (`bindListeners`), and high-importance local job banners (`showLocalJobBanner`).
- Registered `@pragma('vm:entry-point')` `firebaseMessagingBackgroundHandler` and `partnerNavigatorKey` in `partner_app/lib/main.dart`.
- Added `offerExpiresAt` parsing in `partner_app/lib/models/booking_model.dart`, 60-second expiry fallback + silent refresh mode in `partner_app/lib/providers/companion_provider.dart`, and `syncFcmToken` (`PATCH /api/auth/fcm-token`) on login, Online/Offline toggle, and logout in `partner_app/lib/providers/auth_provider.dart` and `partner_app/lib/screens/auth/login_screen.dart`.
- Added 5-second silent dashboard auto-refresh (`Timer.periodic`) while online, notification foreground/tap handling, and live per-second `_OfferCountdownBadge` (`Accept Within Xs` / `Standard Queue`) on incoming job cards and alerts in `partner_app/lib/screens/companion/companion_home_screen.dart`.
- Enabled core library desugaring (`isCoreLibraryDesugaringEnabled = true` and `coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.4")`) in `partner_app/android/app/build.gradle.kts` to support `flutter_local_notifications` and verified `flutter build apk --debug` passes.
- Fixed horizontal RenderFlex overflows on narrower screens in `partner_app/lib/screens/companion/companion_kyc_screen.dart` (`Auto-Detected City & State` + `Refresh GPS` header converted to responsive `Wrap` with `Flexible`, and `Step 2: Aadhaar OKYC OTP` title wrapped in `Expanded`) and `partner_app/lib/widgets/payout_details_sheet.dart` (`Payout Account Details` header converted to `Wrap` with `Flexible`).
- Upgraded backend 2-PIN security & overtime billing flow in `src/models/Booking.js`, `src/utils/pricing.js`, `src/controllers/bookingController.js`, `src/controllers/paymentController.js`, `src/routes/bookingRoutes.js`, and `.env.example` (`dropPin`, `actualStartTime`/`actualEndTime`, `bookedDurationMinutes`/`actualDurationMinutes`, 15-min grace period + ₹99 per 30-min slab, `awaiting_overtime_payment` status, and `POST /api/bookings/:id/pay-overtime`).
- Upgraded `partner_app/` for the 2-PIN + overtime billing flow in `partner_app/lib/models/booking_model.dart`, `partner_app/lib/providers/companion_provider.dart`, `partner_app/lib/screens/companion/active_job_screen.dart` (`_LiveElapsedTripCard` live elapsed stopwatch + 15-min overtime warning, `_PinVerificationDialog` for both Start PIN & `"Drop Customer & Complete Trip"` Drop PIN, `_OvertimeAwaitingCard` + 5s auto-refresh polling, Base + Overtime 80% breakdown), and `partner_app/lib/screens/companion/companion_home_screen.dart` (Base + Overtime earnings rows).
- Upgraded `customer_app/` for the 2-PIN + overtime settlement flow in `customer_app/lib/models/booking_model.dart`, `customer_app/lib/providers/booking_provider.dart` (`payOvertime` + real-time Socket.IO field sync), and `customer_app/lib/screens/customer/booking_detail_screen.dart` (`_DualSecurityPinsCard` for Start PIN & Drop PIN, `_CustomerLiveElapsedCard` with 15-min grace period notice, `_OvertimeBillSummaryCard` with one-tap `Pay Overtime Balance` button, and `_OvertimeSettledCard`).
