import { Lock, MessagesSquare, Sparkles, Zap } from 'lucide-react';
import { Outlet } from 'react-router-dom';

import Logo from '../components/ui/Logo';
import styles from './AuthLayout.module.css';

const POINTS = [
  { icon: MessagesSquare, text: 'Real-time conversations with your support team' },
  { icon: Sparkles, text: 'AI-assisted triage, summaries and reply drafts' },
  { icon: Lock, text: 'Private internal notes that customers never see' },
];

// Split-screen shell for sign in and registration.
function AuthLayout() {
  return (
    <div className={styles.shell}>
      <div className={styles.formSide}>
        <div className={styles.formTop}>
          <Logo />
        </div>
        <main className={styles.formMain}>
          <div className={styles.formInner}>
            <Outlet />
          </div>
        </main>
        <p className={styles.formFoot}>© SupportDesk · Customer Support Portal</p>
      </div>

      <aside className={styles.brandSide} aria-hidden="true">
        <div className={styles.brandInner}>
          <span className={styles.brandBadge}><Zap size={13} /> Built for fast, friendly support</span>
          <h2 className={styles.brandTitle}>Every conversation, one calm place.</h2>
          <ul className={styles.points}>
            {POINTS.map((point) => {
              const Icon = point.icon;
              return (
                <li key={point.text}>
                  <span><Icon size={15} /></span>
                  {point.text}
                </li>
              );
            })}
          </ul>

          <div className={styles.preview}>
            <div className={styles.previewHead}>
              <span className={styles.previewDot} />
              <span className={styles.previewLine} style={{ width: 120 }} />
              <span className={styles.previewChip}>In progress</span>
            </div>
            <div className={styles.previewBubble}>
              <span className={styles.previewLine} style={{ width: '90%' }} />
              <span className={styles.previewLine} style={{ width: '60%' }} />
            </div>
            <div className={`${styles.previewBubble} ${styles.previewReply}`}>
              <span className={styles.previewLine} style={{ width: '80%' }} />
              <span className={styles.previewLine} style={{ width: '70%' }} />
            </div>
            <div className={styles.previewNote}>
              <Lock size={11} />
              <span className={styles.previewLine} style={{ width: '65%' }} />
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}

export default AuthLayout;
