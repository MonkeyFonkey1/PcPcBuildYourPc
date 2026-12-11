import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import apiClient from "../../api/client";
import styles from "./AutoBuildScreen.module.css";
import CustomButton from "../../components/CustomButton/CustomButton";

// Automatic builds run against the deterministic selection workflow
// (Chapter 8 stages 3–4): a budget plus optional requirements (usage profile,
// ranking priorities, locked parts) return ranked candidates priced in exact
// integer-bani RON offers. The ranking evidence comes from the server; the
// per-part swap preview returns alternatives with a fresh signed quote each.
// Saving one re-verifies everything on the server; a price change since the
// recommendation must be confirmed with the new quote before the save happens.
//
// Chapter 9 prompt 3 adds AI intake (Chapter 9): a free-text request can
// propose budget, profile and priorities, but nothing is searched until the
// user reviews the proposal and applies it to the structured form. The
// ChatGPT connection is separate from app sign-in; disconnecting it never
// touches app sessions or saved builds. The per-candidate explanation is
// generated from the signed quote and catalogue on the server.

// Kept in step with the server-owned vocabulary (autoSelectService). The
// server validates these labels and rejects anything else.
const SUPPORTED_PROFILES = ["gaming", "workstation", "office", "home-theater"] as const;
const SUPPORTED_PRIORITIES = ["price", "performance", "quietness", "upgradability"] as const;

interface SelectedPart {
    category: string;
    componentId: string;
    modelName: string;
    retailer?: string;
    offerId: string;
    priceBani: number;
}

interface Candidate {
    quote: string;
    components: SelectedPart[];
    totalBani: number;
    rankingReasons: string[];
    hasAppliedSwap?: boolean;
}

interface SelectionResponse {
    status: "success" | "no-feasible-build" | "limit-reached";
    candidates?: Candidate[];
    reasons?: string[];
    message?: string;
}

interface PriceChange {
    componentId: string;
    offerId: string;
    expectedPriceBani: number;
    currentPriceBani: number;
}

interface SaveResponse {
    status: "saved" | "price-changed";
    sessionId?: string;
    buildId?: string;
    totalBani?: number;
    changes?: PriceChange[];
    quote?: string;
    message?: string;
}

interface LockedPart {
    componentId: string;
    category: string;
    modelName: string;
}

interface SwapAlternative {
    category: string;
    componentId: string;
    modelName: string;
    retailer?: string;
    offerId: string;
    priceBani: number;
    priceDifferenceBani: number;
    newTotalBani: number;
    quote: string;
    components: { componentId: string; offerId: string; priceBani: number }[];
}

interface ExcludedSwap {
    componentId: string;
    modelName: string;
    reason: string;
}

interface SwapPreviewResponse {
    status: "success";
    sessionId: string;
    buildId: string;
    category: string;
    reference: { componentId: string; modelName: string; offerId: string; currentPriceBani: number };
    referencePriceChanged?: { expectedPriceBani: number; currentPriceBani: number; message: string };
    alternatives: SwapAlternative[];
    excluded: ExcludedSwap[];
}

interface SwapPreviewState {
    candidateIndex: number;
    category: string;
    data: SwapPreviewResponse;
}

interface ChatGptStatus {
    aiIntakeEnabled: boolean;
    connected: boolean;
    planUsageEnabled: boolean;
    modelConfigured: boolean;
    ready: boolean;
    email?: string;
    message?: string;
}

interface IntakeProposal {
    budgetBani: number;
    profile?: string;
    priorities?: string[];
}

type IntakeOutcome =
    | { status: "ready"; proposal: IntakeProposal; requiresBudgetConfirmation: true }
    | { status: "clarification"; questions: string[]; continuationId: string }
    | { status: "unavailable"; message: string }
    | { status: "failed"; reason: string; message: string };

interface ExplanationResponse {
    facts: string[];
    summary: string;
}

interface ExplanationState {
    candidateIndex: number;
    data: ExplanationResponse;
}

function formatBani(amountBani: number): string {
    return `${(amountBani / 100).toFixed(2)} RON`;
}

function formatDifference(amountBani: number): string {
    const sign = amountBani > 0 ? "+" : "";
    return `${sign}${formatBani(amountBani)}`;
}

function AutoBuildScreen() {
    const navigate = useNavigate();
    const [budget, setBudget] = useState("");
    const [profile, setProfile] = useState("");
    // Priorities are sent in the fixed order shown to the user; the server
    // ranks lexicographically by this order.
    const [priorities, setPriorities] = useState<string[]>([]);
    const [priorityOrder, setPriorityOrder] = useState<string[]>([...SUPPORTED_PRIORITIES]);
    const [lockedParts, setLockedParts] = useState<LockedPart[]>([]);
    const [loading, setLoading] = useState(false);
    const requestInFlight = useRef(false);
    const [error, setError] = useState("");
    const [outcome, setOutcome] = useState<SelectionResponse | null>(null);
    const [swapPreview, setSwapPreview] = useState<SwapPreviewState | null>(null);
    const [priceChange, setPriceChange] = useState<{
        changes: PriceChange[];
        totalBani: number;
        parts: SelectedPart[];
        quote: string;
    } | null>(null);
    const [aiStatus, setAiStatus] = useState<ChatGptStatus | null>(null);
    const [remoteRevocationPending, setRemoteRevocationPending] = useState(false);
    const [freeText, setFreeText] = useState("");
    const [intakeLoading, setIntakeLoading] = useState(false);
    const [intakeError, setIntakeError] = useState("");
    const [clarification, setClarification] = useState<{
        continuationId: string;
        questions: string[];
        answers: string[];
    } | null>(null);
    const [proposed, setProposed] = useState<IntakeProposal | null>(null);
    const [explanation, setExplanation] = useState<ExplanationState | null>(null);
    const activeIntakeRequest = useRef<AbortController | null>(null);

    // The ChatGPT OAuth loopback callback lands on the backend, which
    // redirects back here with a short result flag. The notice is read once
    // at mount from the address bar, which is then cleaned up.
    const [aiNotice, setAiNotice] = useState(() => {
        const params = new URLSearchParams(window.location.search);
        const chatgptResult = params.get("chatgpt");
        if (chatgptResult === null) return "";
        params.delete("chatgpt");
        window.history.replaceState({}, "", `${window.location.pathname}${params.toString() ? `?${params}` : ""}`);
        if (chatgptResult === "connected") return "ChatGPT connected. AI intake is ready.";
        if (chatgptResult === "plan-consent-declined") return "ChatGPT connected without plan usage permission. Reconnect and consent to use AI intake, or use the structured form.";
        if (chatgptResult === "disabled") return "AI intake is disabled on the server. Use the structured form.";
        return "The ChatGPT sign-in did not complete. You can try again, or use the structured form.";
    });

    const refreshAiStatus = async () => {
        try {
            const response = await apiClient.get<ChatGptStatus>("/api/chatgpt/status");
            setAiStatus(response.data);
        } catch {
            setAiStatus({
                aiIntakeEnabled: false,
                connected: false,
                planUsageEnabled: false,
                modelConfigured: false,
                ready: false,
                message: "AI intake status is unavailable. The structured form is fully available.",
            });
        }
    };

    useEffect(() => {
        let cancelled = false;
        apiClient.get<ChatGptStatus>("/api/chatgpt/status")
            .then(response => {
                if (!cancelled) setAiStatus(response.data);
            })
            .catch(() => {
                if (!cancelled) {
                    setAiStatus({
                        aiIntakeEnabled: false,
                        connected: false,
                        planUsageEnabled: false,
                        modelConfigured: false,
                        ready: false,
                        message: "AI intake status is unavailable. The structured form is fully available.",
                    });
                }
            });
        return () => {
            cancelled = true;
            activeIntakeRequest.current?.abort();
            activeIntakeRequest.current = null;
        };
    }, []);

    const clearResults = () => {
        setOutcome(null);
        setSwapPreview(null);
        setPriceChange(null);
        setExplanation(null);
        setIntakeError("");
        setError("");
    };

    const parseBudgetBani = (): number | null => {
        const [whole, fraction = ""] = budget.split(".");
        if (!/^\d+(?:\.\d{0,2})?$/.test(budget)) return null;
        const bani = Number(whole + fraction.padEnd(2, "0"));
        return Number.isSafeInteger(bani) && bani > 0 ? bani : null;
    };

    const buildRequirements = (locks: LockedPart[]) => {
        const requirements: Record<string, unknown> = {};
        if (profile) requirements.profile = profile;
        if (priorities.length > 0) {
            requirements.priorities = priorityOrder.filter(priority => priorities.includes(priority));
        }
        if (locks.length > 0) {
            requirements.lockedComponentIds = locks.map(locked => locked.componentId);
        }
        return Object.keys(requirements).length > 0 ? requirements : undefined;
    };

    const runSearch = async (locks: LockedPart[]) => {
        if (requestInFlight.current) return;
        const budgetBani = parseBudgetBani();
        if (budgetBani === null) {
            setError("Enter your budget in RON, greater than zero.");
            return;
        }

        requestInFlight.current = true;
        setLoading(true);
        activeIntakeRequest.current?.abort();
        activeIntakeRequest.current = null;
        setIntakeLoading(false);
        setClarification(null);
        setProposed(null);
        clearResults();

        try {
            const response = await apiClient.post<SelectionResponse>(
                "/api/automatic-builds/select",
                {
                    budgetBani,
                    sessionId: localStorage.getItem("sessionId") || undefined,
                    requirements: buildRequirements(locks),
                }
            );
            setOutcome(response.data);
        } catch (err) {
            if (axios.isAxiosError(err)) {
                console.error("Error:", err.response ? err.response.data : err.message);
            } else {
                console.error("Error:", err);
            }
            setError("Could not search for builds. Please try again.");
        } finally {
            requestInFlight.current = false;
            setLoading(false);
        }
    };

    const handleSearch = () => runSearch(lockedParts);

    const handleLockPart = (part: SelectedPart) => {
        if (lockedParts.some(locked => locked.componentId === part.componentId)) return;
        if (lockedParts.some(locked => locked.category === part.category)) return;
        const next = [...lockedParts, { componentId: part.componentId, category: part.category, modelName: part.modelName }];
        setLockedParts(next);
        // Locks only mean something in a fresh search, so re-run it at once.
        void runSearch(next);
    };

    const handleUnlockPart = (componentId: string) => {
        const next = lockedParts.filter(locked => locked.componentId !== componentId);
        setLockedParts(next);
        void runSearch(next);
    };

    const toggleSwapPreview = async (candidateIndex: number, part: SelectedPart, quote: string) => {
        if (requestInFlight.current) return;
        if (swapPreview && swapPreview.candidateIndex === candidateIndex && swapPreview.category === part.category) {
            setSwapPreview(null);
            return;
        }
        requestInFlight.current = true;
        setLoading(true);
        setSwapPreview(null);
        setError("");
        try {
            const response = await apiClient.post<SwapPreviewResponse>(
                "/api/automatic-builds/preview-swaps",
                { quote, category: part.category }
            );
            setSwapPreview({ candidateIndex, category: part.category, data: response.data });
        } catch (err) {
            if (axios.isAxiosError(err) && err.response) {
                const data = err.response.data as { reasons?: string[]; message?: string };
                const message = data.message || "Could not show alternatives. Please try again.";
                setError([message, ...(data.reasons ?? [])].join(" "));
            } else {
                setError("Could not show alternatives. Please try again.");
            }
        } finally {
            requestInFlight.current = false;
            setLoading(false);
        }
    };

    const applySwap = (candidateIndex: number, alternative: SwapAlternative) => {
        const pricesByOffer = new Map(alternative.components.map(part => [part.offerId, part.priceBani]));
        setOutcome(current => {
            if (!current || !current.candidates) return current;
            const candidates = current.candidates.map((candidate, index) => {
                if (index !== candidateIndex) return candidate;
                return {
                    ...candidate,
                    quote: alternative.quote,
                    totalBani: alternative.newTotalBani,
                    hasAppliedSwap: true,
                    components: candidate.components.map(part =>
                        part.category === alternative.category
                            ? {
                                category: part.category,
                                componentId: alternative.componentId,
                                modelName: alternative.modelName,
                                ...(alternative.retailer !== undefined ? { retailer: alternative.retailer } : {}),
                                offerId: alternative.offerId,
                                priceBani: alternative.priceBani,
                            }
                            : { ...part, priceBani: pricesByOffer.get(part.offerId) ?? part.priceBani }),
                };
            });
            return { ...current, candidates };
        });
        setSwapPreview(null);
        setExplanation(current => current?.candidateIndex === candidateIndex ? null : current);
    };

    const handleSave = async (parts: SelectedPart[], quote: string) => {
        if (requestInFlight.current) return;
        requestInFlight.current = true;
        setLoading(true);
        setError("");

        try {
            const response = await apiClient.post<SaveResponse>(
                "/api/automatic-builds/save",
                { quote }
            );

            const result = response.data;
            if (result.status === "saved" && result.sessionId && result.buildId) {
                localStorage.setItem("sessionId", result.sessionId);
                navigate(`/session-builds/${result.buildId}`);
                return;
            }
            if (result.status === "price-changed" && result.quote && result.totalBani !== undefined) {
                setPriceChange({
                    changes: result.changes ?? [],
                    totalBani: result.totalBani,
                    parts,
                    quote: result.quote,
                });
                return;
            }
            setError("Unexpected response while saving. Please try again.");
        } catch (err) {
            if (axios.isAxiosError(err) && err.response) {
                const data = err.response.data as { reasons?: string[]; message?: string };
                if (Array.isArray(data.reasons) && data.reasons.length > 0) {
                    setError(`This build can no longer be saved: ${data.reasons.join(" ")}`);
                } else if (data.message) {
                    setError(data.message);
                } else {
                    setError("Could not save the selected build. Please try again.");
                }
            } else {
                setError("Could not save the selected build. Please try again.");
            }
        } finally {
            requestInFlight.current = false;
            setLoading(false);
        }
    };

    const handleConnect = async () => {
        setIntakeError("");
        try {
            const response = await apiClient.post<{ authorizationUrl: string }>("/api/chatgpt/connect", {
                requestPlanConsent: aiStatus?.connected === true && !aiStatus.planUsageEnabled,
            });
            // Same-tab navigation: the backend loopback callback sends the
            // browser back here with a short result flag.
            window.location.href = response.data.authorizationUrl;
        } catch {
            setAiNotice("Could not start the ChatGPT sign-in. Please try again.");
        }
    };

    const handleDisconnect = async () => {
        try {
            const response = await apiClient.post<{ remoteRevocationConfirmed: boolean | null }>("/api/chatgpt/disconnect", {});
            setRemoteRevocationPending(response.data.remoteRevocationConfirmed === false);
            setAiNotice("ChatGPT disconnected from this app.");
            setClarification(null);
            setProposed(null);
            setIntakeError("");
        } catch {
            setAiNotice("Could not disconnect ChatGPT. Please try again.");
        }
        await refreshAiStatus();
    };

    const handleIntake = async (payload: {
        message?: string;
        continuationId?: string;
        confirmed?: Record<string, unknown>;
        answers?: string[];
    }) => {
        if (requestInFlight.current || activeIntakeRequest.current) return;
        const request = new AbortController();
        activeIntakeRequest.current = request;
        setIntakeLoading(true);
        setIntakeError("");
        try {
            const response = await apiClient.post<IntakeOutcome>("/api/ai-intake", payload, {
                signal: request.signal,
            });
            if (activeIntakeRequest.current !== request) return;
            const outcome = response.data;
            if (outcome.status === "ready") {
                setClarification(null);
                setProposed(outcome.proposal);
            } else if (outcome.status === "clarification") {
                setProposed(null);
                setClarification({
                    continuationId: outcome.continuationId,
                    questions: outcome.questions,
                    answers: outcome.questions.map(() => ""),
                });
            } else {
                setProposed(null);
                setClarification(null);
                setIntakeError(outcome.message);
                if (outcome.status === "unavailable") {
                    setAiNotice("");
                    await refreshAiStatus();
                }
            }
        } catch (err) {
            if (activeIntakeRequest.current !== request) return;
            if (axios.isAxiosError(err) && err.response?.status === 429) {
                setIntakeError("Too many AI requests right now. Please wait a moment or use the structured form.");
            } else {
                setIntakeError("AI intake is not available right now. The structured form below always works.");
            }
        } finally {
            if (activeIntakeRequest.current === request) {
                activeIntakeRequest.current = null;
                setIntakeLoading(false);
            }
        }
    };

    // Applying a proposal is the explicit budget confirmation required by the
    // server contract: the form is filled only on this click, and nothing is
    // searched until the user presses Find Builds.
    const applyProposal = (proposal: IntakeProposal) => {
        setBudget((proposal.budgetBani / 100).toFixed(2));
        setProfile(proposal.profile ?? "");
        const proposedOrder = proposal.priorities ?? [];
        setPriorities(proposedOrder);
        setPriorityOrder([...proposedOrder, ...SUPPORTED_PRIORITIES.filter(priority => !proposedOrder.includes(priority))]);
        setProposed(null);
        clearResults();
    };

    const toggleExplanation = async (candidateIndex: number, quote: string) => {
        if (requestInFlight.current) return;
        if (explanation && explanation.candidateIndex === candidateIndex) {
            setExplanation(null);
            return;
        }
        requestInFlight.current = true;
        setLoading(true);
        setExplanation(null);
        setError("");
        try {
            const response = await apiClient.post<ExplanationResponse>(
                "/api/automatic-builds/explain",
                { quote }
            );
            setExplanation({ candidateIndex, data: response.data });
        } catch {
            setError("Could not explain this build. Please try again.");
        } finally {
            requestInFlight.current = false;
            setLoading(false);
        }
    };

    const renderExplanation = (candidateIndex: number) => {
        if (!explanation || explanation.candidateIndex !== candidateIndex) return null;
        const { data } = explanation;
        return (
            <div className={styles.selectionModal}>
                <h3>Why this build</h3>
                <p>{data.summary}</p>
                <p className={styles.evidenceHeading}>Facts from the server</p>
                <ul className={styles.swapList}>
                    {data.facts.map((fact, factIndex) => (
                        <li key={factIndex}><span>{fact}</span></li>
                    ))}
                </ul>
                <CustomButton text="Close explanation" disabled={loading} onClick={() => setExplanation(null)} />
            </div>
        );
    };

    const renderSwapPreview = (candidateIndex: number) => {
        if (!swapPreview || swapPreview.candidateIndex !== candidateIndex) return null;
        const { data } = swapPreview;
        return (
            <div className={styles.selectionModal}>
                <h3>Alternatives for {data.category}</h3>
                {data.referencePriceChanged && (
                    <p className={styles.swapNote}>
                        {data.referencePriceChanged.message} Was {formatBani(data.referencePriceChanged.expectedPriceBani)},
                        now {formatBani(data.referencePriceChanged.currentPriceBani)}.
                    </p>
                )}
                {data.alternatives.length === 0 && <p>No compatible alternative fits your build and budget.</p>}
                <ul className={styles.swapList}>
                    {data.alternatives.map(alternative => (
                        <li key={alternative.offerId} className={styles.swapRow}>
                            <span>
                                <strong>{alternative.modelName}</strong>
                                {alternative.retailer ? ` — ${alternative.retailer}` : ""}
                                <br />
                                {formatBani(alternative.priceBani)} ({formatDifference(alternative.priceDifferenceBani)}),
                                new total {formatBani(alternative.newTotalBani)}
                            </span>
                            <CustomButton
                                text="Use this alternative"
                                disabled={loading || priceChange !== null}
                                onClick={() => applySwap(candidateIndex, alternative)}
                            />
                        </li>
                    ))}
                </ul>
                {data.excluded.length > 0 && (
                    <>
                        <p>Not offered:</p>
                        <ul className={styles.swapList}>
                            {data.excluded.map(entry => (
                                <li key={entry.componentId}>
                                    <span><strong>{entry.modelName}</strong> — {entry.reason}</span>
                                </li>
                            ))}
                        </ul>
                    </>
                )}
                <CustomButton text="Close alternatives" disabled={loading} onClick={() => setSwapPreview(null)} />
            </div>
        );
    };

    const renderCandidate = (candidate: Candidate, index: number) => (
        <div key={candidate.quote + index} className={styles.resultBox}>
            <h2>Option {index + 1}</h2>
            <div className={styles.result}>
                <ul>
                    {candidate.components.map((part, partIndex) => {
                        const isLocked = lockedParts.some(locked => locked.componentId === part.componentId);
                        const previewOpen = swapPreview
                            && swapPreview.candidateIndex === index
                            && swapPreview.category === part.category;
                        return (
                            <li key={partIndex}>
                                <span>
                                    <strong>{part.category}:</strong> {part.modelName}
                                    {part.retailer ? ` — ${part.retailer}` : ""}
                                    {isLocked ? " 🔒" : ""}
                                </span>
                                <span className={styles.partActions}>
                                    {formatBani(part.priceBani)}
                                    <button
                                        type="button"
                                        className={styles.linkButton}
                                        disabled={loading || priceChange !== null}
                                        onClick={() => toggleSwapPreview(index, part, candidate.quote)}
                                    >
                                        {previewOpen ? "Hide alternatives" : "Show alternatives"}
                                    </button>
                                    {!isLocked && (
                                        <button
                                            type="button"
                                            className={styles.linkButton}
                                            disabled={loading || priceChange !== null}
                                            onClick={() => handleLockPart(part)}
                                            title="Re-search with this part locked in"
                                        >
                                            Lock
                                        </button>
                                    )}
                                </span>
                            </li>
                        );
                    })}
                </ul>
                {renderSwapPreview(index)}
                <p>
                    <strong>Total:</strong> {formatBani(candidate.totalBani)}
                </p>
                <p className={styles.evidenceHeading}>
                    {candidate.hasAppliedSwap ? "Original ranking reasons" : "Why this ranking"}
                </p>
                <ul>
                    {candidate.rankingReasons.map((reason, reasonIndex) => (
                        <li key={reasonIndex}>{reason}</li>
                    ))}
                </ul>
                <span className={styles.partActions}>
                    <button
                        type="button"
                        className={styles.linkButton}
                        disabled={loading || priceChange !== null}
                        onClick={() => toggleExplanation(index, candidate.quote)}
                    >
                        {explanation && explanation.candidateIndex === index ? "Hide explanation" : "Explain this build"}
                    </button>
                </span>
                {renderExplanation(index)}
                <CustomButton
                    text="Save this build"
                    disabled={loading || priceChange !== null}
                    onClick={() => handleSave(candidate.components, candidate.quote)}
                />
            </div>
        </div>
    );

    return (
        <div className={styles.container}>
            <h1>Automatic PC Build</h1>
            <p>Enter your budget in RON, optionally pick a profile, priorities and locked parts, and get ranked builds from the reviewed catalogue. Saving a build records its exact prices.</p>

            <div className={styles.inputSection}>
                <h2>AI intake</h2>
                {aiNotice && <p className={styles.swapNote} role="status">{aiNotice}</p>}
                {remoteRevocationPending && (
                    <p className={styles.swapNote} role="status">
                        Remote revocation could not be confirmed. Finish disconnecting in{" "}
                        <a href="https://chatgpt.com/#settings/Security" target="_blank" rel="noreferrer">ChatGPT settings</a>.
                    </p>
                )}
                {aiStatus === null && <p className={styles.loading}>Checking AI availability…</p>}
                {aiStatus && !aiStatus.aiIntakeEnabled && (
                    <p>AI intake is disabled on the server. The structured form below is fully available.</p>
                )}
                {aiStatus && aiStatus.aiIntakeEnabled && (
                    <>
                        <p>
                            {aiStatus.ready
                                ? (aiStatus.email ? `AI intake is ready (ChatGPT account: ${aiStatus.email}).` : "AI intake is ready.")
                                : aiStatus.message || "AI intake is not ready."}
                        </p>
                        {(!aiStatus.connected || !aiStatus.planUsageEnabled || !aiStatus.modelConfigured) && (
                            <CustomButton
                                text={aiStatus.connected && !aiStatus.planUsageEnabled ? "Allow ChatGPT plan usage" : "Connect ChatGPT"}
                                disabled={loading || intakeLoading}
                                onClick={handleConnect}
                            />
                        )}
                        {aiStatus.connected && (
                            <CustomButton
                                text="Disconnect ChatGPT"
                                disabled={loading || intakeLoading}
                                onClick={handleDisconnect}
                            />
                        )}
                    </>
                )}
                {aiStatus && aiStatus.ready && (
                    <>
                        <label className={styles.fieldLabel} htmlFor="ai-free-text">Describe the PC you want (optional)</label>
                        <textarea
                            id="ai-free-text"
                            className={styles.input}
                            rows={3}
                            maxLength={1000}
                            placeholder="e.g. A gaming PC for about 3000 lei, mostly singleplayer"
                            value={freeText}
                            disabled={loading || intakeLoading}
                            onChange={(e) => setFreeText(e.target.value)}
                        />
                        <CustomButton
                            text="Ask AI to fill the form"
                            disabled={loading || intakeLoading || freeText.trim() === ""}
                            onClick={() => handleIntake({ message: freeText.trim() })}
                        />
                    </>
                )}
                {intakeLoading && <p className={styles.loading}>⏳ Asking AI…</p>}
                {intakeError && <p className={styles.error} role="alert">{intakeError}</p>}
                {clarification && (
                    <div className={styles.selectionModal}>
                        <h3>A few questions before the proposal</h3>
                        {clarification.questions.map((question, index) => (
                            <div key={index}>
                                <label className={styles.fieldLabel} htmlFor={`clarify-${index}`}>{question}</label>
                                <input
                                    id={`clarify-${index}`}
                                    className={styles.input}
                                    maxLength={500}
                                    value={clarification.answers[index]}
                                    disabled={intakeLoading}
                                    onChange={(e) => setClarification(current => current && ({
                                        ...current,
                                        answers: current.answers.map((answer, answerIndex) => answerIndex === index ? e.target.value : answer),
                                    }))}
                                />
                            </div>
                        ))}
                        <CustomButton
                            text="Send answers"
                            disabled={intakeLoading || clarification.answers.some(answer => answer.trim() === "")}
                            onClick={() => handleIntake({
                                continuationId: clarification.continuationId,
                                answers: clarification.answers.map(answer => answer.trim()),
                            })}
                        />
                    </div>
                )}
                {proposed && (
                    <div className={styles.selectionModal}>
                        <h3>AI proposes</h3>
                        <p>
                            Budget: <strong>{formatBani(proposed.budgetBani)}</strong>
                            {proposed.profile ? ` · Profile: ${proposed.profile}` : ""}
                            {proposed.priorities && proposed.priorities.length > 0 ? ` · Priorities: ${proposed.priorities.join(", ")}` : ""}
                        </p>
                        <p>Review the proposal, then apply it to the form below. Nothing is searched until you press Find Builds.</p>
                        <CustomButton
                            text="Apply proposal"
                            disabled={loading || intakeLoading}
                            onClick={() => applyProposal(proposed)}
                        />
                        <CustomButton text="Discard" disabled={loading || intakeLoading} onClick={() => setProposed(null)} />
                    </div>
                )}
            </div>

            <div className={styles.inputSection}>
                <input
                    className={styles.input}
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="Enter your budget (RON)"
                    value={budget}
                    disabled={loading}
                    onChange={(e) => {
                        setBudget(e.target.value);
                        clearResults();
                    }}
                />

                <label className={styles.fieldLabel} htmlFor="usage-profile">Usage profile</label>
                <select
                    id="usage-profile"
                    className={styles.select}
                    value={profile}
                    disabled={loading}
                    onChange={(e) => {
                        setProfile(e.target.value);
                        clearResults();
                    }}
                >
                    <option value="">No profile (price-first ranking)</option>
                    {SUPPORTED_PROFILES.map(name => (
                        <option key={name} value={name}>{name}</option>
                    ))}
                </select>

                <div className={styles.fieldLabel}>Ranking priorities (applied in this order)</div>
                <div className={styles.checkboxRow}>
                    {priorityOrder.map(priority => (
                        <label key={priority} className={styles.checkboxLabel}>
                            <input
                                type="checkbox"
                                checked={priorities.includes(priority)}
                                disabled={loading}
                                onChange={(e) => {
                                    setPriorities(current =>
                                        e.target.checked
                                            ? [...current, priority]
                                            : current.filter(entry => entry !== priority));
                                    clearResults();
                                }}
                            />
                            {priority}
                        </label>
                    ))}
                </div>

                {lockedParts.length > 0 && (
                    <div className={styles.checkboxRow}>
                        {lockedParts.map(locked => (
                            <span key={locked.componentId} className={styles.chip}>
                                🔒 {locked.modelName}
                                <button
                                    type="button"
                                    className={styles.chipRemove}
                                    disabled={loading}
                                    onClick={() => handleUnlockPart(locked.componentId)}
                                    aria-label={`Unlock ${locked.modelName}`}
                                >
                                    ×
                                </button>
                            </span>
                        ))}
                    </div>
                )}

                <CustomButton text="Find Builds" onClick={handleSearch} disabled={loading} />
            </div>

            {loading && <p className={styles.loading}>⏳ Processing...</p>}
            {error && <p className={styles.error} role="alert">{error}</p>}

            {priceChange && (
                <div className={styles.selectionModal}>
                    <h2>Prices changed since the recommendation</h2>
                    <ul>
                        {priceChange.changes.map((change, index) => (
                            <li key={index}>
                                {priceChange.parts.find(part => part.offerId === change.offerId)?.modelName}:{" "}
                                Was {formatBani(change.expectedPriceBani)}, now{" "}
                                {formatBani(change.currentPriceBani)} (
                                {change.currentPriceBani > change.expectedPriceBani ? "+" : ""}
                                {formatBani(change.currentPriceBani - change.expectedPriceBani)})
                            </li>
                        ))}
                    </ul>
                    <p>
                        <strong>New total:</strong> {formatBani(priceChange.totalBani)}
                    </p>
                    <CustomButton
                        text="Confirm new total and save"
                        disabled={loading}
                        onClick={() => handleSave(priceChange.parts, priceChange.quote)}
                    />
                    <CustomButton text="Cancel" disabled={loading} onClick={() => setPriceChange(null)} />
                </div>
            )}

            {outcome?.status === "no-feasible-build" && (
                <div className={styles.resultBox}>
                    <h2>No build fits this budget</h2>
                    <p>No complete build could be assembled from the current offers within your budget. Try a higher budget.</p>
                    {outcome.reasons && outcome.reasons.length > 0 && (
                        <ul className={styles.swapList}>
                            {outcome.reasons.map((reason, index) => (
                                <li key={index}><span>{reason}</span></li>
                            ))}
                        </ul>
                    )}
                </div>
            )}

            {outcome?.status === "limit-reached" && (
                <div className={styles.resultBox}>
                    <h2>Search stopped at its effort limit</h2>
                    <p>{outcome.message || "The search stopped before it could check every combination."}</p>
                </div>
            )}

            {outcome && outcome.candidates && outcome.candidates.length > 0 && (
                <>
                    <h2>Ranked options</h2>
                    {outcome.candidates.map(renderCandidate)}
                </>
            )}
        </div>
    );
}

export default AutoBuildScreen;
