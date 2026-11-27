import mongoose from 'mongoose';
import { getRequiredMongoUri } from './env';

const connectDB = async (): Promise<void> => {
    const mongoUri = getRequiredMongoUri();

    console.log('Connecting to MongoDB...');
    await mongoose.connect(mongoUri);
    console.log('MongoDB connected:', mongoose.connection.name);
};

const disconnectDB = async (): Promise<void> => {
    if (mongoose.connection.readyState === 0) return;
    await mongoose.disconnect();
    console.log('MongoDB disconnected');
};

export { connectDB, disconnectDB };
