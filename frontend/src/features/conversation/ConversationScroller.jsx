import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown } from 'lucide-react';

import { cx } from '../../lib/cx';
import styles from './Conversation.module.css';

const NEAR_BOTTOM_PX = 120;

/**
 * Scrollable conversation area that:
 * - starts at the newest message,
 * - follows new messages while the reader is at the bottom (or sent it),
 * - otherwise shows a "new messages" pill instead of jumping away.
 */
function ConversationScroller({ count, lastIsOwn, ready, className, label, children }) {
  const scrollRef = useRef(null);
  const nearBottomRef = useRef(true);
  const previousCountRef = useRef(0);
  const [nearBottom, setNearBottom] = useState(true);
  const [seenCount, setSeenCount] = useState(0);

  const scrollToBottom = (behavior = 'smooth') => {
    const node = scrollRef.current;
    if (node) node.scrollTo({ top: node.scrollHeight, behavior });
  };

  // Only touches the DOM; state follows from the resulting scroll event.
  useLayoutEffect(() => {
    if (!ready) return;
    const previous = previousCountRef.current;
    previousCountRef.current = count;

    const node = scrollRef.current;
    if (!node) return;

    if (previous === 0 || nearBottomRef.current || lastIsOwn) {
      node.scrollTop = node.scrollHeight;
    }
  }, [count, ready, lastIsOwn]);

  const handleScroll = () => {
    const node = scrollRef.current;
    if (!node) return;
    const isNear = node.scrollHeight - node.scrollTop - node.clientHeight < NEAR_BOTTOM_PX;
    nearBottomRef.current = isNear;
    setNearBottom(isNear);
    if (isNear) setSeenCount(count);
  };

  const unseen = nearBottom ? 0 : Math.max(0, count - seenCount);

  return (
    <div className={cx(styles.scrollerWrap, className)}>
      <div
        ref={scrollRef}
        className={styles.scroller}
        onScroll={handleScroll}
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        aria-label={label}
        tabIndex={0}
      >
        {children}
      </div>

      {!nearBottom && (
        <button type="button" className={styles.jumpButton} onClick={() => scrollToBottom()}>
          <ArrowDown size={14} aria-hidden="true" />
          {unseen > 0 ? `${unseen} new message${unseen === 1 ? '' : 's'}` : 'Jump to latest'}
        </button>
      )}
    </div>
  );
}

export default ConversationScroller;
