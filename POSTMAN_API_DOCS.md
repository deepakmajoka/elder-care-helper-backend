# Care & Shopping Companion Service — API Documentation

Base URL (local development): `http://localhost:5001/api`

---

## Global Conventions

### Headers
- **JSON endpoints:** `Content-Type: application/json`
- **File upload endpoints:** `Content-Type: multipart/form-data`
- **Protected endpoints:** `Authorization: Bearer <JWT_TOKEN>`

### Standardized Response Envelope
Every endpoint returns JSON in this format:
```json
{
  "success": true,
  "message": "Descriptive human-readable message",
  "data": {}
}
```
Error responses return `"success": false` with appropriate HTTP status codes (`400`, `401`, `403`, `404`, `409`, `500`).

---

## 1. Health Check

### `GET /api/health`
- **Auth:** Public
- **Sample Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Care & Shopping Companion API is healthy",
  "data": {
    "status": "ok",
    "environment": "development",
    "uptimeSeconds": 12,
    "timestamp": "2026-12-03T10:00:00.000Z",
    "database": "connected"
  }
}
```

---

## 2. Authentication & User Management (`/api/auth`, `/api/admin`)

### `POST /api/auth/send-otp`
- **Auth:** Public
- **Request Body:**
```json
{
  "phone": "+919876543210",
  "role": "customer"
}
```
*(Allowed `role`: `"customer"` or `"companion"`)*
- **Sample Response (`200 OK`):**
```json
{
  "success": true,
  "message": "OTP sent successfully",
  "data": {
    "phone": "+919876543210",
    "isExistingUser": false,
    "expiresInSeconds": 300,
    "otpHint": "123456"
  }
}
```

### `POST /api/auth/verify-otp`
- **Auth:** Public
- **Request Body:**
```json
{
  "phone": "+919876543210",
  "otp": "123456",
  "role": "customer"
}
```
- **Sample Response (`200 OK`):**
```json
{
  "success": true,
  "message": "OTP verified successfully",
  "data": {
    "token": "<JWT_TOKEN>",
    "isNewUser": true,
    "user": {
      "_id": "674f...",
      "fullName": "",
      "phone": "+919876543210",
      "profilePhoto": "",
      "role": "customer",
      "address": { "street": "", "city": "", "pincode": "" }
    }
  }
}
```

### `GET /api/auth/me`
- **Auth:** Bearer JWT
- **Sample Response (`200 OK`):**
```json
{
  "success": true,
  "message": "User profile fetched successfully",
  "data": {
    "user": {
      "_id": "674f...",
      "fullName": "Asha Sharma",
      "phone": "+919876543210",
      "role": "customer"
    }
  }
}
```

### `PATCH /api/auth/fcm-token`
- **Auth:** Bearer JWT
- **Request Body:**
```json
{
  "fcmToken": "dK8xYz...firebase_device_token..."
}
```
- **Sample Response (`200 OK`):**
```json
{
  "success": true,
  "message": "FCM token updated successfully",
  "data": {
    "fcmToken": "dK8xYz...firebase_device_token..."
  }
}
```

### `PUT /api/auth/profile`
- **Auth:** Bearer JWT
- **Request Body (`application/json` or `multipart/form-data` with optional `profilePhoto` file):**
```json
{
  "fullName": "Asha Sharma",
  "email": "asha@example.com",
  "gender": "female",
  "age": 68,
  "address": {
    "street": "12 MG Road",
    "city": "New Delhi",
    "pincode": "110017",
    "coordinates": [28.5245, 77.2066]
  }
}
```
- **Sample Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Profile updated successfully",
  "data": {
    "user": {
      "_id": "674f...",
      "fullName": "Asha Sharma",
      "email": "asha@example.com",
      "gender": "female",
      "age": 68,
      "address": {
        "street": "12 MG Road",
        "city": "New Delhi",
        "pincode": "110017",
        "coordinates": [28.5245, 77.2066]
      }
    }
  }
}
```

### `POST /api/auth/companion/kyc`
- **Auth:** Bearer JWT (`companion` role)
- **Request Body (`multipart/form-data`):**
  - `aadhaar`: File (`jpg`/`png`/`webp`/`pdf`)
  - `idCard`: File (`jpg`/`png`/`webp`/`pdf`)
  - `selfie`: File (`jpg`/`png`/`webp`)
  - `servicesOffered`: `["hospital_visit", "shopping_helper"]` (JSON array or comma-separated)
  - `qualification`: `"Nursing Attendant"`
  - `preferredCustomerGender`: `"female_only"` (`"any"`, `"female_only"`, `"elderly_only"`)
- **Sample Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Companion KYC submitted successfully and is pending verification",
  "data": {
    "user": {
      "_id": "674f...",
      "role": "companion",
      "companionProfile": {
        "servicesOffered": ["hospital_visit", "shopping_helper"],
        "qualification": "Nursing Attendant",
        "kycStatus": "pending",
        "kycDocs": {
          "aadhaarUrl": "/uploads/kyc/aadhaar-1733219.png",
          "idCardUrl": "/uploads/kyc/idcard-1733219.png",
          "selfieUrl": "/uploads/kyc/selfie-1733219.png"
        },
        "preferredCustomerGender": "female_only",
        "isAvailable": false,
        "rating": 5,
        "totalTrips": 0
      }
    }
  }
}
```

### `GET /api/admin/companions?kycStatus=pending`
- **Auth:** Bearer JWT (`admin` role)
- **Sample Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Companions fetched successfully",
  "data": {
    "count": 1,
    "companions": []
  }
}
```

### `PATCH /api/admin/companion/:id/verify`
- **Auth:** Bearer JWT (`admin` role)
- **Request Body:**
```json
{
  "kycStatus": "verified",
  "rejectionReason": ""
}
```
*(Allowed `kycStatus`: `"verified"` or `"rejected"`)*
- **Sample Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Companion KYC verified successfully",
  "data": {
    "user": {
      "_id": "674f...",
      "companionProfile": {
        "kycStatus": "verified",
        "isAvailable": true
      }
    }
  }
}
```

### `GET /api/admin/sos-alerts?status=active`
- **Auth:** Bearer JWT (`admin` role)

### `PATCH /api/admin/sos-alerts/:id`
- **Auth:** Bearer JWT (`admin` role)
- **Request Body:** `{ "status": "resolved" }` (`"acknowledged"` or `"resolved"`)

> **Local Admin Tip:** Run `npm run seed:admin` once to seed local admin `+919999999999`, then login via `POST /api/auth/verify-otp` with OTP `123456`.

---

## 3. Booking, Pricing & Discovery (`/api/bookings`)

### `POST /api/bookings/calculate-fare`
- **Auth:** Public
- **Request Body:**
```json
{
  "serviceType": "shopping_helper",
  "durationType": "2_hours_shopping"
}
```
*(Allowed `serviceType`: `"hospital_visit"`, `"shopping_helper"`, `"bank_govt_work"`, `"medicine_errand"`)*  
*(Allowed `durationType`: `"2_hours_shopping"`, `"half_day_4hrs"`, `"full_day_8hrs"`)*
- **Sample Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Fare calculated successfully",
  "data": {
    "serviceType": "shopping_helper",
    "durationType": "2_hours_shopping",
    "durationLabel": "2 Hours (Shopping / Quick Errand)",
    "currency": "INR",
    "baseAmount": 349,
    "platformFee": 50,
    "totalAmount": 399
  }
}
```

### `POST /api/bookings`
- **Auth:** Bearer JWT (`customer` or `admin`)
- **Request Body:**
```json
{
  "beneficiaryDetails": {
    "name": "Meena Devi",
    "age": 72,
    "gender": "female",
    "phone": "+919876543210",
    "relation": "Mother"
  },
  "serviceType": "hospital_visit",
  "preferredCompanionGender": "female",
  "durationType": "half_day_4hrs",
  "scheduledDate": "2026-12-10T09:00:00.000Z",
  "timeSlot": "09:00 AM - 01:00 PM",
  "pickupLocation": {
    "address": "J-24 Saket, New Delhi",
    "landmark": "Near Saket Metro Gate 2",
    "lat": 28.5245,
    "lng": 77.2066
  },
  "destinationLocation": {
    "name": "Max Super Speciality Hospital, Saket",
    "address": "1, 2 Press Enclave Marg, Saket",
    "lat": 28.5276,
    "lng": 77.2119
  },
  "specialInstructions": "Need wheelchair assistance at hospital entrance"
}
```
- **Sample Response (`201 Created`):**
```json
{
  "success": true,
  "message": "Booking created successfully",
  "data": {
    "booking": {
      "_id": "6750...",
      "bookingCode": "CARE-1001",
      "serviceType": "hospital_visit",
      "durationType": "half_day_4hrs",
      "preferredCompanionGender": "female",
      "pricing": {
        "baseAmount": 529,
        "platformFee": 70,
        "totalAmount": 599,
        "paymentStatus": "pending",
        "razorpayOrderId": "",
        "razorpayPaymentId": ""
      },
      "assignedCompanion": null,
      "status": "pending_assignment",
      "timelineUpdates": []
    }
  }
}
```

### `GET /api/bookings/my-bookings?type=active&page=1&limit=20`
- **Auth:** Bearer JWT
- **Query Params:** `type` (`"active"` | `"past"`), optional `status`, `page`, `limit`
- **Sample Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Bookings fetched successfully",
  "data": {
    "bookings": [],
    "pagination": {
      "total": 1,
      "page": 1,
      "limit": 20,
      "totalPages": 1
    }
  }
}
```

### `GET /api/bookings/available-jobs?lat=28.5270&lng=77.2100&maxDistanceKm=25`
- **Auth:** Bearer JWT (`companion` with `kycStatus: "verified"`)
- **Sample Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Available jobs fetched successfully",
  "data": {
    "count": 1,
    "maxDistanceKm": 25,
    "jobs": [
      {
        "_id": "6750...",
        "bookingCode": "CARE-1001",
        "serviceType": "hospital_visit",
        "distanceKm": 0.43,
        "pricing": { "totalAmount": 599 }
      }
    ]
  }
}
```

### `POST /api/bookings/:id/accept`
- **Auth:** Bearer JWT (`companion` with `kycStatus: "verified"`)
- **Sample Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Booking accepted successfully",
  "data": {
    "booking": {
      "_id": "6750...",
      "bookingCode": "CARE-1001",
      "status": "assigned",
      "assignedCompanion": {
        "_id": "674f...",
        "fullName": "Sunita Verma"
      }
    }
  }
}
```
*(Returns `409 Conflict` if already accepted by another companion.)*

---

## 4. Real-Time Tracking & Proof Uploads (`/api/bookings`)

### `PATCH /api/bookings/:id/status`
- **Auth:** Bearer JWT (assigned `companion`)
- **Request Body:**
```json
{
  "status": "reached_hospital_or_market",
  "message": "Arrived at Max Hospital Saket reception with Meena ji."
}
```
*(Allowed `status`: `"companion_on_way"`, `"reached_pickup"`, `"in_progress"`, `"reached_hospital_or_market"`, `"consultation_or_shopping_done"`, `"completed"`)*
- **Sample Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Booking status updated successfully",
  "data": {
    "booking": { "_id": "6750...", "status": "reached_hospital_or_market" },
    "latestUpdate": {
      "status": "reached_hospital_or_market",
      "message": "Arrived at Max Hospital Saket reception with Meena ji.",
      "photoUrl": "",
      "timestamp": "2026-12-10T09:45:00.000Z"
    }
  }
}
```

### `POST /api/bookings/:id/upload-proof`
- **Auth:** Bearer JWT (assigned `companion`)
- **Request Body (`multipart/form-data`):**
  - `photo`: File (`jpg`/`png`/`webp`/`pdf`) — or `proof` / `receipt`, or `photoUrl` string
  - `note`: `"Doctor prescription from Dr. Mehta"`
- **Sample Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Proof uploaded successfully",
  "data": {
    "booking": { "_id": "6750..." },
    "latestUpdate": {
      "status": "reached_hospital_or_market",
      "message": "Doctor prescription from Dr. Mehta",
      "photoUrl": "/uploads/proofs/prescription-173322.png",
      "timestamp": "2026-12-10T10:15:00.000Z"
    }
  }
}
```

### `GET /api/bookings/:id/live-status`
- **Auth:** Bearer JWT (booking owner, assigned companion, or admin)
- **Sample Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Live booking status fetched successfully",
  "data": {
    "booking": { "_id": "6750...", "bookingCode": "CARE-1001", "status": "completed" },
    "timelineUpdates": [
      {
        "status": "assigned",
        "message": "Companion accepted the booking and has been assigned.",
        "photoUrl": "",
        "timestamp": "2026-12-10T08:30:00.000Z"
      }
    ]
  }
}
```

---

## 5. Payments (`/api/payments`)

### `POST /api/payments/create-order`
- **Auth:** Bearer JWT (`customer` or `admin`)
- **Request Body:**
```json
{
  "bookingId": "6750..."
}
```
- **Sample Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Payment order created successfully",
  "data": {
    "mode": "mock",
    "keyId": "rzp_test_mock_key",
    "orderId": "order_mock_a1b2c3d4e5f60011",
    "amount": 59900,
    "amountInInr": 599,
    "currency": "INR",
    "bookingId": "6750...",
    "bookingCode": "CARE-1001"
  }
}
```

### `POST /api/payments/verify`
- **Auth:** Bearer JWT (`customer` or `admin`)
- **Request Body:**
```json
{
  "bookingId": "6750...",
  "razorpayOrderId": "order_mock_a1b2c3d4e5f60011",
  "razorpayPaymentId": "pay_mock_987654321",
  "razorpaySignature": "mock_signature"
}
```
- **Sample Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Payment verified and booking marked as paid",
  "data": {
    "booking": {
      "_id": "6750...",
      "pricing": {
        "totalAmount": 599,
        "paymentStatus": "paid",
        "razorpayOrderId": "order_mock_a1b2c3d4e5f60011",
        "razorpayPaymentId": "pay_mock_987654321"
      }
    }
  }
}
```

---

## 6. Cancel, Reviews & Emergency SOS (`/api/bookings`)

### `PATCH /api/bookings/:id/cancel`
- **Auth:** Bearer JWT (`customer` owner or `admin`, while `pending_assignment`, `assigned`, or `companion_on_way`)
- **Request Body:**
```json
{
  "reason": "Hospital appointment rescheduled"
}
```
- **Sample Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Booking cancelled successfully",
  "data": {
    "booking": {
      "_id": "6750...",
      "status": "cancelled",
      "cancellationReason": "Hospital appointment rescheduled"
    }
  }
}
```

### `GET /api/bookings/companion/:companionId/reviews?page=1&limit=20`
- **Auth:** Bearer JWT
- **Sample Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Companion reviews fetched successfully",
  "data": {
    "averageRating": 4.8,
    "totalTrips": 12,
    "reviews": [],
    "pagination": { "total": 0, "page": 1, "limit": 20, "totalPages": 1 }
  }
}
```

### `POST /api/bookings/:id/review`
- **Auth:** Bearer JWT (`customer` or `admin`, after `status === "completed"`)
- **Request Body:**
```json
{
  "rating": 5,
  "feedback": "Very patient and helpful with my mother at the hospital."
}
```
- **Sample Response (`201 Created`):**
```json
{
  "success": true,
  "message": "Review submitted successfully",
  "data": {
    "review": {
      "_id": "6751...",
      "booking": "6750...",
      "rating": 5,
      "feedback": "Very patient and helpful with my mother at the hospital."
    },
    "companionRating": 5,
    "totalReviews": 1
  }
}
```

### `POST /api/bookings/:id/sos`
- **Auth:** Bearer JWT (booking customer or assigned companion during an active trip)
- **Request Body:**
```json
{
  "lat": 28.5276,
  "lng": 77.2119,
  "address": "Max Hospital Saket Gate 1",
  "message": "Urgent medical emergency, please call immediately!"
}
```
- **Sample Response (`201 Created`):**
```json
{
  "success": true,
  "message": "Emergency SOS alert triggered and broadcasted",
  "data": {
    "alert": {
      "_id": "6752...",
      "booking": "6750...",
      "bookingCode": "CARE-1001",
      "triggeredByRole": "customer",
      "location": {
        "lat": 28.5276,
        "lng": 77.2119,
        "address": "Max Hospital Saket Gate 1"
      },
      "priority": "HIGH",
      "status": "active"
    }
  }
}
```

---

## 7. Real-Time Socket.IO Reference

Connect to `http://localhost:5001` (same host/port as REST API).

| Direction | Event | Payload | Purpose |
| :--- | :--- | :--- | :--- |
| Client -> Server | `join_booking` | `{ "bookingId": "6750..." }` | Subscribe to room `booking_<bookingId>` |
| Client -> Server | `leave_booking` | `{ "bookingId": "6750..." }` | Unsubscribe from room `booking_<bookingId>` |
| Client -> Server | `location_update` | `{ "bookingId": "6750...", "lat": 28.52, "lng": 77.21 }` | Companion sends live GPS coordinates |
| Server -> Room | `companion_location` | `{ "bookingId": "...", "lat": 28.52, "lng": 77.21, "timestamp": "..." }` | Live companion coordinates broadcast |
| Server -> Room | `booking_updated` | `{ "bookingId": "...", "bookingCode": "CARE-1001", "status": "...", "latestUpdate": {...}, "timelineUpdates": [...] }` | Live status, payment, proof, or SOS timeline update |
| Server -> Room & Global | `sos_alert` | `{ "alertId": "...", "bookingId": "...", "bookingCode": "CARE-1001", "priority": "HIGH", "triggeredBy": {...}, "location": {...}, "message": "..." }` | High-priority emergency alert broadcast |
