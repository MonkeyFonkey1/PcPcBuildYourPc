import express from 'express';
import dotenv from 'dotenv';
import connectDB from './config/db';
import componentsRoutes from './routes/componentsRoute';
import sessionBuildsRoutes from './routes/sessionBuildsRoute';
import autoBuildRoutes from './routes/autoBuildRoute';
import cron from 'node-cron';
import { cleanupExpiredSessions } from './services/cleanupService';
import { cleanupOldCachedQueries } from './services/cleanupService';
import cors from "cors";


dotenv.config();

const app = express();
app.use(express.json());

app.get('/', (req, res) => {
    res.send('PCPC-Build-Your-PC Backend is Running');
});

cron.schedule('0 * * * *', async () => {
    console.log('⏰ Running hourly session cleanup...');
    await cleanupOldCachedQueries();
    await cleanupExpiredSessions();
});

app.use(cors({
    origin: "http://localhost:5173", // Allow frontend to access backend
    credentials: true // Allow cookies to be sent with requests
}));

app.use('/api/components', componentsRoutes);
app.use('/api/session-builds', sessionBuildsRoutes);
app.use('/api/automatic-builds', autoBuildRoutes);

const PORT = process.env.PORT || 3000;

async function startServer(): Promise<void> {
    try {
        await connectDB();
        app.listen(PORT, () => {
            console.log(`Server running on port ${PORT}`);
        });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Backend startup failed: ${message}`);
        process.exit(1);
    }
}

void startServer();
