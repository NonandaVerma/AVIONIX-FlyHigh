/**
 * Bare unstyled route placeholder for top-nav landing subpages.
 * Intentionally unstyled so each section page can be designed separately later.
 */
const PAGE_TITLES = {
  features: 'Features',
  aircraft: 'Aircraft',
  world: 'World',
  hardware: 'Hardware',
};

export function LandingSubpage({ page }) {
  const title = PAGE_TITLES[page] ?? 'Page';
  return (
    <main data-testid={`subpage-${page}`} style={{ padding: '32px', fontFamily: 'sans-serif' }}>
      <p>
        <a href="#/" data-testid="subpage-back-home">← Back to Avionix Home</a>
      </p>
      <h1>{title}</h1>
      <p>Placeholder page for {title} (ready for custom layout and styling).</p>
    </main>
  );
}
