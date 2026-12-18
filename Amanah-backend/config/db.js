import mongoose from 'mongoose';

let isConnecting = false;

export const connectDB = async () => {
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }
  if (isConnecting) {
    let retries = 30;
    while (mongoose.connection.readyState !== 1 && retries > 0) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      retries--;
    }
    if (mongoose.connection.readyState === 1) return mongoose.connection;
  }

  isConnecting = true;
  try {
    const mongoUri = process.env.MONGO_URI;
    if (!mongoUri) {
      throw new Error('MONGO_URI environment variable is missing.');
    }
    await mongoose.connect(mongoUri, {
      serverSelectionTimeoutMS: 15000,
      socketTimeoutMS: 45000,
      bufferCommands: false
    });
    console.log('Connected to MongoDB Atlas');
    isConnecting = false;
    return mongoose.connection;
  } catch (err) {
    isConnecting = false;
    console.error('--- DATABASE CONNECTION FAILURE ---', err.message);
    throw err;
  }
};
