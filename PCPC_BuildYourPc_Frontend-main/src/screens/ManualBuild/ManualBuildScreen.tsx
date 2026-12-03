import { useEffect, useState, useCallback } from "react";
import apiClient from "../../api/client";
import styles from "./ManualBuildScreen.module.css";
import CustomButton from "../../components/CustomButton/CustomButton";
import { useNavigate } from "react-router-dom";

interface ComponentType {
  _id: string;
  type: string;
  modelName: string;
  price: number;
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
  const navigate = useNavigate();

  // The manual flow owns its session: nothing else creates one before this
  // screen runs, so a missing id is created and persisted here.
  const [sessionId] = useState(() => {
    let id = localStorage.getItem("sessionId");
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem("sessionId", id);
    }
    return id;
  });
  const currentType = currentStep !== null ? SELECTION_ORDER[currentStep] : null;

  const fetchCompatibleComponents = useCallback(async () => {
    if (!sessionId || !currentType) return;

    try {
      setLoading(true);
      setError("");

      let endpoint = "";
      if (currentType === "Motherboard") {
        endpoint = `/api/components/compatible-motherboards?sessionId=${sessionId}`;
      } else if (currentType === "CPU" || currentType === "RAM") {
        endpoint = `/api/components/search-without-compatibility?type=${currentType}`;
      } else {
        endpoint = `/api/components/search?type=${currentType}&sessionId=${sessionId}`;
      }

      const response = await apiClient.get(endpoint);
      setAvailableComponents(response.data);
    } catch (err) {
      console.error("Error fetching compatible components:", err);
      setError("Failed to load components. Try again.");
    } finally {
      setLoading(false);
    }
  }, [sessionId, currentType]);

  const handleComponentSelect = (component: ComponentType) => {
    let updatedComponents = [...selectedComponents];

    // If editing, replace the component
    if (editingType) {
      updatedComponents = updatedComponents.map((comp) =>
        comp.type === editingType ? component : comp
      );
      setSelectedComponents(updatedComponents);
      setEditingType(null);
      setCurrentStep(null); // Show results
      return;
    }

    // Add new component normally
    updatedComponents.push(component);
    setSelectedComponents(updatedComponents);
    setCurrentStep(prev => (prev !== null ? prev + 1 : null));
  };

  const handleSaveBuild = async () => {
    if (!sessionId) return;

    const build = {
      buildId: `manual_${Date.now()}`,
      components: selectedComponents.map(comp => ({
        type: comp.type,
        modelName: comp.modelName,
        price: comp.price,
      })),
      totalPrice: selectedComponents.reduce((sum, comp) => sum + comp.price, 0),
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      aiGenerated: false,
    };

    try {
      await apiClient.post(
        `/api/session-builds/${sessionId}/builds`,
        build
      );
      alert("✅ Build saved successfully!");
      navigate("/");
    } catch (err) {
      console.error("Error saving build:", err);
      setError("Failed to save the build.");
    }
  };

  useEffect(() => {
    if (currentStep !== null && currentStep < SELECTION_ORDER.length) {
      fetchCompatibleComponents();
    }
  }, [currentStep, fetchCompatibleComponents]);

  return (
    <main className={`app-main ${styles.container}`}>
      <header className={styles.header}>
        <h1 className="page-title">Manual build</h1>
        <p className="page-intro">Choose the parts for your PC, one component at a time.</p>
      </header>

      <div className={styles.workspace}>
        <aside className={styles.progress} aria-label="Build progress">
          <div className={styles.progressHeading}>
            <h2>Your parts</h2>
            <span>{selectedComponents.length} of {SELECTION_ORDER.length}</span>
          </div>
          <ol className={styles.steps}>
            {SELECTION_ORDER.map((type, index) => {
              const selected = selectedComponents.find(part => part.type === type);
              return (
                <li key={type} aria-current={currentType === type ? "step" : undefined}>
                  <span className={styles.stepIndex}>{index + 1}</span>
                  <span className={styles.stepText}>
                    <strong>{type}</strong>
                    {selected && <small>{selected.modelName}</small>}
                  </span>
                </li>
              );
            })}
          </ol>
        </aside>

        <section className={styles.picker} aria-busy={loading}>
          {error && <p className={styles.error} role="alert">{error}</p>}
          {currentStep !== null && currentType ? (
            <>
              <h2>Select {currentType === "Storage" || currentType === "RAM" ? currentType : `a ${currentType}`}</h2>
              {loading ? (
                <p className={styles.status} role="status">Loading components…</p>
              ) : availableComponents.length === 0 ? (
                !error && <p className={styles.status}>No {currentType} options are available for this build.</p>
              ) : (
                <ul className={styles.componentList}>
                  {availableComponents.map(comp => (
                    <li key={comp._id} className={styles.componentItem}>
                      <div className={styles.part}>
                        <strong>{comp.modelName}</strong>
                        {comp.specs && (
                          <dl className={styles.specs}>
                            {Object.entries(comp.specs).slice(0, 3).map(([key, val]) => (
                              <div key={key}>
                                <dt>{key.replace(/([a-z])([A-Z])/g, "$1 $2")}</dt>
                                <dd>{typeof val === "object" ? JSON.stringify(val) : String(val)}</dd>
                              </div>
                            ))}
                          </dl>
                        )}
                      </div>
                      <div className={styles.partAction}>
                        <small>{comp.price === undefined ? "Price unavailable" : `${comp.price.toFixed(2)} catalogue price`}</small>
                        <CustomButton text="Select" onClick={() => handleComponentSelect(comp)} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : selectedComponents.length === SELECTION_ORDER.length ? (
            <>
              <h2>Review your build</h2>
              <ul className={styles.componentList}>
                {selectedComponents.map(comp => (
                  <li key={comp._id} className={styles.componentItem}>
                    <div className={styles.part}><small>{comp.type}</small><strong>{comp.modelName}</strong><small>{comp.price === undefined ? "Price unavailable" : `${comp.price.toFixed(2)} catalogue price`}</small></div>
                    <CustomButton text="Edit" onClick={() => {
                      setEditingType(comp.type);
                      setCurrentStep(SELECTION_ORDER.indexOf(comp.type));
                    }} />
                  </li>
                ))}
              </ul>
              <div className={styles.buttonRow}>
                <CustomButton variant="primary" text="Save build" onClick={handleSaveBuild} />
                <CustomButton text="Cancel" onClick={() => navigate("/")} />
              </div>
            </>
          ) : <p className={styles.status}>Select a component to continue.</p>}
        </section>
      </div>
    </main>
  );
}

export default ManualBuildScreen;
