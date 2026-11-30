(function () {
  const html = window.htm.bind(window.React.createElement);

  const APP_VERSION = 'v10.1';
  const COPYRIGHT_YEAR = '2026';
  const CONTACT_EMAIL = 'info.amanvite@gmail.com';

  const FOOTER_LINKS = [
    { id: 'about', label: 'About' },
    { id: 'privacy', label: 'Privacy Policy' },
    { id: 'tos', label: 'Tos' },
    { id: 'copyright', label: 'Copyright' },
    { id: 'contact', label: 'Contact' }
  ];

  const STATIC_PAGE_IDS = new Set(FOOTER_LINKS.map(item => item.id));

  function isStaticPage(viewName) {
    return STATIC_PAGE_IDS.has(viewName);
  }

  function AboutPage() {
    return html`
      <article className="legal-page-card">
        <h1 className="legal-page-title">About OpenFetch</h1>
        <p className="legal-page-lead">
          OpenFetch is a fast, minimalist web tool for saving public videos and extracting MP3 audio directly from your browser.
        </p>

        <section className="legal-section">
          <h2>What OpenFetch Does</h2>
          <p>
            Paste any supported video link from YouTube, Instagram, and 170+ other platforms to inspect available MP4 resolutions and MP3 audio bitrates without installing software or creating an account.
          </p>
        </section>

        <section className="legal-section">
          <h2>How It Works</h2>
          <ul className="legal-list">
            <li>Copy a public video link from a supported platform.</li>
            <li>Paste the link into the input bar on the homepage.</li>
            <li>Select your preferred MP4 quality or MP3 bitrate and start the download.</li>
          </ul>
        </section>

        <section className="legal-section">
          <h2>Design Philosophy</h2>
          <p>
            OpenFetch is built to stay lightweight, distraction-free, and accessible across desktop and mobile browsers.
          </p>
        </section>
      </article>
    `;
  }

  function PrivacyPolicyPage() {
    return html`
      <article className="legal-page-card">
        <h1 className="legal-page-title">Privacy Policy</h1>
        <p className="legal-page-meta">Last updated: November 2026</p>

        <section className="legal-section">
          <h2>Information We Process</h2>
          <p>
            OpenFetch does not require registration, accounts, or personal profiles. When you submit a URL, the server processes that link solely to inspect stream metadata and deliver the requested file to your browser.
          </p>
        </section>

        <section className="legal-section">
          <h2>Temporary Caching and Logs</h2>
          <p>
            Stream metadata may be cached briefly in memory to speed up repeated requests and is automatically cleared. Standard server logs (such as request timestamps and error diagnostics) may be recorded temporarily to keep the service stable.
          </p>
        </section>

        <section className="legal-section">
          <h2>No Media Storage</h2>
          <p>
            OpenFetch does not permanently store, archive, or redistribute downloaded video or audio files on its servers.
          </p>
        </section>

        <section className="legal-section">
          <h2>Third-Party Services</h2>
          <p>
            Requests to retrieve public media streams interact with third-party hosting platforms and content delivery networks, which operate under their own privacy policies.
          </p>
        </section>

        <section className="legal-section">
          <h2>Questions</h2>
          <p>
            If you have privacy questions, contact us at <a href=${`mailto:${CONTACT_EMAIL}`}>${CONTACT_EMAIL}</a>.
          </p>
        </section>
      </article>
    `;
  }

  function TosPage() {
    return html`
      <article className="legal-page-card">
        <h1 className="legal-page-title">Terms of Service</h1>
        <p className="legal-page-meta">Last updated: November 2026</p>

        <section className="legal-section">
          <h2>Acceptance of Terms</h2>
          <p>
            By accessing or using OpenFetch (openfetch.me), you agree to follow these Terms of Service and all applicable local and international laws.
          </p>
        </section>

        <section className="legal-section">
          <h2>Permitted Use</h2>
          <p>
            OpenFetch is provided strictly for personal, non-commercial use. You may only download content that you own, have explicit permission to save, or that is freely licensed for offline use.
          </p>
        </section>

        <section className="legal-section">
          <h2>Prohibited Activities</h2>
          <ul className="legal-list">
            <li>Downloading or redistributing copyrighted material without authorization from the rights holder.</li>
            <li>Using automated scripts, scrapers, or excessive requests to overload or disrupt the service.</li>
            <li>Attempting to bypass security controls, rate limits, or server restrictions.</li>
          </ul>
        </section>

        <section className="legal-section">
          <h2>Disclaimer and Availability</h2>
          <p>
            OpenFetch is provided on an "as is" and "as available" basis without warranties of any kind. Supported platforms and features may change or become unavailable at any time without prior notice.
          </p>
        </section>
      </article>
    `;
  }

  function CopyrightPage() {
    return html`
      <article className="legal-page-card">
        <h1 className="legal-page-title">Copyright & DMCA</h1>
        <p className="legal-page-meta">Last updated: November 2026</p>

        <section className="legal-section">
          <h2>Respect for Intellectual Property</h2>
          <p>
            OpenFetch respects the intellectual property rights of creators and publishers. We do not host, store, index, or archive copyrighted video or audio files on our servers.
          </p>
        </section>

        <section className="legal-section">
          <h2>User Responsibility</h2>
          <p>
            Users are solely responsible for ensuring they have the legal right or permission to download and use any media retrieved through OpenFetch.
          </p>
        </section>

        <section className="legal-section">
          <h2>Submitting a Copyright Notice</h2>
          <p>
            If you are a copyright owner or authorized agent and want a specific URL or domain restricted from being processed by OpenFetch, email <a href=${`mailto:${CONTACT_EMAIL}`}>${CONTACT_EMAIL}</a> with:
          </p>
          <ul className="legal-list">
            <li>Identification of the copyrighted work claimed to be infringed.</li>
            <li>The exact source URL(s) you are requesting to block.</li>
            <li>Your name, organization (if applicable), and contact details.</li>
            <li>A statement confirming you have a good-faith belief the use is unauthorized.</li>
          </ul>
        </section>
      </article>
    `;
  }

  function ContactPage() {
    return html`
      <article className="legal-page-card">
        <h1 className="legal-page-title">Contact</h1>
        <p className="legal-page-lead">
          Have a question, bug report, broken link, or copyright notice? Reach out directly by email.
        </p>

        <div className="contact-box">
          <span className="contact-box-label">Email</span>
          <a className="contact-box-email" href=${`mailto:${CONTACT_EMAIL}`}>
            ${CONTACT_EMAIL}
          </a>
        </div>

        <section className="legal-section">
          <h2>Reporting a Broken Link</h2>
          <p>
            To help us troubleshoot faster, please include the platform name, the public URL that failed, and your browser or device type.
          </p>
        </section>
      </article>
    `;
  }

  function StaticPageView({ pageId, onBackHome }) {
    const pageContent =
      pageId === 'about'
        ? html`<${AboutPage} />`
        : pageId === 'privacy'
        ? html`<${PrivacyPolicyPage} />`
        : pageId === 'tos'
        ? html`<${TosPage} />`
        : pageId === 'copyright'
        ? html`<${CopyrightPage} />`
        : pageId === 'contact'
        ? html`<${ContactPage} />`
        : null;

    if (!pageContent) return null;

    return html`
      <div className="legal-page-wrap">
        <div className="legal-page-nav">
          <button
            type="button"
            className="legal-back-btn"
            onClick=${onBackHome}
          >
            Back to Downloader
          </button>
        </div>
        ${pageContent}
      </div>
    `;
  }

  function SiteFooter({ activeView, onNavigate }) {
    return html`
      <footer className="site-footer" role="contentinfo">
        <div className="site-footer-copy">
          © OpenFetch - ${COPYRIGHT_YEAR} (${APP_VERSION})
        </div>
        <nav className="site-footer-nav" aria-label="Footer navigation">
          ${FOOTER_LINKS.map(item => html`
            <a
              key=${item.id}
              href=${`#${item.id}`}
              className=${`site-footer-link ${activeView === item.id ? 'active' : ''}`}
              onClick=${e => {
                e.preventDefault();
                onNavigate(item.id);
              }}
            >
              ${item.label}
            </a>
          `)}
        </nav>
      </footer>
    `;
  }

  window.OpenFetchPages = {
    FOOTER_LINKS,
    isStaticPage,
    StaticPageView,
    SiteFooter
  };
})();