const http = require('http');
const dotenv = require('dotenv');
const { Server } = require('socket.io');

// Load environment variables before importing internal modules
dotenv.config();

const app = require('./src/app');
const { connectDB, disconnectDB } = require('./src/config/db');

const PORT = Number(process.env.PORT) || 5000;
const server = http.createServer(app);

const allowedOrigin = process.env.CORS_ORIGIN || '*';
const io = new Server(server, {
  cors: {
    origin: allowedOrigin === '*' ? '*' : allowedOrigin.split(',').map((item) => item.trim()),
    methods: ['GET', 'POST'],
  },
});

// Expose Socket.IO instance on Express app for future controllers/services
app.set('io', io);

const extractBookingId = (payload) => {
  if (typeof payload === 'string') return payload.trim();
  if (payload && typeof payload.bookingId === 'string') return payload.bookingId.trim();
  return '';
};

io.on('connection', (socket) => {
  console.log(`[Socket.IO] Client connected: ${socket.id}`);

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

  socket.on('location_update', (payload) => {
    const bookingId = extractBookingId(payload);
    if (!bookingId || payload.lat === undefined || payload.lng === undefined) {
      return;
    }
    const room = `booking_${bookingId}`;
    socket.to(room).emit('companion_location', {
      bookingId,
      lat: Number(payload.lat),
      lng: Number(payload.lng),
      timestamp: new Date().toISOString(),
    });
  });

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
