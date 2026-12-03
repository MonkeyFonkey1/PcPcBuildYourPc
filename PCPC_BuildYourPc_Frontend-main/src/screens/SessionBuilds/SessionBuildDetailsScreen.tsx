import { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import apiClient from "../../api/client";
import styles from "./SessionBuildDetailsScreen.module.css";

interface ComponentType {
  type: string;
  modelName: string;
  price?: number;
}

interface CurrentOfferInfo {
  status: "current" | "stale" | "unavailable";
  price?: { amountBani: number; currency: string };
  retailer?: string;
  availability?: string;
  checkedAt?: string;
  reason?: string;
}

interface SavedPriceComponent {
  type: string;
  modelName: string;
  savedPrice: { amountBani?: number; amount?: number; currency: string };
  current: CurrentOfferInfo;
}

interface PriceReport {
  snapshot: null | {
    partsTotal: { amountBani?: number; amount?: number; currency: string } | null;
    savedAt: string;
    components: SavedPriceComponent[];
  };
}

function formatSavedPrice(price: { amountBani?: number; amount?: number; currency: string }): string {
  // RON bani amounts are exact; legacy amounts keep their currency unknown.
  if (price.currency === "RON" && typeof price.amountBani === "number") {
    return `${(price.amountBani / 100).toFixed(2)} RON`;
  }
  return `${price.amount ?? 0} (currency unknown)`;
}

function SessionBuildDetailsScreen() {
  const { buildId } = useParams();
  const sessionId = localStorage.getItem("sessionId");
  const [components, setComponents] = useState<ComponentType[]>([]);
  const [totalPrice, setTotalPrice] = useState(0);
  const [createdAt, setCreatedAt] = useState("");
  const [snapshot, setSnapshot] = useState<PriceReport["snapshot"]>(null);
  const [loadingPrices, setLoadingPrices] = useState(true);
  const [priceError, setPriceError] = useState("");
  const [error, setError] = useState("");
  const navigate = useNavigate();

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    setSnapshot(null);
    setPriceError("");
    setError("");
    setComponents([]);
    setTotalPrice(0);
    setCreatedAt("");
    setLoadingPrices(Boolean(sessionId && buildId));
    const fetchBuildDetails = async () => {
      if (!sessionId || !buildId) return;

      try {
        const response = await apiClient.get(
          `/api/session-builds/${sessionId}/builds/${buildId}`, options
        );

        const build = response.data;
        setComponents(build.components || []);
        setTotalPrice(build.totalPrice || 0);
        setCreatedAt(new Date(build.createdAt).toLocaleString());
      } catch (err) {
        if (controller.signal.aborted) return;
        console.error("Failed to fetch build details", err);
        setError("Could not load build data.");
      }
    };

    const fetchPriceComparison = async () => {
      if (!sessionId || !buildId) return;

      try {
        const response = await apiClient.get<PriceReport>(
          `/api/session-builds/${sessionId}/builds/${buildId}/prices`, options
        );
        setSnapshot(response.data.snapshot);
        setPriceError("");
      } catch (err) {
        console.error("Failed to fetch price comparison", err);
        if (controller.signal.aborted) return;
        setSnapshot(null);
        setPriceError("Could not load current prices.");
      } finally {
        if (!controller.signal.aborted) setLoadingPrices(false);
      }
    };

    fetchBuildDetails();
    fetchPriceComparison();
    return () => controller.abort();
  }, [sessionId, buildId]);

  return (
    <div className={styles.container}>
      <button className={styles.backButton} onClick={() => navigate("/session-builds")}>← Back to Session Builds</button>
      <h1>Build Details</h1>

      {error && <p className={styles.error} role="alert">{error}</p>}

      <div className={styles.infoBox}>
        <p><strong>Build ID:</strong> {buildId}</p>
        <p><strong>Saved parts total:</strong> {loadingPrices ? "Loading…" : snapshot
          ? (snapshot.partsTotal ? formatSavedPrice(snapshot.partsTotal) : "No priced parts")
          : `${totalPrice.toFixed(2)} (currency unknown)`}</p>
        <p><strong>Created At:</strong> {createdAt}</p>
      </div>

      <h2>Components</h2>
      <ul className={styles.componentList}>
        {components.map((comp, index) => (
          <li key={index}>
            <strong>{comp.type}:</strong> {comp.modelName}
          </li>
        ))}
      </ul>

      <h2>Saved vs current prices</h2>
      {priceError && <p className={styles.error} role="alert">{priceError}</p>}
      {loadingPrices && <p>Loading saved and current prices…</p>}
      {!loadingPrices && !snapshot && !priceError && (
        <p>No saved price snapshot for this build yet. Re-save the build to record its prices.</p>
      )}
      {snapshot && <p>Saved {new Date(snapshot.savedAt).toLocaleString()}</p>}
      {snapshot && snapshot.components.length === 0 && <p>No component prices were recorded for this revision.</p>}
      <ul className={styles.componentList}>
        {snapshot?.components.map((comp, index) => (
          <li key={index}>
            <strong>{comp.type}:</strong> {comp.modelName} — saved {formatSavedPrice(comp.savedPrice)}
            {comp.current.status === "current" && comp.current.price && (
              <> — current {formatSavedPrice({ ...comp.current.price, currency: "RON" })} at {comp.current.retailer} (in stock)
                {comp.current.checkedAt && ` (checked ${new Date(comp.current.checkedAt).toLocaleString()})`}
              </>
            )}
            {comp.current.status === "stale" && (
              <> — no fresh current offer{comp.current.checkedAt
                ? ` (last checked ${new Date(comp.current.checkedAt).toLocaleString()})`
                : ""}</>
            )}
            {comp.current.status === "unavailable" && (comp.current.reason === "no-buyable-offer"
              ? " — no in-stock offer" : " — no retailer offers known")}
          </li>
        ))}
      </ul>
    </div>
  );
}

export default SessionBuildDetailsScreen;
