import { useState, useSyncExternalStore } from "react";
import { Link, useLocation } from "react-router-dom";
import previewMotion from "../../assets/pc-turntable.webm";
import previewStart from "../../assets/pc-turntable-start.webp";
import previewStill from "../../assets/pc-turntable-poster.webp";
import buttons from "../../components/CustomButton/CustomButton.module.css";
import styles from "./HomeScreen.module.css";

const reducedMotionQuery = "(prefers-reduced-motion: reduce)";

function watchMotionPreference(listener: () => void) {
    const preference = window.matchMedia(reducedMotionQuery);
    preference.addEventListener("change", listener);
    return () => preference.removeEventListener("change", listener);
}

function prefersReducedMotion() {
    return window.matchMedia(reducedMotionQuery).matches;
}

function PcPreview() {
    const reduceMotion = useSyncExternalStore(watchMotionPreference, prefersReducedMotion, () => true);
    const [videoFailed, setVideoFailed] = useState(false);

    return (
        <div className={styles.visual} role="img" aria-label="White desktop PC with a glass side and visible hardware">
            {reduceMotion || videoFailed ? (
                <img src={previewStill} alt="" width="820" height="820" fetchPriority="high" />
            ) : (
                <video src={previewMotion} poster={previewStart}
                    width="820" height="820" autoPlay muted playsInline
                    onCanPlay={event => {
                        event.currentTarget.play().catch(() => setVideoFailed(true));
                    }}
                    onError={() => setVideoFailed(true)} />
            )}
        </div>
    );
}

export default function HomeScreen() {
    // A Home navigation also creates a new entry key when Home is already open.
    const { key: homeEntry } = useLocation();

    return (
        <main className="app-main">
            <section className={styles.hero} aria-labelledby="home-title">
                <div className={styles.content}>
                    <h1 id="home-title">Build a PC.<br />Make it yours.</h1>
                    <p>Pick your own parts with compatibility checks along the way, or start with an AI-assisted build.</p>
                    <Link className={`${buttons.button} ${buttons.primary}`} to="/build">
                        Start a manual build <span aria-hidden="true">→</span>
                    </Link>
                </div>
                <PcPreview key={homeEntry} />
            </section>

            <section className={styles.tools} aria-label="More ways to build">
                <Link to="/auto-build" className={styles.tool}>
                    <span className={styles.toolText}>
                        <span className={styles.toolTitle}>Automatic build</span>
                        <span>Start with your preferences and budget.</span>
                    </span>
                    <span className={styles.arrow} aria-hidden="true">→</span>
                </Link>
                <Link to="/session-builds" className={styles.tool}>
                    <span className={styles.toolText}>
                        <span className={styles.toolTitle}>Your builds</span>
                        <span>Revisit your parts lists and compare prices.</span>
                    </span>
                    <span className={styles.arrow} aria-hidden="true">→</span>
                </Link>
            </section>
        </main>
    );
}
