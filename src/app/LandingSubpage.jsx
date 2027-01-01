/**
 * Avionix Landing Navigation Subpages — #/features, #/aircraft, #/world, #/hardware.
 *
 * Uses the same frosted cobalt-sapphire glass, glazed sky-blue header strips,
 * Play + Oxanium typography, and slanted CTA language as Screen 1 & Screen 2.
 * All copy is pilot- and user-facing (no internal filenames, debt notes, or test metrics).
 */
import './landingSubpage.css';
import {
  SUBPAGE_NAV_ITEMS,
  FEATURE_CARDS,
  C172_SPECS,
  C172_HIGHLIGHTS,
  UPCOMING_AIRCRAFT,
  WORLD_PILLARS,
  WORLD_AIRPORTS,
  INPUT_OPTIONS,
  ESP32_QUICK_STEPS,
} from './subpageData.js';

const iconBase = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.9,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
};

const Icons = {
  terrain: (p) => <svg {...iconBase} {...p}><path d="m3 18 6-9 4 5 3-4 5 8Z" /><circle cx="17.5" cy="6.5" r="2" /></svg>,
  cockpit: (p) => <svg {...iconBase} {...p}><circle cx="12" cy="12" r="8" /><path d="M4.6 10h14.8M12 12v8" /></svg>,
  weather: (p) => <svg {...iconBase} {...p}><path d="M7 17h9.5a3.5 3.5 0 0 0 .3-7A5 5 0 0 0 7 11a3 3 0 0 0 0 6Z" /><path d="M3 20h9" /></svg>,
  lighting: (p) => <svg {...iconBase} {...p}><path d="M12 3v3M5.6 5.6l2.1 2.1M18.4 5.6l-2.1 2.1" /><path d="M8 21l2.5-10h3L16 21M6 21h12" /></svg>,
  atc: (p) => <svg {...iconBase} {...p}><path d="M9 21V9l3-5 3 5v12M9 11h6M4 21h16" /></svg>,
  telemetry: (p) => <svg {...iconBase} {...p}><circle cx="12" cy="12" r="9" /><path d="m12 12 4-4M12 3v2M21 12h-2M12 21v-2M3 12h2" /></svg>,
  instructor: (p) => <svg {...iconBase} {...p}><path d="M4.5 15v-3a7.5 7.5 0 0 1 15 0v3" /><path d="M4.5 14h2a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1h-1a1 1 0 0 1-1-1v-4ZM19.5 14h-2a1 1 0 0 0-1 1v3a1 1 0 0 0 1 1h1a1 1 0 0 0 1-1v-4Z" /><path d="M16.5 19v.5a2 2 0 0 1-2 2H12" /></svg>,
  failures: (p) => <svg {...iconBase} {...p}><path d="M12 4 21 19.5H3L12 4Z" /><path d="M12 10v4" /><circle cx="12" cy="16.8" r="0.7" fill="currentColor" /></svg>,
  aircraft: (p) => <svg {...iconBase} {...p}><path d="m21 6-6.5 4.2-6-1.8-1.4 1.4 4.8 2.8-2.8 2.2-2.2-.5-1 1 2.2 1.6 1.6 2.2 1-1-.5-2.2 2.2-2.8 2.8 4.8 1.4-1.4-1.8-6L21 6Z" /></svg>,
  world: (p) => <svg {...iconBase} {...p}><circle cx="12" cy="12" r="9" /><ellipse cx="12" cy="12" rx="4" ry="9" /><path d="M3.5 9h17M3.5 15h17" /></svg>,
  keyboard: (p) => <svg {...iconBase} {...p}><rect x="2.5" y="6.5" width="19" height="11" rx="2" /><path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M8.5 14h7" /></svg>,
  usb: (p) => <svg {...iconBase} {...p}><rect x="6" y="7" width="12" height="10" rx="2" /><path d="M9 7V4h6v3M12 17v3M9 20h6" /></svg>,
  velxio: (p) => <svg {...iconBase} {...p}><rect x="7" y="7" width="10" height="10" rx="1.5" /><path d="M10 3.5V7M14 3.5V7M10 17v3.5M14 17v3.5M3.5 10H7M3.5 14H7M17 10h3.5M17 14h3.5" /></svg>,
  sun: (p) => <svg {...iconBase} {...p}><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M18.7 5.3l-1.8 1.8M7.1 16.9l-1.8 1.8" /></svg>,
  radio: (p) => <svg {...iconBase} {...p}><circle cx="12" cy="12" r="2" fill="currentColor" /><path d="M7.8 16.2a6 6 0 0 1 0-8.4M16.2 7.8a6 6 0 0 1 0 8.4M4.9 19.1a10 10 0 0 1 0-14.2M19.1 4.9a10 10 0 0 1 0 14.2" /></svg>,
};

function PlayCta({ label = 'Play in Browser', onPlay, large = false, testid }) {
  return (
    <button
      type="button"
      className={`subpage-cta-btn${large ? ' lg' : ''}`}
      onClick={onPlay}
      data-testid={testid ?? (large ? 'subpage-hero-play' : 'subpage-nav-play')}
    >
      <span className="subpage-cta-inner">
        <span>{label}</span>
        <svg viewBox="0 0 14 16" width="12" height="12" fill="currentColor" aria-hidden="true">
          <path d="M1 1.5v13L13 8 1 1.5z" />
        </svg>
      </span>
    </button>
  );
}

function FeaturesView({ onPlay }) {
  return (
    <>
      <section className="subpage-hero">
        <div className="subpage-hero-eyebrow">
          <span className="subpage-hero-dot" aria-hidden="true" />
          <span>Core Capabilities</span>
        </div>
        <h1 className="subpage-hero-title">Real-World VFR &amp; Night Ops in Your Browser</h1>
        <p className="subpage-hero-copy">
          Avionix combines aerodynamic flight physics, real-world elevation terrain, live atmospheric
          weather, authentic runway lighting, interactive air traffic control, and guided instruction—all
          running smoothly inside your browser with zero downloads.
        </p>
        <div className="subpage-hero-actions">
          <PlayCta label="Launch Flight Setup" onPlay={onPlay} large />
        </div>
      </section>

      <section className="sp-section" aria-label="Simulator feature gallery">
        <div className="sp-section-head">
          <h2 className="sp-section-title">Built for Realistic Flight Experience</h2>
          <span className="sp-section-line" aria-hidden="true" />
        </div>

        <div className="sp-grid-2">
          {FEATURE_CARDS.map((card) => {
            const Icon = Icons[card.id] ?? Icons.telemetry;
            return (
              <article key={card.id} className="sp-card">
                <div className="sp-card-head">
                  <span className="sp-card-head-left">
                    <span className="sp-icon-badge"><Icon /></span>
                    <h3 className="sp-card-title">{card.title}</h3>
                  </span>
                  <span className="sp-badge">{card.badge}</span>
                </div>
                <div className="sp-card-media">
                  <img src={card.image} alt={card.alt} loading="lazy" />
                </div>
                <div className="sp-card-body">
                  <p className="sp-card-text">{card.description}</p>
                  <div className="sp-chip-list">
                    {card.highlights.map((h) => (
                      <span key={h} className="sp-chip">{h}</span>
                    ))}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </>
  );
}

function AircraftView({ onPlay }) {
  return (
    <>
      <section className="subpage-hero">
        <div className="subpage-hero-eyebrow">
          <span className="subpage-hero-dot" aria-hidden="true" />
          <span>Aircraft Hangar</span>
        </div>
        <h1 className="subpage-hero-title">Fly the Cessna 172S Skyhawk Nav III</h1>
        <p className="subpage-hero-copy">
          Start in aviation’s most iconic trainer with authentic aerodynamic handling, a clickable 3D
          cockpit, dual G1000-style glass displays paired with classic standby gauges, and a 2-axis
          autopilot—with commercial jets and tactical aircraft lined up next.
        </p>
        <div className="subpage-hero-actions">
          <PlayCta label="Fly Cessna 172S" onPlay={onPlay} large />
        </div>
      </section>

      <section className="sp-section" aria-label="Featured aircraft">
        <article className="sp-card">
          <div className="sp-card-head">
            <span className="sp-card-head-left">
              <span className="sp-icon-badge"><Icons.aircraft /></span>
              <h2 className="sp-card-title">Cessna 172S Skyhawk Nav III</h2>
            </span>
            <span className="sp-badge live">Flyable Now</span>
          </div>

          <div className="sp-showcase-card">
            <div className="sp-showcase-media">
              <img
                src="/ui/aircraft.png"
                alt="Cessna 172S Skyhawk exterior view"
                className="sp-showcase-main-img"
              />
              <div className="sp-showcase-inset">
                <img src="/ui/cockpit.png" alt="Cessna 172S G1000 glass cockpit interior" />
                <div>
                  <strong style={{ color: '#fff', display: 'block', marginBottom: 4 }}>
                    Interactive 3D Flight Deck
                  </strong>
                  <span style={{ color: '#cbd5e1', fontSize: '0.84rem', lineHeight: 1.45, display: 'block' }}>
                    Move the yoke, trim wheel, throttle, mixture, magnetos, fuel selector, and flap
                    lever directly inside the cockpit—with crisp night lighting and live moving map.
                  </span>
                </div>
              </div>
            </div>

            <div className="sp-showcase-info">
              <p className="sp-card-text">
                Balanced for student pilots and enthusiasts alike, the C172S rewards smooth pitch and
                power discipline from cold-and-dark startup through pattern work, crosswind landings,
                night lighting procedures, and emergency drills.
              </p>

              <div className="sp-specs-grid">
                {C172_SPECS.map((spec) => (
                  <div key={spec.label} className="sp-spec-item">
                    <div className="sp-spec-label">{spec.label}</div>
                    <div className="sp-spec-val">{spec.value}</div>
                  </div>
                ))}
              </div>

              <ul className="sp-bullet-list">
                {C172_HIGHLIGHTS.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>

              <div>
                <PlayCta label="Fly Cessna 172S" onPlay={onPlay} large testid="subpage-aircraft-fly" />
              </div>
            </div>
          </div>
        </article>
      </section>

      <section className="sp-section" aria-label="Upcoming fleet expansions">
        <div className="sp-section-head">
          <h2 className="sp-section-title">Upcoming Fleet Expansions</h2>
          <span className="sp-section-line" aria-hidden="true" />
        </div>

        <div className="sp-grid-3">
          {UPCOMING_AIRCRAFT.map((ac) => (
            <article key={ac.id} className="sp-card">
              <div className="sp-card-head">
                <span className="sp-card-head-left">
                  <span className="sp-icon-badge"><Icons.aircraft /></span>
                  <h3 className="sp-card-title">{ac.name}</h3>
                </span>
                <span className="sp-badge soon">Coming Soon</span>
              </div>
              <div className="sp-card-body">
                <span className="sp-badge" style={{ alignSelf: 'flex-start' }}>{ac.category}</span>
                <p className="sp-card-text">{ac.summary}</p>
                <div className="sp-meta-grid" style={{ marginTop: 'auto' }}>
                  {ac.specs.map(([k, v]) => (
                    <div key={k} className="sp-meta-row">
                      <span>{k}</span>
                      <span>{v}</span>
                    </div>
                  ))}
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>
    </>
  );
}

function WorldView({ onPlay }) {
  const pillarIcons = [Icons.world, Icons.sun, Icons.weather, Icons.radio];
  return (
    <>
      <section className="subpage-hero">
        <div className="subpage-hero-eyebrow">
          <span className="subpage-hero-dot" aria-hidden="true" />
          <span>World &amp; Airports</span>
        </div>
        <h1 className="subpage-hero-title">Six Real-World Airfields Across Three Continents</h1>
        <p className="subpage-hero-copy">
          Depart from coastal California strips, squeeze down a dramatic Alpine valley in Austria,
          shoot UK regional approaches, or experience twin-parallel night operations in Dubai—each
          built on real terrain elevation, live solar time, and authentic airspace services.
        </p>
        <div className="subpage-hero-actions">
          <PlayCta label="Choose Your Departure" onPlay={onPlay} large />
        </div>
      </section>

      <section className="sp-section" aria-label="How the world works">
        <div className="sp-section-head">
          <h2 className="sp-section-title">Living Airspace &amp; Environment</h2>
          <span className="sp-section-line" aria-hidden="true" />
        </div>

        <div className="sp-grid-2">
          {WORLD_PILLARS.map((pillar, i) => {
            const Icon = pillarIcons[i] ?? Icons.world;
            return (
              <article key={pillar.id} className="sp-card">
                <div className="sp-card-head">
                  <span className="sp-card-head-left">
                    <span className="sp-icon-badge"><Icon /></span>
                    <h3 className="sp-card-title">{pillar.title}</h3>
                  </span>
                </div>
                <div className="sp-card-media">
                  <img src={pillar.image} alt={pillar.alt} loading="lazy" />
                </div>
                <div className="sp-card-body">
                  <p className="sp-card-text">{pillar.text}</p>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section className="sp-section" aria-label="Available airports">
        <div className="sp-section-head">
          <h2 className="sp-section-title">Featured Departure Airports</h2>
          <span className="sp-section-line" aria-hidden="true" />
        </div>

        <div className="sp-grid-3">
          {WORLD_AIRPORTS.map((ap) => (
            <article key={ap.icao} className="sp-card">
              <div className="sp-card-head">
                <span className="sp-card-head-left">
                  <span className="sp-icon-badge"><Icons.atc /></span>
                  <h3 className="sp-card-title">{ap.icao} · {ap.name}</h3>
                </span>
                <span className={`sp-badge ${ap.serviceTone}`}>{ap.service}</span>
              </div>
              <div className="sp-card-media">
                <img src={ap.image} alt={`${ap.name} aerial terrain overview`} loading="lazy" />
              </div>
              <div className="sp-card-body">
                <p className="sp-card-text">{ap.scenic}</p>
                <div className="sp-meta-grid">
                  <div className="sp-meta-row">
                    <span>Location</span>
                    <span>{ap.location}</span>
                  </div>
                  <div className="sp-meta-row">
                    <span>Elevation</span>
                    <span>{ap.elevation}</span>
                  </div>
                  <div className="sp-meta-row">
                    <span>Runways</span>
                    <span>{ap.runways}</span>
                  </div>
                  <div className="sp-meta-row">
                    <span>Airspace</span>
                    <span>{ap.serviceDetail}</span>
                  </div>
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>
    </>
  );
}

function HardwareView({ onPlay }) {
  const inputIcons = {
    keyboard: Icons.keyboard,
    usb: Icons.usb,
    velxio: Icons.velxio,
  };
  return (
    <>
      <section className="subpage-hero">
        <div className="subpage-hero-eyebrow">
          <span className="subpage-hero-dot" aria-hidden="true" />
          <span>Hardware &amp; Hybrid Controls</span>
        </div>
        <h1 className="subpage-hero-title">Fly Your Way—Keyboard, USB Gear, or Virtual ESP32</h1>
        <p className="subpage-hero-copy">
          Start flying immediately with keyboard and mouse, plug in a physical USB yoke or rudder
          pedals, or connect a virtual ESP32 cockpit panel via Velxio and MQTT. Mix and match any
          combination seamlessly in the same flight.
        </p>
        <div className="subpage-hero-actions">
          <PlayCta label="Open Flight Setup" onPlay={onPlay} large />
        </div>
      </section>

      <section className="sp-section" aria-label="Three input options">
        <div className="sp-section-head">
          <h2 className="sp-section-title">Three Seamless Input Paths</h2>
          <span className="sp-section-line" aria-hidden="true" />
        </div>

        <div className="sp-grid-3">
          {INPUT_OPTIONS.map((opt) => {
            const Icon = inputIcons[opt.id] ?? Icons.keyboard;
            return (
              <article key={opt.id} className="sp-card">
                <div className="sp-card-head">
                  <span className="sp-card-head-left">
                    <span className="sp-icon-badge"><Icon /></span>
                    <h3 className="sp-card-title">{opt.title}</h3>
                  </span>
                  <span className="sp-badge">{opt.badge}</span>
                </div>
                <div className="sp-card-body">
                  <p className="sp-card-text">{opt.summary}</p>
                  <ul className="sp-bullet-list">
                    {opt.bullets.map((b) => (
                      <li key={b}>{b}</li>
                    ))}
                  </ul>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section className="sp-section" aria-label="Quick setup guide">
        <div className="sp-section-head">
          <h2 className="sp-section-title">How to Connect &amp; Arm Hardware</h2>
          <span className="sp-section-line" aria-hidden="true" />
        </div>

        <div className="sp-grid-4">
          {ESP32_QUICK_STEPS.map((s) => (
            <article key={s.step} className="sp-card">
              <div className="sp-card-head">
                <span className="sp-card-head-left">
                  <span className="sp-step-num">{s.step}</span>
                  <h3 className="sp-card-title">{s.title}</h3>
                </span>
              </div>
              <div className="sp-card-body">
                <p className="sp-card-text">{s.text}</p>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="sp-section" aria-label="Virtual hardware spotlight">
        <article className="sp-card">
          <div className="sp-card-head">
            <span className="sp-card-head-left">
              <span className="sp-icon-badge"><Icons.velxio /></span>
              <h2 className="sp-card-title">Hybrid Safety &amp; Instant Cockpit Control</h2>
            </span>
            <span className="sp-badge live">Built-In Protection</span>
          </div>
          <div className="sp-showcase-card">
            <div className="sp-showcase-media">
              <img
                src="/ui/cockpit.png"
                alt="Avionix cockpit reacting live to hardware and keyboard inputs"
                className="sp-showcase-main-img"
              />
            </div>
            <div className="sp-showcase-info">
              <p className="sp-card-text">
                Whether you fly with a virtual ESP32 panel over WebSocket or a full desk yoke and
                pedals, Avionix protects your flight from accidental hard-over inputs.
              </p>
              <ul className="sp-bullet-list">
                <li><strong>Center-arming safety:</strong> Off-center sticks never snap the aircraft nose on connect.</li>
                <li><strong>Seamless handoff:</strong> Touch a keyboard key or 3D cockpit lever anytime without unplugging hardware.</li>
                <li><strong>Disconnect protection:</strong> Held axes and starter signals release automatically if a link drops.</li>
                <li><strong>Live preview:</strong> Check axis response and switch states inside Flight Setup before rolling onto the runway.</li>
              </ul>
              <div>
                <PlayCta label="Configure in Flight Setup" onPlay={onPlay} large testid="subpage-hardware-setup" />
              </div>
            </div>
          </div>
        </article>
      </section>
    </>
  );
}

const VIEWS = {
  features: FeaturesView,
  aircraft: AircraftView,
  world: WorldView,
  hardware: HardwareView,
};

export function LandingSubpage({ page, onPlay }) {
  const activeId = VIEWS[page] ? page : 'features';
  const View = VIEWS[activeId];

  return (
    <div className="landing-subpage" data-testid={`subpage-${page}`}>
      <div className="subpage-backdrop" aria-hidden="true" />
      <div className="subpage-backdrop-fade" aria-hidden="true" />

      <header className="subpage-header">
        <a
          href="#/"
          className="subpage-brand"
          aria-label="Avionix Home"
          data-testid="subpage-logo-home"
        >
          <img src="/ui/logo.png" alt="Avionix Flight Emulator" className="subpage-logo" />
        </a>

        <div className="subpage-nav-group">
          <nav className="subpage-nav" aria-label="Primary navigation">
            {SUBPAGE_NAV_ITEMS.map((item) => (
              <a
                key={item.id}
                href={item.href}
                className={`subpage-nav-link${item.id === activeId ? ' active' : ''}`}
                aria-current={item.id === activeId ? 'page' : undefined}
                data-testid={`subpage-nav-${item.id}`}
              >
                {item.label}
              </a>
            ))}
          </nav>
          <PlayCta label="Play in Browser" onPlay={onPlay} />
        </div>
      </header>

      <main className="subpage-main">
        <div className="subpage-back-row">
          <a href="#/" className="subpage-back-link" data-testid="subpage-back-home">
            <span aria-hidden="true">←</span>
            <span>Back to Avionix Home</span>
          </a>
        </div>

        <View onPlay={onPlay} />
      </main>

      <footer className="subpage-footer">
        <span>AVIONIX Flight Emulator — Familiarisation &amp; procedural aviation simulator</span>
        <div className="subpage-footer-links">
          <a href="#/">Home</a>
          {SUBPAGE_NAV_ITEMS.map((item) => (
            <a key={item.id} href={item.href}>{item.label}</a>
          ))}
        </div>
      </footer>
    </div>
  );
}
