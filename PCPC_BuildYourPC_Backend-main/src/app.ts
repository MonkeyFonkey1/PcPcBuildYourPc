import express from 'express';
import cors from 'cors';
import { getConfig } from './config/env';
import componentsRoutes from './routes/componentsRoute';
import sessionBuildsRoutes from './routes/sessionBuildsRoute';
import autoBuildRoutes from './routes/autoBuildRoute';
import aiIntakeRoutes from './routes/aiIntakeRoute';
import chatGptConnectionRoutes from './routes/chatGptConnectionRoute';
import { handleCallback } from './controllers/chatGptConnectionController';
import { CHATGPT_CALLBACK_PATH } from './integrations/chatgpt/oauthClient';
import { requireLocalAiAccess } from './middleware/localAiAccess';

// Constructs the Express application. Importing this module must never
// connect to MongoDB, open a port, register cron tasks or install signal
// handlers — all of that belongs to server.ts.

export function createApp(): express.Express {
    const app = express();
    app.use(express.json());

    const config = getConfig();

    app.use(cors({
        origin: config.frontendOrigins, // Explicit origins only; configured via FRONTEND_ORIGIN
        credentials: true, // Allow cookies to be sent with requests
    }));

    app.get('/', (req, res) => {
        res.send('PCPC-Build-Your-PC Backend is Running');
    });

    app.use('/api/components', componentsRoutes);
    app.use('/api/session-builds', sessionBuildsRoutes);
    app.use('/api/automatic-builds', autoBuildRoutes);
    app.use('/api/ai-intake', requireLocalAiAccess, aiIntakeRoutes);
    app.use('/api/chatgpt', requireLocalAiAccess, chatGptConnectionRoutes);
    app.get(CHATGPT_CALLBACK_PATH, requireLocalAiAccess, handleCallback);

    return app;
}
