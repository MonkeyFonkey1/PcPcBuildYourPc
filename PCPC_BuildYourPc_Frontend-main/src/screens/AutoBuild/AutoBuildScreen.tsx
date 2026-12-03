import { useState, useRef } from "react";
import axios from "axios";
import apiClient from "../../api/client";
import styles from "./AutoBuildScreen.module.css";
import CustomButton from "../../components/CustomButton/CustomButton";

interface ComponentType {
    _id: string;
    type: string;
    modelName: string;
    price: number;
}

interface BuildType {
    buildId: string;
    components: ComponentType[];
    totalPrice: number;
}

function AutoBuildScreen() {
    const [preferences, setPreferences] = useState("");
    const [budget, setBudget] = useState("");
    const [loading, setLoading] = useState(false);
    const [build, setBuild] = useState<BuildType | null>(null);
    const [error, setError] = useState("");
    const [editingComponentType, setEditingComponentType] = useState<string | null>(null);
    const [availableComponents, setAvailableComponents] = useState<ComponentType[]>([]);
    const buildRef = useRef<HTMLElement>(null);

    const handleGenerateBuild = async () => {
        const sessionId = localStorage.getItem("sessionId");

        setLoading(true);
        setError("");
        setBuild(null);

        try {
            const response = await apiClient.post(
                "/api/automatic-builds/automatic-build",
                { preferences, budget: Number(budget), sessionId }
            );

            if (response.data.sessionId) {
                localStorage.setItem("sessionId", response.data.sessionId);
            }

            if (response.data.build) {
                setBuild(response.data.build);
            }

            setTimeout(() => {
                buildRef.current?.scrollIntoView({ behavior: "smooth" });
            }, 300);

        } catch (err) {
            if (axios.isAxiosError(err)) {
                console.error("Error:", err.response ? err.response.data : err.message);
            } else {
                console.error("Error:", err);
            }
            setError("Failed to generate build. Please try again.");
        } finally {
            setLoading(false);
        }
    };

    const fetchAvailableComponents = async (componentType: string) => {
        setEditingComponentType(componentType);
        setAvailableComponents([]);
        setLoading(true);
        setError("");

        try {
            const sessionId = localStorage.getItem("sessionId");
            let response;

            if (componentType === "Motherboard") {
                response = await apiClient.get(
                    `/api/components/compatible-motherboards?sessionId=${sessionId}`
                );
            } else {
                response = await apiClient.get(
                    `/api/components/search?type=${componentType}&sessionId=${sessionId}`
                );
            }

           setAvailableComponents(response.data);
        } catch (err) {
            console.error("Error fetching components:", err);
            setError("Failed to fetch components. Try again.");
        } finally {
            setLoading(false);
        }
    };

    const handleReplaceComponent = async (newComponentId: string) => {
        const sessionId = localStorage.getItem("sessionId");
    
        console.log("Replacing component:", newComponentId); 
    
        setLoading(true);
        setError("");
    
        try {
            const response = await apiClient.post(
                "/api/session-builds/replace-component",
                {
                    sessionId,
                    buildId: build?.buildId,
                    componentType: editingComponentType,
                    newComponentId
                }
            );
    
            console.log("API Response:", response.data); 
    
            if (response.data.build) {
                setBuild({ ...response.data.build });  
                console.log("Updated Build in State:", response.data.build);
                setEditingComponentType(null); 
            }
        } catch (err) {
            console.error("Error replacing component:", err);
            setError("Failed to replace component. Try again.");
        } finally {
            setLoading(false);
        }
    };

    return (
        <main className={`app-main ${styles.container}`}>
            <h1 className="page-title">Automatic build</h1>
            <p className="page-intro">Describe what you’ll use your PC for and set a budget to generate a suggested parts list.</p>

            <form className={styles.inputSection} onSubmit={event => {
                event.preventDefault();
                handleGenerateBuild();
            }}>
                <label htmlFor="build-preferences">What will you use it for?</label>
                <textarea
                    id="build-preferences"
                    className={styles.input}
                    placeholder="Gaming, video editing, or a bit of both"
                    value={preferences}
                    onChange={event => setPreferences(event.target.value)}
                />
                <label htmlFor="build-budget">Budget</label>
                <input
                    id="build-budget"
                    className={styles.input}
                    type="number"
                    placeholder="Enter your budget"
                    value={budget}
                    onChange={event => setBudget(event.target.value)}
                />
                <div className={styles.formAction}>
                    <CustomButton variant="primary" type="submit" disabled={loading}
                        text={loading ? "Working…" : "Generate build"} />
                </div>
            </form>

            {loading && <p className={styles.loading} role="status">Working on your build…</p>}
            {error && !editingComponentType && <p className={styles.error} role="alert">{error}</p>}

            {build && (
                <section ref={buildRef} className={styles.resultBox}>
                    <h2>Suggested parts</h2>
                    <ul className={styles.buildList}>
                        {build.components.map((comp, index) => (
                            <li key={index} className={styles.buildItem}>
                                <span><small>{comp.type}</small><strong>{comp.modelName}</strong></span>
                                <span>{comp.price === undefined ? "Price unavailable" : comp.price.toFixed(2)}</span>
                                <CustomButton text="Edit" onClick={() => fetchAvailableComponents(comp.type)} />
                            </li>
                        ))}
                    </ul>
                    <p className={styles.totalPrice}><strong>Parts total</strong> {build.totalPrice.toFixed(2)}</p>
                </section>
            )}

            {editingComponentType && (
                <dialog className={styles.modalContent} aria-labelledby="replacement-title"
                    ref={dialog => { if (dialog && !dialog.open) dialog.showModal(); }}
                    onCancel={() => setEditingComponentType(null)}>
                    <div className={styles.modalHeader}>
                        <h2 id="replacement-title">Replace {editingComponentType}</h2>
                        <CustomButton text="Cancel" onClick={() => setEditingComponentType(null)} />
                    </div>
                    {error && <p className={styles.error} role="alert">{error}</p>}
                    {availableComponents.length === 0 ? (
                        <p role="status">{loading ? "Loading components…" : "No alternatives are available for this build."}</p>
                    ) : (
                        <ul className={styles.buildList}>
                            {availableComponents.map(comp => (
                                <li key={comp._id} className={styles.buildItem}>
                                    <strong>{comp.modelName}</strong>
                                    <span>{comp.price === undefined ? "Price unavailable" : comp.price.toFixed(2)}</span>
                                    <CustomButton text="Select" disabled={loading} onClick={() => handleReplaceComponent(comp._id)} />
                                </li>
                            ))}
                        </ul>
                    )}
                </dialog>
            )}
        </main>
    );
}

export default AutoBuildScreen;
