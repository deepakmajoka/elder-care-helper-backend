const http = require('http');
const dotenv = require('dotenv');
const jwt = require('jsonwebtoken');
const { Server } = require('socket.io');

// Load environment variables before importing internal modules
dotenv.config();

const app = require('./src/app');
const { connectDB, disconnectDB } = require('./src/config/db');
const User = require('./src/models/User');
const Booking = require('./src/models/Booking');

const PORT = Number(process.env.PORT) || 5000;
const server = http.createServer(app);

const ACTIVE_TRACKING_STATUSES = [
  'companion_on_way',
  'reached_pickup',
  'in_progress',
  'reached_hospital_or_market',
  'consultation_or_shopping_done',
];

const allowedOrigin = process.env.CORS_ORIGIN || '*';
const io = new Server(server, {
  cors: {
    origin: allowedOrigin === '*' ? '*' : allowedOrigin.split(',').map((item) => item.trim()),
    methods: ['GET', 'POST'],
  },
});

// Expose Socket.IO instance on Express app for controllers/services
app.set('io', io);

const extractBookingId = (payload) => {
  if (typeof payload === 'string') return payload.trim();
  if (payload && typeof payload.bookingId === 'string') return payload.bookingId.trim();
  return '';
};

const extractLngLat = (payload) => {
  if (!payload || typeof payload !== 'object') return null;
  if (Array.isArray(payload.coordinates) && payload.coordinates.length === 2) {
    const lng = Number(payload.coordinates[0]);
    const lat = Number(payload.coordinates[1]);
    if (
      Number.isFinite(lng) &&
      Number.isFinite(lat) &&
      lng >= -180 &&
      lng <= 180 &&
      lat >= -90 &&
      lat <= 90
    ) {
      return { lng, lat };
    }
  }
  if (payload.lng !== undefined && payload.lat !== undefined) {
    const lng = Number(payload.lng);
    const lat = Number(payload.lat);
    if (
      Number.isFinite(lng) &&
      Number.isFinite(lat) &&
      lng >= -180 &&
      lng <= 180 &&
      lat >= -90 &&
      lat <= 90
    ) {
      return { lng, lat };
    }
  }
  return null;
};

io.on('connection', (socket) => {
  console.log(`[Socket.IO] Client connected: ${socket.id}`);

  // Optional JWT token authentication for partner dispatch rooms
  try {
    const rawAuthToken =
      socket.handshake.auth?.token ||
      socket.handshake.headers?.authorization ||
      '';
    const token = String(rawAuthToken).replace(/^Bearer\s+/i, '').trim();
    if (token && process.env.JWT_SECRET) {
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      const userId = decoded.sub || decoded.userId || decoded.id;
      if (userId) {
        socket.data.userId = String(userId);
        socket.join(`partner_${socket.data.userId}`);
      }
    }
  } catch (err) {
    // Allow unauthenticated sockets for public/room-based clients
  }

  socket.on('join_partner', (payload, ack) => {
    const partnerId =
      typeof payload === 'string'
        ? payload.trim()
        : (payload?.partnerId || payload?.userId || socket.data.userId || '').trim();
    if (!partnerId) {
      if (typeof ack === 'function') {
        ack({ success: false, message: 'partnerId is required.' });
      }
      return;
    }

    socket.data.userId = partnerId;
    const room = `partner_${partnerId}`;
    socket.join(room);
    if (typeof ack === 'function') {
      ack({ success: true, room, partnerId });
    }
  });

  socket.on('join_booking', (payload, ack) => {
    const bookingId = extractBookingId(payload);
    if (!bookingId) {
      if (typeof ack === 'function') {
        ack({ success: false, message: 'bookingId is required to join room.' });
      }
      return;
    }

    const room = `booking_${bookingId}`;
    socket.join(room);
    console.log(`[Socket.IO] Socket ${socket.id} joined room ${room}`);

    if (typeof ack === 'function') {
      ack({ success: true, room, bookingId });
    }
  });

  socket.on('leave_booking', (payload, ack) => {
    const bookingId = extractBookingId(payload);
    if (!bookingId) {
      if (typeof ack === 'function') {
        ack({ success: false, message: 'bookingId is required to leave room.' });
      }
      return;
    }

    const room = `booking_${bookingId}`;
    socket.leave(room);
    console.log(`[Socket.IO] Socket ${socket.id} left room ${room}`);

    if (typeof ack === 'function') {
      ack({ success: true, room, bookingId });
    }
  });

  const handlePartnerLocationEvent = async (payload, ack) => {
    try {
      const coords = extractLngLat(payload);
      if (!coords) {
        if (typeof ack === 'function') {
          ack({ success: false, message: 'Valid [lng, lat] coordinates are required.' });
        }
        return;
      }

      const { lng, lat } = coords;
      const partnerId = String(
        socket.data.userId ||
          payload?.partnerId ||
          payload?.companionId ||
          payload?.userId ||
          ''
      ).trim();
      const bookingId = extractBookingId(payload);
      const city = payload?.city ? String(payload.city).trim() : '';
      const state = payload?.state ? String(payload.state).trim() : '';
      const pincode = payload?.pincode ? String(payload.pincode).trim() : '';
      const locationText =
        String(payload?.locationText || payload?.address || '').trim() ||
        [city, state].filter(Boolean).join(', ');
      const now = new Date();

      if (partnerId) {
        socket.data.userId = partnerId;
        socket.join(`partner_${partnerId}`);

        const userUpdate = {
          currentLocation: { type: 'Point', coordinates: [lng, lat] },
        };
        if (city) userUpdate.city = city;
        if (state) userUpdate.state = state;
        if (pincode) userUpdate.pincode = pincode;
        if (payload?.isOnline !== undefined) {
          userUpdate.isOnline = Boolean(payload.isOnline);
        }

        await User.findByIdAndUpdate(partnerId, { $set: userUpdate }).catch(() => null);
      }

      if (bookingId) {
        const booking = await Booking.findById(bookingId).catch(() => null);
        if (booking && ACTIVE_TRACKING_STATUSES.includes(booking.status)) {
          booking.lastPartnerLocation = {
            type: 'Point',
            coordinates: [lng, lat],
            locationText,
            city,
            state,
            updatedAt: now,
          };
          await booking.save().catch(() => null);
        }

        const room = `booking_${bookingId}`;
        io.to(room).emit('partner_location_update', {
          bookingId,
          bookingCode: booking?.bookingCode || '',
          partnerId,
          coordinates: [lng, lat],
          lng,
          lat,
          locationText,
          city,
          state,
          timestamp: now.toISOString(),
        });
        io.to(room).emit('companion_location', {
          bookingId,
          lat,
          lng,
          locationText,
          timestamp: now.toISOString(),
        });
      } else if (partnerId) {
        const activeBookings = await Booking.find({
          assignedCompanion: partnerId,
          status: { $in: ACTIVE_TRACKING_STATUSES },
        }).catch(() => []);

        for (const booking of activeBookings) {
          booking.lastPartnerLocation = {
            type: 'Point',
            coordinates: [lng, lat],
            locationText,
            city,
            state,
            updatedAt: now,
          };
          await booking.save().catch(() => null);

          const room = `booking_${booking._id.toString()}`;
          io.to(room).emit('partner_location_update', {
            bookingId: booking._id.toString(),
            bookingCode: booking.bookingCode,
            partnerId,
            coordinates: [lng, lat],
            lng,
            lat,
            locationText,
            city,
            state,
            timestamp: now.toISOString(),
          });
          io.to(room).emit('companion_location', {
            bookingId: booking._id.toString(),
            lat,
            lng,
            locationText,
            timestamp: now.toISOString(),
          });
        }
      }

      if (typeof ack === 'function') {
        ack({ success: true, coordinates: [lng, lat] });
      }
    } catch (error) {
      console.error('[Socket.IO] locationUpdate error:', error.message);
      if (typeof ack === 'function') {
        ack({ success: false, message: 'Failed to process location update.' });
      }
    }
  };

  socket.on('locationUpdate', handlePartnerLocationEvent);
  socket.on('location_update', handlePartnerLocationEvent);

  socket.on('disconnect', (reason) => {
    console.log(`[Socket.IO] Client disconnected: ${socket.id} (${reason})`);
  });
});

let isShuttingDown = false;

const gracefulShutdown = async (signal) => {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;
  console.log(`\n[Server] Received ${signal}. Shutting down gracefully...`);

  io.close(() => {
    console.log('[Socket.IO] Connections closed.');
  });

  server.close(async () => {
    await disconnectDB();
    console.log('[Server] HTTP server closed.');
    process.exit(0);
  });

  setTimeout(() => {
    console.error('[Server] Forced shutdown after timeout.');
    process.exit(1);
  }, 10000).unref();
};

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

process.on('unhandledRejection', (reason) => {
  console.error('[Server] Unhandled Rejection:', reason);
});

process.on('uncaughtException', (error) => {
  console.error('[Server] Uncaught Exception:', error);
  gracefulShutdown('uncaughtException');
});

const startServer = async () => {
  try {
    await connectDB();

    server.listen(PORT, () => {
      console.log(
        `[Server] Running in ${process.env.NODE_ENV || 'development'} mode on port ${PORT}`
      );
    });
  } catch (error) {
    console.error(`[Server] Failed to start server: ${error.message}`);
    process.exit(1);
  }
};

startServer();
