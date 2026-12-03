import { useEffect, useState } from "react";
import apiClient from "../../api/client";
import styles from "./SessionBuildsScreen.module.css";
import { Link } from "react-router-dom";
import buttons from "../../components/CustomButton/CustomButton.module.css";

interface BuildType {
  buildId: string;
  totalPrice: number;
  createdAt: string;
  components: { type: string; modelName: string }[];
}

function SessionBuildsScreen() {
  const [builds, setBuilds] = useState<BuildType[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const sessionId = localStorage.getItem("sessionId");

  useEffect(() => {
    if (!sessionId) return;

    const fetchBuilds = async () => {
      setLoading(true);
      setError("");

      try {
        const response = await apiClient.get(
          `/api/session-builds/${sessionId}/builds`
        );
        setBuilds(response.data);
      } catch (err) {
        console.error("Failed to load builds:", err);
        setError("Could not load your builds. Try again in a moment.");
      } finally {
        setLoading(false);
      }
    };

    fetchBuilds();
  }, [sessionId]);

  return (
    <main className={`app-main ${styles.container}`}>
      <h1 className="page-title">Your builds</h1>
      <p className="page-intro">Open a build to review its parts and saved total.</p>

      {loading && <p className={styles.notice} role="status">Loading builds…</p>}
      {error && <p className={styles.error} role="alert">{error}</p>}
      {!loading && !error && builds.length === 0 && (
        <section className={styles.empty}>
          <h2>No builds yet</h2>
          <p>Start choosing parts and your build will appear here.</p>
          <Link className={`${buttons.button} ${buttons.primary}`} to="/build">Start a manual build</Link>
        </section>
      )}

      {builds.length > 0 && <ul className={styles.buildList}>
        {builds.map((build) => {
          const title = build.components.find(part => part.type === "CPU")?.modelName
            ?? build.components[0]?.modelName ?? "Untitled build";
          return (
            <li key={build.buildId} className={styles.buildItem}>
              <div>
                <h2>{title}</h2>
                <p>{build.components.length} parts · <time dateTime={build.createdAt}>{new Date(build.createdAt).toLocaleDateString()}</time></p>
              </div>
              <p className={styles.total}><strong>{build.totalPrice.toFixed(2)}</strong><small>Parts subtotal</small></p>
              <Link className={buttons.button} to={`/session-builds/${encodeURIComponent(build.buildId)}`}>View build</Link>
            </li>
          );
        })}
      </ul>}
    </main>
  );
}

export default SessionBuildsScreen;
