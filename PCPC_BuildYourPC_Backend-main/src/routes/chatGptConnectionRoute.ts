import express from 'express';
import {
    disconnectConnection,
    getConnectionStatus,
    startConnection,
} from '../controllers/chatGptConnectionController';

const router = express.Router();

// ChatGPT connection controls (Chapter 9 prompt 3). The connection is
// separate from app sign-in; no endpoint here returns or accepts token
// values. The loopback OAuth callback is mounted separately in app.ts.
router.get('/status', getConnectionStatus);
router.post('/connect', startConnection);
router.post('/disconnect', disconnectConnection);

export default router;
