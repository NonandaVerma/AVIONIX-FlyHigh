/**
 * Avionix Landing Screen — full-viewport entry hero over `avionix-landingBg.png`.
 *
 * Keeps the header left-aligned (brand + hash route links, no top-right CTA),
 * pairs metallic silver/cyan typography with bottom highlight pills, and
 * launches into airport selection via `Play in Browser`.
 */
import './landingScreen.css';

const NAV_ITEMS = [
  { id: 'features', label: 'Features', href: '#/features' },
  { id: 'aircraft', label: 'Aircraft', href: '#/aircraft' },
  { id: 'world', label: 'World', href: '#/world' },
  { id: 'hardware', label: 'Hardware', href: '#/hardware' },
];

function GlobeIcon() {
  return (
    <svg className="landing-feature-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <ellipse cx="12" cy="12" rx="4.2" ry="9" />
      <path d="M3.6 9h16.8M3.6 15h16.8" />
    </svg>
  );
}

function PlaneIcon() {
  return (
    <svg className="landing-feature-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M21 5.5c-.5-.5-1.5-.3-2.7.5l-4.5 3-7.6-2.3-1.4 1.4 5.9 3.2-3.4 2.4-2.4-.6-1.1 1.1 2.7 1.7 1.7 2.7 1.1-1.1-.6-2.4 2.4-3.4 3.2 5.9 1.4-1.4L14.5 9.7l3-4.5c.8-1.2 1-2.2.5-2.7z" />
    </svg>
  );
}

function WeatherSunIcon() {
  return (
    <svg className="landing-feature-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3.6" fill="currentColor" fillOpacity="0.25" />
      <path d="M12 3v2.4M12 18.6V21M3 12h2.4M18.6 12H21M5.6 5.6l1.7 1.7M16.7 16.7l1.7 1.7M18.4 5.6l-1.7 1.7M7.3 16.7l-1.7 1.7" />
    </svg>
  );
}

function RadarAtcIcon() {
  return (
    <svg className="landing-feature-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="2.2" fill="currentColor" fillOpacity="0.35" />
      <path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.5 5.5a9.2 9.2 0 0 0 0 13M18.5 5.5a9.2 9.2 0 0 1 0 13" />
    </svg>
  );
}

const FEATURE_HIGHLIGHTS = [
  {
    label: 'Real-World Airports & 3D Terrain',
    Icon: GlobeIcon,
  },
  {
    label: 'Live Weather & Day/Night Cycle',
    Icon: WeatherSunIcon,
  },
  {
    label: 'AI Traffic, RWSL & Live ATC',
    Icon: RadarAtcIcon,
  },
  {
    label: 'JSBSim Physics & ESP32 Hardware',
    Icon: PlaneIcon,
  },
];

export function LandingScreen({ onPlay }) {
  return (
    <div className="landing-screen" data-testid="landing-screen">
      <div className="landing-scrim" aria-hidden="true" />

      {/* Top Header: Logo on far left (Home link), Nav Links on far right (no Play Now / Home button) */}
      <header className="landing-header">
        <a
          href="#/"
          className="landing-brand-compact"
          aria-label="Avionix Home"
          data-testid="landing-logo-home"
        >
          <img
            src="/ui/logo.png"
            alt="Avionix Flight Emulator"
            className="landing-logo-img"
          />
        </a>

        <nav className="landing-nav" aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => (
            <a
              key={item.id}
              href={item.href}
              className="landing-nav-item"
              data-testid={`landing-nav-${item.id}`}
            >
              {item.label}
            </a>
          ))}
        </nav>
      </header>

      {/* Main Left Hero Content */}
      <main className="landing-main">
        <section className="landing-hero" aria-label="Avionix Flight Emulator overview">
          <span className="landing-bracket landing-bracket-tl" aria-hidden="true" />
          <span className="landing-bracket landing-bracket-bl" aria-hidden="true" />

          <div className="landing-eyebrow-row">
            <span className="landing-eyebrow-dot" aria-hidden="true" />
            <div className="landing-eyebrow">Next-Gen Web Flight Simulator</div>
          </div>

          <h1 className="landing-title">
            <span className="landing-word-silver">AVIONI</span>
            <span className="landing-word-cyan">X</span>
          </h1>

          <div className="landing-subtitle-row">
            <span className="landing-slant-bars" aria-hidden="true">
              <span />
              <span />
            </span>
            <h2 className="landing-subtitle">FLIGHT EMULATOR</h2>
          </div>

          <p className="landing-tagline">
            A Real-World Flight Experience in Your Browser
          </p>

          <div className="landing-cta-wrap">
            <button
              type="button"
              className="landing-cta-btn"
              data-testid="play-in-browser"
              onClick={onPlay}
            >
              <span className="landing-cta-inner">
                <span>Play in Browser</span>
                <svg className="landing-cta-play" viewBox="0 0 14 16" fill="currentColor" aria-hidden="true">
                  <path d="M1 1.5v13L13 8 1 1.5z" />
                </svg>
              </span>
            </button>
          </div>
        </section>
      </main>

      {/* Bottom Highlight Strip: Compact non-clickable pill badges with hover glow */}
      <footer className="landing-bottom-bar" aria-label="Core simulator highlights">
        <div className="landing-features">
          {FEATURE_HIGHLIGHTS.map(({ label, Icon }) => (
            <div key={label} className="landing-feature-card">
              <span className="landing-feature-icon-ring" aria-hidden="true">
                <Icon />
              </span>
              <span className="landing-feature-label">{label}</span>
            </div>
          ))}
        </div>
      </footer>
    </div>
  );
}
