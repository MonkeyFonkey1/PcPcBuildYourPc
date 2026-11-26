import mongoose from 'mongoose';
import { getRequiredMongoUri } from './env';

const connectDB = async () => {
    const mongoUri = getRequiredMongoUri();

    console.log('Connecting to MongoDB...');
    await mongoose.connect(mongoUri);
    console.log('MongoDB connected:', mongoose.connection.name);
};

export default connectDB;
