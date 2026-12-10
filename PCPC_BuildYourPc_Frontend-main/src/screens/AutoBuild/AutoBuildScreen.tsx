import { useRef, useState } from "react";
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

    const clearResults = () => {
        setOutcome(null);
        setSwapPreview(null);
        setPriceChange(null);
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
            requirements.priorities = SUPPORTED_PRIORITIES.filter(priority => priorities.includes(priority));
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
                    {SUPPORTED_PRIORITIES.map(priority => (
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
