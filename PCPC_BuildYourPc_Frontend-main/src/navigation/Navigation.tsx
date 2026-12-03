import { BrowserRouter as Router, Routes, Route, Link, NavLink } from "react-router-dom";
import HomeScreen from "../screens/HomeScreen/HomeScreen";
import ManualBuildScreen from "../screens/ManualBuild/ManualBuildScreen";
import AutoBuildScreen from "../screens/AutoBuild/AutoBuildScreen";
import SessionBuildsScreen from "../screens/SessionBuilds/SessionBuildsScreen";
import SessionBuildDetailsScreen from "../screens/SessionBuilds/SessionBuildDetailsScreen";


function Navigation() {
    return (
        <Router>
            <header className="app-header">
                <Link className="brand" to="/" aria-label="PCPC home">
                    <span className="brand-mark" aria-hidden="true" />
                    PCPC
                </Link>
                <nav className="app-nav" aria-label="Main navigation">
                    <NavLink to="/" end>Home</NavLink>
                    <NavLink to="/build">Manual build</NavLink>
                    <NavLink to="/auto-build">Auto build</NavLink>
                    <NavLink to="/session-builds">Your builds</NavLink>
                </nav>
            </header>
            <Routes>
                <Route path="/" element={<HomeScreen />} />
                <Route path="/build" element={<ManualBuildScreen />} />
                <Route path="/auto-build" element={<AutoBuildScreen />} />
                <Route path="/session-builds" element={<SessionBuildsScreen />} />
                <Route path="/session-builds/:buildId" element={<SessionBuildDetailsScreen />} />
            </Routes>
        </Router>
    );
}

export default Navigation;
