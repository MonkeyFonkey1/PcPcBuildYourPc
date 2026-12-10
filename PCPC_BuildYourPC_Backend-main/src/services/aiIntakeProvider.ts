// Provider seam for AI intake (Chapter 9 prompt 2).
//
// The intake service depends only on this small interface: it accepts the
// normalized, already-validated intake request and returns untrusted raw
// output. The ChatGPT adapter implements it; a future Ollama adapter can
// implement the same interface without inheriting OAuth or changing the
// intake contract, optimizer or app flow. Ollama remains a backlog item —
// no placeholder provider exists and none may be selected.

import { AiIntakeRequest } from '../domain/ai/intakeContract';

// A provider result is either untrusted model text (parsed and validated by
// the service through the Prompt 1 contract) or a safe typed outcome for a
// provider that cannot run. `unavailable` covers configuration and
// authorization gaps (disabled, not connected, plan consent declined or
// revoked); `failure` covers a call that started and did not succeed.
export type AiIntakeProviderResult =
    | { kind: 'raw_output'; text: string }
    | { kind: 'unavailable'; message: string }
    | { kind: 'failure'; reason: 'timeout' | 'rate_limited' | 'provider_error'; message: string };

export type AiIntakeProviderRequest = Omit<AiIntakeRequest, 'continuationId'> & {
    questions?: string[];
};

export interface AiIntakeProvider {
    // Cheap availability probe so the service can report a safe typed
    // outcome before sending any user text to the provider.
    getAvailability(): Promise<{ available: boolean; message?: string }>;
    runIntake(request: AiIntakeProviderRequest): Promise<AiIntakeProviderResult>;
}
