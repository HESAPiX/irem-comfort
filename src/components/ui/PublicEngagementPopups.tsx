import React, { useEffect, useState } from 'react';
import { FairModal } from './FairModal';
import { NewsletterPopup } from './NewsletterPopup';
import { useAppImages } from '../../context/ImageContext';

// Dismissal is remembered in this browser, across page reloads and new visits.
// The keys intentionally remain stable so closing a popup really means "don't show it again".
const FAIR_DISMISSED_KEY = 'iremcomfort_fair_dismissed_v1';
const NEWSLETTER_DISMISSED_KEY = 'iremcomfort_newsletter_dismissed_v1';

const wasDismissed = (key: string) => {
  try { return window.localStorage.getItem(key) === '1'; }
  catch { return false; }
};
const rememberDismissal = (key: string) => {
  try { window.localStorage.setItem(key, '1'); } catch { /* storage may be blocked */ }
};

export const PublicEngagementPopups: React.FC = () => {
  const { fairConfig } = useAppImages();
  const [fairOpen, setFairOpen] = useState(false);
  const [newsletterOpen, setNewsletterOpen] = useState(false);

  useEffect(() => {
    let newsletterTimer: number | undefined;
    const fairDismissed = wasDismissed(FAIR_DISMISSED_KEY);
    const newsletterDismissed = wasDismissed(NEWSLETTER_DISMISSED_KEY);
    if (newsletterDismissed) return;

    const showNewsletterLater = () => {
      if (!wasDismissed(NEWSLETTER_DISMISSED_KEY)) {
        newsletterTimer = window.setTimeout(() => setNewsletterOpen(true), 10000);
      }
    };

    if (!fairConfig?.enabled || fairDismissed) {
      showNewsletterLater();
      return () => { if (newsletterTimer) window.clearTimeout(newsletterTimer); };
    }

    const fairTimer = window.setTimeout(() => {
      if (!wasDismissed(FAIR_DISMISSED_KEY)) setFairOpen(true);
      else showNewsletterLater();
    }, 5000);

    return () => {
      window.clearTimeout(fairTimer);
      if (newsletterTimer) window.clearTimeout(newsletterTimer);
    };
  }, [fairConfig?.enabled]);

  const closeFair = () => {
    rememberDismissal(FAIR_DISMISSED_KEY);
    setFairOpen(false);
    if (!wasDismissed(NEWSLETTER_DISMISSED_KEY)) {
      window.setTimeout(() => setNewsletterOpen(true), 10000);
    }
  };

  const closeNewsletter = () => {
    rememberDismissal(NEWSLETTER_DISMISSED_KEY);
    setNewsletterOpen(false);
  };

  return (
    <>
      <FairModal isOpen={fairOpen} onClose={closeFair} />
      <NewsletterPopup forceOpen={newsletterOpen} autoOpen={false} onClose={closeNewsletter} />
    </>
  );
};
