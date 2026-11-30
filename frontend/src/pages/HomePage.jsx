import {
  ArrowRight,
  BarChart3,
  Bot,
  Inbox,
  Lock,
  MessagesSquare,
  Radio,
  Sparkles,
  Tags,
  UserCheck,
} from 'lucide-react';
import { Link } from 'react-router-dom';

import Button from '../components/ui/Button';
import Logo from '../components/ui/Logo';
import { useAuth } from '../context/AuthContext';
import { HOME_PATHS } from '../features/tickets/constants';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import UserMenu from '../layouts/UserMenu';
import styles from './Public.module.css';

const FEATURES = [
  {
    icon: Inbox,
    title: 'A help center customers understand',
    text: 'Customers create requests, follow clear status updates and reply in one conversation.',
  },
  {
    icon: Radio,
    title: 'Real-time conversations',
    text: 'Replies appear instantly for everyone on the ticket, without refreshing the page.',
  },
  {
    icon: Lock,
    title: 'Private internal notes',
    text: 'Agents and admins discuss a ticket privately. Customers never see internal notes.',
  },
  {
    icon: Bot,
    title: 'AI that assists, not replaces',
    text: 'Automatic categorisation, conversation summaries and reply drafts that agents review.',
  },
  {
    icon: UserCheck,
    title: 'Smart assignment',
    text: 'New tickets are routed to the least busy agent, and admins can reassign any time.',
  },
  {
    icon: BarChart3,
    title: 'Operational insight',
    text: 'See backlog, status mix, priorities and agent workload at a glance.',
  },
];

function HomePage() {
  useDocumentTitle('');
  const { user, isAuthenticated } = useAuth();
  const workspacePath = HOME_PATHS[user?.role] || '/';

  return (
    <div className={styles.home}>
      <header className={styles.nav}>
        <div className={styles.navInner}>
          <Logo />
          <div className={styles.navActions}>
            {isAuthenticated ? (
              <>
                <Button to={workspacePath} variant="primary" iconRight={ArrowRight}>
                  Go to workspace
                </Button>
                <UserMenu />
              </>
            ) : (
              <>
                <Button to="/login" variant="ghost">Sign in</Button>
                <Button to="/register" variant="primary">Get started</Button>
              </>
            )}
          </div>
        </div>
      </header>

      <main>
        <section className={styles.hero}>
          <div className={styles.heroInner}>
            <span className={styles.heroBadge}>
              <Sparkles size={13} aria-hidden="true" />
              AI-powered customer support
            </span>
            <h1 className={styles.heroTitle}>
              Support that keeps every conversation in one calm place.
            </h1>
            <p className={styles.heroText}>
              SupportDesk brings customers, agents and admins together: clear ticket tracking,
              live conversations, private team notes and AI assistance that stays in your control.
            </p>
            <div className={styles.heroActions}>
              {isAuthenticated ? (
                <Button to={workspacePath} variant="primary" size="lg" iconRight={ArrowRight}>
                  Open your workspace
                </Button>
              ) : (
                <>
                  <Button to="/register" variant="primary" size="lg" iconRight={ArrowRight}>
                    Get help now
                  </Button>
                  <Button to="/login" size="lg">
                    Sign in
                  </Button>
                </>
              )}
            </div>
          </div>

          <WorkspaceMock />
        </section>

        <section className={styles.features} aria-labelledby="features-heading">
          <div className={styles.featuresHead}>
            <p className={styles.eyebrow}>Why SupportDesk</p>
            <h2 id="features-heading">Everything a support team needs, nothing it doesn’t</h2>
          </div>
          <ul className={styles.featureGrid}>
            {FEATURES.map((feature) => {
              const Icon = feature.icon;
              return (
                <li key={feature.title} className={styles.feature}>
                  <span className={styles.featureIcon}><Icon size={18} aria-hidden="true" /></span>
                  <h3>{feature.title}</h3>
                  <p>{feature.text}</p>
                </li>
              );
            })}
          </ul>
        </section>

        {!isAuthenticated && (
          <section className={styles.cta}>
            <h2>Have a question for our team?</h2>
            <p>Create a free account and send your first request in under a minute.</p>
            <Button to="/register" variant="primary" size="lg" iconRight={ArrowRight}>Create an account</Button>
          </section>
        )}
      </main>

      <footer className={styles.footer}>
        <Logo />
        <span>Customer Support Portal</span>
        <nav aria-label="Footer">
          <Link to="/login">Sign in</Link>
          <Link to="/register">Register</Link>
        </nav>
      </footer>
    </div>
  );
}

/**
 * Illustrative HTML/CSS preview of the agent workspace for the landing page.
 * Contents are a sample to show the layout; they are not live data.
 */
function WorkspaceMock() {
  return (
    <figure className={styles.mock} aria-label="Preview of the SupportDesk agent workspace">
      <div className={styles.mockFrame} aria-hidden="true">
        <div className={styles.mockSidebar}>
          <span className={styles.mockLogo} />
          {[Inbox, MessagesSquare, Tags, BarChart3].map((Icon, index) => (
            <span key={index} className={index === 0 ? styles.mockNavActive : styles.mockNav}>
              <Icon size={14} />
            </span>
          ))}
        </div>

        <div className={styles.mockMain}>
          <div className={styles.mockHeader}>
            <span className={styles.mockRef}>#4F2A91C0 · Opened 2h ago</span>
            <span className={styles.mockTitle}>Charged twice for my subscription</span>
            <span className={styles.mockControls}>
              <span className={styles.mockStatus}><i style={{ background: 'var(--status-in-progress)' }} />In progress</span>
              <span className={styles.mockPriority}><i /><i /><i />High</span>
            </span>
          </div>
          <div className={styles.mockFeed}>
            <div className={styles.mockMsg}>
              <span className={styles.mockAvatar} style={{ background: '#ecfeff', color: '#155e75' }}>C</span>
              <span>
                <b>Customer</b>
                <span className={styles.mockText}>I was billed twice this month. Can you help?</span>
              </span>
            </div>
            <div className={`${styles.mockMsg} ${styles.mockNote}`}>
              <span className={styles.mockAvatar} style={{ background: '#eef2ff', color: '#3730a3' }}>A</span>
              <span>
                <b><Lock size={10} /> Internal note</b>
                <span className={styles.mockText}>Duplicate payment confirmed in billing. Refund queued.</span>
              </span>
            </div>
            <div className={styles.mockComposer}>
              <span className={styles.mockAiLabel}><Sparkles size={10} /> AI draft — review before sending</span>
              <span className={styles.mockText}>Thanks for flagging this! I’ve confirmed the duplicate charge…</span>
              <span className={styles.mockSend}>Send reply</span>
            </div>
          </div>
        </div>

        <div className={styles.mockSide}>
          <span className={styles.mockSideTabs}><b>Details</b><b className={styles.mockAiTab}>Copilot</b></span>
          <div className={styles.mockAiCard}>
            <span className={styles.mockAiHead}><Sparkles size={11} /> Conversation summary</span>
            <span className={styles.mockLine} />
            <span className={styles.mockLine} style={{ width: '80%' }} />
            <span className={styles.mockLine} style={{ width: '60%' }} />
          </div>
          <div className={styles.mockAiCard}>
            <span className={styles.mockAiHead}><Sparkles size={11} /> Suggested reply</span>
            <span className={styles.mockMeter}><i /></span>
          </div>
        </div>
      </div>
      <figcaption className="visually-hidden">Sample ticket shown for illustration only.</figcaption>
    </figure>
  );
}

export default HomePage;
