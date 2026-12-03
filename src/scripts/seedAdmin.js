const dotenv = require('dotenv');

dotenv.config();

const { connectDB, disconnectDB } = require('../config/db');
const User = require('../models/User');

const ADMIN_PHONE = process.env.SEED_ADMIN_PHONE || '+919999999999';
const ADMIN_NAME = process.env.SEED_ADMIN_NAME || 'System Admin';

const seedAdmin = async () => {
  try {
    const conn = await connectDB();
    if (!conn) {
      throw new Error('Could not connect to MongoDB.');
    }

    let admin = await User.findOne({ phone: ADMIN_PHONE });
    if (admin) {
      if (admin.role !== 'admin') {
        admin.role = 'admin';
        await admin.save();
        console.log(`[Seed] Updated existing user ${ADMIN_PHONE} to admin role.`);
      } else {
        console.log(`[Seed] Admin user already exists: ${ADMIN_PHONE}`);
      }
    } else {
      admin = await User.create({
        fullName: ADMIN_NAME,
        phone: ADMIN_PHONE,
        role: 'admin',
      });
      console.log(`[Seed] Created admin user: ${ADMIN_PHONE} (OTP in dev: 123456)`);
    }
  } finally {
    await disconnectDB();
  }
};

seedAdmin().catch((error) => {
  console.error(`[Seed] Failed: ${error.message}`);
  process.exit(1);
});
