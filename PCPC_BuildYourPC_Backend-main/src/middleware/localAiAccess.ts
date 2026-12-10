import { RequestHandler } from 'express';
import { getConfig } from '../config/env';

function isLoopbackHost(host: string | undefined): boolean {
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

// ChatGPT credentials belong to the operator of this local app process.
// Check the actual socket and Host, and allow browser requests only from a
// configured local frontend. The OAuth return uses its own state validation.
export const requireLocalAiAccess: RequestHandler = (req, res, next) => {
    const address = req.socket.remoteAddress;
    const loopback = address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
    const origin = req.get('Origin');
    const forwarded = req.get('Forwarded') || req.get('X-Forwarded-For') || req.get('X-Forwarded-Host');
    const allowedOrigin = origin === undefined || getConfig().frontendOrigins.some(
        configured => origin === configured && isLoopbackHost(new URL(configured).hostname),
    );

    if (!loopback || !isLoopbackHost(req.hostname) || forwarded || !allowedOrigin) {
        res.status(403).json({ message: 'ChatGPT intake is available only in the local app.' });
        return;
    }
    res.setHeader('Cache-Control', 'no-store');
    next();
};

export function localAiFrontendOrigin(): string | undefined {
    return getConfig().frontendOrigins.find(origin => isLoopbackHost(new URL(origin).hostname));
}
