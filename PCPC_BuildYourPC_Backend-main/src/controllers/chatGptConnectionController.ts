import { Request, Response } from 'express';
import Joi from 'joi';
import { getConfig } from '../config/env';
import { BadRequestError } from '../errors/applicationErrors';
import { respondToServiceError } from '../errors/httpMapping';
import { localAiFrontendOrigin } from '../middleware/localAiAccess';
import { getAiIntakeRuntime } from '../services/aiIntakeRuntime';

// HTTP translation for the ChatGPT connection controls (Chapter 9 prompt 3).
// The connection stays separate from app sign-in: no app session is created,
// read or required here, and no token value is ever sent to the client. The
// OAuth callback lands on this backend (loopback redirect), completes the
// sign-in server-side and sends the browser back to the automatic-build
// screen with a short result flag.

export const getConnectionStatus = async (_req: Request, res: Response): Promise<void> => {
    try {
        const config = getConfig();
        if (!config.aiIntakeEnabled) {
            res.status(200).json({
                aiIntakeEnabled: false,
                connected: false,
                planUsageEnabled: false,
                modelConfigured: config.chatgptModel !== undefined,
                ready: false,
                message: 'AI intake is disabled on the server. The structured form remains fully available.',
            });
            return;
        }
        const { connection } = getAiIntakeRuntime();
        const status = await connection.getStatus();
        const modelConfigured = config.chatgptModel !== undefined;
        const ready = status.connected && status.planUsageEnabled && modelConfigured;
        let message: string | undefined;
        if (!modelConfigured) {
            message = 'The server has no ChatGPT model configured. The structured form remains fully available.';
        } else if (!status.connected) {
            message = 'Connect with ChatGPT to use AI intake, or continue with the structured form.';
        } else if (!status.planUsageEnabled) {
            message = 'The ChatGPT connection needs your consent to use your plan. Reconnect and consent, or continue with the structured form.';
        }
        res.status(200).json({
            aiIntakeEnabled: true,
            connected: status.connected,
            planUsageEnabled: status.planUsageEnabled,
            modelConfigured,
            ready,
            ...(status.email !== undefined ? { email: status.email } : {}),
            ...(message !== undefined ? { message } : {}),
        });
    } catch (err) {
        respondToServiceError(res, err, 'Could not read the ChatGPT connection status');
    }
};

const connectSchema = Joi.object({ requestPlanConsent: Joi.boolean().strict() }).unknown(false);

export const startConnection = async (req: Request, res: Response): Promise<void> => {
    try {
        const { error, value } = connectSchema.validate(req.body ?? {});
        if (error) throw new BadRequestError('Invalid ChatGPT connection request.');
        if (!localAiFrontendOrigin()) {
            throw new BadRequestError('Configure a loopback frontend origin before connecting ChatGPT.');
        }
        const config = getConfig();
        if (!config.aiIntakeEnabled) {
            throw new BadRequestError('AI intake is disabled on the server.');
        }
        const { connection } = getAiIntakeRuntime();
        const start = await connection.startAuthorization({ requestPlanConsent: value.requestPlanConsent === true });
        res.status(200).json({
            authorizationUrl: start.authorizationUrl,
            isNewRegistration: start.isNewRegistration,
        });
    } catch (err) {
        respondToServiceError(res, err, 'Could not start the ChatGPT sign-in');
    }
};

export const handleCallback = async (req: Request, res: Response): Promise<void> => {
    const config = getConfig();
    const frontendOrigin = localAiFrontendOrigin();
    if (!frontendOrigin) {
        res.status(400).json({ message: 'Configure a loopback frontend origin before connecting ChatGPT.' });
        return;
    }
    // The loopback callback only ever redirects; every failure becomes a
    // short flag on the frontend URL, never a token or provider payload.
    const redirectWith = (result: string) => {
        res.redirect(302, `${frontendOrigin}/auto-build?chatgpt=${result}`);
    };
    if (!config.aiIntakeEnabled) {
        redirectWith('disabled');
        return;
    }
    const params: Record<string, string> = {};
    for (const [key, value] of Object.entries(req.query)) {
        if (typeof value === 'string') params[key] = value;
    }
    try {
        const { connection } = getAiIntakeRuntime();
        const summary = await connection.completeAuthorization(params);
        redirectWith(summary.planUsageEnabled ? 'connected' : 'plan-consent-declined');
    } catch {
        redirectWith('error');
    }
};

export const disconnectConnection = async (_req: Request, res: Response): Promise<void> => {
    try {
        const { connection } = getAiIntakeRuntime();
        const { remoteRevocationConfirmed } = await connection.disconnect();
        // App sessions and saved builds are untouched: only the ChatGPT
        // authorization for intake is removed.
        res.status(200).json({ status: 'disconnected', remoteRevocationConfirmed });
    } catch (err) {
        respondToServiceError(res, err, 'Could not disconnect ChatGPT');
    }
};
