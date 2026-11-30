import { useEffect } from 'react';

const APP_NAME = 'SupportDesk';

// Sets the browser tab title, e.g. "Inbox · SupportDesk".
export function useDocumentTitle(title) {
  useEffect(() => {
    document.title = title ? `${title} · ${APP_NAME}` : `${APP_NAME} · Customer Support Portal`;
  }, [title]);
}
