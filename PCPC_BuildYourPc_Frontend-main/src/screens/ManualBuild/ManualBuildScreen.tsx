import { useEffect, useState, useCallback, useRef } from "react";
import apiClient from "../../api/client";
import styles from "./ManualBuildScreen.module.css";
import CustomButton from "../../components/CustomButton/CustomButton";
import { useNavigate } from "react-router-dom";

interface ComponentType {
  _id: string;
  type: string;
  modelName: string;
  price?: number;
  specs?: Record<string, string>;
}

const SELECTION_ORDER = [
  "CPU",
  "RAM",
  "Motherboard",
  "GPU",
  "Storage",
  "PSU",
  "Case",
  "CPU Cooler",
  "Case Fan",
];

function ManualBuildScreen() {
  const [currentStep, setCurrentStep] = useState<number | null>(0);
  const [selectedComponents, setSelectedComponents] = useState<ComponentType[]>([]);
  const [availableComponents, setAvailableComponents] = useState<ComponentType[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [editingType, setEditingType] = useState<string | null>(null);
  // The draft being edited is server-owned too: created on the first
  // selection, then addressed by its buildId everywhere (Chapter 7 stage 2).
  const [draftBuildId, setDraftBuildId] = useState<string | null>(null);
  const navigate = useNavigate();
  const saving = useRef(false);

  // Session identity is server-owned (Chapter 7): the server creates the
  // session and returns its id; the browser only remembers it.
  const [sessionId, setSessionId] = useState(() => localStorage.getItem("sessionId"));
  const currentType = currentStep !== null ? SELECTION_ORDER[currentStep] : null;

  useEffect(() => {
    if (sessionId) return;
    let cancelled = false;
    apiClient.post("/api/session-builds")
      .then((response) => {
        if (cancelled || !response.data?.sessionId) return;
        localStorage.setItem("sessionId", response.data.sessionId);
        setSessionId(response.data.sessionId);
      })
      .catch((err) => {
        console.error("Error creating session:", err);
        setError("Failed to start a build session. Try again.");
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  // A session id remembered from an earlier visit can stop existing (the
  // 24 h expiry cleanup, or a reset database). Recover once with a fresh
  // server session instead of leaving the screen permanently stuck.
  const recoverSession = useCallback(async (): Promise<string | null> => {
    localStorage.removeItem("sessionId");
    setDraftBuildId(null);
    const response = await apiClient.post("/api/session-builds");
    const newSessionId = response.data?.sessionId ?? null;
    if (newSessionId) {
      localStorage.setItem("sessionId", newSessionId);
      setSessionId(newSessionId);
    }
    return newSessionId;
  }, []);

  const isMissingSession = (err: unknown): boolean =>
    (err as { response?: { status?: number } })?.response?.status === 404;

  // Rejected saves carry the structured compatibility issues (Chapter 6);
  // showing them beats a generic failure message.
  const compatibilityIssueText = (err: unknown): string => {
    const issues = (err as { response?: { data?: { issues?: string[] } } })
      ?.response?.data?.issues;
    return Array.isArray(issues) && issues.length > 0 ? issues.join(" ") : "";
  };

  // Keeps the server-side draft in sync with the selection so the
  // compatibility search and validation see the actual draft state.
  const persistDraft = async (components: ComponentType[], intent: "draft" | "save" = "draft") => {
    if (!sessionId) return null;
    const save = (activeSessionId: string, buildId?: string) =>
      apiClient.post(
        `/api/session-builds/${activeSessionId}/builds`,
        {
          buildId,
          intent,
          components: components.map(comp => ({
            type: comp.type,
            modelName: comp.modelName,
            price: comp.price,
          })),
          aiGenerated: false,
        }
      );

    let response;
    try {
      response = await save(sessionId, draftBuildId ?? undefined);
    } catch (err) {
      if (!isMissingSession(err)) throw err;
      const newSessionId = await recoverSession();
      if (!newSessionId) throw err;
      // The fresh session has no drafts, so the edit reference is dropped.
      response = await save(newSessionId, undefined);
    }
    if (response.data?.buildId) {
      setDraftBuildId(response.data.buildId);
    }
    return response.data;
  };

  const fetchCompatibleComponents = useCallback(async () => {
    if (!sessionId || !currentType) return;

    try {
      setLoading(true);
      setError("");

      const params = new URLSearchParams({ type: currentType });
      const endpoint = draftBuildId ? "/api/components/search" : "/api/components/search-without-compatibility";
      if (draftBuildId) {
        params.set("sessionId", sessionId);
        params.set("buildId", draftBuildId);
      }

      const response = await apiClient.get(`${endpoint}?${params}`);
      setAvailableComponents(response.data);
    } catch (err) {
      if (isMissingSession(err) && sessionId) {
        const newSessionId = await recoverSession();
        if (newSessionId) {
          // A fresh session has no draft, so the unfiltered listing is the
          // honest state for this step.
          const retry = await apiClient.get(
            `/api/components/search-without-compatibility?type=${encodeURIComponent(currentType)}`
          );
          setAvailableComponents(retry.data);
          return;
        }
      }
      console.error("Error fetching compatible components:", err);
      setError("Failed to load components. Try again.");
    } finally {
      setLoading(false);
    }
  }, [sessionId, currentType, draftBuildId, recoverSession]);

  const handleComponentSelect = async (component: ComponentType) => {
    if (!sessionId || saving.current) return;
    saving.current = true;
    let updatedComponents = [...selectedComponents];

    // If editing, replace the component
    if (editingType) {
      updatedComponents = updatedComponents.map((comp) =>
        comp.type === editingType ? component : comp
      );
    } else {
      // Add new component normally
      updatedComponents.push(component);
    }

    // The draft is persisted before the next step loads so its search sees
    // the actual draft state.
    try {
      const saved = await persistDraft(updatedComponents);
      if (saved?.unavailableComponents?.length) {
        alert(`⚠️ Not found in the catalogue (excluded from the total): ${saved.unavailableComponents.join(", ")}`);
      }
    } catch (err) {
      console.error("Error saving draft:", err);
      const issues = compatibilityIssueText(err);
      setError(issues
        ? `The draft was not saved — compatibility issues: ${issues}`
        : "Failed to save the draft.");
      return;
    } finally {
      saving.current = false;
    }

    setSelectedComponents(updatedComponents);
    if (editingType) {
      setEditingType(null);
      setCurrentStep(null); // Show results
    } else {
      setCurrentStep(prev => (prev !== null ? prev + 1 : null));
    }
  };

  const handleSaveBuild = async () => {
    if (!sessionId) return;

    if (saving.current) return;
    saving.current = true;
    try {
      const saved = await persistDraft(selectedComponents, "save");
      const notices = [
        ...(saved?.warnings ?? []),
      ];
      alert(`✅ Build saved successfully!${notices.length ? `\n\n${notices.join("\n")}` : ""}`);
      navigate("/");
    } catch (err) {
      console.error("Error saving build:", err);
      const issues = compatibilityIssueText(err);
      setError(issues
        ? `The build was not saved — compatibility issues: ${issues}`
        : "Failed to save the build.");
    } finally {
      saving.current = false;
    }
  };

  useEffect(() => {
    if (currentStep !== null && currentStep < SELECTION_ORDER.length) {
      fetchCompatibleComponents();
    }
  }, [currentStep, fetchCompatibleComponents]);

  return (
    <div className={styles.container}>
      <button className={styles.backButton} onClick={() => navigate("/")}>← Home</button>
      <h1>Manual PC Build</h1>
      <p>Select components one step at a time. Only compatible options will be shown.</p>

      {currentStep !== null && currentType ? (
        <>
          <h2>Select {currentType}</h2>
          {loading ? (
            <p>Loading {currentType}s...</p>
          ) : availableComponents.length === 0 ? (
            <p>No {currentType} options are available for this build.</p>
          ) : (
            <ul className={styles.componentList}>
              {availableComponents.map(comp => (
                <li key={comp._id} className={styles.componentItem}>
                  <div>
                    <strong>{comp.modelName}</strong> - {comp.price === undefined ? "Price unavailable" : comp.price.toFixed(2)}
                    {comp.specs && (
                      <div className={styles.specs}>
                        {Object.entries(comp.specs)
                          .slice(0, 3)
                          .map(([key, val], i) => (
                            <div key={i}>
                              {key}: {typeof val === "object" ? JSON.stringify(val) : val}
                            </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <CustomButton text="Select" onClick={() => handleComponentSelect(comp)} />
                </li>
              ))}
            </ul>
          )}
        </>
      ) : selectedComponents.length === SELECTION_ORDER.length ? (
        <>
          <h2>✅ Build Complete</h2>
          <ul className={styles.summary}>
            {selectedComponents.map((comp) => (
              <li key={comp._id} className={styles.summaryItem}>
                <div>
                  <strong>{comp.type}:</strong> {comp.modelName} - {comp.price === undefined ? "Price unavailable" : comp.price.toFixed(2)}
                </div>
                <CustomButton
                  text="Edit"
                  onClick={() => {
                    setEditingType(comp.type);
                    setCurrentStep(SELECTION_ORDER.indexOf(comp.type));
                  }}
                />
              </li>
            ))}
          </ul>
          <div className={styles.buttonRow}>
            <CustomButton text="Save Build" onClick={handleSaveBuild} />
            <CustomButton text="Cancel" onClick={() => navigate("/")} />
          </div>
        </>
      ) : (
        <p className={styles.error}>Select a component to continue.</p>
      )}

      {error && <p className={styles.error} role="alert">{error}</p>}
    </div>
  );
}

export default ManualBuildScreen;
